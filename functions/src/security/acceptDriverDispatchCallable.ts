import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireSecureDriver } from './requireDriverAuth';
import { ACCEPT_REQUEST_KEYS, runAcceptDriverDispatch } from './operational/acceptDriverDispatch';
import { DISPATCH_BINDING_KEYS } from './operational/dispatchPacketPin';
import { REVISION_COLLECTION } from './operational/jobPacketRevisionStore';
import { stageManagedAcceptanceProof } from './operational/managedAcceptanceProof';
import { verifiedHaulExclusions } from './operational/multiHaulJoin';
import { groupedLoadStartConflict } from './operational/individualDispatchLoads';

function throwFail(decided: { ok: false; reason: string; field?: string }): never {
  const msg = decided.field ? `${decided.reason}:${decided.field}` : decided.reason;
  const code = decided.reason === 'not_found' || decided.reason === 'revision_not_found' ? 'not-found'
    : decided.reason === 'other_driver' || decided.reason === 'wrong_company' ? 'permission-denied'
      : decided.reason === 'unauthenticated_driver' ? 'unauthenticated'
        : 'failed-precondition';
  throw new httpsV2.HttpsError(code, msg);
}

export const acceptDriverDispatch = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async (request) => {
    const driver = await requireSecureDriver(request, { allowLegacyHash: false });
    if (!driver.companyId) throw new httpsV2.HttpsError('failed-precondition', 'unscoped_driver');
    const raw = (request.data || {}) as Record<string, unknown>;
    for (const key of Object.keys(raw)) {
      if (!(ACCEPT_REQUEST_KEYS as readonly string[]).includes(key)) {
        throw new httpsV2.HttpsError('invalid-argument', `Unexpected field: ${key}`);
      }
    }
    const fs = admin.firestore();
    const outcome = await fs.runTransaction(async (tx) => {
      const decided = await runAcceptDriverDispatch({
        dispatchId: raw.dispatchId,
        caller: { driverId: driver.driverId, companyId: driver.companyId as string },
        invoiceDocId: raw.invoiceDocId,
        invoiceNumber: raw.invoiceNumber,
        targetStatus: raw.targetStatus,
        parkedReviewStart: raw.parkedReviewStart,
        getDispatch: async id => (await tx.get(fs.collection('dispatches').doc(id))).data() ?? null,
        verifyStart: async verified => {
          const scope = {companyId: driver.companyId as string, driverId: driver.driverId};
          const jobs = (await tx.get(fs.collection('dispatches').where('driverId','==',driver.driverId)))
            .docs.map(doc => ({...doc.data(), id:doc.id}));
          const target = {...verified.dispatch,id:verified.dispatchId};
          let exclusions: string[] = [];
          if (raw.haulGroupId !== undefined || raw.recoverHaul !== undefined) {
            const groupId = raw.haulGroupId;
            const invoiceId = verified.invoiceDocId;
            if (typeof groupId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(groupId) ||
                !invoiceId || !/^[A-Za-z0-9_-]{1,128}$/.test(invoiceId) || raw.targetStatus !== 'in_progress' ||
                raw.parkedReviewStart || (raw.recoverHaul !== undefined && raw.recoverHaul !== true)) {
              throw new httpsV2.HttpsError('invalid-argument','invalid_haul_group');
            }
            const anchorInvoice = (await tx.get(fs.collection('invoices').doc(groupId))).data() ?? null;
            const anchor = jobs.find(job => job.id === anchorInvoice?.dispatchId);
            const anchorBirth = anchor ? (await tx.get(fs.collection('driver_dispatch_births').doc(anchor.id))).data() : null;
            const invoice = (await tx.get(fs.collection('invoices').doc(invoiceId))).data() ?? null;
            exclusions = verifiedHaulExclusions({...verified,groupId,invoiceId,invoice,record:verified.dispatch,
              caller:scope,anchorInvoice,anchorDispatch:anchor ?? null,anchorBirth:anchorBirth ?? null,
              recovery:raw.recoverHaul === true,jobs});
            if (!exclusions.length) throw new httpsV2.HttpsError('failed-precondition','haul_anchor_unconfirmed');
          }
          if (groupedLoadStartConflict(jobs.filter(job=>!exclusions.includes(job.id)),scope,target)) {
            throw new httpsV2.HttpsError('failed-precondition','finish_current_load_before_starting_another');
          }
        },
        getInvoice: async (id) => {
          const snap = await tx.get(fs.collection('invoices').doc(id));
          return snap.exists ? (snap.data() as Record<string, unknown>) : null;
        },
        getRevision: async (id) => {
          const snap = await tx.get(fs.collection(REVISION_COLLECTION).doc(id));
          return { exists: snap.exists, data: snap.data() as Record<string, unknown> | undefined };
        },
        getCompany: async (id) => {
          const snap = await tx.get(fs.collection('companies').doc(id));
          return snap.exists ? (snap.data() as Record<string, unknown>) : null;
        },
        stageManagedAcceptance: async verified => stageManagedAcceptanceProof(tx, fs, {
          actor: { uid: driver.uid, driverId: driver.driverId, companyId: driver.companyId as string },
          dispatchId: verified.dispatchId, invoiceDocId: verified.invoiceDocId,
          deviceId: raw.deviceId, dispatch: verified.dispatch, invoice: null,
          company: verified.company, jobTypeId: verified.jobTypeId, result: verified.result,
        }),
        applyInvoiceStart: (id, patch) => tx.update(fs.collection('invoices').doc(id), {
          ...patch, updatedAt: FieldValue.serverTimestamp(),
        }),
        applyUpdate: (id, patch) => {
          const mapped: Record<string, unknown> = { ...patch };
          if (raw.haulGroupId) mapped.haulGroupId = raw.haulGroupId;
          if (mapped.acceptedAt === true) mapped.acceptedAt = FieldValue.serverTimestamp();
          if (mapped.startedAt === true) mapped.startedAt = FieldValue.serverTimestamp();
          for (const key of DISPATCH_BINDING_KEYS) {
            delete mapped[key];
          }
          delete mapped.companyId;
          delete mapped.driverId;
          delete mapped.jobType;
          delete mapped.wellName;
          delete mapped.ndicWellName;
          tx.update(fs.collection('dispatches').doc(id), mapped);
        },
      });
      if (!decided.ok) throwFail(decided);
      return {
        result: decided.result,
        status: decided.status,
        dispatchId: decided.dispatchId,
        ...(decided.parkedReviewStartedAt ? { parkedReviewStartedAt: decided.parkedReviewStartedAt } : {}),
      };
    });
    return { ok: true as const, ...outcome };
  },
);
