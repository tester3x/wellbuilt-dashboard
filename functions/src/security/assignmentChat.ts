import * as admin from 'firebase-admin';
import * as functionsV1 from 'firebase-functions/v1';
import * as functionsV2 from 'firebase-functions/v2/scheduler';
import { CONVERSATIONS, ensureConversation, validConversation } from './dispatchConversations';
import { ASSIGNMENT_OUTBOX, assignmentMessageId, assignmentText, validAssignmentOutbox } from './operational/assignmentChat';

/** The outbox is created atomically with a staff dispatch. No rejected create,
 * driver-created job, listener reread or callable retry creates another event. */
export async function deliverAssignmentChat(dispatchId: string): Promise<'delivered' | 'skipped'> {
  const db = admin.firestore();
  const outboxRef = db.collection(ASSIGNMENT_OUTBOX).doc(dispatchId);
  const [outboxSnap, jobSnap] = await Promise.all([outboxRef.get(), db.collection('dispatches').doc(dispatchId).get()]);
  if (!outboxSnap.exists || !jobSnap.exists) return 'skipped';
  const event = outboxSnap.data() || {};
  const job = jobSnap.data() || {};
  if (event.status === 'delivered') return 'delivered';
  if (!validAssignmentOutbox(dispatchId, event, job)) throw new Error('assignment_chat_scope_or_state_changed');
  const profile = (await admin.database().ref(`drivers/profiles/${event.driverId}`).once('value')).val();
  if (!profile || profile.active === false || profile.companyId !== event.companyId) {
    throw new Error('assignment_chat_recipient_scope_changed');
  }
  const name = String(profile.legalName || profile.displayName || 'Driver').trim().slice(0, 120);
  const threadId = await ensureConversation(event.companyId, event.driverId, name);
  const threadRef = db.collection(CONVERSATIONS).doc(threadId);
  const messageRef = threadRef.collection('messages').doc(assignmentMessageId(dispatchId));
  await db.runTransaction(async tx => {
    const [latestEvent, latestJob, thread, message] = await Promise.all([
      tx.get(outboxRef), tx.get(db.collection('dispatches').doc(dispatchId)), tx.get(threadRef), tx.get(messageRef),
    ]);
    const currentEvent = latestEvent.data() || {};
    const currentJob = latestJob.data() || {};
    if (currentEvent.status === 'delivered') return;
    if (!validAssignmentOutbox(dispatchId, currentEvent, currentJob)
      || !validConversation(thread.data(), threadId)
      || thread.get('companyId') !== event.companyId || thread.get('driverId') !== event.driverId) {
      throw new Error('assignment_chat_identity_changed');
    }
    if (message.exists) {
      if (message.get('systemData')?.dispatchId !== dispatchId
        || message.get('systemData')?.companyId !== event.companyId) throw new Error('assignment_chat_message_conflict');
      tx.update(outboxRef, { status: 'delivered', deliveredAt: admin.firestore.FieldValue.serverTimestamp() });
      return;
    }
    const now = admin.firestore.Timestamp.now();
    const text = assignmentText(currentJob, dispatchId);
    const preview = { text, senderId: 'system:dispatch', senderName: 'Dispatch', type: 'system', timestamp: now };
    tx.create(messageRef, { ...preview, createdAt: now, systemType: 'job_assigned',
      systemData: { companyId: event.companyId, driverId: event.driverId, dispatchId,
        projectId: currentJob.projectId || null, jobType: currentJob.jobType || 'pw' } });
    tx.update(threadRef, { lastMessage: preview, updatedAt: now });
    tx.update(outboxRef, { status: 'delivered', deliveredAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return 'delivered';
}

export const onAssignmentChatOutboxCreate = functionsV1.runWith({ timeoutSeconds: 120 })
  .firestore.document(`${ASSIGNMENT_OUTBOX}/{dispatchId}`).onCreate(async (_snap, context) => {
    await deliverAssignmentChat(context.params.dispatchId);
  });

export const reconcilePendingAssignmentChat = functionsV2.onSchedule({ schedule: 'every 5 minutes', timeoutSeconds: 300 }, async () => {
  const pending = await admin.firestore().collection(ASSIGNMENT_OUTBOX).where('status', '==', 'pending').limit(20).get();
  const results = await Promise.allSettled(pending.docs.map(doc => deliverAssignmentChat(doc.id)));
  const failed = results.filter(row => row.status === 'rejected').length;
  if (failed) console.warn('[assignmentChat] Pending delivery failures', { checked: results.length, failed });
});
