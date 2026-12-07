export interface BoardDriver {
  key: string;
  name: string;
  eligible: boolean;
  onShift: boolean;
  activeJobs: number;
  queuedJobs: number;
  currentWork?: string;
  nextAvailableAt?: number | null;
}

/** Free eligible drivers precede busy drivers; an unknown return time is never
 * presented as a forecast. Off-shift drivers remain visible at the bottom. */
export function sortBoardDrivers<T extends BoardDriver>(rows: T[]): T[] {
  const group = (row: BoardDriver) => !row.eligible || !row.onShift ? 2 : row.activeJobs ? 1 : 0;
  return [...rows].sort((a, b) => {
    const tier = group(a) - group(b);
    if (tier) return tier;
    if (group(a) === 1) {
      const eta = (a.nextAvailableAt ?? Infinity) - (b.nextAvailableAt ?? Infinity);
      if (Number.isFinite(eta) && eta) return eta;
      if (Number.isFinite(a.nextAvailableAt ?? Infinity) !== Number.isFinite(b.nextAvailableAt ?? Infinity))
        return a.nextAvailableAt == null ? 1 : -1;
    }
    return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });
}

export interface BoardJob { id: string; title: string; kind: 'service' | 'production' | 'project';
  subtitle?: string; status?: string; driver?: string; crew?: string[]; groupId?: string;
  loads?: number; priority?: number; assignable?: boolean; }

export function uniqueBoardJobs<T extends BoardJob>(jobs: T[]): T[] {
  return [...new Map(jobs.map(job => [job.id, job])).values()];
}

/** A project or service crew may have several driver dispatch documents, but
 * the board presents one operational job with a combined crew. */
export function groupActiveBoardJobs(jobs: BoardJob[]): BoardJob[] {
  const groups = new Map<string, BoardJob>();
  for (const job of jobs) {
    const key = job.groupId || job.id;
    const existing = groups.get(key);
    const crew = [...new Set([...(existing?.crew || []), ...(job.crew || []), ...(job.driver ? [job.driver] : [])].filter(Boolean))];
    if (!existing) groups.set(key, { ...job, id: key, crew });
    else groups.set(key, { ...existing, crew,
      loads: (existing.loads || 0) + (job.loads || 0),
      status: existing.status === 'in progress' || job.status === 'in progress' ? 'in progress' : existing.status });
  }
  return [...groups.values()];
}

export function projectBarrelProgress(requiredBarrels: number | null | undefined, recordedBarrels: number[]) {
  const required = Number.isFinite(requiredBarrels) && (requiredBarrels ?? 0) > 0 ? requiredBarrels! : null;
  const hauled = recordedBarrels.reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0);
  return { required, hauled, remaining: required === null ? null : Math.max(0, required - hauled), targetMet: required !== null && hauled >= required };
}
