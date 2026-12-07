'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
if (!/^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')
  || !/^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIREBASE_DATABASE_EMULATOR_HOST || '')) {
  throw Error('Local Firestore and RTDB emulators required; refusing production access');
}
const admin = require('firebase-admin');
const { promoteQueueAfterDispatch } = require('../lib/security/queueNextPromotion');
const { commitmentDocumentId, queuedDispatchId } = require('../lib/security/operational/driverCommitment');
const { validatePublishInput, revisionDocId } = require('../lib/security/operational/jobPacketRevisionStore');
const { stampDispatchBinding } = require('../lib/security/operational/dispatchPacketPin');
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-wbd-queue',
  databaseURL: `https://${process.env.GCLOUD_PROJECT || 'demo-wbd-queue'}.firebaseio.com` });
const fs = admin.firestore();
const db = admin.database();
const suffix = Math.random().toString(36).slice(2, 10);
let number = 0;
const payload = { packageId: 'water-hauling', revision: 1, displayVersion: '1.0.0',
  industryId: 'oil-gas', segmentId: 'produced-water',
  capabilities: [{ capabilityId: 'lifecycle', moduleVersion: 1, configuration: {} },
    { capabilityId: 'pickup', moduleVersion: 1, configuration: { unit: 'bbl' } }],
  jobTypes: [{ jobTypeId: 'pw', label: 'Production Water', capabilities: ['lifecycle', 'pickup'] }],
  policyRefs: [], definition: { schemaVersion: 1, packetId: 'water-hauling',
    industryId: 'oil-gas', segmentId: 'produced-water', label: 'Water Hauling' }, supersedes: null };

async function fixture({ invoiceStatus = 'closed', dispatchStatus = 'completed', receipt = true,
  second = false } = {}) {
  const tag = `${suffix}_${++number}`;
  const companyId = `queue_${tag}`, driverId = randomUUID(), afterId = `current_${tag}`;
  const invoiceId = `invoice_${tag}`, projectId = `project_${tag}`;
  const nextId = queuedDispatchId(companyId, driverId, `next_${tag}`);
  const built = validatePublishInput(payload, { companyId, publishedByUid: 'staff' });
  assert.equal(built.ok, true, JSON.stringify(built));
  const packet = { ...built.envelope, contentHash: built.contentHash, publishedAt: '2026-12-07T00:00:00Z' };
  const binding = stampDispatchBinding({ ...built.envelope, contentHash: built.contentHash });
  const draft = { pickup: 'Gunslinger', dropoff: 'Hydro Clear', bbls: 180, loadCount: 1,
    jobTypeId: 'pw', projectRevision: 2, packet: binding };
  const first = { commitmentId: `next_${tag}`, jobKind: 'project', jobId: projectId, ordinal: 1,
    afterDispatchId: afterId, dispatchId: nextId, queuedByUid: 'staff', draft };
  const next = [first];
  let secondId;
  if (second) {
    secondId = queuedDispatchId(companyId, driverId, `second_${tag}`);
    next.push({ ...first, commitmentId: `second_${tag}`, jobId: `project2_${tag}`, ordinal: 2,
      afterDispatchId: nextId, dispatchId: secondId });
  }
  await db.ref(`drivers/profiles/${driverId}`).set({ companyId, active: true, legalName: 'Emulator Driver' });
  await Promise.all([
    fs.collection('companies').doc(companyId).set({ companyId }),
    fs.collection('projects').doc(projectId).set({ companyId, status: 'active', jobType: 'pw', revision: 2 }),
    fs.collection('job_packet_revisions').doc(revisionDocId(companyId, 'water-hauling', 1)).set(packet),
    fs.collection('driver_shift_authority').doc(driverId).set({ companyId, driverId, initialized: true,
      openPeriodId: '2026-12-07_070000', originLocalDate: '2026-12-07', version: 1 }),
    fs.collection('dispatches').doc(afterId).set({ companyId, driverId, status: dispatchStatus }),
    fs.collection('invoices').doc(invoiceId).set({ companyId, driverId, dispatchId: afterId,
      status: invoiceStatus, ticketSummaries: [{ docId: `ticket_${tag}`, ticketNumber: `T_${tag}` }] }),
    fs.collection('driver_commitments').doc(commitmentDocumentId(companyId, driverId)).set({
      companyId, driverId, next, lastDispatchId: afterId, queueRevision: 1 }),
  ]);
  const submitBatch = fs.batch();
  submitBatch.create(fs.collection('tickets').doc(`ticket_${tag}`), { companyId, driverId,
    dispatchId: afterId, invoiceDocId: invoiceId, ticketNumber: `T_${tag}` });
  submitBatch.create(fs.collection('ticket_submit_receipts').doc(`ticket_${tag}`), {
    schemaVersion: 1, ticketId: `ticket_${tag}`, companyId, driverId,
    dispatchId: afterId, invoiceDocId: invoiceId, ticketNumber: `T_${tag}` });
  await submitBatch.commit();
  if (second) await fs.collection('projects').doc(`project2_${tag}`).set({
    companyId, status: 'active', jobType: 'pw', revision: 2 });
  const writeReceipt = async (id = invoiceId, dispatchId = afterId) => fs.collection('dispatch_close_receipts').doc(id)
    .set({ invoiceId: id, dispatchId, companyId, driverId, status: 'verified',
      ticketVerified: true, jsaState: 'acknowledged' });
  if (receipt) await writeReceipt();
  return { companyId, driverId, afterId, invoiceId, projectId, nextId, secondId,
    ticketId: `ticket_${tag}`,
    guardRef: fs.collection('driver_commitments').doc(commitmentDocumentId(companyId, driverId)), writeReceipt };
}

(async () => {
  if (process.env.WBD_QUEUE_TRIGGER_TEST === '1') {
    const triggered = await fixture({ receipt: false });
    await triggered.writeReceipt();
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if ((await fs.collection('dispatches').doc(triggered.nextId).get()).exists) {
        assert.equal((await fs.collection('dispatch_assignment_outbox').doc(triggered.nextId).get()).exists, true);
        assert.equal((await triggered.guardRef.get()).data().next.length, 0);
        console.log('PASS Functions emulator: close-receipt creation triggered one governed promotion');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw Error('Function trigger did not promote within 25 seconds');
  }
  const unverified = await fixture({ receipt: false });
  assert.deepEqual((await promoteQueueAfterDispatch(unverified.afterId)).state, 'review');
  assert.equal((await fs.collection('dispatches').doc(unverified.nextId).get()).exists, false);
  await unverified.writeReceipt();
  const race = await Promise.all([promoteQueueAfterDispatch(unverified.afterId),
    promoteQueueAfterDispatch(unverified.afterId), promoteQueueAfterDispatch(unverified.afterId)]);
  assert.equal(race.filter(row => row.state === 'promoted').length, 1, JSON.stringify(race));
  assert.equal((await fs.collection('dispatch_assignment_outbox').doc(unverified.nextId).get()).exists, true);
  assert.equal((await unverified.guardRef.get()).data().next.length, 0);
  console.log('PASS Firestore emulator: missing server receipt holds; concurrent replay births one dispatch/outbox');

  const invoiceFirst = await fixture({ dispatchStatus: 'in_progress' });
  assert.equal((await promoteQueueAfterDispatch(invoiceFirst.afterId)).state, 'waiting');
  await fs.collection('dispatches').doc(invoiceFirst.afterId).update({ status: 'completed' });
  assert.equal((await promoteQueueAfterDispatch(invoiceFirst.afterId)).state, 'promoted');
  const dispatchFirst = await fixture({ invoiceStatus: 'open' });
  assert.equal((await promoteQueueAfterDispatch(dispatchFirst.afterId)).state, 'waiting');
  await fs.collection('invoices').doc(dispatchFirst.invoiceId).update({ status: 'closed' });
  assert.equal((await promoteQueueAfterDispatch(dispatchFirst.afterId)).state, 'promoted');
  console.log('PASS Firestore emulator: both close event orders and delayed invoice replay');

  const chain = await fixture({ second: true });
  assert.equal((await promoteQueueAfterDispatch(chain.afterId)).state, 'promoted');
  assert.equal((await fs.collection('dispatches').doc(chain.secondId).get()).exists, false);
  await fs.collection('dispatches').doc(chain.nextId).update({ status: 'completed' });
  const secondInvoiceId = `invoice2_${suffix}_${number}`;
  await fs.collection('invoices').doc(secondInvoiceId).set({ companyId: chain.companyId,
    driverId: chain.driverId, dispatchId: chain.nextId, status: 'closed',
    ticketSummaries: [{ docId: `ticket2_${suffix}_${number}`, ticketNumber: `T2_${suffix}_${number}` }] });
  const secondBatch = fs.batch();
  secondBatch.create(fs.collection('tickets').doc(`ticket2_${suffix}_${number}`), {
    companyId: chain.companyId, driverId: chain.driverId, dispatchId: chain.nextId,
    invoiceDocId: secondInvoiceId, ticketNumber: `T2_${suffix}_${number}` });
  secondBatch.create(fs.collection('ticket_submit_receipts').doc(`ticket2_${suffix}_${number}`), {
    schemaVersion: 1, ticketId: `ticket2_${suffix}_${number}`, companyId: chain.companyId,
    driverId: chain.driverId, dispatchId: chain.nextId,
    invoiceDocId: secondInvoiceId, ticketNumber: `T2_${suffix}_${number}` });
  await secondBatch.commit();
  await chain.writeReceipt(secondInvoiceId, chain.nextId);
  assert.equal((await promoteQueueAfterDispatch(chain.nextId)).state, 'promoted');
  assert.equal((await chain.guardRef.get()).data().next.length, 0);
  console.log('PASS Firestore emulator: ordered second successor waits for its own close');

  const stale = await fixture();
  await fs.collection('projects').doc(stale.projectId).update({ revision: 3 });
  assert.deepEqual((await promoteQueueAfterDispatch(stale.afterId)).reason, 'project_changed');
  assert.equal((await fs.collection('dispatches').doc(stale.nextId).get()).exists, false);
  const stalePacket = await fixture();
  await fs.collection('job_packet_revisions')
    .doc(revisionDocId(stalePacket.companyId, 'water-hauling', 1)).update({ contentHash: 'invalid' });
  assert.deepEqual((await promoteQueueAfterDispatch(stalePacket.afterId)).reason, 'packet_changed');
  assert.equal((await fs.collection('dispatches').doc(stalePacket.nextId).get()).exists, false);
  const directTicket = await fixture();
  await fs.collection('ticket_submit_receipts').doc(directTicket.ticketId).delete();
  assert.deepEqual((await promoteQueueAfterDispatch(directTicket.afterId)).reason, 'ticket_submit_unverified');
  assert.equal((await fs.collection('dispatches').doc(directTicket.nextId).get()).exists, false);
  const editedTicket = await fixture();
  await fs.collection('tickets').doc(editedTicket.ticketId).update({ notes: 'corrected' });
  assert.deepEqual((await promoteQueueAfterDispatch(editedTicket.afterId)).reason, 'ticket_submit_unverified');
  assert.equal((await fs.collection('dispatches').doc(editedTicket.nextId).get()).exists, false);
  const competing = await fixture();
  await fs.collection('dispatches').doc(`competing_${suffix}_${number}`).set({
    companyId: competing.companyId, driverId: competing.driverId, status: 'pending' });
  assert.deepEqual((await promoteQueueAfterDispatch(competing.afterId)).reason, 'competing_driver_commitment');
  const offShift = await fixture();
  await fs.collection('driver_shift_authority').doc(offShift.driverId).delete();
  assert.deepEqual((await promoteQueueAfterDispatch(offShift.afterId)).reason, 'driver_off_shift');
  const paused = await fixture({ dispatchStatus: 'paused' });
  assert.equal((await promoteQueueAfterDispatch(paused.afterId)).state, 'waiting');
  console.log('PASS Firestore emulator: stale project/packet, direct or edited ticket, competing job, off-shift and paused hold');
})().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
