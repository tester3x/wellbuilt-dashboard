import { createHash } from 'crypto';
import * as admin from 'firebase-admin';
import * as httpsV2 from 'firebase-functions/v2/https';

export const MANAGED_ACCEPTANCE_COLLECTION = 'managed_job_acceptances';

type Row = Record<string, unknown>;
type Actor = { uid: string; driverId: string; companyId: string };
type ProofInput = {
  actor: Actor;
  dispatchId: string;
  invoiceDocId?: string;
  deviceId: unknown;
  dispatch: Row;
  invoice: Row | null;
  company: Row | null;
  jobTypeId: string;
  result: 'accepted' | 'already_accepted';
};

const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const fail = (reason: string): never => { throw new httpsV2.HttpsError('failed-precondition', reason); };

export function managedAcceptanceId(companyId: string, dispatchId: string, invoiceDocId: string): string {
  return createHash('sha256').update(JSON.stringify([companyId, dispatchId, invoiceDocId])).digest('hex');
}

/** The proof is only for a newly accepted, explicitly series-bound job. A
 * legacy accepted row never gains historical authority by being read again. */
export function managedAcceptanceFields(input: ProofInput): Row | null {
  const { actor, dispatch, company, invoice, dispatchId, invoiceDocId, deviceId } = input;
  if (company?.managedTicketSeriesEnabled !== true || dispatch.ticketSeriesId == null) return null;
  if (!id(actor.uid) || !id(actor.driverId) || !id(actor.companyId)
    || !id(dispatchId) || !id(invoiceDocId) || !id(deviceId)) fail('managed_acceptance_identity_missing');
  if (!hash(dispatch.ticketSeriesId)
    || !(dispatch.invoiceSeriesId == null || hash(dispatch.invoiceSeriesId))) fail('managed_acceptance_series_invalid');
  if (!invoice) throw new httpsV2.HttpsError('failed-precondition', 'managed_acceptance_invoice_missing');
  if (dispatch.companyId !== actor.companyId || dispatch.driverId !== actor.driverId
    || invoice.companyId !== actor.companyId || invoice.dispatchId !== dispatchId)
    fail('managed_acceptance_job_mismatch');
  if (invoice.ticketSeriesId != null && invoice.ticketSeriesId !== dispatch.ticketSeriesId) fail('managed_acceptance_ticket_series_mismatch');
  if (invoice.invoiceSeriesId != null && invoice.invoiceSeriesId !== dispatch.invoiceSeriesId) fail('managed_acceptance_invoice_series_mismatch');
  for (const key of ['packageId', 'packetRevision', 'contentHash', 'policyHash', 'jobTypeId'] as const) {
    if (invoice[key] != null && invoice[key] !== (key === 'jobTypeId' ? input.jobTypeId : dispatch[key]))
      fail(`managed_acceptance_${key}_mismatch`);
  }
  if (typeof dispatch.packageId !== 'string' || !/^[A-Za-z0-9_.-]{1,160}$/.test(dispatch.packageId)
    || !Number.isSafeInteger(dispatch.packetRevision) || (dispatch.packetRevision as number) < 1
    || !hash(dispatch.contentHash) || !hash(dispatch.policyHash) || !id(input.jobTypeId)
    || dispatch.jobTypeId !== input.jobTypeId)
    fail('managed_acceptance_packet_invalid');
  const present = (value: unknown) => value !== undefined && value !== null && value !== false && value !== '' && value !== 0;
  for (const row of [dispatch, invoice]) {
    if (present(row.rootDispatchId) && row.rootDispatchId !== dispatchId) fail('managed_split_acceptance_not_ready');
    for (const marker of ['parentDispatchId', 'splitGroupId', 'dispatchSplitGroupId', 'splitParentDispatchId',
      'splitParentInvoiceId', 'haulGroupId', 'multiHaulId', 'splitSequence', 'dispatchSplitSequence',
      'splitIndex', 'transferRequestId', 'transferSourceDocId', 'transferHandoffPending',
      'transferredFromDriverHash', 'transferFromDriverHash', 'splitSourceInvoice']) {
      if (present(row[marker])) fail('managed_split_acceptance_not_ready');
    }
    if (present(row.splitSeq) && row.splitSeq !== 1) fail('managed_split_acceptance_not_ready');
    if (['splitTotal', 'dispatchSplitTotal'].some(key => present(row[key]) && row[key] !== 1))
      fail('managed_split_acceptance_not_ready');
  }
  if (dispatch.type === 'transfer' || invoice.type === 'transfer') fail('managed_transfer_acceptance_not_ready');
  return {
    version: 1, authority: 'acceptDriverDispatch',
    companyId: actor.companyId, uid: actor.uid, driverId: actor.driverId, deviceId,
    invoiceDocId, dispatchId,
    ticketSeriesId: dispatch.ticketSeriesId, invoiceSeriesId: dispatch.invoiceSeriesId ?? null,
    packageId: dispatch.packageId, packetRevision: dispatch.packetRevision,
    contentHash: dispatch.contentHash, policyHash: dispatch.policyHash, jobTypeId: input.jobTypeId,
    rootDispatchId: dispatchId, parentDispatchId: null, splitGroupId: null, splitSequence: null,
  };
}

export async function stageManagedAcceptanceProof(
  tx: admin.firestore.Transaction, db: admin.firestore.Firestore, input: ProofInput,
): Promise<void> {
  if (input.company?.managedTicketSeriesEnabled !== true || input.dispatch.ticketSeriesId == null) return;
  const invoiceDocId = input.invoiceDocId;
  if (!id(invoiceDocId)) throw new httpsV2.HttpsError('failed-precondition', 'managed_acceptance_invoice_missing');
  const invoiceSnap = await tx.get(db.collection('invoices').doc(invoiceDocId));
  const fields = managedAcceptanceFields({ ...input, invoice: invoiceSnap.exists ? invoiceSnap.data()! : null });
  if (!fields) return;
  const ref = db.collection(MANAGED_ACCEPTANCE_COLLECTION).doc(managedAcceptanceId(
    input.actor.companyId, input.dispatchId, invoiceDocId));
  const existing = await tx.get(ref);
  if (input.result === 'already_accepted') {
    if (!existing.exists || !existing.createTime?.isEqual(existing.updateTime!)) fail('managed_acceptance_proof_missing');
    const proof = existing.data() || {};
    if (Object.entries(fields).some(([key, value]) => proof[key] !== value)) fail('managed_acceptance_replay_conflict');
    return;
  }
  if (existing.exists) fail('managed_acceptance_replay_conflict');
  tx.create(ref, { ...fields, acceptedAt: admin.firestore.FieldValue.serverTimestamp() });
}
