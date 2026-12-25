import { fail, type ImmutableRevisionEnvelope, type StoreResult } from './jobPacketRevisionStore';
import { DISPATCH_BINDING_KEYS, type DispatchBinding } from './dispatchPacketPin';

type Row = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const same = (a: unknown, b: unknown) => !!text(a) && text(a).toLowerCase() === text(b).toLowerCase();

/** An additional pickup may share one active trip only after its original
 * invoice, dispatch birth, owner and pinned multi-haul grant are verified. */
export function authorizeMultiHaulJoin(input: {
  groupId: string; dispatchId: string; record: Row;
  caller: { companyId: string; driverId: string }; jobTypeId: string;
  binding: DispatchBinding; envelope: ImmutableRevisionEnvelope;
  anchorInvoice: Row | null; anchorDispatch: Row | null; anchorBirth: Row | null;
}): StoreResult<{ anchorDispatchId: string }> {
  const { groupId, dispatchId, record, caller, anchorInvoice: invoice, anchorDispatch: anchor, anchorBirth: birth } = input;
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(groupId) || groupId === dispatchId) return fail('invalid_haul_group');
  const type = input.envelope.jobTypes.find(row => row.jobTypeId === input.jobTypeId);
  if (!type?.capabilities.includes('multiHaul')
    || !input.envelope.capabilities.some(row => row.capabilityId === 'multiHaul')) return fail('multi_haul_not_authorized');
  const anchorId = text(invoice?.dispatchId);
  if (!invoice || !anchor || !birth || !anchorId || anchorId === dispatchId
    || invoice.companyId !== caller.companyId || invoice.driverId !== caller.driverId
    || invoice.status !== 'open' || invoice.haulGroupId !== groupId
    || anchor.companyId !== caller.companyId || anchor.driverId !== caller.driverId
    || !['accepted', 'in_progress', 'paused'].includes(text(anchor.status))
    || anchor.invoiceDocId !== groupId || anchor.jobTypeId !== input.jobTypeId
    || anchor.builderOwnership == null || (anchor.builderOwnership as Row).kind !== 'driver'
    || (anchor.builderOwnership as Row).actorId !== caller.driverId
    || birth.dispatchId !== anchorId || birth.companyId !== caller.companyId || birth.driverId !== caller.driverId
    || DISPATCH_BINDING_KEYS.some(key => anchor[key] !== input.binding[key])
    || !same(invoice.wellName, anchor.wellName)) return fail('haul_anchor_unconfirmed');
  if (!same(invoice.hauledTo || invoice.disposal, record.hauledTo || record.disposal)
    || !same(anchor.hauledTo || anchor.disposal, record.hauledTo || record.disposal)) return fail('haul_destination_mismatch');
  if (same(anchor.wellName, record.wellName)) return fail('haul_pickup_not_distinct');
  return { ok: true, anchorDispatchId: anchorId };
}

/** Resolve only a verified group; other simultaneous work stays in the conflict check. */
export function verifiedHaulExclusions(input: Parameters<typeof authorizeMultiHaulJoin>[0] & {
  invoiceId: string; invoice: Row | null; recovery: boolean; jobs: (Row & {id:string})[];
}): string[] {
  const { record, caller, groupId, dispatchId, invoiceId, invoice } = input;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(invoiceId) || invoiceId === groupId ||
      record.companyId !== caller.companyId || record.driverId !== caller.driverId ||
      (record.invoiceDocId && record.invoiceDocId !== invoiceId) ||
      (record.haulGroupId && record.haulGroupId !== groupId) ||
      record.splitGroupId || record.sourceInvoiceDocId || record.type === 'transfer' ||
      record.lockedForTransfer || record.removalState || record.projectId ||
      (input.recovery && !invoice)) return [];
  if (invoice && (invoice.status !== 'open' || invoice.driverId !== caller.driverId ||
      invoice.companyId !== caller.companyId || invoice.dispatchId !== dispatchId ||
      invoice.haulGroupId !== groupId || invoice.previewNotStarted || invoice.closedAt ||
      !same(invoice.wellName,record.wellName) ||
      !same(invoice.hauledTo || invoice.disposal,record.hauledTo || record.disposal))) return [];
  const join = authorizeMultiHaulJoin(input);
  if (!join.ok) return [];
  const ids = [join.anchorDispatchId];
  for (const job of input.jobs) {
    if (job.id === dispatchId || job.id === join.anchorDispatchId || job.haulGroupId !== groupId ||
        job.companyId !== caller.companyId || job.driverId !== caller.driverId ||
        !['accepted','in_progress','paused'].includes(text(job.status))) continue;
    if (!same(job.hauledTo || job.disposal,record.hauledTo || record.disposal) ||
        same(job.wellName,record.wellName) || job.jobTypeId !== input.jobTypeId ||
        DISPATCH_BINDING_KEYS.some(key => job[key] !== input.binding[key])) return [];
    ids.push(job.id);
  }
  return ids;
}
