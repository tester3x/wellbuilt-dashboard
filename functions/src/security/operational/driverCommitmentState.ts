import type { CommitmentJob, NextCommitment } from './driverCommitment';

export const currentDispatchStatuses = ['pending', 'pending_approval', 'accepted', 'in_progress', 'paused'];
const CURRENT = new Set(currentDispatchStatuses);

/** Driver-visible plan only. A next project is not an executable WB-T job. */
export function projectDriverCommitmentState(input: {
  companyId: string; driverId: string; guard: Record<string, unknown> | null; jobs: CommitmentJob[];
}): { queueRevision: number; currentDispatchIds: string[]; next: NextCommitment[] } {
  const { companyId, driverId, guard, jobs } = input;
  if (guard && (guard.companyId !== companyId || guard.driverId !== driverId)) throw new Error('commitment_scope_mismatch');
  const rawNext = Array.isArray(guard?.next) ? guard.next as NextCommitment[] : [];
  const next = rawNext.filter(row => row?.jobKind === 'project'
    && typeof row.commitmentId === 'string' && typeof row.jobId === 'string'
    && Number.isSafeInteger(row.ordinal) && row.ordinal > 0)
    .sort((a, b) => a.ordinal - b.ordinal);
  return { queueRevision: Number.isSafeInteger(guard?.queueRevision) ? Number(guard?.queueRevision) : 0,
    currentDispatchIds: [...new Set(jobs.filter(row => row.companyId === companyId && row.driverId === driverId
      && CURRENT.has(String(row.status))).map(row => row.id))], next };
}
