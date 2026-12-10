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

interface ChatJobIdentity {
  request: Record<string, unknown> | undefined;
  companyId: string;
  driverId: unknown;
  wellName: string;
  ndicWellName: string;
  jobTypeId: string;
  staffReviewed?: boolean;
  serviceType?: unknown;
  bbls?: unknown;
}

export function chatRequestMatchesJob(input: ChatJobIdentity): boolean {
  const row = input.request;
  if (!row || row.requestAction !== undefined || row.companyId !== input.companyId || typeof input.driverId !== 'string' ||
      !input.driverId.trim() || row.requestedByDriverId !== input.driverId ||
      !['needs_resolution', 'assigned'].includes(String(row.status))) return false;
  const production = input.jobTypeId === 'pw' && input.serviceType == null && (row.requestedType === 'Production Water' ||
    (input.staffReviewed === true && row.requestedType == null));
  const service = input.staffReviewed === true && input.jobTypeId === 'service-work' && !!normalize(input.serviceType) &&
    (row.requestedType == null || row.requestedType === 'Service Work') &&
    (row.requestedServiceType == null
      ? row.requestedBbls == null && input.bbls == null
      : row.requestedServiceType === 'Hot Oiler' && input.serviceType === 'Hot Oiler' &&
        typeof row.requestedBbls === 'number' && row.requestedBbls > 0 && row.requestedBbls <= 1000 && row.requestedBbls === input.bbls);
  if (!production && !service) return false;
  const well = normalize(row.requestedWell);
  return !!well && [normalize(input.wellName), normalize(input.ndicWellName)].includes(well);
}

export function chatBirthMatches(input: ChatJobIdentity & {
  loadCount: unknown;
  staffQuantityOverride?: boolean;
}): boolean {
  if (!input.request || !chatRequestMatchesJob(input)) return false;
  const count = exactChatLoadCount(input.request);
  const loadCount = input.loadCount ?? 1;
  if (input.jobTypeId === 'service-work') return count === 1 && loadCount === 1;
  const allowedCount = input.staffQuantityOverride
    ? typeof loadCount === 'number' && Number.isInteger(loadCount) && loadCount >= 1 && loadCount <= 20
    : count === loadCount;
  return count !== null && allowedCount;
}

export function chatTimestampMs(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || typeof (raw as {toMillis?: unknown}).toMillis !== 'function') return null;
  const value = (raw as {toMillis(): number}).toMillis();
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** A delayed creation event must not retroactively auto-assign a request
 * received while Manual was selected. */
export function autoModeApplies(companyId: string, settings: Record<string, unknown> | undefined, request: Record<string, unknown>): boolean {
  const enabled = chatTimestampMs(settings?.updatedAt);
  const created = chatTimestampMs(request.createdAt);
  return protectedChatAssignmentMode(companyId, settings) === 'auto' &&
    enabled !== null && created !== null && created >= enabled;
}

export function autoWellNameMatches(a: unknown, b: unknown): boolean {
  return !!normalize(a) && normalize(a) === normalize(b);
}

/** Conservative inventory projection, with no invented tank geometry or flow.
 * Uses the same last-pull bottom and minutes-per-foot basis as Dispatch.
 * The configured planning load size is required for automatic assignment. */
export function autoWellCapacity(input: {
  config: Record<string, unknown>;
  status: Record<string, unknown>;
  planningLoadBbls: unknown;
  nowMs: number;
}): { availableLoads: number; basisMs: number } | null {
  const {config, status, planningLoadBbls, nowMs} = input;
  if (config.isDemo === true || config.routeType === 'freshwater' || config.isDown === true ||
      status.wellDown === true || status.isDown === true ||
      (config.pipelineOperation as {mode?: unknown} | undefined)?.mode === 'running' ||
      ['down','offline','shut in','--',''].includes(normalize(status.currentLevel))) return null;
  const bottom = config.bottomLevel ?? config.allowedBottom;
  const height = config.tankHeight;
  const perFoot = config.bblPerFoot;
  if (typeof bottom !== 'number' || !Number.isFinite(bottom) || bottom < 0 ||
      typeof height !== 'number' || !Number.isFinite(height) || height <= bottom ||
      typeof perFoot !== 'number' || !Number.isFinite(perFoot) || perFoot <= 0 ||
      typeof planningLoadBbls !== 'number' || !Number.isInteger(planningLoadBbls) ||
      planningLoadBbls < 50 || planningLoadBbls > 300) return null;
  const reading = typeof status.lastPullBottomLevel === 'string' ? /^(\d+)'(?:(\d{1,2})"?)?$/.exec(status.lastPullBottomLevel.trim()) : null;
  const rate = typeof status.flowRate === 'string' ? /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(status.flowRate.trim()) : null;
  const basisMs = typeof status.lastPullDateTimeUTC === 'string' ? Date.parse(status.lastPullDateTimeUTC) : NaN;
  if (!reading || !rate || !Number.isFinite(basisMs) || !Number.isFinite(nowMs) ||
      basisMs > nowMs || nowMs - basisMs >= 86400000 ||
      Number(reading[2] || 0) >= 12 || Number(rate[2]) >= 60 || Number(rate[3]) >= 60) return null;
  const level = Number(reading[1]) + Number(reading[2] || 0) / 12;
  const minutesPerFoot = Number(rate[1]) * 60 + Number(rate[2]) + Number(rate[3]) / 60;
  if (minutesPerFoot < 1 || level > height) return null;
  const projected = Math.min(height, 20, level + (nowMs - basisMs) / 60000 / minutesPerFoot);
  return {availableLoads: Math.floor(Math.max(0, projected - bottom) * perFoot / planningLoadBbls), basisMs};
}

export function autoWellHasConflict(rows: Record<string, unknown>[], input: {
  companyId: string; wellName: string; ndicWellName: string; dispatchId: string; basisMs: number;
}): boolean {
  return rows.some(row => {
    if (row.id === input.dispatchId || row.companyId !== input.companyId) return false;
    if (![row.wellName, row.ndicWellName].some(name =>
      [input.wellName, input.ndicWellName].some(well => autoWellNameMatches(name, well)))) return false;
    if (['pending','pending_approval','accepted','in_progress','paused'].includes(String(row.status))) return true;
    if (row.status !== 'completed' || (row.jobTypeId !== 'pw' && row.jobType !== 'pw')) return false;
    const assigned = chatTimestampMs(row.assignedAt);
    return assigned === null || assigned > input.basisMs;
  });
}
