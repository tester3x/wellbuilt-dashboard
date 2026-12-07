'use strict';
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')
  || !/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIREBASE_DATABASE_EMULATOR_HOST || '')) {
  throw new Error('Local Firestore and Realtime Database emulators required');
}
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const admin = require('firebase-admin');
const { deliverJobChangeEvent } = require('../lib/security/jobChangeChat');
const { conversationId, CONVERSATIONS } = require('../lib/security/dispatchConversations');
const projectId = process.env.GCLOUD_PROJECT || 'demo-wbd-chat';
admin.initializeApp({ projectId, databaseURL: `https://${projectId}-default-rtdb.firebaseio.com` });

(async () => {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const companyId = `co_${suffix}`, jobId = `job_${suffix}`;
  const drivers = [`driver_a_${suffix}`, `driver_b_${suffix}`];
  const fs = admin.firestore();
  await Promise.all(drivers.map((id, i) => admin.database().ref(`drivers/profiles/${id}`)
    .set({ companyId, active: true, legalName: `Driver ${i + 1}` })));
  const eventId = createHash('sha256').update(`${companyId}:${jobId}:revision-2`).digest('hex');
  const eventRef = fs.collection('job_change_outbox').doc(eventId);
  await eventRef.create({ companyId, projectId: jobId, revision: 2,
    changes: { requiredBarrels: { from: 2000, to: 1000 } }, remainingBbl: 400,
    recipientDriverIds: [...drivers, drivers[0]], deliveryStatus: 'pending',
    createdAt: admin.firestore.Timestamp.fromMillis(1000) });
  assert.deepEqual(await deliverJobChangeEvent(eventId), { delivered: true, recipients: 2 });
  assert.deepEqual(await deliverJobChangeEvent(eventId), { delivered: true, recipients: 2 });
  for (const driverId of drivers) {
    const conversation = await fs.collection(CONVERSATIONS).doc(conversationId(companyId, driverId)).get();
    assert.equal(conversation.get('companyId'), companyId);
    const messages = await conversation.ref.collection('messages').get();
    assert.equal(messages.size, 1);
    assert.equal(messages.docs[0].get('systemType'), 'job_updated');
    assert.equal(messages.docs[0].get('systemData').eventId, eventId);
    assert.equal(messages.docs[0].get('systemData').revision, 2);
  }
  assert.equal((await eventRef.get()).get('deliveryStatus'), 'delivered');
  console.log('PASS emulator: accepted revision reaches both drivers once; retry is idempotent');

  const firstThread = fs.collection(CONVERSATIONS).doc(conversationId(companyId, drivers[0]));
  const newerPreview = { text: 'Newer dispatch chat', senderId: 'staff', senderName: 'Dispatch',
    type: 'text', timestamp: admin.firestore.Timestamp.fromMillis(5000) };
  await firstThread.update({ lastMessage: newerPreview, updatedAt: newerPreview.timestamp });
  const lateId = createHash('sha256').update(`${companyId}:${jobId}:late-revision-1`).digest('hex');
  await fs.collection('job_change_outbox').doc(lateId).create({ companyId, projectId: jobId, revision: 1,
    changes: { name: { from: 'Before', to: 'After' } }, remainingBbl: 500,
    recipientDriverIds: [drivers[0]], deliveryStatus: 'pending',
    createdAt: admin.firestore.Timestamp.fromMillis(500) });
  assert.deepEqual(await deliverJobChangeEvent(lateId), { delivered: true, recipients: 1 });
  assert.equal((await firstThread.get()).get('lastMessage').text, newerPreview.text);
  console.log('PASS emulator: delayed older event does not displace newer chat preview');

  const badDriver = `driver_other_${suffix}`;
  await admin.database().ref(`drivers/profiles/${badDriver}`).set({ companyId: `other_${companyId}`, active: true });
  const badId = createHash('sha256').update(`${companyId}:${jobId}:revision-3`).digest('hex');
  const badRef = fs.collection('job_change_outbox').doc(badId);
  await badRef.create({ companyId, projectId: jobId, revision: 3,
    changes: { notes: { from: 'old', to: 'new' } }, remainingBbl: 400,
    recipientDriverIds: [badDriver], deliveryStatus: 'pending',
    createdAt: admin.firestore.Timestamp.fromMillis(3000) });
  await assert.rejects(deliverJobChangeEvent(badId), /recipient_scope_changed/);
  assert.equal((await badRef.get()).get('deliveryStatus'), 'pending');
  assert.equal((await fs.collection(CONVERSATIONS).doc(conversationId(companyId, badDriver)).get()).exists, false);
  console.log('PASS emulator: cross-company recipient refused without message or false delivery');
})().then(() => admin.app().delete()).catch(async err => {
  console.error(err); await admin.app().delete(); process.exitCode = 1;
});
