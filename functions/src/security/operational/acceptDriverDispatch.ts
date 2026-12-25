import { fail, revisionDocId, type StoreResult } from './jobPacketRevisionStore';
import { hasPickupCustodyEvidence, isReleasedPrePickupPause } from './prePickupPause';
import {
  DISPATCH_BINDING_KEYS,
  loadVerifiedRevisionFromData,
  parseDispatchId,
  parsePacketRef,
  requireCompleteBinding,
  verifyDispatchPinsAgainstEnvelope,
} from './dispatchPacketPin';

export const ACCEPT_DRIVER_DISPATCH_CALLABLE = 'acceptDriverDispatch';
export const ACCEPTABLE_FROM = Object.freeze(['pending', 'paused', 'accepted', 'in_progress'] as const);
export const ACCEPT_TARGETS = Object.freeze(['accepted', 'in_progress'] as const);

export type AcceptDecision =
  | {
      ok: true;
      result: 'accepted' | 'already_accepted';
      status: 'accepted' | 'in_progress';
      loadsCompleted: number;
      incrementLoads: boolean;
      stampAcceptedAt: boolean;
      stampStartedAt: boolean;
      invoiceDocId?: string;
      invoiceNumber?: string;
    }
  | { ok: false; reason: string; field?: string };

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function isTarget(v: unknown): v is 'accepted' | 'in_progress' {
  return v === 'accepted' || v === 'in_progress';
}

/** Invoked after the dispatch is read in the accept transaction. */
export function removalBlocksAccept(existing: Record<string, unknown>, requestedInvoiceId: unknown): boolean {
  if (existing.removalState !== 'after_current_load') return false;
  const from = str(existing.status).toLowerCase() || 'pending';
  const currentInvoice = str(existing.invoiceDocId);
  const requestedInvoice = str(requestedInvoiceId);
  return from === 'pending' || (from === 'paused'
    && (!currentInvoice || (!!requestedInvoice && requestedInvoice !== currentInvoice)));
}

export function evaluateAcceptDriverDispatch(input: {
  dispatchId: unknown;
  caller: { driverId: string; companyId: string } | null;
  existing: Record<string, unknown> | null;
  previousInvoice?: Record<string, unknown> | null;
  invoiceDocId?: unknown;
  invoiceNumber?: unknown;
  targetStatus?: unknown;
}): AcceptDecision {
  const id = parseDispatchId(input.dispatchId);
  if (!id.ok) return id;
  const driverId = str(input.caller?.driverId);
  const companyId = str(input.caller?.companyId);
  if (!driverId || !companyId) return fail('unauthenticated_driver');
  if (!input.existing) return fail('not_found');
  const bound = requireCompleteBinding(input.existing);
  if (!bound.ok) return bound;
  const jobCompany = str(input.existing.companyId);
  if (!jobCompany || jobCompany !== companyId) return fail('wrong_company');
  const assigned = str(input.existing.driverId);
  if (!assigned || assigned !== driverId) return fail('other_driver');

  const from = str(input.existing.status).toLowerCase() || 'pending';
  if (!(ACCEPTABLE_FROM as readonly string[]).includes(from)) return fail('invalid_status', from);

  // This decision runs inside the same Firestore transaction as staff undo
  // and the closed-invoice removal boundary. A stale client cannot start the
  // next load after Dispatch marks this assignment for removal.
  if (removalBlocksAccept(input.existing, input.invoiceDocId)) return fail('finishing_last_load');

  const requested = isTarget(input.targetStatus) ? input.targetStatus : 'accepted';
  let status: 'accepted' | 'in_progress' = requested;
  if (from === 'paused' && requested === 'accepted') status = 'in_progress';
  if (from === 'in_progress') status = 'in_progress';
  if (from === 'accepted' && requested === 'accepted') status = 'accepted';

  const invoiceDocId = str(input.invoiceDocId) || undefined;
  const invoiceNumber = str(input.invoiceNumber) || undefined;
  const existingInvoice = str(input.existing.invoiceDocId);
  const loads = typeof input.existing.loadsCompleted === 'number' && Number.isFinite(input.existing.loadsCompleted)
    ? Math.max(0, Math.trunc(input.existing.loadsCompleted))
    : 0;
  const loadCount = Number(input.existing.loadCount ?? 1);
  const prior = input.previousInvoice;
  const validNextLoad = from === 'pending' && Number.isInteger(loadCount) && loadCount > 1 &&
    loads >= 1 && loads < loadCount && prior?.status === 'closed' &&
    prior?.companyId === companyId && prior?.dispatchId === id.dispatchId;
  if (invoiceDocId && existingInvoice && existingInvoice !== invoiceDocId) {
    if (!validNextLoad) return fail('invoice_conflict');
  }

  const already =
    (from === 'accepted' && status === 'accepted') ||
    (from === 'in_progress' && status === 'in_progress');
  const firstStart = from === 'pending' || from === 'paused';
  return {
    ok: true,
    result: already ? 'already_accepted' : 'accepted',
    status,
    loadsCompleted: firstStart && !already ? loads + 1 : loads,
    incrementLoads: firstStart && !already,
    stampAcceptedAt: !input.existing.acceptedAt,
    stampStartedAt: status === 'in_progress',
    invoiceDocId: invoiceDocId || existingInvoice || undefined,
    invoiceNumber: invoiceNumber || str(input.existing.invoiceNumber) || undefined,
  };
}

export const ACCEPT_REQUEST_KEYS = Object.freeze([
  'dispatchId',
  'invoiceDocId',
  'invoiceNumber',
  'targetStatus',
  'deviceId',
  'parkedReviewStart',
  'haulGroupId',
  'recoverHaul',
] as const);

export function planParkedReviewStart(
  request: unknown, invoice: Record<string, unknown> | null, dispatchId: string,
  caller: { driverId: string; companyId: string },
) {
  const intent = request as { pausedAt?: unknown; startedAt?: unknown } | null;
  if (!intent || Object.keys(intent).length !== 2 || typeof intent.pausedAt !== 'string' || typeof intent.startedAt !== 'string'
    || !Number.isFinite(Date.parse(intent.pausedAt)) || !Number.isFinite(Date.parse(intent.startedAt))
    || Date.parse(intent.startedAt) < Date.parse(intent.pausedAt)
    || Date.parse(intent.startedAt) > Date.now() + 5 * 60_000) return fail('invalid_parked_review_start');
  if (!invoice || invoice.dispatchId !== dispatchId || invoice.companyId !== caller.companyId
    || (invoice.driverId || invoice.driverHash) !== caller.driverId) return fail('invoice_conflict');
  if (invoice.status !== 'open' || invoice.lockedForTransfer || invoice.pendingTransfer || invoice.activeTransferRequestId) {
    return fail('parked_review_invoice_unavailable');
  }
  if (invoice.startedFromParkedAt === intent.pausedAt && invoice.previewNotStarted === false && invoice.driverState !== 'paused') {
    return { ok: true as const, patch: null };
  }
  const timeline = Array.isArray(invoice.timeline) ? invoice.timeline : [];
  if (invoice.driverState !== 'paused' || !timeline.every(event => event?.type === 'pause')
    || timeline.at(-1)?.timestamp !== intent.pausedAt || (invoice.pauseReason && invoice.pauseReason !== 'parked_job_review')
    || invoice.packetId || invoice.packetSentAt || invoice.ticketNumber || (Array.isArray(invoice.tickets) && invoice.tickets.length)
    || Number(invoice.totalBBL) > 0 || invoice.enRouteLeg === 'dropoff' || invoice.transferSourceDocId
    || invoice.haulGroupId || Number(invoice.dispatchSplitSequence || 1) > 1) return fail('parked_review_invoice_changed');
  const departure = { type: 'depart', timestamp: intent.startedAt, lat: null, lng: null,
    source: 'app', locationName: str(invoice.wellName) || null, leg: 1 };
  return { ok: true as const, patch: { startedFromParkedAt: intent.pausedAt, previewNotStarted: false,
    driverState: 'en_route', pauseReason: null, lastPausedAt: null, enRouteLeg: 'pickup', currentLeg: 1,
    prevPhaseBeforeEnRoute: 'job_summary', enRouteDestName: str(invoice.wellName),
    enRouteDestLat: invoice.expectedLat ?? null, enRouteDestLng: invoice.expectedLng ?? null,
    invoiceStartedAt: intent.startedAt, timeline: [departure],
    departedEvent: { timestamp: intent.startedAt, lat: 0, lng: 0 },
  } };
}

export async function runAcceptDriverDispatch(input: {
  dispatchId: unknown;
  caller: { driverId: string; companyId: string } | null;
  invoiceDocId?: unknown;
  invoiceNumber?: unknown;
  targetStatus?: unknown;
  parkedReviewStart?: unknown;
  getDispatch: (id: string) => Promise<Record<string, unknown> | null>;
  getInvoice?: (id: string) => Promise<Record<string, unknown> | null>;
  getRevision: (id: string) => Promise<{ exists: boolean; data?: Record<string, unknown> }>;
  getCompany?: (id: string) => Promise<Record<string, unknown> | null>;
  verifyStart?: (data: {
    dispatchId: string; dispatch: Record<string, unknown>; invoiceDocId?: string;
    jobTypeId: string; envelope: import('./jobPacketRevisionStore').ImmutableRevisionEnvelope;
    binding: import('./dispatchPacketPin').DispatchBinding;
  }) => Promise<void>;
  stageManagedAcceptance?: (verified: {
    dispatchId: string;
    invoiceDocId?: string;
    dispatch: Record<string, unknown>;
    company: Record<string, unknown> | null;
    jobTypeId: string;
    result: 'accepted' | 'already_accepted';
  }) => Promise<void>;
  applyUpdate: (id: string, patch: Record<string, unknown>) => void;
  applyInvoiceStart?: (id: string, patch: Record<string, unknown>) => void;
}): Promise<StoreResult<{ result: 'accepted' | 'already_accepted'; status: string; dispatchId: string; revisionDocId: string; parkedReviewStartedAt?: string }>> {
  const id = parseDispatchId(input.dispatchId);
  if (!id.ok) return id;
  if (!input.caller?.driverId || !input.caller.companyId) return fail('unauthenticated_driver');
  const existing = await input.getDispatch(id.dispatchId);
  const existingInvoiceId = str(existing?.invoiceDocId);
  const nextInvoiceId = str(input.invoiceDocId);
  const previousInvoice = existingInvoiceId && nextInvoiceId && existingInvoiceId !== nextInvoiceId &&
    str(existing?.status).toLowerCase() === 'pending' && input.getInvoice
    ? await input.getInvoice(existingInvoiceId) : null;
  const decided = evaluateAcceptDriverDispatch({
    dispatchId: id.dispatchId,
    caller: input.caller,
    existing,
    previousInvoice,
    invoiceDocId: input.invoiceDocId,
    invoiceNumber: input.invoiceNumber,
    targetStatus: input.targetStatus,
  });
  if (!decided.ok) return decided;
  if (!existing) return fail('not_found');
  const bound = requireCompleteBinding(existing);
  if (!bound.ok) return bound;
  const selector = parsePacketRef({
    packageId: bound.binding.packageId,
    revision: bound.binding.packetRevision,
  });
  if (!selector.ok) return selector;
  const revId = revisionDocId(input.caller.companyId, selector.packetRef.packageId, selector.packetRef.revision);
  const revSnap = await input.getRevision(revId);
  const loaded = await loadVerifiedRevisionFromData(
    revSnap.exists,
    revSnap.data,
    input.caller.companyId,
    selector.packetRef,
  );
  if (!loaded.ok) return loaded;
  const companyData = input.getCompany ? await input.getCompany(input.caller.companyId) : null;
  const customJobTypes = Array.isArray(companyData?.customJobTypes) ? companyData!.customJobTypes : undefined;
  const pins = verifyDispatchPinsAgainstEnvelope(existing, loaded.envelope, input.caller.companyId, customJobTypes);
  if (!pins.ok) return pins;
  let parkedInvoicePatch: Record<string, unknown> | null = null;
  let parkedReviewStartedAt: string | undefined;
  if (input.parkedReviewStart !== undefined) {
    if (!nextInvoiceId || decided.status !== 'in_progress' || (existingInvoiceId && existingInvoiceId !== nextInvoiceId)
      || !input.getInvoice || !input.applyInvoiceStart) return fail('invoice_conflict');
    const invoice = await input.getInvoice(nextInvoiceId);
    const start = planParkedReviewStart(input.parkedReviewStart, invoice, id.dispatchId, input.caller);
    if (!start.ok) return start;
    if (start.patch && (hasPickupCustodyEvidence(existing) || existing.removalState || existing.sourceInvoiceDocId)) {
      return fail('parked_review_dispatch_changed');
    }
    parkedInvoicePatch = start.patch;
    parkedReviewStartedAt = str(start.patch?.invoiceStartedAt || invoice?.invoiceStartedAt);
    if (!parkedReviewStartedAt) return fail('parked_review_invoice_changed');
  }
  const revisionDocIdStr = loaded.revisionDocId;
  await input.verifyStart?.({ dispatchId: id.dispatchId, dispatch: existing, invoiceDocId: decided.invoiceDocId,
    jobTypeId: pins.resolvedJobType.jobTypeId, envelope: loaded.envelope, binding: pins.binding });
  await input.stageManagedAcceptance?.({ dispatchId: id.dispatchId, invoiceDocId: decided.invoiceDocId,
    dispatch: existing, company: companyData, jobTypeId: pins.resolvedJobType.jobTypeId,
    result: decided.result });
  if (parkedInvoicePatch) input.applyInvoiceStart!(nextInvoiceId, parkedInvoicePatch);
  const resumePatch = parkedInvoicePatch || (decided.status === 'in_progress' && isReleasedPrePickupPause(existing)) ? {
    prePickupHardPause: false,
    driverStage: 'en_route_pickup',
    stageUpdatedAt: Math.max(Date.now(), Number(existing.stageUpdatedAt) || 0),
  } : null;
  if (decided.result === 'already_accepted') {
    if (resumePatch) input.applyUpdate(id.dispatchId, { ...resumePatch,
      ...(parkedInvoicePatch && !existingInvoiceId ? { invoiceDocId: nextInvoiceId } : {}),
    });
    return {
      ok: true,
      result: 'already_accepted',
      status: decided.status,
      dispatchId: id.dispatchId,
      revisionDocId: revisionDocIdStr,
      ...(parkedReviewStartedAt ? { parkedReviewStartedAt } : {}),
    };
  }
  const patch: Record<string, unknown> = {
    status: decided.status,
    loadsCompleted: parkedInvoicePatch && existing.status === 'paused' && existingInvoiceId === nextInvoiceId
      && Number(existing.loadsCompleted) > 0 ? existing.loadsCompleted : decided.loadsCompleted,
    ...resumePatch,
  };
  if (decided.stampAcceptedAt) patch.acceptedAt = true;
  if (decided.stampStartedAt) patch.startedAt = true;
  if (decided.invoiceDocId) patch.invoiceDocId = decided.invoiceDocId;
  if (decided.invoiceNumber) patch.invoiceNumber = decided.invoiceNumber;
  for (const key of DISPATCH_BINDING_KEYS) {
    delete patch[key];
  }
  delete patch.companyId;
  delete patch.driverId;
  delete patch.jobType;
  delete patch.wellName;
  delete patch.ndicWellName;
  input.applyUpdate(id.dispatchId, patch);
  return {
    ok: true,
    result: 'accepted',
    status: decided.status,
    dispatchId: id.dispatchId,
    revisionDocId: revisionDocIdStr,
    ...(parkedReviewStartedAt ? { parkedReviewStartedAt } : {}),
  };
}
