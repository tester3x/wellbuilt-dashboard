import { createHash } from 'node:crypto';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import * as https from 'firebase-functions/v2/https';
import { requireTrustedCompanyCapability, TRUSTED_CAPABILITY_MANAGE_DRIVERS } from './trustedStaffAuthority';

const normalize = (value: unknown) => typeof value === 'string'
  ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
const validWellKey = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 160 &&
  !/[\[\].#$\/\u0000-\u001f\u007f]/.test(value);

export const staffAvailableWork = https.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    const { action, companyId: requestedCompany, requestId, wellKey, reason = '' } = request.data || {};
    if (!['listPausedWells', 'pauseWell', 'resumeWell', 'cancelChatRequest'].includes(action) ||
      typeof reason !== 'string' || reason.length > 500) {
      throw new https.HttpsError('invalid-argument', 'Invalid Available Work action');
    }
    const { companyId, uid } = await requireTrustedCompanyCapability(request.auth?.uid,
      action === 'listPausedWells' ? 'viewDispatch' : TRUSTED_CAPABILITY_MANAGE_DRIVERS);
    if (requestedCompany !== companyId) throw new https.HttpsError('permission-denied', 'Dispatch outside your company');

    const db = admin.firestore();
    const pausedWells = db.collection('dispatch_paused_well_suggestions');
    if (action === 'listPausedWells') {
      const matches = await pausedWells.where('companyId', '==', companyId).where('paused', '==', true).get();
      return { companyId, wells: matches.docs.map(doc => doc.get('wellKey')) };
    }

    if (action === 'pauseWell' || action === 'resumeWell') {
      if (!validWellKey(wellKey)) throw new https.HttpsError('invalid-argument', 'Invalid well identity');
      const id = createHash('sha256').update(JSON.stringify([companyId, wellKey])).digest('hex');
      const ref = pausedWells.doc(id);
      const paused = action === 'pauseWell';
      await db.runTransaction(async tx => {
        const existing = await tx.get(ref);
        if ((existing.get('paused') ?? false) === paused) return;
        tx.set(ref, { companyId, wellKey, paused, updatedBy: uid, updatedAt: FieldValue.serverTimestamp() });
      });
      return { companyId, ok: true, paused };
    }

    if (typeof requestId !== 'string' || !/^chat_[a-f0-9]{64}$/.test(requestId)) {
      throw new https.HttpsError('invalid-argument', 'Invalid chat request');
    }
    let aliases: string[] = [];
    if (wellKey !== undefined) {
      if (!validWellKey(wellKey)) throw new https.HttpsError('invalid-argument', 'Invalid well identity');
      const config = (await admin.database().ref('well_config').child(wellKey).once('value')).val();
      if (config && (config.companyId === companyId || (!config.companyId && companyId === 'liquid-gold'))) {
        aliases = [wellKey, config.ndicName].map(normalize).filter(Boolean);
      }
    }

    const requests = db.collection('chat_dispatch_requests');
    const anchor = requests.doc(requestId);
    return db.runTransaction(async tx => {
      const row = (await tx.get(anchor)).data();
      if (!row || row.companyId !== companyId) throw new https.HttpsError('not-found', 'Request unavailable');
      if (row.status === 'cancelled') return { companyId, ok: true, cancelledIds: [requestId] };
      if (row.status !== 'needs_resolution' || typeof row.requestedByDriverId !== 'string' || !row.requestedByDriverId) {
        throw new https.HttpsError('failed-precondition', 'This request has already been handled. Refresh the board.');
      }
      const requestedWell = normalize(row.requestedWell);
      const matchingWells = aliases.includes(requestedWell) ? aliases : [requestedWell];
      const pending = await tx.get(requests.where('companyId', '==', companyId)
        .where('requestedByDriverId', '==', row.requestedByDriverId).where('status', '==', 'needs_resolution'));
      const matching = pending.docs.filter(doc => {
        const item = doc.data();
        return doc.id === requestId || !!requestedWell && matchingWells.includes(normalize(item.requestedWell)) &&
          (item.requestedType ?? null) === (row.requestedType ?? null) && item.requestAction === row.requestAction;
      });
      for (const doc of matching) {
        tx.update(doc.ref, { status: 'cancelled', cancelReason: reason.trim(), cancelledBy: uid, cancelledAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      }
      return { companyId, ok: true, cancelledIds: matching.map(doc => doc.id) };
    });
  },
);
