import { isActiveDispatchCard } from './dispatchActiveVisibility';
import { dispatchDriverDisplayName, resolveDispatchDriver, type DriverIdentity } from './dispatchDriverIdentity';
import { remainingDispatchLoads } from './dispatchJobStacks';
import type { AvailableWellFacts } from './dispatchAvailableWell';

export type RecurringRoute = {pickup: string; destination: string; activity: string; operator: string};

export interface BoardDriver {
  recurring?: RecurringRoute[];
  key: string;
  name: string;
  eligible: boolean;
  onShift: boolean;
  shiftUnknown?: boolean;
  pendingPwOnly?: boolean;
  serviceHold?: boolean;
  availabilityNote?: string;
  activeJobs: number;
  queuedJobs: number;
  currentWork?: string;
  nextAvailableAt?: number | null;
  currentStage?: string;
  destination?: string;
  stageUpdatedAt?: unknown;
}

/** Free eligible drivers precede busy drivers; an unknown return time is never
 * presented as a forecast. Off-shift drivers remain visible at the bottom. */
export function sortBoardDrivers<T extends BoardDriver>(rows: T[]): T[] {
  const group = (row: BoardDriver) => {
    if (row.shiftUnknown) return 3;
    if (!row.onShift) return 4;
    if (!row.eligible || row.serviceHold) return 2;
    if (row.pendingPwOnly) return 0;
    return row.activeJobs || row.queuedJobs ? 1 : 0;
  };
  return [...rows].sort((a, b) => {
    const tier = group(a) - group(b);
    if (tier) return tier;
    if (group(a) === 1) {
      const eta = (a.nextAvailableAt ?? Infinity) - (b.nextAvailableAt ?? Infinity);
      if (Number.isFinite(eta) && eta) return eta;
      if (Number.isFinite(a.nextAvailableAt ?? Infinity) !== Number.isFinite(b.nextAvailableAt ?? Infinity))
        return Number.isFinite(a.nextAvailableAt) ? -1 : 1;
    }
    return a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  });
}

export type ProductionCancellation = 'cancel_queued' | 'finish_current' | 'undo';
export interface BoardCrewMember { dispatchId: string; driverKey?: string; name: string; removable: boolean; reason?: string;
  productionCancellation?: ProductionCancellation; untouched?: boolean;
  removalRevision: number; removalState?: string; stage?: string; destination?: string; stageUpdatedAt?: unknown; ticketNumber?: string; invoiceNumber?: string;
  pickup?: string; actualBarrels?: number }
export interface BoardJob { recurringRoute?: boolean; id: string; title: string; kind: 'service' | 'production' | 'project';
  subtitle?: string; status?: string; driver?: string; crew?: string[]; crewMembers?: BoardCrewMember[]; groupId?: string;
  loads?: number; priority?: number; assignable?: boolean; requiredBarrels?: number; estimatedLoads?: number;
  hauledBarrels?: number; remainingBarrels?: number; needsDriver?: boolean; coverageUnknown?: boolean; requestedDrivers?: number;
  pickup?: string; dropoff?: string; stage?: string; destination?: string; stageUpdatedAt?: unknown;
  stageCode?: string; loadsCompleted?: number; loadsAssigned?: number; stageKnown?: boolean;
  wellFacts?: AvailableWellFacts; operator?: string; serviceType?: string;
  loadControl?: {anchorId:string; count:number; removableCount:number; eligible:boolean};
  chatRequestedServiceType?: string; chatRequestedBbls?: number;
  chatRequestedWell?: string; chatWellKey?: string; chatWellDown?: boolean; chatRequesterId?: string; chatRequesterName?: string; chatRequestedType?: string | null; chatRequestedLoads?: number | null; chatRequestedAt?: number; chatReviewReason?: string | null; }

/** Match only catalog identities. A short name shared by multiple wells needs review. */
export function resolveBoardChatWell<T extends { wellName: string; ndicName?: string }>(
  name: string, wells: readonly T[],
): T | undefined {
  const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
  const request = normalize(name);
  if (!request) return;
  const matches = wells.filter(well =>
    [well.wellName, well.ndicName || ''].some(value => normalize(value) === request));
  return matches.length === 1 ? matches[0] : undefined;
}

/** The board sorts newest first. Keep the latest request in each group,
 * preferring a plannable request when another message still needs review. */
export function consolidateAvailableBoardJobs(jobs: BoardJob[]): BoardJob[] {
  const groups = new Map<string, BoardJob>();
  for (const job of jobs) {
    const key = job.id.startsWith('chat:') && job.chatWellKey && job.chatRequesterId && job.chatRequestedType
      ? JSON.stringify([job.chatWellKey, job.chatRequesterId, job.chatRequestedType])
      : job.id;
    const current = groups.get(key);
    if (!current || (current.chatRequestedLoads == null && job.chatRequestedLoads != null)) groups.set(key, job);
  }
  return [...groups.values()];
}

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
    if (!existing) groups.set(key, { ...job, id: key, title: key.startsWith('haul:') ? 'MULTI-HAUL' : job.title, crew, crewMembers });
    else groups.set(key, { ...existing, crew,
      loadControl: key.startsWith('loads:') && existing.loadControl && job.loadControl
        ? {anchorId: existing.loadControl.anchorId, count: existing.loadControl.count + job.loadControl.count,
          removableCount: existing.loadControl.removableCount + job.loadControl.removableCount,
          eligible: existing.loadControl.eligible && job.loadControl.eligible}
        : undefined,
      requestedDrivers: job.requestedDrivers ?? existing.requestedDrivers,
      crewMembers: [...new Map(crewMembers.map(member => [member.dispatchId, member])).values()],
      loads: (existing.loads || 0) + (job.loads || 0),
      loadsCompleted: (existing.loadsCompleted || 0) + (job.loadsCompleted || 0),
      loadsAssigned: (existing.loadsAssigned || 0) + (job.loadsAssigned || 0),
      // A crew can be at different stages. Never present one driver's stage
      // or destination as the state of the whole job.
      stage: existing.stage === job.stage ? existing.stage : 'Mixed crew stages',
      stageCode: existing.stageCode === job.stageCode ? existing.stageCode : 'mixed',
      pickup: existing.pickup === job.pickup ? existing.pickup : 'Multiple pickups — see crew',
      dropoff: existing.dropoff === job.dropoff ? existing.dropoff : 'Multiple drop-offs — see crew',
      destination: existing.destination === job.destination ? existing.destination : undefined,
      stageUpdatedAt: undefined,
      status: existing.status === 'in progress' || job.status === 'in progress' ? 'in progress' : existing.status });
  }
  return [...groups.values()];
}

/** Staffing requests are advisory; never use this value to reject a crew add. */
export function boardStaffing(job: BoardJob): { assigned: number; requested: number | null; belowTarget: boolean } {
  const assigned = job.crewMembers?.length
    ? new Set(job.crewMembers.map(member => member.driverKey || member.name)).size
    : job.crew?.length ?? (job.driver ? 1 : 0);
  const requested = Number.isSafeInteger(job.requestedDrivers) && (job.requestedDrivers ?? 0) > 0 ? job.requestedDrivers! : null;
  return { assigned, requested, belowTarget: requested !== null && assigned < requested };
}

/** Stop at the first uncertain write. A retry includes only unconfirmed drivers;
 * the caller's governed per-driver operation ID makes an ambiguous retry safe. */
export async function assignBoardCrew(
  driverKeys: string[], save: (driverKey: string) => Promise<void>,
): Promise<{ saved: string[]; remaining: string[]; error: unknown | null }> {
  const keys = [...new Set(driverKeys)];
  const saved: string[] = [];
  for (const key of keys) {
    try { await save(key); saved.push(key); }
    catch (error) { return { saved, remaining: keys.filter(value => !saved.includes(value)), error }; }
  }
  return { saved, remaining: [], error: null };
}

export interface BoardDispatchSource {
  queued?: boolean; haulGroupId?: string; lockedForTransfer?: unknown; activeTransferRequestId?: unknown;
  transferSourceDocId?: unknown; transferFromDriver?: unknown; transferFromDriverHash?: unknown;
  disposalApiNo?: unknown; destinationType?: unknown; contentHash?: unknown; policyHash?: unknown;
  commodityType?: unknown; waterTemperature?: unknown; isHeavyWater?: boolean; requestedBbls?: unknown;
  splitBbls?: unknown; notes?: string; onsiteBy?: unknown; disposalLat?: unknown; disposalLng?: unknown;
  id?: string; status: string; reassignedTo?: string | null; companyId?: string;
  driverId?: string; driverHash?: string; driverName?: string; driverFirstName?: string;
  wellName: string; ndicWellName?: string; jobType?: string; jobTypeId?: string; packageId?: string;
  serviceType?: string; operator?: string; disposal?: string; source?: string;
  ticketSeriesId?: string; invoiceSeriesId?: string;
  projectId?: string; serviceGroupId?: string; splitGroupId?: string; invoiceDocId?: string;
  verifiedHaulGroupId?: string; dispatchLoadGroupId?: string; staffBatchId?: string; driverPlanId?: string; type?: string; sourceInvoiceDocId?: string; acceptedAt?: unknown; startedAt?: unknown; lastPullPacketId?: string; packetRevision?: number;
  requestedDrivers?: number;
  ticketNumber?: string; invoiceNumber?: string;
  builderOwnership?: { kind?: string }; driverCreateAssignedAt?: unknown;
  loadCount?: number; loadsCompleted?: number;
  bbls?: number; totalBBL?: number; removalState?: string; removalRevision?: number;
  driverStage?: string; driverDest?: string; stageUpdatedAt?: unknown; assignedAt?: unknown;
  hauledTo?: string; disposalName?: string; invoiceDropoff?: string;
}
export interface BoardProjectSource { id?: string; name: string; requiredBarrels?: number; plannedLoads?: number; requestedDrivers?: number }
export interface BoardProjectHaul { hauled: number; complete: boolean }

export function activeDispatchDropoff(job: Pick<BoardDispatchSource, 'invoiceDropoff' | 'hauledTo' | 'disposal' | 'disposalName' | 'driverDest' | 'driverStage' | 'wellName' | 'ndicWellName'>): string | undefined {
  const driverDest = job.driverDest?.trim();
  // Several older clients keep or republish the pickup name on a drop-off stage.
  const pickupNames = [job.wellName, job.ndicWellName].map(name => name?.trim().toLowerCase());
  const dropoffLeg = job.driverStage === 'en_route_dropoff' || job.driverStage === 'on_site_dropoff';
  const liveDropoff = dropoffLeg && driverDest && !pickupNames.includes(driverDest.toLowerCase()) ? driverDest : undefined;
  return liveDropoff || (dropoffLeg ? job.invoiceDropoff?.trim() : undefined) || job.hauledTo?.trim()
    || job.disposal?.trim() || job.disposalName?.trim() || undefined;
}

export function productionCrewCancellation(job: BoardDispatchSource, untouched: boolean): ProductionCancellation | undefined {
  if (job.jobType !== 'pw') return undefined;
  if (job.removalState === 'after_current_load') return 'undo';
  if (untouched) return 'cancel_queued';
  if (['accepted', 'in_progress', 'paused'].includes(job.status) && remainingDispatchLoads(job) > 1) return 'finish_current';
  return undefined;
}

/** Recheck the canonical driver across staff and driver births before a UI
 * submission. The server must still serialize both writers for a race-proof gate. */
export function hasActiveDriverCommitment(dispatches: BoardDispatchSource[], drivers: DriverIdentity[], driverKey: string): boolean {
  return dispatches.some(job => isActiveDispatchCard(job) && resolveDispatchDriver(job, drivers)?.key === driverKey);
}

// Display only. Compare individual pending PW work across driver plans. Never
// hand a synthetic group to the load mutation API as an authoritative family.
function pendingDriverStacks(rows: BoardDispatchSource[]) {
  const groups = new Map<string, BoardDispatchSource[]>();
  const clean = (s?: string) => s?.trim().toLowerCase() || '';
  for (const j of rows) {
    if (!j.id || !j.driverId || !j.companyId || j.source !== 'driver' || j.builderOwnership?.kind === 'staff'
      || j.jobType !== 'pw' || !j.jobTypeId || !j.packageId || !j.packetRevision || !clean(j.ndicWellName || j.wellName)
      || j.status !== 'pending' || j.loadCount !== 1 || j.loadsCompleted || j.type === 'transfer'
      || j.projectId || j.splitGroupId || j.serviceGroupId || j.verifiedHaulGroupId || j.staffBatchId
      || j.removalState || j.driverStage || j.acceptedAt || j.startedAt || j.invoiceDocId || j.ticketNumber
      || j.sourceInvoiceDocId || j.invoiceNumber || j.lastPullPacketId || j.haulGroupId || j.lockedForTransfer
      || j.activeTransferRequestId || j.transferSourceDocId || j.transferFromDriver || j.transferFromDriverHash) continue;
    const key = JSON.stringify([j.companyId, j.driverId, j.queued === true, clean(j.ndicWellName || j.wellName),
      clean(j.operator), clean(j.disposalName) || clean(j.disposal) || clean(j.hauledTo), j.disposalApiNo,
      j.destinationType, j.jobTypeId, j.serviceType, j.packageId, j.packetRevision, j.ticketSeriesId,
      j.invoiceSeriesId, j.contentHash, j.policyHash, j.commodityType, j.waterTemperature, j.isHeavyWater,
      j.bbls, j.requestedBbls, j.splitBbls, j.notes?.trim() || '', j.onsiteBy, j.disposalLat, j.disposalLng]);
    const members = groups.get(key) || [];
    members.push(j);
    groups.set(key, members);
  }
  const result = new Map<string, string>();
  for (const members of groups.values()) {
    if (members.length < 2 || (members[0].dispatchLoadGroupId &&
      members.every(j => j.dispatchLoadGroupId === members[0].dispatchLoadGroupId))) continue;
    const group = 'pending:' + JSON.stringify(members.map(j => j.id!).sort());
    for (const j of members) result.set(j.id!, group);
  }
  return result;
}

function hasRecurringRoute(job: BoardDispatchSource, routes?: RecurringRoute[]) {
  if (!routes?.length || job.source !== 'driver' || job.builderOwnership?.kind === 'staff'
    || job.staffBatchId || job.splitGroupId || job.serviceGroupId || job.projectId || job.type === 'transfer'
    || job.verifiedHaulGroupId || job.haulGroupId || job.sourceInvoiceDocId || job.transferFromDriver || job.transferFromDriverHash) return false;
  const clean = (s?: string) => s?.trim().toLowerCase() || '';
  const activity = job.jobType === 'pw' ? 'Production Water' : job.serviceType;
  return routes.some(r => clean(r.pickup) === clean(job.ndicWellName || job.wellName)
    && clean(r.destination) === (clean(job.disposalName) || clean(job.disposal) || clean(job.hauledTo))
    && clean(r.operator) === clean(job.operator) && clean(r.activity) === clean(activity));
}

/** One projection for staff and driver births; Firestore document ID is the
 * identity. A repeated listener event cannot multiply the same job or loads. */
export function projectActiveBoardDispatches(
  dispatches: BoardDispatchSource[], projects: BoardProjectSource[], drivers: DriverIdentity[],
  projectHauls: Record<string, BoardProjectHaul> = {},
  routes: Record<string, RecurringRoute[]> = {},
): BoardJob[] {
  const projectById = new Map(projects.filter(project => project.id).map(project => [project.id!, project]));
  const byId = new Map(dispatches.filter(job => job.id && isActiveDispatchCard(job)).map(job => [job.id!, job]));
  const stacks = pendingDriverStacks([...byId.values()]);
  return [...byId.values()].map(job => {
    const name = dispatchDriverDisplayName(job, drivers);
    const project = job.projectId ? projectById.get(job.projectId) : undefined;
    const haul = job.projectId ? projectHauls[job.projectId] : undefined;
    const progress = haul?.complete ? projectBarrelProgress(project?.requiredBarrels, [haul.hauled]) : null;
    const futureJobs = job.projectId ? [...byId.values()].filter(row => row.projectId === job.projectId && row.removalState !== 'after_current_load') : [job];
    const plannedCapacityKnown = futureJobs.every(row => typeof row.bbls === 'number' && row.bbls > 0 && Number.isFinite(row.bbls));
    const futurePlannedBarrels = plannedCapacityKnown ? futureJobs.reduce((sum, row) => sum + row.bbls! * remainingDispatchLoads(row), 0) : null;
    const simpleLoad = job.loadCount === 1 && !!job.companyId && !!job.driverId && !!job.packageId
      && !!job.packetRevision && !job.projectId && !job.serviceGroupId && !job.splitGroupId
      && !job.verifiedHaulGroupId && !job.staffBatchId && !job.driverPlanId && !job.removalState
      && job.type !== 'transfer' && !job.sourceInvoiceDocId
      && (job.jobType === 'pw' && job.jobTypeId === 'pw' ||
        job.jobType === 'service' && job.jobTypeId === 'fresh-water-tank-refill' && job.serviceType === 'Fresh Water Tank Refill');
    const untouched = job.status === 'pending' && !job.loadsCompleted && !job.invoiceDocId && !job.invoiceNumber
      && !job.ticketNumber && !job.driverStage && !job.acceptedAt && !job.startedAt && !job.lastPullPacketId;
    const driverCreated = job.builderOwnership?.kind === 'driver' || job.driverCreateAssignedAt != null || job.source === 'driver';
    const removable = !driverCreated && !job.splitGroupId && !job.ticketSeriesId && !job.invoiceSeriesId
      && !!job.driverId && job.removalState !== 'consumed';
    const productionCancellation = removable ? productionCrewCancellation(job, untouched) : undefined;
    const dropoff = activeDispatchDropoff(job);
    const dropoffLeg = job.driverStage === 'en_route_dropoff' || job.driverStage === 'on_site_dropoff';
    const destination = dropoffLeg ? dropoff : job.driverDest;
    return {
      id: `dispatch:${job.id}`,
      loadControl: {anchorId: job.id!, count: job.loadCount || 1, removableCount: simpleLoad && untouched ? 1 : 0, eligible: simpleLoad},
      recurringRoute: hasRecurringRoute(job, routes[job.driverId || ""]),
      groupId: stacks.get(job.id!) || (job.dispatchLoadGroupId && job.companyId && job.driverId && !job.projectId && !job.serviceGroupId && !job.splitGroupId && !job.verifiedHaulGroupId ? `loads:${job.companyId}:${job.driverId}:${job.dispatchLoadGroupId}` : job.projectId ? `project:${job.projectId}` : job.serviceGroupId ? `service:${job.serviceGroupId}`
        : job.splitGroupId ? `split:${job.splitGroupId}`
          : job.verifiedHaulGroupId && job.companyId && job.driverId
            ? `haul:${job.companyId}:${job.driverId}:${job.verifiedHaulGroupId}` : undefined),
      title: project?.name || job.ndicWellName || job.wellName,
      kind: job.jobType === 'service' ? 'service' : 'production',
      subtitle: job.disposal ? `→ ${job.disposal}` : job.serviceType || job.operator || '',
      status: job.status === 'pending' ? 'Assigned · waiting' : job.status.replace(/_/g, ' '),
      driver: name,
      crewMembers: [{ dispatchId: job.id!, driverKey: resolveDispatchDriver(job, drivers)?.key,
        name, removable, untouched, productionCancellation,
        reason: driverCreated ? 'Driver-created job is owned by its builder' : job.splitGroupId ? 'Split-ticket crew changes require a separate contract'
          : job.ticketSeriesId ? 'Managed-number custody must be verified before crew removal'
          : !job.driverId ? 'Canonical driver identity is needed before crew removal' : undefined,
        removalRevision: Number.isSafeInteger(job.removalRevision) ? job.removalRevision! : 0,
        removalState: job.removalState,
        ticketNumber: job.ticketNumber,
        invoiceNumber: job.invoiceNumber,
        pickup: job.ndicWellName || job.wellName,
        actualBarrels: typeof job.totalBBL === 'number' && Number.isFinite(job.totalBBL) ? job.totalBBL : undefined,
        stage: job.driverStage ? job.driverStage.replace(/_/g, ' ') : job.status.replace(/_/g, ' '),
        destination,
        stageUpdatedAt: job.stageUpdatedAt }],
      assignable: !driverCreated && !job.splitGroupId && !job.verifiedHaulGroupId && !job.ticketSeriesId
        && !!job.wellName?.trim() && !!job.jobTypeId && !!job.packageId
        && (job.jobType === 'pw' || (job.jobType === 'service' && !!job.disposal?.trim())),
      requiredBarrels: project?.requiredBarrels, estimatedLoads: project?.plannedLoads,
      requestedDrivers: project?.requestedDrivers ?? job.requestedDrivers,
      hauledBarrels: progress?.hauled, remainingBarrels: progress?.remaining ?? undefined,
      needsDriver: progress?.remaining != null && progress.remaining > 0 && (futureJobs.length === 0 || futurePlannedBarrels != null && futurePlannedBarrels < progress.remaining),
      coverageUnknown: !!project?.requiredBarrels && (!haul?.complete || futurePlannedBarrels == null),
      loads: remainingDispatchLoads(job),
      loadsCompleted: job.loadsCompleted ?? 0,
      loadsAssigned: job.loadCount || 1,
      pickup: job.ndicWellName || job.wellName,
      dropoff,
      stage: job.driverStage ? job.driverStage.replace(/_/g, ' ') : job.status.replace(/_/g, ' '),
      stageCode: job.driverStage || job.status,
      stageKnown: !!job.driverStage,
      destination,
      stageUpdatedAt: job.stageUpdatedAt,
    };
  });
}

/** Only a durable job/family ID may link dispatch records in Live Dispatch.
 * A well name is a location, not a job identity, even on the same day. */
export function dispatchMatchesBoardFocus(job: BoardDispatchSource, focus: string): boolean {
  if (!job.id) return false;
  if (focus.startsWith('pending:')) {
    try {
      const ids: unknown = JSON.parse(focus.slice(8));
      return Array.isArray(ids) && ids.includes(job.id) && job.status === 'pending';
    } catch { return false; }
  }
  if (focus.startsWith('dispatch:')) return job.id === focus.slice(9);
  if (focus.startsWith('loads:')) return !!job.dispatchLoadGroupId && !!job.companyId && !!job.driverId && focus === `loads:${job.companyId}:${job.driverId}:${job.dispatchLoadGroupId}`;
  if (focus.startsWith('project:')) return !!job.projectId && job.projectId === focus.slice(8);
  if (focus.startsWith('service:')) return !!job.serviceGroupId && job.serviceGroupId === focus.slice(8);
  if (focus.startsWith('split:')) return !!job.splitGroupId && job.splitGroupId === focus.slice(6);
  return false;
}

export function projectBarrelProgress(requiredBarrels: number | null | undefined, recordedBarrels: number[]) {
  const required = Number.isFinite(requiredBarrels) && (requiredBarrels ?? 0) > 0 ? requiredBarrels! : null;
  const hauled = recordedBarrels.reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0);
  return { required, hauled, remaining: required === null ? null : Math.max(0, required - hauled), targetMet: required !== null && hauled >= required };
}

/** Only final invoice totals, derived by WB-T from tickets, reduce the target.
 * Legacy totalBarrels is accepted when the authoritative field is absent. */
export function actualCompletedInvoiceBarrels(invoice: { status?: unknown; totalBBL?: unknown; totalBarrels?: unknown }): number {
  if (!['closed', 'submitted', 'approved', 'paid'].includes(String(invoice.status || ''))) return 0;
  const value = typeof invoice.totalBBL === 'number' && Number.isFinite(invoice.totalBBL)
    ? invoice.totalBBL : invoice.totalBarrels;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
