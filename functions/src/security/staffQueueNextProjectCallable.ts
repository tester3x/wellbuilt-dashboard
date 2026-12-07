import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { commitmentDocumentId, planNextCommitment, type NextCommitment } from './operational/driverCommitment';
import { isCanonicalDriverId } from './operational/staffWriteDispatch';

/** Durable planning authority. No WB-T listener consumes this yet; the UI's
 * Queue next control remains gated until that contract is implemented. */
export const staffQueueNextProject = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const raw = (request.data || {}) as Record<string, unknown>;
    if (Object.keys(raw).some(key => !['driverId', 'projectId', 'requestId', 'expectedRevision'].includes(key))
      || !isCanonicalDriverId(raw.driverId)
      || typeof raw.projectId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.projectId)
      || typeof raw.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.requestId)
      || !Number.isSafeInteger(raw.expectedRevision)) throw new httpsV2.HttpsError('invalid-argument', 'invalid_next_request');
    const driverId = raw.driverId as string;
    const projectId = raw.projectId as string;
    const requestId = raw.requestId as string;
    const profile = await admin.database().ref(`drivers/profiles/${driverId}`).once('value');
    if (!profile.exists() || profile.val()?.companyId !== trusted.companyId || profile.val()?.active === false) {
      throw new httpsV2.HttpsError('failed-precondition', 'driver_not_active_in_company');
    }
    const fs = admin.firestore();
    const guardRef = fs.collection('driver_commitments').doc(commitmentDocumentId(trusted.companyId, driverId));
    return fs.runTransaction(async tx => {
      const project = await tx.get(fs.collection('projects').doc(projectId));
      if (!project.exists || project.data()?.companyId !== trusted.companyId || project.data()?.status !== 'active') {
        throw new httpsV2.HttpsError('not-found', 'active_project_not_found');
      }
      const guard = await tx.get(guardRef);
      const current = await tx.get(fs.collection('dispatches').where('driverId', '==', driverId));
      const prior = guard.exists ? guard.data() || {} : {};
      if (guard.exists && (prior.companyId !== trusted.companyId || prior.driverId !== driverId)) {
        throw new httpsV2.HttpsError('failed-precondition', 'commitment_scope_mismatch');
      }
      const next = Array.isArray(prior.next) ? prior.next as NextCommitment[] : [];
      const decided = planNextCommitment({ currentJobs: current.docs.map(doc => ({ id: doc.id, ...doc.data() })),
        existingNext: next, companyId: trusted.companyId, driverId,
        requestId, jobId: projectId,
        revision: Number.isSafeInteger(prior.queueRevision) ? prior.queueRevision : 0,
        expectedRevision: Number(raw.expectedRevision) });
      if (!decided.ok) throw new httpsV2.HttpsError('failed-precondition', decided.reason);
      if (decided.result === 'queued') tx.set(guardRef, { companyId: trusted.companyId, driverId,
        next: decided.next, queueRevision: decided.revision, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return { ok: true, result: decided.result, driverId,
        commitmentId: requestId, ordinal: decided.next.find(row => row.commitmentId === requestId)?.ordinal,
        revision: decided.revision };
    });
  },
);
