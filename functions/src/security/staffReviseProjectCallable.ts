import { createHash } from 'node:crypto';
import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { completedProjectBarrels, decideProjectRevision } from './operational/projectRevision';

const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);
const eventId = (companyId: string, projectId: string, operationId: string) => createHash('sha256')
  .update(JSON.stringify([companyId, projectId, operationId])).digest('hex');

/** Server foundation only. The Dashboard edit control and WB Chat worker stay
 * gated until their recipient/ack contracts are implemented. */
export const staffReviseProject = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async (request) => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const companyId = trusted?.companyId;
    if (!validId(companyId)) throw new httpsV2.HttpsError('permission-denied', 'company_scope_required');
    const raw = (request.data || {}) as Record<string, unknown>;
    if (Object.keys(raw).some(key => !['projectId', 'operationId', 'expectedRevision', 'patch'].includes(key))
      || !validId(raw.projectId) || !validId(raw.operationId)
      || !Number.isSafeInteger(raw.expectedRevision)
      || !raw.patch || typeof raw.patch !== 'object' || Array.isArray(raw.patch)) {
      throw new httpsV2.HttpsError('invalid-argument', 'invalid_revision_request');
    }
    const patch = raw.patch as Record<string, unknown>;
    const patchHash = createHash('sha256').update(JSON.stringify(patch)).digest('hex');
    const fs = admin.firestore();
    const projectRef = fs.collection('projects').doc(raw.projectId);
    const eventRef = fs.collection('job_change_outbox').doc(eventId(companyId, raw.projectId, raw.operationId));
    return fs.runTransaction(async tx => {
      const prior = await tx.get(eventRef);
      if (prior.exists) {
        const saved = prior.data() || {};
        if (saved.companyId !== companyId || saved.projectId !== raw.projectId || saved.patchHash !== patchHash
          || saved.expectedRevision !== raw.expectedRevision) throw new httpsV2.HttpsError('already-exists', 'operation_id_reused');
        return { ok: true, result: 'already_applied', projectId: raw.projectId, revision: saved.revision,
          eventId: eventRef.id };
      }
      const projectSnap = await tx.get(projectRef);
      const project = projectSnap.exists ? projectSnap.data() as Record<string, unknown> : null;
      if (!project || project.companyId !== companyId) throw new httpsV2.HttpsError('not-found', 'project_not_found');
      // Read the actual final invoices, including every crew child, exactly once
      // by invoice identity. Fail closed if the bounded scan is insufficient.
      const invoices = await tx.get(fs.collection('invoices').where('projectId', '==', raw.projectId).limit(1001));
      if (invoices.size > 1000) throw new httpsV2.HttpsError('resource-exhausted', 'project_invoice_scan_limit');
      const rows = invoices.docs.map(doc => doc.data()).filter(row => row.companyId === companyId);
      const hauledBbl = completedProjectBarrels(rows);
      const decided = decideProjectRevision({ project, companyId, expectedRevision: Number(raw.expectedRevision), patch, hauledBbl });
      if (!decided.ok) throw new httpsV2.HttpsError('failed-precondition', decided.reason);
      if (!Object.keys(decided.changes).length) return { ok: true, result: 'unchanged', projectId: raw.projectId,
        revision: decided.revision, remainingBbl: decided.remainingBbl };
      // Recipients are captured at the accepted revision. Delivery remains a
      // separate idempotent worker; the event itself never means "chat sent".
      const dispatches = await tx.get(fs.collection('dispatches').where('projectId', '==', raw.projectId).limit(501));
      if (dispatches.size > 500) throw new httpsV2.HttpsError('resource-exhausted', 'project_dispatch_scan_limit');
      const recipients = [...new Set(dispatches.docs.map(doc => doc.data())
        .filter(row => row.companyId === companyId && !['cancelled', 'completed', 'declined', 'dismissed'].includes(String(row.status)))
        .map(row => row.driverId).filter((id): id is string => typeof id === 'string' && id.length > 0))];
      tx.update(projectRef, { ...patch, revision: decided.revision, updatedAt: FieldValue.serverTimestamp(), updatedBy: trusted.uid });
      tx.create(eventRef, { companyId, projectId: raw.projectId, operationId: raw.operationId,
        expectedRevision: raw.expectedRevision, revision: decided.revision, patchHash,
        changes: decided.changes, hauledBbl, remainingBbl: decided.remainingBbl,
        recipientDriverIds: recipients, deliveryStatus: 'pending', createdAt: FieldValue.serverTimestamp(),
        actorUid: trusted.uid });
      return { ok: true, result: 'revised', projectId: raw.projectId, revision: decided.revision,
        remainingBbl: decided.remainingBbl, eventId: eventRef.id };
    });
  },
);
