import * as admin from 'firebase-admin';
import * as functionsV1 from 'firebase-functions/v1';
import * as functionsV2 from 'firebase-functions/v2/scheduler';
import { CONVERSATIONS, ensureConversation, validConversation } from './dispatchConversations';
import { crewChangeText, shouldAdvanceCrewPreview, validCrewChangeEvent, type CrewAction } from './operational/crewChangeChat';

const OUTBOX = 'dispatch_crew_change_outbox';

/** An accepted server transition creates this event in the dispatch transaction.
 * A fixed message ID per event/recipient makes trigger and scheduled retries safe. */
export async function deliverCrewChangeChat(eventId: string): Promise<'delivered' | 'skipped'> {
  const db = admin.firestore();
  const outboxRef = db.collection(OUTBOX).doc(eventId);
  const snap = await outboxRef.get();
  if (!snap.exists) return 'skipped';
  const event = snap.data() || {};
  if (!validCrewChangeEvent(eventId, event)) throw new Error('invalid_crew_change_event');
  const acceptedAt = snap.get('createdAt') as admin.firestore.Timestamp | undefined;
  if (!acceptedAt || typeof acceptedAt.toMillis !== 'function') throw new Error('crew_change_accept_time_missing');
  if (event.deliveryStatus === 'delivered') return 'delivered';
  const jobSnap = await db.collection('dispatches').doc(String(event.dispatchId)).get();
  const job = jobSnap.data();
  if (!job || job.companyId !== event.companyId
    || (event.projectId != null && job.projectId !== event.projectId)
    || (event.serviceGroupId != null && job.serviceGroupId !== event.serviceGroupId)) {
    throw new Error('crew_change_job_scope_changed');
  }
  const driverName = String(job.driverName || job.driverFirstName || 'Assigned driver');
  const text = crewChangeText(event.action as CrewAction, driverName, String(event.dispatchId));
  const recipients = [...new Set(event.recipientDriverIds as string[])];
  for (const driverId of recipients) {
    const profile = (await admin.database().ref(`drivers/profiles/${driverId}`).once('value')).val();
    if (!profile || profile.companyId !== event.companyId) throw new Error('crew_change_recipient_scope_changed');
    const name = String(profile.legalName || profile.displayName || 'Driver').trim().slice(0, 120);
    const threadId = await ensureConversation(String(event.companyId), driverId, name);
    const threadRef = db.collection(CONVERSATIONS).doc(threadId);
    const messageRef = threadRef.collection('messages').doc(`crew_change_${eventId}`);
    await db.runTransaction(async tx => {
      const [thread, message] = await Promise.all([tx.get(threadRef), tx.get(messageRef)]);
      if (!validConversation(thread.data(), threadId) || thread.get('companyId') !== event.companyId
        || thread.get('driverId') !== driverId) throw new Error('crew_change_conversation_scope_changed');
      if (message.exists) {
        if (message.get('systemData')?.eventId !== eventId) throw new Error('crew_change_message_conflict');
        return;
      }
      const advance = shouldAdvanceCrewPreview(thread.get('crewPreviewRevisions'), String(event.dispatchId), Number(event.revision));
      const messageTime = advance ? admin.firestore.Timestamp.now() : acceptedAt;
      const preview = { text, senderId: 'system:dispatch', senderName: 'Dispatch', type: 'system', timestamp: messageTime };
      tx.create(messageRef, { ...preview, createdAt: messageTime, systemType: 'crew_changed', systemData: {
        companyId: event.companyId, projectId: event.projectId || null,
        serviceGroupId: event.serviceGroupId || null, dispatchId: event.dispatchId,
        revision: event.revision, eventId, action: event.action, acceptedAt,
      } });
      if (advance) {
        tx.update(threadRef, { lastMessage: preview, updatedAt: messageTime,
          [`crewPreviewRevisions.${event.dispatchId}`]: event.revision });
      }
    });
  }
  await db.runTransaction(async tx => {
    const latest = await tx.get(outboxRef);
    if (!latest.exists || !validCrewChangeEvent(eventId, latest.data() || {})) throw new Error('crew_change_event_changed');
    if (latest.get('deliveryStatus') === 'pending') tx.update(outboxRef, {
      deliveryStatus: 'delivered', deliveredAt: admin.firestore.FieldValue.serverTimestamp(), deliveredCount: recipients.length,
    });
  });
  return 'delivered';
}

export const onCrewChangeOutboxCreate = functionsV1.runWith({ timeoutSeconds: 300 })
  .firestore.document(`${OUTBOX}/{eventId}`).onCreate(async (_snapshot, context) => {
    await deliverCrewChangeChat(context.params.eventId);
  });

export const reconcilePendingCrewChangeChat = functionsV2.onSchedule({ schedule: 'every 5 minutes', timeoutSeconds: 300 }, async () => {
  const pending = await admin.firestore().collection(OUTBOX).where('deliveryStatus', '==', 'pending').limit(20).get();
  const results = await Promise.allSettled(pending.docs.map(doc => deliverCrewChangeChat(doc.id)));
  const failed = results.filter(row => row.status === 'rejected').length;
  if (failed) console.warn('[crewChangeChat] Pending delivery failures', { checked: results.length, failed });
});
