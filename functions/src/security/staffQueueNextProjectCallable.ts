import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { commitmentDocumentId, planNextCommitment, parseQueuedProjectDraft, type NextCommitment } from './operational/driverCommitment';
import { isCanonicalDriverId } from './operational/staffWriteDispatch';
import { loadVerifiedRevision } from './operational/dispatchPinRuntime';
import { stampDispatchBinding, resolveCanonicalJobType } from './operational/dispatchPacketPin';

/** Captures a complete selected load. Promotion is still gated until a verified
 * ticket-close boundary can issue a governed dispatch and chat event. */
export const staffQueueNextProject = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const raw = (request.data || {}) as Record<string, unknown>;
    if (Object.keys(raw).some(key => !['driverId', 'projectId', 'requestId', 'expectedRevision', 'draft'].includes(key))
      || !isCanonicalDriverId(raw.driverId)
      || typeof raw.projectId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.projectId)
      || typeof raw.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.requestId)
      || !Number.isSafeInteger(raw.expectedRevision)) throw new httpsV2.HttpsError('invalid-argument', 'invalid_next_request');
    const selected = parseQueuedProjectDraft(raw.draft);
    if (!selected) throw new httpsV2.HttpsError('invalid-argument', 'complete_next_load_required');
    const driverId = raw.driverId as string;
    const projectId = raw.projectId as string;
    const requestId = raw.requestId as string;
    const profile = await admin.database().ref(`drivers/profiles/${driverId}`).once('value');
    if (!profile.exists() || profile.val()?.companyId !== trusted.companyId || profile.val()?.active === false) {
      throw new httpsV2.HttpsError('failed-precondition', 'driver_not_active_in_company');
    }
    const fs = admin.firestore();
    const verified = await loadVerifiedRevision(trusted.companyId, selected.packetRef);
    if (!verified.ok) throw new httpsV2.HttpsError('failed-precondition', 'queued_packet_revision_unavailable');
    const company = await fs.collection('companies').doc(trusted.companyId).get();
    const customTypes = company.exists && Array.isArray(company.data()?.customJobTypes)
      ? company.data()?.customJobTypes as unknown[] : undefined;
    const jobType = resolveCanonicalJobType(selected.jobTypeId, verified.envelope.jobTypes, customTypes);
    if (!jobType.ok) throw new httpsV2.HttpsError('failed-precondition', 'queued_job_type_unavailable');
    const draft = { pickup: selected.pickup, dropoff: selected.dropoff, bbls: selected.bbls,
      loadCount: selected.loadCount, projectRevision: selected.projectRevision, jobTypeId: jobType.jobTypeId,
      packet: stampDispatchBinding(verified.envelope) };
    const guardRef = fs.collection('driver_commitments').doc(commitmentDocumentId(trusted.companyId, driverId));
    return fs.runTransaction(async tx => {
      const project = await tx.get(fs.collection('projects').doc(projectId));
      if (!project.exists || project.data()?.companyId !== trusted.companyId || project.data()?.status !== 'active') {
        throw new httpsV2.HttpsError('not-found', 'active_project_not_found');
      }
      const projectRevision = Number.isSafeInteger(project.data()?.revision) ? Number(project.data()?.revision) : 0;
      if (projectRevision !== draft.projectRevision) throw new httpsV2.HttpsError('failed-precondition', 'stale_project_revision');
      if ((project.data()?.jobType === 'pw') !== (draft.jobTypeId === 'pw'))
        throw new httpsV2.HttpsError('failed-precondition', 'queued_job_type_mismatch');
      const guard = await tx.get(guardRef);
      const current = await tx.get(fs.collection('dispatches').where('driverId', '==', driverId));
      const prior = guard.exists ? guard.data() || {} : {};
      if (guard.exists && (prior.companyId !== trusted.companyId || prior.driverId !== driverId)) {
        throw new httpsV2.HttpsError('failed-precondition', 'commitment_scope_mismatch');
      }
      const next = Array.isArray(prior.next) ? prior.next as NextCommitment[] : [];
      const decided = planNextCommitment({ currentJobs: current.docs.map(doc => ({ id: doc.id, ...doc.data() })),
        existingNext: next, companyId: trusted.companyId, driverId,
        requestId, jobId: projectId, draft, queuedByUid: trusted.uid,
        revision: Number.isSafeInteger(prior.queueRevision) ? prior.queueRevision : 0,
        expectedRevision: Number(raw.expectedRevision) });
      if (!decided.ok) throw new httpsV2.HttpsError('failed-precondition', decided.reason);
      if (decided.result === 'queued') tx.set(guardRef, { companyId: trusted.companyId, driverId,
        next: decided.next, queueRevision: decided.revision,
        // Older active dispatches may predate the shared guard. Pin the exact
        // predecessor when the first queued load is accepted in this transaction.
        ...(next.length === 0 ? { lastDispatchId: decided.next[0].afterDispatchId } : {}),
        updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { ok: true, result: decided.result, driverId,
        commitmentId: requestId, ordinal: decided.next.find(row => row.commitmentId === requestId)?.ordinal,
        revision: decided.revision };
    });
  },
);
