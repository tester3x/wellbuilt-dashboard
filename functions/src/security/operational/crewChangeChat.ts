export type CrewAction = 'cancelled' | 'after_current_load' | 'undone';

const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);

export function validCrewChangeEvent(eventId: string, event: Record<string, unknown>): boolean {
  return /^[a-f0-9]{64}$/.test(eventId) && event.eventId === eventId
    && validId(event.companyId) && validId(event.dispatchId)
    && (event.projectId == null || validId(event.projectId))
    && (event.serviceGroupId == null || validId(event.serviceGroupId))
    && Number.isSafeInteger(event.revision) && Number(event.revision) > 0
    && ['cancelled', 'after_current_load', 'undone'].includes(String(event.action))
    && ['pending', 'delivered'].includes(String(event.deliveryStatus))
    && Array.isArray(event.recipientDriverIds) && event.recipientDriverIds.length <= 100
    && event.recipientDriverIds.every(validId);
}

export function crewChangeText(action: CrewAction, driverName: string, dispatchId: string): string {
  const name = driverName.trim().replace(/\s+/g, ' ').slice(0, 100) || 'Assigned driver';
  const change = action === 'cancelled' ? `${name} was removed from the job`
    : action === 'after_current_load' ? `${name} will finish the current load, then leave the job`
      : `${name}'s pending removal was undone`;
  return `Dispatch crew update: ${change} · Dispatch ${dispatchId}`;
}

export function shouldAdvanceCrewPreview(revisions: unknown, dispatchId: string, revision: number): boolean {
  const prior = revisions && typeof revisions === 'object' && !Array.isArray(revisions)
    ? (revisions as Record<string, unknown>)[dispatchId] : undefined;
  return revision > (Number.isSafeInteger(prior) ? Number(prior) : 0);
}
