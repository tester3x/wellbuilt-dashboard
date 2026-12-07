import { createHash } from 'node:crypto';
import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';
import { isCanonicalDriverId } from './operational/staffWriteDispatch';

export function batchDocumentId(companyId: string, uid: string, actionId: string): string {
  return createHash('sha256').update(JSON.stringify([companyId, uid, actionId])).digest('hex');
}

/** The server records the exact wells in one intentional multi-well action.
 * A client-selected string alone never exempts unrelated jobs from conflict. */
export const staffIssueDispatchBatch = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const trusted = await requireTrustedCompanyCapability(request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    const raw = (request.data || {}) as Record<string, unknown>;
    const wells = raw.wellNames;
    if (Object.keys(raw).some(key => !['actionId', 'driverId', 'wellNames'].includes(key))
      || typeof raw.actionId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(raw.actionId)
      || !isCanonicalDriverId(raw.driverId)
      || !Array.isArray(wells) || wells.length < 2 || wells.length > 20
      || wells.some(well => typeof well !== 'string' || !well.trim() || well.length > 160)
      || new Set(wells).size !== wells.length) {
      throw new httpsV2.HttpsError('invalid-argument', 'invalid_batch_manifest');
    }
    const fs = admin.firestore();
    const batchId = batchDocumentId(trusted.companyId, trusted.uid, raw.actionId);
    const ref = fs.collection('staff_dispatch_batches').doc(batchId);
    return fs.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const existing = snap.data() || {};
        if (existing.companyId !== trusted.companyId || existing.actorUid !== trusted.uid
          || existing.driverId !== raw.driverId || JSON.stringify(existing.wellNames) !== JSON.stringify(wells)) {
          throw new httpsV2.HttpsError('already-exists', 'batch_action_reused');
        }
        return { ok: true, batchId, result: 'already_issued' };
      }
      tx.create(ref, { companyId: trusted.companyId, actorUid: trusted.uid, driverId: raw.driverId,
        actionId: raw.actionId, wellNames: wells, dispatchByWell: {},
        expiresAtMs: Date.now() + 24 * 60 * 60 * 1000, createdAt: FieldValue.serverTimestamp() });
      return { ok: true, batchId, result: 'issued' };
    });
  },
);
