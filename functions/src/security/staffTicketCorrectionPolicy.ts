import * as https from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireTrustedCompanyCapability } from './trustedStaffAuthority';
import { authorizeAdminCall } from '../admin/authority';
import { parseTicketCorrectionPolicy } from './ticketCorrectionPolicy';

export const staffSetTicketCorrectionPolicy = https.onCall(async request => {
  if (!request.auth?.uid) throw new https.HttpsError('unauthenticated', 'Sign in required.');
  const companyId = request.data?.companyId;
  const policy = parseTicketCorrectionPolicy(request.data?.policy);
  if (typeof companyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(companyId) || !policy) {
    throw new https.HttpsError('invalid-argument', 'Invalid correction policy.');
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
  const ref = admin.firestore().collection('companies').doc(companyId);
  await admin.firestore().runTransaction(async tx => {
    const company = await tx.get(ref);
    if (!company.exists) throw new https.HttpsError('not-found', 'Company not found.');
    tx.update(ref, { ticketCorrectionPolicy: policy,
      ...(!company.data()?.ticketCorrectionPolicySetAt
        ? { ticketCorrectionPolicySetAt: admin.firestore.FieldValue.serverTimestamp() } : {}) });
  });
  return { ok: true, policy };
});
