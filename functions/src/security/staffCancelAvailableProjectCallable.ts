import * as admin from 'firebase-admin';
import * as httpsV2 from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { staffWriteDispatchAccessFromTrusted } from './operational/staffWriteDispatch';
import { decideCancelAvailableProject } from './operational/cancelAvailableProject';

/** Cancels only a saved project that has never had a dispatch. Both staff and
 * driver dispatch births write the same project document, serializing a race. */
export const staffCancelAvailableProject = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const access = staffWriteDispatchAccessFromTrusted(trusted);
    if (!access.ok) throw new httpsV2.HttpsError('permission-denied', access.reason);
    const raw = (request.data || {}) as Record<string, unknown>;
    if (Object.keys(raw).some(key => !['projectId', 'expectedRevision', 'reason'].includes(key))
      || typeof raw.projectId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.projectId)
      || !Number.isSafeInteger(raw.expectedRevision) || Number(raw.expectedRevision) < 0
      || (raw.reason !== undefined && (typeof raw.reason !== 'string' || raw.reason.trim().length > 500))) {
      throw new httpsV2.HttpsError('invalid-argument', 'invalid_project_cancel');
    }
    const fs = admin.firestore();
    const projectRef = fs.collection('projects').doc(raw.projectId);
    return fs.runTransaction(async tx => {
      const projectSnap = await tx.get(projectRef);
      const history = await tx.get(fs.collection('dispatches').where('projectId', '==', raw.projectId).limit(1));
      const decision = decideCancelAvailableProject(
        projectSnap.exists ? projectSnap.data() as Record<string, unknown> : null,
        access.companyId, Number(raw.expectedRevision), !history.empty,
      );
      if (!decision.ok) throw new httpsV2.HttpsError('failed-precondition', decision.reason);
      tx.update(projectRef, {
        status: 'cancelled', revision: decision.revision,
        assignmentGateRevision: FieldValue.increment(1),
        cancelledAt: FieldValue.serverTimestamp(), cancelledBy: access.uid,
        cancelReason: typeof raw.reason === 'string' ? raw.reason.trim() : '',
      });
      return { ok: true, projectId: raw.projectId, revision: decision.revision, status: 'cancelled' };
    });
  },
);
