import { createHash } from 'node:crypto';

export const ASSIGNMENT_OUTBOX = 'dispatch_assignment_outbox';

const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);

/** A staff-created dispatch and its chat event share one immutable identity. */
export function assignmentMessageId(dispatchId: string): string {
  return 'assignment_' + createHash('sha256').update(dispatchId).digest('hex');
}

export function assignmentText(job: Record<string, unknown>, dispatchId: string): string {
  const title = String(job.ndicWellName || job.wellName || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const type = job.jobType === 'service' ? 'Service work' : 'Production water';
  return `New ${type} job: ${title} · Dispatch ${dispatchId}`;
}

export function validAssignmentOutbox(dispatchId: string, row: Record<string, unknown>, job: Record<string, unknown>): boolean {
  return validId(dispatchId) && row.dispatchId === dispatchId && validId(row.companyId) && validId(row.driverId)
    && row.status === 'pending' && job.companyId === row.companyId && job.driverId === row.driverId
    && (job.builderOwnership as { kind?: string } | undefined)?.kind === 'staff';
}
