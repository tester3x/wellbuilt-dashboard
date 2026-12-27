import * as admin from 'firebase-admin';
import * as https from 'firebase-functions/v2/https';
import { createHash } from 'crypto';
import { resolveSubject } from '../security/operational/shiftAuthorityCallables';
import { decideResolve, shiftAuthorityPath, type ShiftAuthorityRecord } from '../security/operational/shiftAuthority';
import { parseAuthPrincipal, requireAudience } from './jsaReceiptCore';
import { matchesOffShiftPeriod, type JsaWorkPeriod } from './jsaWorkPeriod';
import { canonicalJsaMode, parseJobCloseEndIntent, sameCloseIntent } from './jsaOffShiftEndCore';

export const jsaOffShiftPeriod = https.onCall(async request => {
  const principal = parseAuthPrincipal({ uid: request.auth?.uid, claims: request.auth?.token });
  if (!principal.ok || !['wbt', 'jsa'].some(app => requireAudience(principal.value, app).ok)) {
    throw new https.HttpsError('permission-denied', 'Driver session required.');
  }
  const owner = await resolveSubject(request);
  if (owner.companyId !== principal.value.companyId || owner.driverId !== principal.value.driverId) {
    throw new https.HttpsError('permission-denied', 'Driver session changed.');
  }
  const { operation, periodId } = request.data || {};
  const closeIntent = operation === 'end_for_job' ? parseJobCloseEndIntent(request.data?.intent) : null;
  if (operation !== 'read' && operation !== 'end_for_job' &&
      (operation !== 'end' || typeof periodId !== 'string' || !/^[a-f0-9]{48}$/.test(periodId))) {
    throw new https.HttpsError('invalid-argument', 'Invalid JSA period request.');
  }
  if (operation === 'end_for_job' && (!closeIntent || closeIntent.companyId !== owner.companyId || closeIntent.driverId !== owner.driverId)) {
    throw new https.HttpsError('invalid-argument', 'Invalid job-bound JSA end request.');
  }
  const db = admin.firestore();
  const key = createHash('sha256').update(JSON.stringify([owner.companyId, owner.driverId])).digest('hex');
  const active = db.doc('jsa_active_work_periods/' + key);
  if (closeIntent) {
    const receiptId = createHash('sha256').update(JSON.stringify([owner.companyId, owner.driverId, closeIntent.intentId])).digest('hex');
    const receiptRef = db.doc('jsa_off_shift_end_receipts/' + receiptId);
    const invoiceRef = db.doc('invoices/' + closeIntent.invoiceId);
    const dispatchRef = closeIntent.dispatchId ? db.doc('dispatches/' + closeIntent.dispatchId) : null;
    const periodRef = db.doc('jsa_work_periods/' + closeIntent.jsa.periodId);
    return db.runTransaction(async tx => {
      const [receiptSnap, invoiceSnap, dispatchSnap, periodSnap, activeSnap, companySnap, shiftSnap] = await Promise.all([
        tx.get(receiptRef), tx.get(invoiceRef), dispatchRef ? tx.get(dispatchRef) : Promise.resolve(null), tx.get(periodRef), tx.get(active),
        tx.get(db.doc('companies/' + owner.companyId)), tx.get(db.doc(shiftAuthorityPath(owner.driverId))),
      ]);
      const receipt = receiptSnap.data();
      if (receiptSnap.exists) {
        if (receipt?.companyId !== owner.companyId || receipt.driverId !== owner.driverId
            || receipt.invoiceId !== closeIntent.invoiceId || receipt.dispatchId !== closeIntent.dispatchId
            || receipt.periodId !== closeIntent.jsa.periodId || receipt.intentId !== closeIntent.intentId
            || !sameCloseIntent(receipt.intent, closeIntent)) {
          throw new https.HttpsError('failed-precondition', 'JSA end receipt identity conflict.');
        }
        return { periodId: receipt.periodId, ended: true, intentId: closeIntent.intentId, alreadyEnded: true };
      }
      const invoice = invoiceSnap.data() || {};
      const dispatch = dispatchSnap?.data() || {};
      const current = activeSnap.data() as JsaWorkPeriod | undefined;
      const workPeriod = periodSnap.data() as JsaWorkPeriod | undefined;
      const shift = decideResolve((shiftSnap.data() || null) as ShiftAuthorityRecord | null, owner);
      const serverMode = canonicalJsaMode(companySnap.data()?.jsaMode);
      const ticketIds = Array.isArray(invoice.ticketSummaries)
        ? invoice.ticketSummaries.map((row: { docId?: string }) => row?.docId).sort() : [];
      if (!invoiceSnap.exists || (invoice.status !== 'closed' && invoice.status !== 'open')) {
        throw new https.HttpsError('unavailable', 'Closed invoice evidence has not arrived.');
      }
      if (invoice.status === 'open') {
        throw new https.HttpsError('unavailable', 'Closed invoice evidence has not arrived.');
      }
      if (invoice.companyId !== owner.companyId
          || invoice.driverId !== owner.driverId || (invoice.dispatchId || null) !== closeIntent.dispatchId
          || !sameCloseIntent(invoice.closeEvidenceIntent, closeIntent)
          || JSON.stringify(ticketIds) !== JSON.stringify([...closeIntent.ticketIds].sort())
          || (closeIntent.dispatchId !== null && (!dispatchSnap?.exists || dispatch.companyId !== owner.companyId || dispatch.driverId !== owner.driverId))
          || !workPeriod || workPeriod.id !== closeIntent.jsa.periodId || workPeriod.shiftId !== null
          || workPeriod.companyId !== owner.companyId || workPeriod.driverId !== owner.driverId) {
        throw new https.HttpsError('failed-precondition', 'Job, JSA policy or period changed. Review the close.');
      }
      // A later shift may have finalized the exact historical period before
      // offline delivery. Acknowledge its state, never attribute a new close.
      const historical = workPeriod.state === 'finalized' &&
        !!workPeriod.finalizationReason && Number.isFinite(workPeriod.finalizedAtMs) &&
        workPeriod.finalizedAtMs! >= workPeriod.createdAtMs &&
        (current?.id !== workPeriod.id || current.state === 'finalized');
      if (!historical && (!serverMode || serverMode !== closeIntent.jsa.mode ||
          shift.state !== 'none' || !current || current.id !== workPeriod.id ||
          current.state !== 'open' || current.shiftId !== null ||
          current.companyId !== owner.companyId || current.driverId !== owner.driverId ||
          workPeriod.state !== 'open')) {
        throw new https.HttpsError('failed-precondition', 'Job, JSA policy or period changed. Review the close.');
      }
      const [reads, acknowledgments, coverage] = await Promise.all([
        tx.get(db.collection('jsa_governed_requests').where('companyId', '==', owner.companyId)
          .where('driverId', '==', owner.driverId).where('binding.jsaPeriodId', '==', workPeriod.id)
          .where('state', '==', 'completed').limit(100)),
        tx.get(db.collection('jsa_job_acknowledgments').where('companyId', '==', owner.companyId)
          .where('driverId', '==', owner.driverId).where('jobRef', '==', closeIntent.invoiceId).limit(100)),
        tx.get(db.collection('jsa_job_read_coverage').where('companyId', '==', owner.companyId)
          .where('driverId', '==', owner.driverId).where('jobRef', '==', closeIntent.invoiceId).limit(100)),
      ]);
      const completed = reads.docs.map(row => row.data());
      const jobRead = completed.some(row => row.jobRef === closeIntent.invoiceId);
      const jobAck = acknowledgments.docs.some(row => row.data().requirementKey === `jsa:${workPeriod.id}`);
      const jobCoverage = coverage.docs.some(row => row.data().requirementKey === `jsa:${workPeriod.id}` && row.data().method === 'scope_read');
      if (!completed.length || (!jobRead && !jobAck && !jobCoverage)) {
        throw new https.HttpsError('unavailable', 'Exact job JSA coverage has not arrived.');
      }
      if (historical) {
        return { periodId: workPeriod.id, ended: true, intentId: closeIntent.intentId, alreadyEnded: true };
      }
      if (!current) throw new https.HttpsError('failed-precondition', 'Missing current JSA.');
      const finalized = { ...current, state: 'finalized' as const, finalizedAtMs: Date.now(),
        finalizationReason: 'driver_ended_off_shift', closeIntentId: closeIntent.intentId };
      tx.set(active, finalized);
      tx.set(periodRef, finalized);
      tx.create(receiptRef, { companyId: owner.companyId, driverId: owner.driverId,
        invoiceId: closeIntent.invoiceId, dispatchId: closeIntent.dispatchId,
        periodId: current.id, intentId: closeIntent.intentId, intent: closeIntent,
        finalizedAtMs: finalized.finalizedAtMs });
      return { periodId: current.id, ended: true, intentId: closeIntent.intentId, alreadyEnded: false };
    });
  }
  return db.runTransaction(async tx => {
    const authority = await tx.get(db.doc(shiftAuthorityPath(owner.driverId)));
    const authorityRecord = (authority.data() || null) as ShiftAuthorityRecord | null;
    const shift = decideResolve(authorityRecord, owner);
    const period = (await tx.get(active)).data() as JsaWorkPeriod | undefined;
    const historyRef = operation === 'end' ? db.doc('jsa_work_periods/' + periodId) : null;
    const ownedHistory = (entry: JsaWorkPeriod | undefined) => !!entry &&
      entry.id === periodId && entry.companyId === owner.companyId && entry.driverId === owner.driverId;
    if (historyRef) {
      const previous = (await tx.get(historyRef)).data() as JsaWorkPeriod | undefined;
      if (previous && ownedHistory(previous) && previous.state === 'finalized' &&
          previous.finalizationReason === 'driver_ended_off_shift') return { periodId, ended: true };
      if (!previous || !ownedHistory(previous) || previous.state !== 'open' ||
          previous.shiftId !== period?.shiftId) {
        throw new https.HttpsError('failed-precondition', 'Off-shift JSA changed. Reopen the current JSA.');
      }
    }
    if (shift.state !== 'none' || !period || !matchesOffShiftPeriod(period, authorityRecord?.lastClosedPeriodId)
        || (operation === 'read' && period.shiftId !== null)
        || period.companyId !== owner.companyId || period.driverId !== owner.driverId) {
      if (operation === 'read') return { periodId: null };
      throw new https.HttpsError('failed-precondition', 'No open off-shift JSA.');
    }
    const completed = await tx.get(db.collection('jsa_governed_requests')
      .where('companyId', '==', owner.companyId)
      .where('driverId', '==', owner.driverId)
      .where('binding.jsaPeriodId', '==', period.id)
      .where('state', '==', 'completed').limit(1));
    if (completed.empty || (operation === 'end' && period.id !== periodId)) {
      if (operation === 'read') return { periodId: null };
      throw new https.HttpsError('failed-precondition', 'Off-shift JSA changed. Reopen the summary.');
    }
    if (operation === 'read') return { periodId: period.id };
    const finalized = { ...period, state: 'finalized', finalizedAtMs: Date.now(), finalizationReason: 'driver_ended_off_shift' };
    tx.set(active, finalized);
    tx.set(historyRef!, finalized);
    return { periodId: period.id, ended: true };
  });
});
