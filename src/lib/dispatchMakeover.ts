import { isActiveDispatchCard } from './dispatchActiveVisibility';
import { dispatchDriverDisplayName, resolveDispatchDriver, type DriverIdentity } from './dispatchDriverIdentity';
import { remainingDispatchLoads } from './dispatchJobStacks';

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

export interface BoardCrewMember { dispatchId: string; driverKey?: string; name: string; removable: boolean; reason?: string }
export interface BoardJob { id: string; title: string; kind: 'service' | 'production' | 'project';
  subtitle?: string; status?: string; driver?: string; crew?: string[]; crewMembers?: BoardCrewMember[]; groupId?: string;
  loads?: number; priority?: number; assignable?: boolean; requiredBarrels?: number; estimatedLoads?: number; }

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
    const crewMembers = [...(existing?.crewMembers || []), ...(job.crewMembers || [])];
    if (!existing) groups.set(key, { ...job, id: key, crew, crewMembers });
    else groups.set(key, { ...existing, crew,
      crewMembers: [...new Map(crewMembers.map(member => [member.dispatchId, member])).values()],
      loads: (existing.loads || 0) + (job.loads || 0),
      status: existing.status === 'in progress' || job.status === 'in progress' ? 'in progress' : existing.status });
  }
  return [...groups.values()];
}

export interface BoardDispatchSource {
  id?: string; status: string; reassignedTo?: string | null; companyId?: string;
  driverId?: string; driverHash?: string; driverName?: string; driverFirstName?: string;
  wellName: string; ndicWellName?: string; jobType?: string; jobTypeId?: string;
  serviceType?: string; operator?: string; disposal?: string; source?: string;
  projectId?: string; serviceGroupId?: string; splitGroupId?: string; invoiceDocId?: string;
  builderOwnership?: { kind?: string }; driverCreateAssignedAt?: unknown;
  loadCount?: number; loadsCompleted?: number;
}
export interface BoardProjectSource { id?: string; name: string; requiredBarrels?: number; plannedLoads?: number }

/** Recheck the canonical driver across staff and driver births before a UI
 * submission. The server must still serialize both writers for a race-proof gate. */
export function hasActiveDriverCommitment(dispatches: BoardDispatchSource[], drivers: DriverIdentity[], driverKey: string): boolean {
  return dispatches.some(job => isActiveDispatchCard(job) && resolveDispatchDriver(job, drivers)?.key === driverKey);
}

/** One projection for staff and driver births; Firestore document ID is the
 * identity. A repeated listener event cannot multiply the same job or loads. */
export function projectActiveBoardDispatches(
  dispatches: BoardDispatchSource[], projects: BoardProjectSource[], drivers: DriverIdentity[],
): BoardJob[] {
  const projectById = new Map(projects.filter(project => project.id).map(project => [project.id!, project]));
  const byId = new Map(dispatches.filter(job => job.id && isActiveDispatchCard(job)).map(job => [job.id!, job]));
  return [...byId.values()].map(job => {
    const name = dispatchDriverDisplayName(job, drivers);
    const project = job.projectId ? projectById.get(job.projectId) : undefined;
    const driverCreated = job.builderOwnership?.kind === 'driver' || job.driverCreateAssignedAt != null || job.source === 'driver';
    return {
      id: `dispatch:${job.id}`,
      groupId: job.projectId ? `project:${job.projectId}` : job.serviceGroupId ? `service:${job.serviceGroupId}` : undefined,
      title: project?.name || job.ndicWellName || job.wellName,
      kind: job.projectId ? 'project' : job.jobType === 'service' ? 'service' : 'production',
      subtitle: job.disposal ? `→ ${job.disposal}` : job.serviceType || job.operator || '',
      status: job.status === 'pending' ? 'Assigned · waiting' : job.status.replace(/_/g, ' '),
      driver: name,
      crewMembers: [{ dispatchId: job.id!, driverKey: resolveDispatchDriver(job, drivers)?.key,
        name, removable: false,
        reason: driverCreated ? 'Driver-created job is owned by its builder' : 'Safe after-load removal requires a WB-T ticket handoff' }],
      assignable: job.jobType === 'service' && !driverCreated && !job.splitGroupId,
      requiredBarrels: project?.requiredBarrels, estimatedLoads: project?.plannedLoads,
      loads: remainingDispatchLoads(job),
    };
  });
}

export function projectBarrelProgress(requiredBarrels: number | null | undefined, recordedBarrels: number[]) {
  const required = Number.isFinite(requiredBarrels) && (requiredBarrels ?? 0) > 0 ? requiredBarrels! : null;
  const hauled = recordedBarrels.reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0);
  return { required, hauled, remaining: required === null ? null : Math.max(0, required - hauled), targetMet: required !== null && hauled >= required };
}
