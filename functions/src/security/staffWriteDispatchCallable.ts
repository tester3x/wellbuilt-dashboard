import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { selectDispatchSeries } from './operational/numberSeriesSelection';
import {
  requireTrustedCompanyCapability,
  TRUSTED_CAPABILITY_MANAGE_DRIVERS,
} from './trustedStaffAuthority';
import { LEGACY_WELL_POOL_COMPANY_ID } from './dashboardCatalogProjection';
import {
  DISPATCH_CREATE_ALLOWLIST,
  DISPATCH_UPDATE_ALLOWLIST,
  STAFF_WRITE_DISPATCH_FORBIDDEN_REQUEST_KEYS,
  evaluateStaffWriteDispatch,
  pickDispatchFields,
  serializeStaffDispatchRecord,
  staffWriteDispatchAccessFromTrusted,
  isCanonicalDriverId,
  resolveServerAssignmentIdentity,
  type DispatchDriverProfile,
  type StaffWriteOp,
} from './operational/staffWriteDispatch';
import {
  evaluateCreateIfAbsent,
  parseDispatchId,
  parsePacketRef,
  rejectBindingMutation,
  rejectCallerAuthorityFields,
  resolveCanonicalJobType,
  stampDispatchBinding,
  type BirthIdentity,
} from './operational/dispatchPacketPin';
import {
  loadVerifiedRevision,
} from './operational/dispatchPinRuntime';
import { packageIndexDocId } from './operational/jobPacketPublish';
import { INDEX_COLLECTION } from './operational/jobPacketRevisionStore';
import { reserveDriverCommitment } from './operational/driverCommitment';
import { validStaffBatchUse } from './operational/staffBatch';
import { ASSIGNMENT_OUTBOX } from './operational/assignmentChat';
import { chatBirthMatches, chatRequestMatchesJob, protectedChatAssignmentMode, autoModeApplies, autoWellHasConflict } from './operational/chatDispatchAssignment';
import { decideResolve, type ShiftAuthorityRecord } from './operational/shiftAuthority';
import { planChatBirthLoads } from './operational/individualDispatchLoads';

const ALLOWED_KEYS = new Set(['op', 'dispatchId', 'record', 'packetRef']);

/**
 * Read a driver's AUTHORITATIVE profile from RTDB drivers/profiles/{canonicalId}.
 * The server resolves the driver's real name + company here — the client is never
 * trusted for the stored identity. A profile's own displayName can literally be the
 * login string; the real name is legalName → displayName (resolveServerAssignmentIdentity).
 */
async function readDriverProfile(canonicalId: string): Promise<DispatchDriverProfile> {
  const snap = await admin.database().ref(`drivers/profiles/${canonicalId}`).once('value');
  if (!snap.exists()) {
    return { exists: false, active: false, companyId: null, legalName: null, displayName: null };
  }
  const v = (snap.val() || {}) as Record<string, unknown>;
  const str = (x: unknown): string | null => (typeof x === 'string' && x.trim().length > 0 ? x.trim() : null);
  return {
    exists: true,
    active: v.active !== false,
    companyId: str(v.companyId),
    legalName: str(v.legalName),
    displayName: str(v.displayName),
  };
}

/**
 * Overwrite driverId/driverHash/driverName on the record with the SERVER-resolved
 * canonical identity (validated against the driver's company profile). Throws on a
 * cross-company mismatch. No-op when the record carries no driver identity.
 */
async function stampServerAuthoritativeIdentity(
  fields: Record<string, unknown>,
  dispatchCompanyId: string,
): Promise<void> {
  const clientDriverId = typeof fields.driverId === 'string' ? fields.driverId.trim() : '';
  const clientDriverHash = typeof fields.driverHash === 'string' ? fields.driverHash.trim() : '';
  if (!clientDriverId && !clientDriverHash) return; // no identity on this write (field-only patch)
  const canonical = isCanonicalDriverId(clientDriverId)
    ? clientDriverId
    : isCanonicalDriverId(clientDriverHash)
      ? clientDriverHash
      : '';
  const profile = canonical ? await readDriverProfile(canonical) : null;
  const res = resolveServerAssignmentIdentity({
    clientDriverId,
    clientDriverHash,
    clientDriverName: fields.driverName,
    profile,
    dispatchCompanyId,
    legacyWellPoolCompanyId: LEGACY_WELL_POOL_COMPANY_ID,
  });
  if (!res.ok) {
    const msg = res.field ? `${res.reason}:${res.field}` : res.reason;
    throw new httpsV2.HttpsError('failed-precondition', msg);
  }
  delete fields.driverId;
  delete fields.driverHash;
  delete fields.driverName;
  if (res.fields.driverId !== undefined) fields.driverId = res.fields.driverId;
  if (res.fields.driverHash !== undefined) fields.driverHash = res.fields.driverHash;
  if (res.fields.driverName !== undefined) fields.driverName = res.fields.driverName;
}

function throwDecided(decided: { ok: false; reason: string; field?: string }): never {
  const msg = decided.field ? `${decided.reason}:${decided.field}` : decided.reason;
  if (decided.reason === 'unauthenticated') {
    throw new httpsV2.HttpsError('unauthenticated', msg);
  }
  if (
    decided.reason === 'missing_company'
    || decided.reason === 'missing_required_capability'
    || decided.reason === 'no_trusted_authority_record'
    || decided.reason === 'trusted_authority_inactive'
    || decided.reason === 'trusted_authority_malformed'
    || decided.reason === 'trusted_authority_uid_mismatch'
    || decided.reason === 'reserved_capability'
    || decided.reason === 'unknown_capability'
  ) {
    throw new httpsV2.HttpsError('permission-denied', msg);
  }
  if (decided.reason === 'create_conflict') {
    throw new httpsV2.HttpsError('already-exists', msg);
  }
  const code = decided.reason === 'unexpected_field'
    || decided.reason === 'unknown_status'
    || decided.reason === 'caller_authority_field'
    || decided.reason === 'dispatch_id_required'
    || decided.reason === 'invalid_format'
    || decided.reason === 'malformed_dispatch_id'
    ? 'invalid-argument'
    : 'failed-precondition';
  throw new httpsV2.HttpsError(code, msg);
}

type StaffDispatchAccess = Extract<ReturnType<typeof staffWriteDispatchAccessFromTrusted>, { ok: true }>;

/** The authenticated callable and internal, explicitly authorized automation
 * share one birth transaction. Automation cannot use update/cancel or
 * caller-supplied company/actor authority. */
export async function writeDispatchWithVerifiedAccess(
  raw: Record<string, unknown>, access: StaffDispatchAccess,
  origin: 'staff' | 'chat_auto' = 'staff', autoBasisMs?: number,
) {
    if (origin === 'chat_auto' && (raw.op !== 'create' ||
        typeof raw.dispatchId !== 'string' || !/^chat_[a-f0-9]{64}$/.test(raw.dispatchId))) {
      throw new httpsV2.HttpsError('permission-denied', 'auto_chat_birth_only');
    }
    for (const key of Object.keys(raw)) {
      if ((STAFF_WRITE_DISPATCH_FORBIDDEN_REQUEST_KEYS as readonly string[]).includes(key)) {
        throwDecided({ ok: false, reason: 'caller_authority_field', field: key });
      }
      if (!ALLOWED_KEYS.has(key)) {
        throw new httpsV2.HttpsError('invalid-argument', `Unexpected field: ${key}`);
      }
    }
    const op = raw.op as StaffWriteOp;
    if (op !== 'create' && op !== 'update' && op !== 'cancel') {
      throw new httpsV2.HttpsError('invalid-argument', 'op must be create, update, or cancel');
    }
    const dispatchId = typeof raw.dispatchId === 'string' ? raw.dispatchId.trim() : '';
    const incoming = (raw.record && typeof raw.record === 'object' && !Array.isArray(raw.record))
      ? { ...(raw.record as Record<string, unknown>) }
      : {};
    const expectedWaitingPw = incoming.expectedWaitingPw as { driverId?: unknown; assignedAtMs?: unknown } | undefined;
    if ('expectedWaitingPw' in incoming) {
      if (op !== 'update' || !expectedWaitingPw || !isCanonicalDriverId(expectedWaitingPw.driverId) ||
          typeof expectedWaitingPw.assignedAtMs !== 'number' || !Number.isFinite(expectedWaitingPw.assignedAtMs) ||
          expectedWaitingPw.assignedAtMs <= 0 || incoming.status !== 'pending') {
        throw new httpsV2.HttpsError('invalid-argument', 'invalid_waiting_pw_transfer');
      }
      delete incoming.expectedWaitingPw;
    }
    const allow = op === 'update' ? DISPATCH_UPDATE_ALLOWLIST : DISPATCH_CREATE_ALLOWLIST;
    const serialized = serializeStaffDispatchRecord(incoming, allow);
    if (!serialized.ok) throwDecided(serialized);
    const record = serialized.record || {};

    const fs = admin.firestore();

    if (op === 'create') {
      const id = parseDispatchId(raw.dispatchId);
      if (!id.ok) throwDecided(id);

      let resolvedPackageId = 'water-hauling';
      if (raw.packetRef && typeof raw.packetRef === 'object' && typeof (raw.packetRef as Record<string, unknown>).packageId === 'string') {
        resolvedPackageId = ((raw.packetRef as Record<string, unknown>).packageId as string).trim() || 'water-hauling';
      } else if (typeof incoming.packageId === 'string' && incoming.packageId.trim()) {
        resolvedPackageId = incoming.packageId.trim();
      }

      if (Object.prototype.hasOwnProperty.call(incoming, 'packageId')) {
        delete incoming.packageId;
      }
      if (Object.prototype.hasOwnProperty.call(record, 'packageId')) {
        delete record.packageId;
      }

      let packetRefInput = raw.packetRef;
      if (!packetRefInput) {
        let resolvedRevision = 1;
        const headDocId = packageIndexDocId(access.companyId, resolvedPackageId);
        const headSnap = await fs.collection(INDEX_COLLECTION).doc(headDocId).get();
        if (headSnap.exists && typeof headSnap.data()?.latestRevision === 'number' && (headSnap.data()?.latestRevision as number) > 0) {
          resolvedRevision = headSnap.data()?.latestRevision as number;
        }
        packetRefInput = { packageId: resolvedPackageId, revision: resolvedRevision };
      }

      const packet = parsePacketRef(packetRefInput);
      if (!packet.ok) throwDecided(packet);
      const authority = rejectCallerAuthorityFields(incoming);
      if (!authority.ok) throwDecided(authority);
      const decided = evaluateStaffWriteDispatch({
        op,
        job: null,
        record,
        callerCompanyId: access.companyId,
        isPlatformAdmin: access.isPlatformAdmin,
      });
      if (!decided.ok) throwDecided(decided);
      // well_config describes maintained/monitored wells. It is not a dispatch
      // allowlist: authorized staff may send work to other company locations.
      const wellName = typeof record.wellName === 'string' ? record.wellName.trim() : '';
      if (record.ndicWellName !== undefined && typeof record.ndicWellName !== 'string') {
        throwDecided({ ok: false, reason: 'malformed_well_identity', field: 'ndicWellName' });
      }
      const ndicWellName = typeof record.ndicWellName === 'string' ? record.ndicWellName.trim() : '';
      if (!wellName) throwDecided({ ok: false, reason: 'well_required', field: 'wellName' });
      const revision = await loadVerifiedRevision(decided.companyId, packet.packetRef);
      if (!revision.ok) throwDecided(revision);
      const requestedJobType = (typeof record.jobTypeId === 'string' && record.jobTypeId.trim())
        ? record.jobTypeId.trim()
        : record.jobType;
      const compSnap = await fs.collection('companies').doc(decided.companyId).get();
      const compData = compSnap.exists ? (compSnap.data() as Record<string, unknown>) : null;
      const customJobTypes = Array.isArray(compData?.customJobTypes) ? compData!.customJobTypes : undefined;
      const jobType = resolveCanonicalJobType(requestedJobType, revision.envelope.jobTypes, customJobTypes);
      if (!jobType.ok) throwDecided(jobType);
      const fields = pickDispatchFields(record, DISPATCH_CREATE_ALLOWLIST);
      delete fields.packageId;
      await stampServerAuthoritativeIdentity(fields, decided.companyId);
      fields.wellName = wellName;
      fields.ndicWellName = ndicWellName;
      const binding = stampDispatchBinding(revision.envelope);
      const identity: BirthIdentity = {
        companyId: decided.companyId,
        driverId: typeof fields.driverId === 'string' ? fields.driverId : '',
        jobTypeId: jobType.jobTypeId,
        binding,
        well: {
          wellName,
          ndicWellName,
        },
        ticketSeriesId: typeof fields.ticketSeriesId === 'string' ? fields.ticketSeriesId : undefined,
        invoiceSeriesId: typeof fields.invoiceSeriesId === 'string' ? fields.invoiceSeriesId : undefined,
        splitGroupId: typeof fields.splitGroupId === 'string' ? fields.splitGroupId : undefined,
        splitSequence: typeof fields.splitSequence === 'number' ? fields.splitSequence : undefined,
        splitTotal: typeof fields.splitTotal === 'number' ? fields.splitTotal : undefined,
        projectId: typeof fields.projectId === 'string' ? fields.projectId : undefined,
      };
      const chatId = /^chat_[a-f0-9]{64}$/.test(id.dispatchId) ? id.dispatchId : null;
      const chatRef = chatId ? fs.collection('chat_dispatch_requests').doc(chatId) : null;
      const outcome = await fs.runTransaction(async (tx) => {
        const ref = fs.collection('dispatches').doc(id.dispatchId);
        const [snap, companyCurrent] = await Promise.all([
          tx.get(ref), tx.get(fs.collection('companies').doc(decided.companyId)),
        ]);
        const chatSnap = chatRef ? await tx.get(chatRef) : null;
        const chat = chatSnap?.data();
        if (chatRef) {
          if (!chat || !chatBirthMatches({ request: chat, companyId: decided.companyId,
            driverId: fields.driverId, wellName, ndicWellName,
            jobTypeId: jobType.baseJobTypeId, serviceType: fields.jobType === 'service' ? fields.serviceType : undefined,
            bbls: fields.bbls, loadCount: fields.loadCount,
            staffReviewed: origin === 'staff', staffQuantityOverride: origin === 'staff' })) {
            throw new httpsV2.HttpsError('failed-precondition', 'chat_request_mismatch_or_unresolved');
          }
          if (chat.status === 'assigned' && (chat.dispatchId !== id.dispatchId || !snap.exists)) {
            throw new httpsV2.HttpsError('failed-precondition', 'chat_request_already_assigned');
          }
        }
        if (origin === 'chat_auto') {
          const modeDoc = await tx.get(fs.collection('chat_dispatch_assignment_settings').doc(decided.companyId));
          if (protectedChatAssignmentMode(decided.companyId, modeDoc.data()) !== 'auto' ||
              !chat || !autoModeApplies(decided.companyId, modeDoc.data(), chat)) {
            throw new httpsV2.HttpsError('failed-precondition', 'automatic_assignment_disabled');
          }
          const driverId = String(fields.driverId || '');
          const shift = await tx.get(fs.collection('driver_shift_authority').doc(driverId));
          if (decideResolve((shift.data() || null) as ShiftAuthorityRecord | null,
              {driverId, companyId: decided.companyId}).state !== 'open') {
            throw new httpsV2.HttpsError('failed-precondition', 'automatic_shift_unverified');
          }
          if (typeof autoBasisMs !== 'number' || !Number.isFinite(autoBasisMs)) {
            throw new httpsV2.HttpsError('failed-precondition', 'automatic_well_basis_missing');
          }
          const companyJobs = await tx.get(fs.collection('dispatches').where('companyId', '==', decided.companyId));
          if (autoWellHasConflict(companyJobs.docs.map(doc => ({...doc.data(), id: doc.id})),
              {companyId: decided.companyId, wellName, ndicWellName, dispatchId: id.dispatchId, basisMs: autoBasisMs})) {
            throw new httpsV2.HttpsError('failed-precondition', 'automatic_well_already_committed');
          }
        }
        const chatLoads = chatRef ? planChatBirthLoads({companyId: decided.companyId,
          driverId: String(fields.driverId || '')}, id.dispatchId, Number(fields.loadCount ?? 1)) : null;
        if (chatRef && (!chatLoads || fields.splitGroupId || fields.projectId || fields.staffBatchId ||
            fields.serviceGroupId || Number(fields.loadsCompleted ?? 0) !== 0)) {
          throw new httpsV2.HttpsError('failed-precondition', 'chat_load_family_needs_review');
        }
        const childRefs = chatLoads?.slice(1).map(load => fs.collection('dispatches').doc(load.id)) || [];
        const childSnaps = childRefs.length ? await tx.getAll(...childRefs) : [];
        const companySettings = companyCurrent.data() || {};
        const existing = snap.exists ? (snap.data() as Record<string, unknown>) : null;
        const replay = evaluateCreateIfAbsent({ existing, expected: identity });
        if (!replay.ok) {
          throwDecided({ ok: false, reason: 'create_conflict', field: 'dispatchId' });
        }
        if (replay.result === 'already_exists') {
          if (chatRef && chat?.status !== 'assigned') throw new httpsV2.HttpsError('failed-precondition', 'chat_request_replay_conflict');
          if (chatRef && chatLoads) {
            if (Array.isArray(chat?.dispatchIds)) {
              const ids = chatLoads.map(load => load.id);
              if (JSON.stringify(chat.dispatchIds) !== JSON.stringify(ids) ||
                  existing?.dispatchLoadGroupId !== chatLoads[0].dispatchLoadGroupId ||
                  childSnaps.some((child,i) => !child.exists || child.get('companyId') !== decided.companyId ||
                    child.get('driverId') !== fields.driverId || child.get('dispatchLoadGroupId') !== chatLoads[i+1].dispatchLoadGroupId)) {
                throw new httpsV2.HttpsError('failed-precondition', 'chat_load_replay_conflict');
              }
              return { result: 'already_exists' as const, dispatchId: id.dispatchId, dispatchIds: ids };
            }
            if (Number(existing?.loadCount ?? 1) !== chatLoads.length) {
              throw new httpsV2.HttpsError('failed-precondition', 'chat_legacy_load_replay_conflict');
            }
          }
          return { result: 'already_exists' as const, dispatchId: id.dispatchId };
        }
        if (childSnaps.some(child => child.exists)) {
          throw new httpsV2.HttpsError('already-exists', 'chat_load_child_conflict');
        }
        // Read the other requests in the same transaction as the dispatch birth.
        // A stale board or two dispatchers selecting different requests must
        // not turn repeats into separate assignments.
        const supersededChatRequests: FirebaseFirestore.DocumentReference[] = [];
        if (chatRef && chatLoads && origin === 'staff') {
          const pending = await tx.get(fs.collection('chat_dispatch_requests')
            .where('companyId', '==', decided.companyId)
            .where('requestedByDriverId', '==', fields.driverId)
            .where('status', '==', 'needs_resolution'));
          for (const other of pending.docs) {
            if (other.id !== id.dispatchId && chatRequestMatchesJob({
              request: other.data(), companyId: decided.companyId, driverId: fields.driverId,
              wellName, ndicWellName, jobTypeId: jobType.baseJobTypeId,
              serviceType: fields.jobType === 'service' ? fields.serviceType : undefined, bbls: fields.bbls,
              staffReviewed: true,
            })) supersededChatRequests.push(other.ref);
          }
        }
        const projectId = typeof fields.projectId === 'string' ? fields.projectId.trim() : '';
        const projectRef = projectId ? fs.collection('projects').doc(projectId) : null;
        if (projectRef) {
          const projectSnap = await tx.get(projectRef);
          const project = projectSnap.exists ? projectSnap.data() : null;
          if (!project || project.companyId !== decided.companyId || project.status !== 'active') {
            throw new httpsV2.HttpsError('failed-precondition', 'project_not_available');
          }
        }
        for (const [key, kind] of [['ticketSeriesId', 'ticket'], ['invoiceSeriesId', 'invoice']] as const) {
          let seriesId: string | null;
          try { seriesId = selectDispatchSeries({kind, jobOverride: fields[key],
            operator: typeof fields.operator === 'string' ? fields.operator : '', company: companySettings}); }
          catch (error) { throw new httpsV2.HttpsError('failed-precondition',
            error instanceof Error ? error.message : `${key}_unavailable`); }
          if (!seriesId) continue;
          const seriesSnap = await tx.get(fs.collection('numberSeries').doc(seriesId));
          const series = seriesSnap.data();
          if (!seriesSnap.exists || series?.companyId !== decided.companyId || series.kind !== kind || series.active !== true) {
            throw new httpsV2.HttpsError('failed-precondition', `${key}_unavailable`);
          }
          fields[key] = seriesId;
        }
        const batchId = typeof fields.staffBatchId === 'string' ? fields.staffBatchId : '';
        const batchRef = batchId ? fs.collection('staff_dispatch_batches').doc(batchId) : null;
        const batchSnap = batchRef ? await tx.get(batchRef) : null;
        const batch = batchSnap?.exists ? batchSnap.data() || {} : null;
        const used = batch?.dispatchByWell && typeof batch.dispatchByWell === 'object'
          ? batch.dispatchByWell as Record<string, string> : {};
        if (batchId && !validStaffBatchUse(batch, { companyId: decided.companyId, actorUid: access.uid,
          driverId: String(fields.driverId || ''), wellName, dispatchId: id.dispatchId, nowMs: Date.now() })) {
          throw new httpsV2.HttpsError('failed-precondition', 'unissued_or_mismatched_staff_batch');
        }
        if (typeof fields.driverId === 'string' && fields.driverId) {
          const conflict = await reserveDriverCommitment(tx, fs, {
            companyId: decided.companyId, driverId: fields.driverId,
            dispatchId: id.dispatchId,
            source: 'staff',
            // Only verified staff births may queue independent service work.
            // Automated chat remains limited to its existing PW contract.
            allowPendingStaffAssignment: decided.status === 'pending' &&
              (jobType.jobTypeId === 'pw' && (origin === 'staff' || !!chatLoads) ||
               origin === 'staff' && jobType.baseJobTypeId === 'service-work' && !fields.projectId && !fields.splitGroupId),
            splitGroupId: typeof fields.splitGroupId === 'string' ? fields.splitGroupId : undefined,
            staffBatchId: typeof fields.staffBatchId === 'string' ? fields.staffBatchId : undefined,
          });
          if (conflict) throw new httpsV2.HttpsError('failed-precondition', 'driver_commitment_conflict');
        }
        if (batchRef) tx.update(batchRef, { dispatchByWell: { ...used, [wellName]: id.dispatchId } });
        if (projectRef) tx.update(projectRef, { assignmentGateRevision: FieldValue.increment(1) });
        const birth = {
          ...fields,
          ...binding,
          jobTypeId: jobType.jobTypeId,
          jobType: typeof fields.jobType === 'string' && fields.jobType.trim()
            ? fields.jobType.trim()
            : (jobType.jobTypeId === 'pw' ? 'pw' : 'service'),
          companyId: decided.companyId,
          status: decided.status || 'pending',
          assignedAt: FieldValue.serverTimestamp(),
          assignedBy: origin === 'chat_auto' ? 'system:chat_auto' : (fields.assignedBy || access.uid),
          builderOwnership: { kind: 'staff', actorId: origin === 'chat_auto' ? 'system:chat_auto' : access.uid },
        };
        if (chatLoads) {
          for (const load of chatLoads) {
            const {id: loadId, ...loadFields} = load;
            tx.create(fs.collection('dispatches').doc(loadId), {...birth, ...loadFields,
              chatDispatchRequestId: id.dispatchId});
          }
        } else {
          tx.create(ref, birth);
        }
        // The DDJD dispatch and its one-per-driver WB Chat notice are born
        // together. Retry of the same dispatch ID returns above without a
        // second outbox row; delivery has a separate deterministic message ID.
        if (typeof fields.driverId === 'string' && fields.driverId) {
          tx.create(fs.collection(ASSIGNMENT_OUTBOX).doc(id.dispatchId), {
            dispatchId: id.dispatchId, companyId: decided.companyId,
            driverId: fields.driverId, status: 'pending',
            ...(chatLoads ? {assignedLoadCount: chatLoads.length} : {}),
            createdAt: FieldValue.serverTimestamp(),
          });
        }
        if (chatRef && chatLoads) tx.update(chatRef, { status: 'assigned', dispatchId: id.dispatchId, dispatchIds: chatLoads.map(load=>load.id), assignedLoadCount: chatLoads.length, assignedBy: origin === 'chat_auto' ? 'system:chat_auto' : access.uid, assignmentMode: origin === 'chat_auto' ? 'auto' : 'manual', updatedAt: FieldValue.serverTimestamp() });
        for (const ref of supersededChatRequests) {
          tx.update(ref, {status: 'superseded', supersededBy: id.dispatchId, updatedAt: FieldValue.serverTimestamp()});
        }
        return { result: 'created' as const, dispatchId: id.dispatchId, ...(chatLoads ? {dispatchIds: chatLoads.map(load=>load.id)} : {}) };
      });
      return { ok: true as const, op, ...outcome };
    }

    if (!dispatchId) throw new httpsV2.HttpsError('invalid-argument', 'dispatchId required');

    const outcome = await fs.runTransaction(async (tx) => {
      const ref = fs.collection('dispatches').doc(dispatchId);
      const snap = await tx.get(ref);
      const job = snap.exists ? (snap.data() as Record<string, unknown>) : null;
      const decided = evaluateStaffWriteDispatch({
        op,
        job,
        record,
        callerCompanyId: access.companyId,
        isPlatformAdmin: access.isPlatformAdmin,
      });
      if (!decided.ok) throwDecided(decided);
      if (decided.idempotent) {
        return { idempotent: true as const, dispatchId };
      }
      if (expectedWaitingPw) {
        const assignedAt = job?.assignedAt as { toMillis?: () => number } | undefined;
        if (!job || job.jobType !== 'pw' || job.status !== 'pending' || job.driverId !== expectedWaitingPw.driverId ||
            assignedAt?.toMillis?.() !== expectedWaitingPw.assignedAtMs ||
            job.driverStage || job.acceptedAt || job.startedAt || job.loadsCompleted || job.lastPullPacketId ||
            job.invoiceDocId || job.invoiceNumber || job.ticketNumber || job.splitGroupId ||
            job.dispatchLoadGroupId || job.projectId || job.serviceGroupId || job.ticketSeriesId || job.invoiceSeriesId ||
            job.removalState || job.type === 'transfer') {
          throw new httpsV2.HttpsError('failed-precondition', 'waiting_pw_assignment_changed');
        }
      }
      const bindGate = rejectBindingMutation(job || {}, incoming);
      if (!bindGate.ok) throwDecided(bindGate);
      if (op === 'cancel') {
        tx.update(ref, {
          status: 'cancelled',
          cancelledAt: FieldValue.serverTimestamp(),
          cancelledBy: access.uid,
        });
        return { idempotent: false as const, dispatchId };
      }
      const fields = pickDispatchFields(record, DISPATCH_UPDATE_ALLOWLIST);
      delete fields.companyId;
      delete fields.packageId;
      delete fields.packetRevision;
      delete fields.contentHash;
      delete fields.policyHash;
      // Reassign carries new driver identity — resolve it server-authoritatively too.
      await stampServerAuthoritativeIdentity(fields, decided.companyId);
      if (typeof record.status === 'string' && record.status.trim()) {
        fields.status = decided.status;
      } else {
        delete fields.status;
      }
      if (expectedWaitingPw && job) {
        if (!fields.driverId || fields.driverId === job.driverId) {
          throw new httpsV2.HttpsError('failed-precondition', 'waiting_pw_receiving_driver_required');
        }
        // The assignment change and its audit entry commit together on the original ID.
        tx.create(ref.collection('assignment_transfers').doc(), {
          fromDriverId: job.driverId,
          toDriverId: fields.driverId,
          previousAssignedAt: job.assignedAt,
          previousAssignedBy: job.assignedBy ?? null,
          actorUid: access.uid,
          transferredAt: FieldValue.serverTimestamp(),
        });
      }
      tx.update(ref, {
        ...fields,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: access.uid,
      });
      return { idempotent: false as const, dispatchId };
    });

    return { ok: true as const, op, ...outcome };
}

export const staffWriteDispatch = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async (request) => {
    const trusted = await requireTrustedCompanyCapability(
      request.auth?.uid, TRUSTED_CAPABILITY_MANAGE_DRIVERS,
    );
    const access = staffWriteDispatchAccessFromTrusted(trusted);
    if (!access.ok) throwDecided(access);
    return writeDispatchWithVerifiedAccess((request.data || {}) as Record<string, unknown>, access);
  },
);
