export function validStaffBatchUse(batch: Record<string, unknown> | null, input: {
  companyId: string; actorUid: string; driverId: string; wellName: string; dispatchId: string; nowMs: number;
}): boolean {
  if (!batch || batch.companyId !== input.companyId || batch.actorUid !== input.actorUid
    || batch.driverId !== input.driverId || !Array.isArray(batch.wellNames)
    || typeof batch.expiresAtMs !== 'number' || input.nowMs > batch.expiresAtMs
    || !batch.wellNames.includes(input.wellName)) return false;
  const used = batch.dispatchByWell && typeof batch.dispatchByWell === 'object'
    ? batch.dispatchByWell as Record<string, unknown> : {};
  return !used[input.wellName] || used[input.wellName] === input.dispatchId;
}
