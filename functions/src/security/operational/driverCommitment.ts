import { createHash } from 'node:crypto';
import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { isReleasedPrePickupPause } from './prePickupPause';

/** Staff and driver births must contend on the same document. The dispatch
 * query also checks pre-existing jobs that predate this guard. */
export const DRIVER_COMMITMENTS_COLLECTION = 'driver_commitments';
const ACTIVE_STATUSES = new Set(['pending', 'pending_approval', 'accepted', 'in_progress', 'paused']);

export interface CommitmentJob {
  id: string;
  companyId?: unknown;
  driverId?: unknown;
  status?: unknown;
  acceptedAt?: unknown;
  startedAt?: unknown;
  invoiceDocId?: unknown;
  splitGroupId?: unknown;
  haulGroupId?: unknown;
  staffBatchId?: unknown;
  projectId?: unknown;
  source?: unknown;
  builderOwnership?: unknown;
  driverCreateAssignedAt?: unknown;
  dispatchLoadGroupId?: unknown;
  chatDispatchRequestId?: unknown;
}

export interface NextCommitment {
  commitmentId: string;
  jobKind: 'project';
  jobId: string;
  ordinal: number;
  /** Complete selected load; promotion still requires a verified server close boundary. */
  draft?: QueuedProjectDraft;
  afterDispatchId?: string;
  dispatchId?: string;
  queuedByUid?: string;
  reviewReason?: string;
}

export interface QueuedProjectDraft {
  pickup: string;
  dropoff: string;
  bbls: number;
  loadCount: number;
  jobTypeId: string;
  projectRevision: number;
  packet: { packageId: string; packetRevision: number; contentHash: string; policyHash: string };
}

/** Validate the selected load rather than treating a project ID as a ready job. */
export function parseQueuedProjectDraft(raw: unknown): Omit<QueuedProjectDraft, 'packet'> &
  { packetRef: { packageId: string; revision: number } } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).some(key => !['pickup', 'dropoff', 'bbls', 'loadCount', 'jobTypeId', 'projectRevision', 'packetRef'].includes(key))) return null;
  const pickup = typeof row.pickup === 'string' ? row.pickup.trim() : '';
  const dropoff = typeof row.dropoff === 'string' ? row.dropoff.trim() : '';
  const jobTypeId = typeof row.jobTypeId === 'string' ? row.jobTypeId.trim() : '';
  const packetRef = row.packetRef as Record<string, unknown> | null;
  if (!pickup || pickup.length > 200 || !dropoff || dropoff.length > 200
    || !/^[A-Za-z0-9_-]{1,120}$/.test(jobTypeId)
    || typeof row.bbls !== 'number' || !Number.isFinite(row.bbls) || row.bbls <= 0 || row.bbls > 1_000_000
    || !Number.isInteger(row.loadCount) || Number(row.loadCount) < 1 || Number(row.loadCount) > 20
    || !Number.isSafeInteger(row.projectRevision) || Number(row.projectRevision) < 0
    || !packetRef || typeof packetRef !== 'object' || Array.isArray(packetRef)
    || Object.keys(packetRef).some(key => !['packageId', 'revision'].includes(key))
    || typeof packetRef.packageId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(packetRef.packageId)
    || !Number.isSafeInteger(packetRef.revision) || Number(packetRef.revision) < 1) return null;
  return { pickup, dropoff, bbls: row.bbls, loadCount: Number(row.loadCount), jobTypeId,
    projectRevision: Number(row.projectRevision),
    packetRef: { packageId: packetRef.packageId, revision: Number(packetRef.revision) } };
}

function sameQueuedDraft(a: QueuedProjectDraft | undefined, b: QueuedProjectDraft): boolean {
  return !!a && a.pickup === b.pickup && a.dropoff === b.dropoff && a.bbls === b.bbls
    && a.loadCount === b.loadCount && a.jobTypeId === b.jobTypeId && a.projectRevision === b.projectRevision
    && a.packet?.packageId === b.packet.packageId && a.packet.packetRevision === b.packet.packetRevision
    && a.packet.contentHash === b.packet.contentHash && a.packet.policyHash === b.packet.policyHash;
}

export function planNextCommitment(input: {
  currentJobs: CommitmentJob[];
  existingNext: NextCommitment[];
  companyId: string;
  driverId: string;
  requestId: string;
  jobId: string;
  draft: QueuedProjectDraft;
  queuedByUid: string;
  revision: number;
  expectedRevision: number;
}): { ok: true; result: 'queued' | 'already_queued'; next: NextCommitment[]; revision: number }
  | { ok: false; reason: string } {
  const { currentJobs, existingNext, companyId, driverId, requestId, jobId, draft, queuedByUid, revision, expectedRevision } = input;
  const replay = existingNext.find(row => row.commitmentId === requestId);
  if (replay) return replay.jobId === jobId && replay.queuedByUid === queuedByUid && sameQueuedDraft(replay.draft, draft)
    ? { ok: true, result: 'already_queued', next: existingNext, revision }
    : { ok: false, reason: 'queue_request_reused' };
  if (revision !== expectedRevision) return { ok: false, reason: 'stale_queue_revision' };
  const active = currentJobs.filter(job => job.companyId === companyId && job.driverId === driverId
    && ACTIVE_STATUSES.has(String(job.status || '')));
  if (!active.length) return { ok: false, reason: 'no_current_commitment' };
  if (currentJobs.some(job => job.companyId === companyId && job.driverId === driverId
    && ACTIVE_STATUSES.has(String(job.status || '')) && job.projectId === jobId)) {
    return { ok: false, reason: 'job_already_current' };
  }
  if (existingNext.length >= 20) return { ok: false, reason: 'queue_full' };
  if (existingNext.some(row => row.jobKind === 'project' && row.jobId === jobId)) return { ok: false, reason: 'job_already_queued' };
  if (existingNext.length === 0 && active.length !== 1) return { ok: false, reason: 'current_family_requires_review' };
  const afterDispatchId = existingNext.length ? existingNext[existingNext.length - 1].dispatchId : active[0].id;
  if (!afterDispatchId) return { ok: false, reason: 'queue_predecessor_requires_review' };
  return { ok: true, result: 'queued', revision: revision + 1,
    next: [...existingNext, { commitmentId: requestId, jobKind: 'project', jobId,
      ordinal: existingNext.length + 1, draft, afterDispatchId,
      dispatchId: queuedDispatchId(companyId, driverId, requestId), queuedByUid }] };
}

export function commitmentDocumentId(companyId: string, driverId: string): string {
  return createHash('sha256').update(`${companyId.length}:${companyId}${driverId.length}:${driverId}`).digest('hex');
}

export function queuedDispatchId(companyId: string, driverId: string, commitmentId: string): string {
  return 'queue_' + createHash('sha256').update(`${companyId.length}:${companyId}${driverId.length}:${driverId}${commitmentId.length}:${commitmentId}`).digest('hex');
}

type CommitmentInput = { companyId: string; driverId: string; dispatchId: string; splitGroupId?: string;
  staffBatchId?: string; verifiedHaulGroupId?: string; verifiedHaulAnchorId?: string;
  allowPendingStaffAssignment?: boolean; allowPendingDriverPlan?: boolean;
  allowDriverStartWithWaitingJobs?: boolean; source: 'staff' | 'driver' };

export function isWaitingDispatch(job: CommitmentJob): boolean {
  return (job.status === 'pending' || job.status === 'pending_approval')
    && !job.acceptedAt && !job.startedAt && !job.invoiceDocId;
}

function canWaitIndependently(input: CommitmentInput): boolean {
  return input.source === 'staff' ? input.allowPendingStaffAssignment === true : input.allowPendingDriverPlan === true;
}

export function conflictingCommitment(jobs: CommitmentJob[], input: CommitmentInput): string | null {
  const group = input.splitGroupId?.trim() || '';
  for (const job of jobs) {
    if (job.companyId !== input.companyId || job.driverId !== input.driverId || job.id === input.dispatchId
      || !ACTIVE_STATUSES.has(String(job.status || ''))) continue;
    // Planned split stops are one job family. A different independent job is
    // never silently made current or queued behind it.
    if (group && job.splitGroupId === group) continue;
    // Verified advance assignments and drawer plans can exist as pending work.
    // The accept transaction still checks whether execution may start.
    if (canWaitIndependently(input)) continue;
    // Use the same server-verified release as the accept gate. A legacy or
    // loaded pause remains an active commitment even if its stage says paused.
    if (input.source === 'driver' && input.allowDriverStartWithWaitingJobs
      && (isWaitingDispatch(job) || isReleasedPrePickupPause({ ...job }))) continue;
    if (input.source === 'driver' && input.verifiedHaulGroupId && input.verifiedHaulAnchorId
      && (job.id === input.verifiedHaulAnchorId || job.haulGroupId === input.verifiedHaulGroupId)) continue;
    // A declared staff multi-well action is one intentional commitment family.
    // An unrelated staff create must conflict just like a driver create.
    if (input.source === 'staff' && input.staffBatchId && job.staffBatchId === input.staffBatchId) continue;
    return job.id;
  }
  return null;
}

export async function reserveDriverCommitment(
  tx: Transaction, fs: Firestore,
  input: CommitmentInput,
): Promise<string | null> {
  const guard = fs.collection(DRIVER_COMMITMENTS_COLLECTION).doc(commitmentDocumentId(input.companyId, input.driverId));
  const guardState = await tx.get(guard);
  // A single-field query needs no new index. Filter company and terminal state
  // in the decision function; the server's canonical driverId is authoritative.
  const snapshot = await tx.get(fs.collection('dispatches').where('driverId', '==', input.driverId));
  const jobs = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  const strict = { ...input, allowPendingStaffAssignment: false, allowPendingDriverPlan: false };
  const existing = conflictingCommitment(jobs, { ...strict, allowDriverStartWithWaitingJobs: false });
  if (existing && !canWaitIndependently(input)) {
    const conflict = conflictingCommitment(jobs, strict);
    if (conflict) return conflict;
  }
  // The transaction also reads the shared guard. Do not replace an active
  // dispatch or the predecessor used by queued-project promotion.
  const existingNext = guardState.data?.()?.next;
  tx.set(guard, {
    companyId: input.companyId,
    driverId: input.driverId,
    ...(!existing && !(Array.isArray(existingNext) && existingNext.length) ? { lastDispatchId: input.dispatchId } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return null;
}
