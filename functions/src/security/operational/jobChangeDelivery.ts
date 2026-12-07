/** Canonical, bounded WB Chat payload for an accepted project revision. */
export type JobChangeEvent = {
  companyId: string;
  projectId: string;
  revision: number;
  changes: Record<string, { from: unknown; to: unknown }>;
  remainingBbl: number | null;
  recipientDriverIds: string[];
  deliveryStatus: 'pending' | 'delivered';
};

const labels: Record<string, string> = {
  name: 'Job name', notes: 'Notes', operatorName: 'Operator',
  projectedEndDate: 'Deadline', requiredBarrels: 'Target BBL', plannedLoads: 'Estimated loads', requestedDrivers: 'Requested drivers',
};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);

/** Per-project ordering allows a late delivery to surface after ordinary chat,
 * while never replacing a more recent job revision in the same thread. */
export function shouldAdvanceJobChangePreview(revisions: unknown, projectId: string, revision: number): boolean {
  const value = revisions && typeof revisions === 'object' && !Array.isArray(revisions)
    ? (revisions as Record<string, unknown>)[projectId] : undefined;
  const previous = Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0;
  return revision > previous;
}

export function prepareJobChangeDelivery(eventId: string, value: Record<string, unknown>):
  | { ok: true; event: JobChangeEvent; text: string; messageId: string }
  | { ok: false; reason: string } {
  if (!/^[a-f0-9]{64}$/.test(eventId) || !validId(value.companyId) || !validId(value.projectId)
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1
    || !['pending', 'delivered'].includes(String(value.deliveryStatus))
    || !Array.isArray(value.recipientDriverIds) || value.recipientDriverIds.length > 500
    || value.recipientDriverIds.some(id => !validId(id))
    || !value.changes || typeof value.changes !== 'object' || Array.isArray(value.changes)) {
    return { ok: false, reason: 'invalid_job_change_event' };
  }
  const changes = value.changes as Record<string, { from: unknown; to: unknown }>;
  const fields = Object.entries(changes);
  if (!fields.length || fields.some(([field, row]) => !labels[field] || !row || typeof row !== 'object' || !('to' in row))) {
    return { ok: false, reason: 'invalid_job_change_fields' };
  }
  const parts = fields.map(([field, row]) => {
    const to = row.to;
    const shown = typeof to === 'number' && Number.isFinite(to) ? String(to)
      : typeof to === 'string' ? to.replace(/\s+/g, ' ').trim().slice(0, 80) : 'changed';
    return `${labels[field]}: ${shown || 'changed'}`;
  });
  if (typeof value.remainingBbl === 'number' && Number.isFinite(value.remainingBbl)) {
    parts.push(`${Math.max(0, value.remainingBbl)} BBL remaining`);
  }
  const event: JobChangeEvent = {
    companyId: value.companyId, projectId: value.projectId, revision: Number(value.revision), changes,
    remainingBbl: typeof value.remainingBbl === 'number' && Number.isFinite(value.remainingBbl) ? value.remainingBbl : null,
    recipientDriverIds: [...new Set(value.recipientDriverIds as string[])],
    deliveryStatus: value.deliveryStatus as JobChangeEvent['deliveryStatus'],
  };
  return { ok: true, event, text: `Dispatch updated your job: ${parts.join(' · ')}`.slice(0, 4000),
    messageId: `job_update_${eventId}` };
}
