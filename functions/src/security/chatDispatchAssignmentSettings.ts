import * as https from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { decideTrustedCompanyCapability, requireTrustedCompanyCapability } from './trustedStaffAuthority';
import { protectedChatAssignmentMode } from './operational/chatDispatchAssignment';

/** Separate protected collection, never a general company settings client write.
 * The transaction rechecks authority at the moment a mode change commits. */
export const chatDispatchAssignmentSettings = https.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const data = request.data;
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).some(key => !['op', 'mode', 'companyId'].includes(key)) ||
        typeof data.companyId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.companyId) ||
        (data.op !== 'get' && data.op !== 'set') ||
        (data.op === 'get' && data.mode !== undefined) ||
        (data.op === 'set' && data.mode !== 'manual' && data.mode !== 'auto')) {
      throw new https.HttpsError('invalid-argument', 'Invalid assignment settings request');
    }
    const capability = data.op === 'set' ? 'manageCompany' : 'viewDispatch';
    const staff = await requireTrustedCompanyCapability(request.auth?.uid, capability);
    if (data.companyId !== staff.companyId) throw new https.HttpsError('permission-denied', 'Assignment mode company mismatch');
    const db = admin.firestore();
    const ref = db.collection('chat_dispatch_assignment_settings').doc(staff.companyId);
    if (data.op === 'get') {
      const snapshot = await ref.get();
      return { companyId: staff.companyId, mode: protectedChatAssignmentMode(staff.companyId, snapshot.data()) };
    }
    return db.runTransaction(async tx => {
      const [current, authority] = await Promise.all([
        tx.get(ref), tx.get(db.collection('trusted_staff_authority').doc(staff.uid)),
      ]);
      const permitted = decideTrustedCompanyCapability(staff.uid, authority.data(), 'manageCompany');
      if (!permitted.ok || permitted.companyId !== staff.companyId) {
        throw new https.HttpsError('permission-denied', 'Company settings authority changed');
      }
      const mode = data.mode as 'manual' | 'auto';
      const previous = protectedChatAssignmentMode(staff.companyId, current.data());
      if (previous !== mode) {
        tx.set(ref, { schemaVersion: 1, companyId: staff.companyId, mode,
          enabledBy: staff.uid, updatedAt: FieldValue.serverTimestamp() });
        tx.create(ref.collection('audit').doc(), {
          from: previous, to: mode, changedBy: staff.uid, changedAt: FieldValue.serverTimestamp(),
        });
      }
      return { companyId: staff.companyId, mode };
    });
  },
);
