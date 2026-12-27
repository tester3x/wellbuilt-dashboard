import { protectCorrectionPhotoAssociations } from './correctionPhotoHandling';
/**
 * Secure invoice/ticket/dispatch mutations for field apps.
 * Prefer these over open Firestore client writes after enforcement.
 * Does not change vc33 close semantics — validates ownership + state machine.
 */
import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireSecureDriver, assertSameCompany } from '../requireDriverAuth';
import { writeSecurityAudit } from '../audit';
import { evaluateExistingDispatchDriverUpdate } from './dispatchPacketPin';
import { evaluateSplitLoadBudget } from './splitLoadBudget';
import { statusAfterClosedLoad } from './dispatchRemoval';
import { decideResolve, shiftAuthorityPath, type ShiftAuthorityRecord } from './shiftAuthority';
import { DEFAULT_TICKET_CORRECTION_POLICY, parseTicketCorrectionPolicy } from '../ticketCorrectionPolicy';
import { promoteDriverInvoiceStart } from './invoiceStartPromotion';

const MAX_JSON = 400_000;

const TERMINAL_STATUSES = new Set([
  'closed',
  'complete',
  'completed',
  'cancelled',
  'canceled',
  'void',
]);

function stripPrivilege(obj: Record<string, unknown>) {
  delete obj.isAdmin;
  delete obj.roles;
  delete obj.role;
  delete obj.manageDrivers;
}

export const upsertDriverInvoice = httpsV2.onCall(
  { timeoutSeconds: 60, memory: '512MiB', enforceAppCheck: false },
  async (request) => {
    const data = (request.data || {}) as {
      intent?: string;
      invoiceId?: string;
      invoice?: Record<string, unknown>;
      merge?: boolean;
      driverHash?: string;
      idempotencyKey?: string;
    };
    if (data.intent === 'start') {
      const driver = await requireSecureDriver(request, { allowLegacyHash: false });
      return promoteDriverInvoiceStart({ request, driver, firestore: admin.firestore(),
        HttpsError: httpsV2.HttpsError, serverTimestamp: () => FieldValue.serverTimestamp(), writeSecurityAudit });
    }
    if (!data.invoice || typeof data.invoice !== 'object') {
      throw new httpsV2.HttpsError('invalid-argument', 'invoice required');
    }
    if (JSON.stringify(data.invoice).length > MAX_JSON) {
      throw new httpsV2.HttpsError('invalid-argument', 'invoice too large');
    }

    const driver = await requireSecureDriver(request, {
      allowLegacyHash: true,
      legacyDriverHash: data.driverHash,
    });

    const inv = { ...data.invoice };
    stripPrivilege(inv);
    // A phone may carry the display copy, but only the server freezes authority.
    delete inv.ticketCorrectionPolicySnapshot;
    delete inv.locationKind;
    inv.driverId = driver.driverId;
    if (driver.companyId) {
      inv.companyId = driver.companyId;
      assertSameCompany(driver.companyId, inv.companyId as string);
    }
    // Keep legacy hash stamp for dual-run report joins
    if (data.driverHash) inv.driverHash = data.driverHash;
    inv.updatedAt = FieldValue.serverTimestamp();
    inv.authSource = driver.authSource;

    let invoiceId = (data.invoiceId || '').trim();
    if (!invoiceId && data.idempotencyKey) {
      invoiceId = `idem_${String(data.idempotencyKey).replace(/\//g, '_').slice(0, 80)}`;
    }

    const col = admin.firestore().collection('invoices');
    const ref = invoiceId ? col.doc(invoiceId) : col.doc();
    invoiceId = ref.id;
    await admin.firestore().runTransaction(async tx => {
      const ex = await tx.get(ref);
      const prev = ex.exists ? ex.data() || {} : {};
      const policyRef = admin.firestore().collection('ticket_correction_policies').doc(invoiceId);
      const [policySnap, companySnap, shiftSnap] = await Promise.all([
        tx.get(policyRef),
        driver.companyId ? tx.get(admin.firestore().collection('companies').doc(driver.companyId)) : Promise.resolve(null),
        tx.get(admin.firestore().doc(shiftAuthorityPath(driver.driverId))),
      ]);
      if (ex.exists) {
        const owner = prev.driverId ? prev.driverId === driver.driverId : prev.driverHash === driver.driverId || (!!data.driverHash && prev.driverHash === data.driverHash);
        if (!owner) {
          throw new httpsV2.HttpsError('permission-denied', 'Invoice owned by another driver');
        }
        if (driver.companyId && prev.companyId && prev.companyId !== driver.companyId) {
          throw new httpsV2.HttpsError('permission-denied', 'Cross-company invoice');
        }
        if (prev.lockedForTransfer || prev.activeTransferRequestId) {
          throw new httpsV2.HttpsError('failed-precondition', 'Load is locked while its transfer offer is pending');
        }
        // Transfer authority belongs to the dedicated server transaction.
        for (const field of ['lockedForTransfer', 'activeTransferRequestId', 'transferRevision', 'transferAcceptedAt', 'transferAcceptedBy']) delete inv[field];
        const prevStatus = String(prev.status || '').toLowerCase();
        const nextStatus = String(inv.status || prevStatus).toLowerCase();
        if (TERMINAL_STATUSES.has(prevStatus) && !TERMINAL_STATUSES.has(nextStatus)) {
          throw new httpsV2.HttpsError('failed-precondition', 'Cannot reopen terminal invoice');
        }
      }
      Object.assign(inv, protectCorrectionPhotoAssociations(prev, inv));
      const merged = data.merge === false ? { ...inv } : { ...prev, ...inv };
      let correctionPolicyToCreate: Record<string, unknown> | null = null;
      const prevStatus = String(prev.status || '').toLowerCase();
      const nextStatus = String(merged.status || '').toLowerCase();
      if (!policySnap.exists && !TERMINAL_STATUSES.has(prevStatus) &&
          ['closed', 'complete', 'completed'].includes(nextStatus)) {
        const rawPolicy = companySnap?.data()?.ticketCorrectionPolicy;
        const policy = rawPolicy === undefined ? DEFAULT_TICKET_CORRECTION_POLICY : parseTicketCorrectionPolicy(rawPolicy);
        if (!policy) throw new httpsV2.HttpsError('failed-precondition', 'Company correction policy needs review.');
        const resolved = decideResolve((shiftSnap.data() || null) as ShiftAuthorityRecord | null,
          { companyId: driver.companyId || '', driverId: driver.driverId });
        const snapshot = { ...policy, companyId: driver.companyId || '', driverId: driver.driverId,
          invoiceId, shiftPeriodId: policy.mode === 'end_of_shift' && resolved.state === 'open' ? resolved.periodId : null,
          closedAt: FieldValue.serverTimestamp() };
        correctionPolicyToCreate = snapshot;
        inv.ticketCorrectionPolicySnapshot = snapshot;
      } else if (prev.ticketCorrectionPolicySnapshot) {
        inv.ticketCorrectionPolicySnapshot = prev.ticketCorrectionPolicySnapshot;
      }
      const isClosed = ['closed', 'complete', 'completed'].includes(nextStatus);
      if ((isClosed || prev.locationKind === 'service_site') && merged.dispatchId) {
        const dispatch = await tx.get(admin.firestore().collection('dispatches').doc(String(merged.dispatchId)));
        const job = dispatch.data();
        if (job?.locationKind === 'service_site') {
          if (!driver.companyId || job.companyId !== driver.companyId || job.driverId !== driver.driverId) {
            throw new httpsV2.HttpsError('permission-denied', 'Service site belongs to another driver or company');
          }
          if (job.invoiceDocId !== invoiceId || (prev.dispatchId && prev.dispatchId !== merged.dispatchId)
              || typeof job.wellName !== 'string' || !job.wellName.trim()) {
            throw new httpsV2.HttpsError('failed-precondition', 'Service site invoice binding could not be verified');
          }
          inv.wellName = job.wellName;
          inv.locationKind = 'service_site';
        }
        if (isClosed && job?.splitGroupId) {
          if (job.companyId !== driver.companyId || job.driverId !== driver.driverId) {
            throw new httpsV2.HttpsError('permission-denied', 'Split belongs to another driver or company');
          }
          const group = String(job.splitGroupId);
          const family = await tx.get(admin.firestore().collection('dispatches').where('splitGroupId', '==', group));
          if (family.docs.some(row => row.data().companyId !== driver.companyId || row.data().driverId !== driver.driverId)) {
            throw new httpsV2.HttpsError('failed-precondition', 'split_family_identity_conflict');
          }
          const anchors = family.docs.filter(row => row.data().splitSequence === 1);
          if (anchors.length !== 1) throw new httpsV2.HttpsError('failed-precondition', 'split_anchor_missing');
          const ledgerRef = admin.firestore().collection('split_load_ledgers').doc(group);
          // Shared read/write serializes closes of different invoices too.
          await tx.get(ledgerRef);
          const records = await tx.get(col.where('dispatchSplitGroupId', '==', group));
          const budget = evaluateSplitLoadBudget(anchors[0].id, [
            ...records.docs.filter(row => row.id !== ref.id).map(row => ({ id: row.id, data: row.data() })),
            { id: ref.id, data: { ...merged, dispatchSplitSequence: job.splitSequence } },
          ]);
          if (!budget.ok) throw new httpsV2.HttpsError('failed-precondition', budget.reason);
          inv.dispatchSplitGroupId = group;
          inv.dispatchSplitSequence = job.splitSequence;
          tx.set(ledgerRef, { companyId: driver.companyId, driverId: driver.driverId,
            pickupDispatchId: anchors[0].id, pickupBbls: budget.pickup,
            usedBbls: budget.used, remainingBbls: budget.remaining, updatedAt: FieldValue.serverTimestamp() });
          for (const child of family.docs) {
            if (child.data().parentDispatchId === dispatch.id && child.data().status === 'pending' &&
                typeof child.data().splitParentUsedBbls === 'number') {
              tx.update(child.ref, { bbls: budget.remaining, splitParentUsedBbls: Number(merged.totalBBL),
                updatedAt: FieldValue.serverTimestamp() });
            }
          }
        }
      }
      if (prev.locationKind === 'service_site' && inv.locationKind !== 'service_site') {
        throw new httpsV2.HttpsError('failed-precondition', 'Service site invoice binding could not be verified');
      }
      if (!ex.exists) inv.createdAt = FieldValue.serverTimestamp();
      if (correctionPolicyToCreate) tx.create(policyRef, correctionPolicyToCreate);
      tx.set(ref, inv, { merge: ex.exists && data.merge !== false });
    });

    await writeSecurityAudit({
      action: 'upsertDriverInvoice',
      actorUid: driver.uid,
      driverId: driver.driverId,
      detail: { invoiceId },
    });
    return { ok: true, invoiceId };
  },
);

const DRIVER_DISPATCH_STATUS_TRANSITIONS: Record<string, readonly string[]> = {
  accepted: ['in_progress', 'paused', 'completed'],
  in_progress: ['paused', 'completed', 'pending'],
  paused: ['in_progress', 'completed'],
};

export const upsertDriverDispatch = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async (request) => {
    const data = (request.data || {}) as {
      dispatchId?: string;
      dispatch: Record<string, unknown>;
      driverHash?: string;
    };
    if (!data.dispatch || typeof data.dispatch !== 'object' || Array.isArray(data.dispatch)) {
      throw new httpsV2.HttpsError('invalid-argument', 'dispatch required');
    }
    const driver = await requireSecureDriver(request, {
      allowLegacyHash: false,
    });
    if (!driver.companyId) {
      throw new httpsV2.HttpsError('failed-precondition', 'unscoped_driver');
    }
    const dispatchId = (data.dispatchId || '').trim();
    if (!dispatchId) {
      throw new httpsV2.HttpsError('invalid-argument', 'dispatchId required');
    }
    const firestore = admin.firestore();
    const ref = firestore.collection('dispatches').doc(dispatchId);
    const outcome = await firestore.runTransaction(async tx => {
    const ex = await tx.get(ref);
    const prev = ex.exists ? (ex.data() || {}) : null;
    const prevStatus = String((prev || {}).status || '').toLowerCase();
    if (prevStatus === 'completed' && typeof data.dispatch.invoiceDocId === 'string' && !!data.dispatch.invoiceDocId
      && prev?.removalConsumedInvoiceDocId === data.dispatch.invoiceDocId
      && data.dispatch.status === 'pending' && prev?.companyId === driver.companyId
      && prev?.driverId === driver.driverId) {
      return { result: 'already_consumed' as const };
    }
    const decided = evaluateExistingDispatchDriverUpdate({
      existing: prev,
      caller: { driverId: driver.driverId, companyId: driver.companyId as string },
      patch: data.dispatch,
    });
    if (!decided.ok) {
      const msg = decided.field ? `${decided.reason}:${decided.field}` : decided.reason;
      if (decided.reason === 'cannot_create') throw new httpsV2.HttpsError('not-found', msg);
      if (decided.reason === 'wrong_company' || decided.reason === 'other_driver') {
        throw new httpsV2.HttpsError('permission-denied', msg);
      }
      throw new httpsV2.HttpsError('failed-precondition', msg);
    }
    if (TERMINAL_STATUSES.has(prevStatus)) {
      throw new httpsV2.HttpsError('failed-precondition', 'Cannot reopen terminal dispatch');
    }
    if (data.dispatch.status === 'pending'
      || (data.dispatch.status === 'completed' && prev?.removalState === 'after_current_load')) {
      const invoiceDocId = String(data.dispatch.invoiceDocId || '').trim();
      if (!invoiceDocId) throw new httpsV2.HttpsError('failed-precondition', 'closed_invoice_required_for_removal');
      const closedInvoice = await tx.get(firestore.collection('invoices').doc(invoiceDocId));
      const invoice = closedInvoice.data();
      if (!closedInvoice.exists || invoice?.companyId !== driver.companyId
        || invoice?.dispatchId !== dispatchId || invoice?.status !== 'closed') {
        throw new httpsV2.HttpsError('failed-precondition', 'multi_load_cycle_requires_closed_invoice');
      }
    }
    const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (typeof data.dispatch.notes === 'string') patch.notes = data.dispatch.notes;
    if (typeof data.dispatch.loadsCompleted === 'number' && Number.isFinite(data.dispatch.loadsCompleted)) {
      patch.loadsCompleted = Math.max(0, Math.trunc(data.dispatch.loadsCompleted));
    }
    if (typeof data.dispatch.invoiceDocId === 'string') patch.invoiceDocId = data.dispatch.invoiceDocId.trim();
    if (typeof data.dispatch.invoiceNumber === 'string') patch.invoiceNumber = data.dispatch.invoiceNumber.trim();
    if (typeof data.dispatch.driverStage === 'string') patch.driverStage = data.dispatch.driverStage;
    if (typeof data.dispatch.driverDest === 'string') patch.driverDest = data.dispatch.driverDest;
    if (typeof data.dispatch.stageUpdatedAt === 'number') patch.stageUpdatedAt = data.dispatch.stageUpdatedAt;
    if (typeof data.dispatch.driverLat === 'number' && typeof data.dispatch.driverLng === 'number' &&
      (data.dispatch.driverLat !== 0 || data.dispatch.driverLng !== 0)) {
      patch.driverLat = data.dispatch.driverLat;
      patch.driverLng = data.dispatch.driverLng;
      if (typeof data.dispatch.driverGpsAt === 'string') patch.driverGpsAt = data.dispatch.driverGpsAt;
    }
    if (typeof data.dispatch.hauledTo === 'string') patch.hauledTo = data.dispatch.hauledTo;
    if (data.dispatch.status === 'completed') {
      if (typeof data.dispatch.completedAt === 'number') patch.completedAt = data.dispatch.completedAt;
      if (typeof data.dispatch.totalBBL === 'number') patch.totalBBL = data.dispatch.totalBBL;
      if (typeof data.dispatch.ticketNumber === 'string' || typeof data.dispatch.ticketNumber === 'number') {
        patch.ticketNumber = String(data.dispatch.ticketNumber);
      }
    }
    if (typeof data.dispatch.status === 'string') {
      const next = data.dispatch.status.trim().toLowerCase();
      const allowed = DRIVER_DISPATCH_STATUS_TRANSITIONS[prevStatus] || [];
      if (next !== prevStatus && !allowed.includes(next)) {
        throw new httpsV2.HttpsError('failed-precondition', `invalid_transition:${prevStatus}->${next}`);
      }
      const boundary = statusAfterClosedLoad(next, prev?.removalState);
      patch.status = boundary.status;
      if (boundary.consumeRemoval) {
        patch.removalState = 'consumed';
        patch.removalConsumedInvoiceDocId = data.dispatch.invoiceDocId;
        patch.completedAt = Date.now();
      }
      if (next === 'pending') {
        // The finished leg owns its invoice and location history. The shared
        // dispatch card is now the next, unstarted load.
        patch.driverStage = FieldValue.delete();
        patch.driverDest = FieldValue.delete();
        patch.stageUpdatedAt = FieldValue.delete();
        patch.driverLat = FieldValue.delete();
        patch.driverLng = FieldValue.delete();
        patch.driverGpsAt = FieldValue.delete();
      }
    }
    delete patch.packageId;
    delete patch.packetRevision;
    delete patch.contentHash;
    delete patch.policyHash;
    delete patch.companyId;
    delete patch.driverId;
    tx.update(ref, patch);
    return { result: patch.removalState === 'consumed' ? 'removal_consumed' as const : 'updated' as const };
    });
    await writeSecurityAudit({
      action: 'upsertDriverDispatch',
      actorUid: driver.uid,
      driverId: driver.driverId,
      detail: { dispatchId, mode: 'update_only' },
    });
    return { ok: true, dispatchId, ...outcome };
  },
);

export const sendChatMessage = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async (request) => {
    const data = (request.data || {}) as {
      threadId?: string;
      text?: string;
      senderName?: string;
      clientId?: string;
      driverHash?: string;
      companyId?: string;
    };
    const threadId = (data.threadId || '').trim();
    const text = (data.text || '').trim();
    if (!threadId || !text) {
      throw new httpsV2.HttpsError('invalid-argument', 'threadId and text required');
    }
    if (text.length > 4000) {
      throw new httpsV2.HttpsError('invalid-argument', 'message too long');
    }
    const driver = await requireSecureDriver(request, {
      allowLegacyHash: false,
      legacyDriverHash: data.driverHash,
    });

    if (!/^[A-Za-z0-9_-]{1,160}$/.test(threadId)) throw new httpsV2.HttpsError('invalid-argument', 'Invalid thread');
    const threadRef = admin.firestore().collection('chat_threads').doc(threadId);
    const clientId = String(data.clientId || '').trim();
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(clientId)) throw new httpsV2.HttpsError('invalid-argument', 'Stable message identity required');
    const senderId = `driver:${driver.driverId}`;
    const profile = (await admin.database().ref(`drivers/profiles/${driver.driverId}`).once('value')).val();
    const messageRef = threadRef.collection('messages').doc(`c_${clientId}`);
    return admin.firestore().runTransaction(async tx => {
      const [thread, previous] = await Promise.all([tx.get(threadRef), tx.get(messageRef)]);
      const row = thread.data();
      const members = [...(Array.isArray(row?.participantIds) ? row!.participantIds : []), ...(Array.isArray(row?.participants) ? row!.participants : [])];
      if (!row || row.broadcast === true || !driver.companyId || row.companyId !== driver.companyId || !members.some(id => id === driver.driverId || id === senderId)) {
        throw new httpsV2.HttpsError('permission-denied', 'Not a member of this company chat');
      }
      if (previous.exists) {
        if (previous.get('senderId') !== senderId || previous.get('text') !== text) throw new httpsV2.HttpsError('permission-denied', 'Message identity conflict');
        return { ok: true, messageId: messageRef.id, duplicate: true };
      }
      const preview = { text, senderId, senderName: profile?.legalName || profile?.displayName || driver.displayName || 'Driver', type: 'text', timestamp: FieldValue.serverTimestamp() };
      tx.create(messageRef, { ...preview, createdAt: FieldValue.serverTimestamp(), clientId, authSource: driver.authSource });
      tx.update(threadRef, { lastMessage: preview, updatedAt: FieldValue.serverTimestamp(), lastMessageAt: FieldValue.serverTimestamp(), lastMessageText: text });
      return { ok: true, messageId: messageRef.id, duplicate: false };
    });
  },
);
