import * as https from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireTrustedCompanyCapability } from './trustedStaffAuthority';
import { authorizeAdminCall } from '../admin/authority';

export function parseEndMode(value: unknown) {
  return value === 'prompt' || value === 'independent' || value === 'linked' ? value : null;
}

export const staffSetEtcEndMode = https.onCall(async request => {
  if (!request.auth?.uid) throw new https.HttpsError('unauthenticated', 'Sign in required.');
  const companyId = request.data?.companyId;
  const mode = parseEndMode(request.data?.mode);
  if (typeof companyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(companyId) || !mode ||
      Object.keys(request.data).some(k => k !== 'companyId' && k !== 'mode')) {
    throw new https.HttpsError('invalid-argument','Invalid company or ETC setting.');
  }
  if (request.auth.token.wellbuiltAdmin === true) {
    const actor = await admin.firestore().collection('platform_admins').doc(request.auth.uid).get();
    const decision = authorizeAdminCall({ uid: request.auth.uid,
      token: request.auth.token as Record<string, unknown> }, actor.data());
    if (!decision.ok) throw new https.HttpsError('permission-denied', decision.reason);
  } else {
    const staff = await requireTrustedCompanyCapability(request.auth.uid, 'manageCompany');
    if (staff.companyId !== companyId) throw new https.HttpsError('permission-denied', 'Company mismatch.');
  }
  await admin.firestore().collection('companies').doc(companyId).update({ etcEndMode: mode });
  return { ok: true, mode };
});
