import * as https from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireTrustedCompanyCapability } from './trustedStaffAuthority';
import { parseTicketCorrectionPolicy } from './ticketCorrectionPolicy';

export const staffSetTicketCorrectionPolicy = https.onCall(async request => {
  if (!request.auth?.uid) throw new https.HttpsError('unauthenticated', 'Sign in required.');
  const companyId = request.data?.companyId;
  const policy = parseTicketCorrectionPolicy(request.data?.policy);
  if (typeof companyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(companyId) || !policy) {
    throw new https.HttpsError('invalid-argument', 'Invalid correction policy.');
  }
  const staff = await requireTrustedCompanyCapability(request.auth.uid, 'manageCompany');
  if (staff.companyId !== companyId) throw new https.HttpsError('permission-denied', 'Company mismatch.');
  const ref = admin.firestore().collection('companies').doc(companyId);
  const company = await ref.get();
  if (!company.exists) throw new https.HttpsError('not-found', 'Company not found.');
  await ref.update({ ticketCorrectionPolicy: policy });
  return { ok: true, policy };
});
