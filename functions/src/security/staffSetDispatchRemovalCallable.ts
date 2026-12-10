import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { decideDispatchRemoval } from './operational/dispatchRemoval';

/** Transactional crew transition; WB-T consumes the same dispatch revision at its ticket boundary. */
export const staffSetDispatchRemoval = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const raw = (request.data || {}) as Record<string, unknown>;
    const productionIntent = raw.productionIntent;
    if (Object.keys(raw).some(key => !['dispatchId', 'operationId', 'expectedRevision', 'productionIntent'].includes(key))
      || (productionIntent !== undefined && productionIntent !== 'cancel_queued' && productionIntent !== 'finish_current' && productionIntent !== 'undo')
      || typeof raw.dispatchId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(raw.dispatchId)
      || typeof raw.operationId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.operationId)
      || !Number.isSafeInteger(raw.expectedRevision)) {
      throw new httpsV2.HttpsError('invalid-argument', 'invalid_removal_request');
    }
    const fs = admin.firestore();
    const ref = fs.collection('dispatches').doc(raw.dispatchId);
    return fs.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const job = snap.exists ? snap.data() || {} : null;
      if (!job || job.companyId !== trusted.companyId) throw new httpsV2.HttpsError('not-found', 'dispatch_not_found');
      if (job.builderOwnership?.kind === 'driver' || job.driverCreateAssignedAt != null || job.splitGroupId) {
        throw new httpsV2.HttpsError('failed-precondition', 'removal_family_contract_required');
      }
      if (typeof job.driverId !== 'string' || !job.driverId) {
        throw new httpsV2.HttpsError('failed-precondition', 'crew_driver_identity_required');
      }
      const invoiceId = typeof job.invoiceDocId === 'string' ? job.invoiceDocId : '';
      const invoice = invoiceId ? await tx.get(fs.collection('invoices').doc(invoiceId)) : null;
      const hasOpenInvoice = !!invoice?.exists && invoice.data()?.status !== 'closed';
      if (job.jobType === 'pw' && job.removalOperationId !== raw.operationId) {
        const completed = job.loadsCompleted ?? 0;
        const untouched = job.status === 'pending' && completed === 0 && !invoiceId && !job.invoiceNumber
          && !job.ticketNumber && !job.driverStage && !job.acceptedAt && !job.startedAt && !job.lastPullPacketId;
        const hasFutureLoads = Number.isSafeInteger(job.loadCount) && Number.isSafeInteger(completed)
          && completed >= 0 && job.loadCount - completed > 1;
        const allowed = productionIntent === 'undo' ? job.removalState === 'after_current_load'
          : job.removalState !== 'after_current_load' && (productionIntent === 'cancel_queued' ? untouched
            : productionIntent === 'finish_current' && hasFutureLoads && ['accepted', 'in_progress', 'paused'].includes(job.status));
        if (!allowed || job.ticketSeriesId || job.invoiceSeriesId) {
          throw new httpsV2.HttpsError('failed-precondition', 'production_load_state_changed');
        }
      } else if (job.jobType !== 'pw' && productionIntent !== undefined) {
        throw new httpsV2.HttpsError('failed-precondition', 'production_load_state_changed');
      }
      const decided = decideDispatchRemoval({ status: String(job.status || ''),
        removalState: typeof job.removalState === 'string' ? job.removalState : undefined,
        revision: Number.isSafeInteger(job.removalRevision) ? job.removalRevision : 0,
        expectedRevision: Number(raw.expectedRevision), operationId: raw.operationId as string,
        lastOperationId: typeof job.removalOperationId === 'string' ? job.removalOperationId : undefined,
        hasOpenInvoice });
      if (!decided.ok) throw new httpsV2.HttpsError('failed-precondition', decided.reason);
      if (decided.result === 'already_applied') return { ok: true, result: decided.result,
        dispatchId: raw.dispatchId, revision: decided.nextRevision };
      const groupField = typeof job.projectId === 'string' && job.projectId ? 'projectId'
        : typeof job.serviceGroupId === 'string' && job.serviceGroupId ? 'serviceGroupId' : null;
      const groupId = groupField ? String(job[groupField]) : '';
      const siblings = groupField ? await tx.get(fs.collection('dispatches').where(groupField, '==', groupId).limit(101)) : null;
      if (siblings && siblings.size > 100) throw new httpsV2.HttpsError('failed-precondition', 'crew_group_too_large');
      const patch: Record<string, unknown> = { removalRevision: decided.nextRevision,
        removalOperationId: raw.operationId, removalUpdatedAt: FieldValue.serverTimestamp(),
        removalUpdatedBy: trusted.uid };
      if (decided.result === 'cancelled') {
        patch.status = 'cancelled';
        patch.removalState = 'consumed';
        patch.cancelledAt = FieldValue.serverTimestamp();
      } else {
        patch.removalState = decided.result === 'undone' ? 'none' : 'after_current_load';
      }
      tx.update(ref, patch);
      const recipients = new Set<string>();
      if (typeof job.driverId === 'string' && job.driverId) recipients.add(job.driverId);
      siblings?.forEach(doc => {
        const row = doc.data();
        if (row.companyId === trusted.companyId && !['cancelled', 'completed', 'declined', 'dismissed'].includes(row.status)
          && (typeof row.driverId !== 'string' || !row.driverId)) {
          throw new httpsV2.HttpsError('failed-precondition', 'crew_driver_identity_required');
        }
        if (row.companyId === trusted.companyId && !['cancelled', 'completed', 'declined', 'dismissed'].includes(row.status)
          && typeof row.driverId === 'string' && row.driverId) recipients.add(row.driverId);
      });
      if (recipients.size > 100) throw new httpsV2.HttpsError('failed-precondition', 'crew_group_too_large');
      const eventId = createHash('sha256').update(`${trusted.companyId}:${raw.dispatchId}:${decided.nextRevision}`).digest('hex');
      tx.create(fs.collection('dispatch_crew_change_outbox').doc(eventId), {
        eventId, dispatchId: raw.dispatchId, companyId: trusted.companyId,
        projectId: groupField === 'projectId' ? groupId : null,
        serviceGroupId: groupField === 'serviceGroupId' ? groupId : null,
        revision: decided.nextRevision, action: decided.result,
        recipientDriverIds: [...recipients].sort(), deliveryStatus: 'pending',
        createdAt: FieldValue.serverTimestamp(),
      });
      return { ok: true, result: decided.result, dispatchId: raw.dispatchId, revision: decided.nextRevision };
    });
  },
);
