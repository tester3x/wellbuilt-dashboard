/** Shared, server-side eligibility checks for driver chat dispatch births.
 * Recognition is not assignment authority; unresolved intent stays reviewable. */
export type ChatAssignmentMode = 'manual' | 'auto';

export function protectedChatAssignmentMode(
  companyId: string, settings: Record<string, unknown> | null | undefined,
): ChatAssignmentMode {
  return settings?.schemaVersion === 1 && settings.companyId === companyId &&
    settings.mode === 'auto' && typeof settings.enabledBy === 'string' &&
    settings.enabledBy.trim().length > 0 ? 'auto' : 'manual';
}

export function exactChatLoadCount(row: Record<string, unknown>): number | null {
  if (row.quantityIntent !== undefined && row.quantityIntent !== 'exact') return null;
  // The original single-ticket recognizer omitted both quantity fields.
  const count = row.requestedLoadCount === undefined && row.quantityIntent === undefined
    ? 1 : row.requestedLoadCount;
  return typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= 20 ? count : null;
}

const normalize = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';

export function chatBirthMatches(input: {
  request: Record<string, unknown> | undefined;
  companyId: string;
  driverId: unknown;
  wellName: string;
  ndicWellName: string;
  jobTypeId: string;
  loadCount: unknown;
}): boolean {
  const row = input.request;
  if (!row || row.companyId !== input.companyId || typeof input.driverId !== 'string' ||
      !input.driverId.trim() || row.requestedByDriverId !== input.driverId ||
      !['needs_resolution', 'assigned'].includes(String(row.status)) ||
      row.requestedType !== 'Production Water' || input.jobTypeId !== 'pw') return false;
  const count = exactChatLoadCount(row);
  const well = normalize(row.requestedWell);
  return count !== null && count === (input.loadCount ?? 1) &&
    !!well && [normalize(input.wellName), normalize(input.ndicWellName)].includes(well);
}
