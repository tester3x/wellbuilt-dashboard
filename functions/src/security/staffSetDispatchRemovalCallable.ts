import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { decideDispatchRemoval } from './operational/dispatchRemoval';

/** Transactional server state only. WB-T consumption and UI remain gated. */
export const staffSetDispatchRemoval = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const raw = (request.data || {}) as Record<string, unknown>;
    if (Object.keys(raw).some(key => !['dispatchId', 'operationId', 'expectedRevision'].includes(key))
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
      const invoiceId = typeof job.invoiceDocId === 'string' ? job.invoiceDocId : '';
      const invoice = invoiceId ? await tx.get(fs.collection('invoices').doc(invoiceId)) : null;
      const hasOpenInvoice = !!invoice?.exists && invoice.data()?.status !== 'closed';
      const decided = decideDispatchRemoval({ status: String(job.status || ''),
        removalState: typeof job.removalState === 'string' ? job.removalState : undefined,
        revision: Number.isSafeInteger(job.removalRevision) ? job.removalRevision : 0,
        expectedRevision: Number(raw.expectedRevision), operationId: raw.operationId as string,
        lastOperationId: typeof job.removalOperationId === 'string' ? job.removalOperationId : undefined,
        hasOpenInvoice });
      if (!decided.ok) throw new httpsV2.HttpsError('failed-precondition', decided.reason);
      if (decided.result === 'already_applied') return { ok: true, result: decided.result,
        dispatchId: raw.dispatchId, revision: decided.nextRevision };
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
      return { ok: true, result: decided.result, dispatchId: raw.dispatchId, revision: decided.nextRevision };
    });
  },
);
