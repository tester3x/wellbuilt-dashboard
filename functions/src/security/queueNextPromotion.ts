import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { ASSIGNMENT_OUTBOX } from './operational/assignmentChat';
import { commitmentDocumentId, conflictingCommitment, type NextCommitment } from './operational/driverCommitment';
import { decideResolve, type ShiftAuthorityRecord } from './operational/shiftAuthority';
import { DISPATCH_CREATE_ALLOWLIST, evaluateStaffWriteDispatch, pickDispatchFields } from './operational/staffWriteDispatch';
import { dispatchBindingsEqual, loadVerifiedRevisionFromData, resolveCanonicalJobType,
  stampDispatchBinding } from './operational/dispatchPacketPin';
import { REVISION_COLLECTION, revisionDocId } from './operational/jobPacketRevisionStore';
import { hasGovernedTicketRevision } from './ticketCorrectionProof';
import { pinnedQueuedProjectSeries } from './operational/numberSeriesSelection';

type PromotionResult = { state: 'none' | 'waiting' | 'promoted' | 'review'; reason?: string; dispatchId?: string };
/** Server-only collection. No producer exists yet: missing proof must hold. */
export const QUEUE_CLOSE_RECEIPTS = 'dispatch_close_receipts';
const terminal = (value: unknown) => value === 'completed';
const closed = (value: unknown) => value === 'closed';

/** Rechecked from durable server records on either arrival order of close and
 * dispatch completion. The queue guard serializes this with staff/driver births. */
export async function promoteQueueAfterDispatch(afterDispatchId: string): Promise<PromotionResult> {
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(afterDispatchId)) return { state: 'none' };
  const fs = admin.firestore();
  const afterRef = fs.collection('dispatches').doc(afterDispatchId);
  const seed = await afterRef.get();
  const seedJob = seed.data() || {};
  const companyId = String(seedJob.companyId || '');
  const driverId = String(seedJob.driverId || '');
  if (!seed.exists || !companyId || !driverId) return { state: 'none' };
  const profileSnap = await admin.database().ref(`drivers/profiles/${driverId}`).once('value');
  const profile = profileSnap.exists() ? profileSnap.val() || {} : {};
  const guardRef = fs.collection('driver_commitments').doc(commitmentDocumentId(companyId, driverId));
  return fs.runTransaction(async tx => {
    const [guardSnap, afterSnap, shiftSnap, jobs, invoices] = await Promise.all([
      tx.get(guardRef), tx.get(afterRef), tx.get(fs.collection('driver_shift_authority').doc(driverId)),
      tx.get(fs.collection('dispatches').where('driverId', '==', driverId).limit(501)),
      tx.get(fs.collection('invoices').where('dispatchId', '==', afterDispatchId).limit(501)),
    ]);
    const guard = guardSnap.data() || {};
    const next = Array.isArray(guard.next) ? guard.next as NextCommitment[] : [];
    const first = next[0];
    if (!first || first.afterDispatchId !== afterDispatchId || guard.lastDispatchId !== afterDispatchId)
      return { state: 'none' };
    if (guard.companyId !== companyId || guard.driverId !== driverId) return { state: 'review', reason: 'commitment_scope_mismatch' };
    const after = afterSnap.data() || {};
    if (after.companyId !== companyId || after.driverId !== driverId) return { state: 'review', reason: 'current_scope_mismatch' };
    const revision = Number.isSafeInteger(guard.queueRevision) ? Number(guard.queueRevision) : 0;
    const review = (reason: string): PromotionResult => {
      if (first.reviewReason !== reason) tx.update(guardRef, { next: [{ ...first, reviewReason: reason }, ...next.slice(1)],
        queueRevision: revision + 1, updatedAt: FieldValue.serverTimestamp() });
      return { state: 'review', reason };
    };
    if (!terminal(after.status)) return { state: 'waiting', reason: 'current_dispatch_not_completed' };
    if (invoices.size > 500) return review('invoice_scan_limit');
    if (invoices.docs.some(row => row.data().companyId !== companyId)) return review('invoice_scope_mismatch');
    const sameCompanyInvoices = invoices.docs.filter(row => row.data().companyId === companyId);
    if (!sameCompanyInvoices.length || sameCompanyInvoices.some(row => !closed(row.data().status)))
      return { state: 'waiting', reason: 'current_invoice_not_closed' };
    // Authenticated phone status writes are not proof that ticket and JSA
    // closure succeeded. A separate governed server verifier must attest each
    // invoice before an automatic successor can be born. No such producer is
    // deployed yet, so existing closes safely enter Dispatch review.
    const receipts = await Promise.all(sameCompanyInvoices.map(row =>
      tx.get(fs.collection(QUEUE_CLOSE_RECEIPTS).doc(row.id))));
    if (receipts.some((receipt, index) => {
      const proof = receipt.data() || {};
      return !receipt.exists || proof.status !== 'verified'
        || proof.invoiceId !== sameCompanyInvoices[index].id
        || proof.dispatchId !== afterDispatchId || proof.companyId !== companyId
        || proof.driverId !== driverId || proof.ticketVerified !== true
        || !['acknowledged', 'not_required'].includes(String(proof.jsaState || ''));
    })) return review('close_authority_unverified');
    // A phone-writable ticket document is not proof of submission. WB-T's
    // submitTicket callable creates the ticket and this server-only proof in
    // one batch. A governed correction advances the server-only receipt in
    // the same commit as the ticket; a direct ticket edit does not.
    const ticketLinks = sameCompanyInvoices.flatMap(invoice => {
      const summaries = invoice.data().ticketSummaries;
      if (!Array.isArray(summaries) || !summaries.length || summaries.length > 100) return [];
      return summaries.map(summary => ({ invoiceId: invoice.id,
        ticketId: String(summary?.docId || ''), ticketNumber: String(summary?.ticketNumber || '') }));
    });
    if (ticketLinks.length === 0 || sameCompanyInvoices.some(invoice =>
      !Array.isArray(invoice.data().ticketSummaries) || !invoice.data().ticketSummaries.length
      || invoice.data().ticketSummaries.length > 100)
      || ticketLinks.some(link => !/^[A-Za-z0-9_-]{1,120}$/.test(link.ticketId) || !link.ticketNumber)
      || new Set(ticketLinks.map(link => link.ticketId)).size !== ticketLinks.length)
      return review('ticket_submit_unverified');
    const submitted = await Promise.all(ticketLinks.map(async link => ({ link,
      ticket: await tx.get(fs.collection('tickets').doc(link.ticketId)),
      proof: await tx.get(fs.collection('ticket_submit_receipts').doc(link.ticketId)),
    })));
    if (submitted.some(({ link, ticket, proof }) => {
      const t = ticket.data() || {}, p = proof.data() || {};
      const createdTogether = ticket.createTime && proof.createTime
        && ticket.createTime.isEqual(proof.createTime);
      const governedRevision = hasGovernedTicketRevision(ticket, proof, p);
      return !ticket.exists || !proof.exists || !createdTogether || !governedRevision
        || p.schemaVersion !== 1 || p.ticketId !== link.ticketId
        || p.ticketNumber !== link.ticketNumber || t.ticketNumber !== link.ticketNumber
        || p.invoiceDocId !== link.invoiceId || t.invoiceDocId !== link.invoiceId
        || p.dispatchId !== afterDispatchId || t.dispatchId !== afterDispatchId
        || p.companyId !== companyId || t.companyId !== companyId
        || p.driverId !== driverId || t.driverId !== driverId;
    })) return review('ticket_submit_unverified');
    if (jobs.size > 500) return review('driver_dispatch_scan_limit');
    if (!first.draft || !first.dispatchId || !first.queuedByUid || first.jobKind !== 'project'
      || first.ordinal !== 1) return review('incomplete_queue_entry');
    if (!profileSnap.exists() || profile.active === false || profile.companyId !== companyId)
      return review('driver_profile_changed');
    const shift = decideResolve((shiftSnap.data() || null) as ShiftAuthorityRecord | null, { companyId, driverId });
    if (shift.state !== 'open') return review('driver_off_shift');
    const active = jobs.docs.map(row => ({ id: row.id, ...row.data() }));
    if (conflictingCommitment(active, { companyId, driverId, dispatchId: first.dispatchId, source: 'staff' }))
      return review('competing_driver_commitment');
    const projectRef = fs.collection('projects').doc(first.jobId);
    const packetRef = fs.collection(REVISION_COLLECTION).doc(revisionDocId(companyId,
      first.draft.packet.packageId, first.draft.packet.packetRevision));
    const dispatchRef = fs.collection('dispatches').doc(first.dispatchId);
    const outboxRef = fs.collection(ASSIGNMENT_OUTBOX).doc(first.dispatchId);
    const [projectSnap, packetSnap, dispatchSnap, outboxSnap] = await Promise.all([
      tx.get(projectRef), tx.get(packetRef), tx.get(dispatchRef), tx.get(outboxRef),
    ]);
    const project = projectSnap.data() || {};
    if (!projectSnap.exists || project.companyId !== companyId || project.status !== 'active'
      || (Number.isSafeInteger(project.revision) ? Number(project.revision) : 0) !== first.draft.projectRevision)
      return review('project_changed');
    const verified = await loadVerifiedRevisionFromData(packetSnap.exists, packetSnap.data(), companyId,
      { packageId: first.draft.packet.packageId, revision: first.draft.packet.packetRevision });
    if (!verified.ok || !dispatchBindingsEqual(first.draft.packet, stampDispatchBinding(verified.envelope)))
      return review('packet_changed');
    const companySnap = await tx.get(fs.collection('companies').doc(companyId));
    const companyData = companySnap.data() || {};
    let series: { ticketSeriesId?: string; invoiceSeriesId?: string };
    try { series = pinnedQueuedProjectSeries(project, companyData); }
    catch { return review('queued_project_series_unpinned'); }
    for (const [field, kind] of [['ticketSeriesId', 'ticket'], ['invoiceSeriesId', 'invoice']] as const) {
      const seriesId = series[field];
      if (!seriesId) continue;
      const snap = await tx.get(fs.collection('numberSeries').doc(seriesId));
      if (!snap.exists || snap.data()?.companyId !== companyId || snap.data()?.kind !== kind || snap.data()?.active !== true)
        return review('queued_project_series_unavailable');
    }
    const customTypes = Array.isArray(companySnap.data()?.customJobTypes) ? companySnap.data()?.customJobTypes : undefined;
    const kind = resolveCanonicalJobType(first.draft.jobTypeId, verified.envelope.jobTypes, customTypes);
    if (!kind.ok || (project.jobType === 'pw') !== (kind.jobTypeId === 'pw')) return review('job_type_changed');
    if (dispatchSnap.exists || outboxSnap.exists) return review('queued_dispatch_id_collision');
    const name = String(profile.legalName || profile.displayName || '').trim();
    if (!name) return review('driver_name_unresolved');
    const record: Record<string, unknown> = {
      companyId, driverId, driverHash: driverId, driverName: name, driverFirstName: name.split(/\s+/)[0],
      wellName: first.draft.pickup, ndicWellName: first.draft.pickup,
      disposal: first.draft.dropoff, bbls: first.draft.bbls, loadCount: first.draft.loadCount,
      jobType: kind.jobTypeId === 'pw' ? 'pw' : 'service', jobTypeId: kind.jobTypeId,
      ...(project.serviceType ? { serviceType: project.serviceType } : {}),
      ...(project.operatorName ? { operator: project.operatorName } : {}),
      projectId: first.jobId, status: 'pending', priority: 500, assignedBy: first.queuedByUid,
      ...series,
    };
    const decided = evaluateStaffWriteDispatch({ op: 'create', job: null, record,
      callerCompanyId: companyId, isPlatformAdmin: false });
    if (!decided.ok) return review('governed_birth_rejected');
    const fields = pickDispatchFields(record, DISPATCH_CREATE_ALLOWLIST);
    delete fields.companyId;
    tx.create(dispatchRef, { ...fields, ...stampDispatchBinding(verified.envelope),
      companyId, status: 'pending', assignedAt: FieldValue.serverTimestamp(),
      builderOwnership: { kind: 'staff', actorId: first.queuedByUid } });
    tx.create(outboxRef, { dispatchId: first.dispatchId, companyId, driverId,
      status: 'pending', createdAt: FieldValue.serverTimestamp() });
    tx.update(guardRef, { next: next.slice(1).map((row, index) => ({ ...row, ordinal: index + 1 })),
      queueRevision: revision + 1, lastDispatchId: first.dispatchId,
      lastPromotedCommitmentId: first.commitmentId, updatedAt: FieldValue.serverTimestamp() });
    return { state: 'promoted', dispatchId: first.dispatchId };
  });
}

export const onQueueCurrentInvoiceWritten = onDocumentWritten({ document: 'invoices/{invoiceId}',
  region: 'us-central1', retry: true }, async event => {
  const after = event.data?.after.data();
  if (!after || after.status !== 'closed' || !after.dispatchId) return;
  await promoteQueueAfterDispatch(String(after.dispatchId));
});

export const onQueueCurrentDispatchUpdated = onDocumentUpdated({ document: 'dispatches/{dispatchId}',
  region: 'us-central1', retry: true }, async event => {
  if (event.data?.after.data()?.status !== 'completed') return;
  await promoteQueueAfterDispatch(event.params.dispatchId);
});

/** Future server verifier may create a receipt after an offline close replay. */
export const onQueueCloseReceiptCreated = onDocumentCreated({ document: `${QUEUE_CLOSE_RECEIPTS}/{invoiceId}`,
  region: 'us-central1', retry: true }, async event => {
  const dispatchId = event.data?.data()?.dispatchId;
  if (typeof dispatchId === 'string') await promoteQueueAfterDispatch(dispatchId);
});
