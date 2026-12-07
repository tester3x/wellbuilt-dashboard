import * as admin from 'firebase-admin';
import * as functionsV1 from 'firebase-functions/v1';
import * as functionsV2 from 'firebase-functions/v2/scheduler';
import { CONVERSATIONS, ensureConversation, validConversation } from './dispatchConversations';
import { prepareJobChangeDelivery, shouldAdvanceJobChangePreview } from './operational/jobChangeDelivery';

/** Accepted edits alone create outbox rows. This worker never derives an edit
 * from ordinary load closes and never sends a rejected/stale draft. */
export async function deliverJobChangeEvent(eventId: string): Promise<{ delivered: boolean; recipients: number }> {
  const db = admin.firestore();
  const ref = db.collection('job_change_outbox').doc(eventId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return { delivered: false, recipients: 0 };
  const prepared = prepareJobChangeDelivery(eventId, snapshot.data() || {});
  if (!prepared.ok) throw new Error(prepared.reason);
  const { event, text, messageId } = prepared;
  const eventTime = snapshot.get('createdAt') as admin.firestore.Timestamp | undefined;
  if (!eventTime || typeof eventTime.toMillis !== 'function') throw new Error('job_change_event_time_missing');
  if (event.deliveryStatus === 'delivered') return { delivered: true, recipients: event.recipientDriverIds.length };
  for (let offset = 0; offset < event.recipientDriverIds.length; offset += 20) {
    await Promise.all(event.recipientDriverIds.slice(offset, offset + 20).map(async driverId => {
      const profile = (await admin.database().ref(`drivers/profiles/${driverId}`).once('value')).val();
      if (!profile || profile.companyId !== event.companyId) throw new Error('job_change_recipient_scope_changed');
      const name = String(profile.legalName || profile.displayName || 'Driver').trim().slice(0, 120);
      const threadId = await ensureConversation(event.companyId, driverId, name);
      const threadRef = db.collection(CONVERSATIONS).doc(threadId);
      const messageRef = threadRef.collection('messages').doc(messageId);
      await db.runTransaction(async tx => {
        const [thread, message] = await Promise.all([tx.get(threadRef), tx.get(messageRef)]);
        if (!validConversation(thread.data(), threadId) || thread.get('companyId') !== event.companyId
          || thread.get('driverId') !== driverId) throw new Error('job_change_conversation_scope_changed');
        if (message.exists) {
          if (message.get('systemData')?.eventId !== eventId || message.get('systemData')?.projectId !== event.projectId) {
            throw new Error('job_change_message_identity_conflict');
          }
          return;
        }
        // Arrival drives the existing WB-T chat preview. Preserve the edit's
        // accepted time separately; a delayed older revision may not displace
        // a newer revision for this project.
        const shouldPreview = shouldAdvanceJobChangePreview(thread.get('jobUpdatePreviewRevisions'), event.projectId, event.revision);
        const messageTime = shouldPreview ? admin.firestore.Timestamp.now() : eventTime;
        const preview = { text, senderId: 'system:dispatch', senderName: 'Dispatch',
          type: 'system', timestamp: messageTime };
        tx.create(messageRef, { ...preview, systemType: 'job_updated', systemData: {
          companyId: event.companyId, projectId: event.projectId, revision: event.revision,
          eventId, changes: event.changes, remainingBbl: event.remainingBbl,
          acceptedAt: eventTime,
        }, createdAt: messageTime });
        if (shouldPreview) {
          tx.update(threadRef, { lastMessage: preview, updatedAt: messageTime,
            [`jobUpdatePreviewRevisions.${event.projectId}`]: event.revision });
        }
      });
    }));
  }
  await db.runTransaction(async tx => {
    const latest = await tx.get(ref);
    if (!latest.exists) throw new Error('job_change_event_missing');
    const again = prepareJobChangeDelivery(eventId, latest.data() || {});
    if (!again.ok || again.event.companyId !== event.companyId || again.event.projectId !== event.projectId
      || again.event.revision !== event.revision || JSON.stringify(again.event.recipientDriverIds) !== JSON.stringify(event.recipientDriverIds)) {
      throw new Error('job_change_event_changed');
    }
    if (again.event.deliveryStatus === 'pending') tx.update(ref, {
      deliveryStatus: 'delivered', deliveredAt: admin.firestore.FieldValue.serverTimestamp(),
      deliveredCount: event.recipientDriverIds.length,
    });
  });
  return { delivered: true, recipients: event.recipientDriverIds.length };
}

export const onJobChangeOutboxCreate = functionsV1.runWith({ timeoutSeconds: 300 })
  .firestore.document('job_change_outbox/{eventId}').onCreate(async (_snapshot, context) => {
    await deliverJobChangeEvent(context.params.eventId);
  });

/** Trigger failure or a lost acknowledgement is retried with the same message ID. */
export const reconcilePendingJobChangeChat = functionsV2.onSchedule({ schedule: 'every 5 minutes', timeoutSeconds: 300 }, async () => {
  const pending = await admin.firestore().collection('job_change_outbox')
    .where('deliveryStatus', '==', 'pending').limit(20).get();
  const results = await Promise.allSettled(pending.docs.map(doc => deliverJobChangeEvent(doc.id)));
  const failed = results.filter(result => result.status === 'rejected').length;
  if (failed) console.warn('[jobChangeChat] Pending delivery failures', { checked: results.length, failed });
});
