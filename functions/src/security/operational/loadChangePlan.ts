import { createHash } from 'node:crypto';
import { individualLoadGroupId, isUntouchedLoad, planIndividualLoads, selectRemovableLoad, type LoadRow } from './individualDispatchLoads';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const live = new Set(['pending','pending_approval','accepted','in_progress','paused']);
const complex = (row: LoadRow) => !!(row.splitGroupId || row.haulGroupId || row.projectId ||
  row.serviceGroupId || row.staffBatchId || row.type === 'transfer' ||
  row.sourceInvoiceDocId || row.removalState || row.lockedForTransfer || row.activeTransferRequestId ||
  row.transferSourceDocId || row.transferFromDriver || row.transferFromDriverHash || row.queued);

export type LoadChange = { anchorId:string; operationId:string; action:'add'|'remove'; count:number; expectedPendingIds?:string[] };
export type LoadChangeActor = { companyId:string; uid:string; kind:'staff'|'driver'; driverId?:string };
export function parseLoadChange(raw: unknown): LoadChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v=raw as Record<string,unknown>;
  if (Object.keys(v).some(k=>!['anchorId','operationId','action','count','expectedPendingIds'].includes(k)) ||
      !id(v.anchorId) || !id(v.operationId) || (v.action!=='add' && v.action!=='remove') ||
      typeof v.count!=='number' || !Number.isInteger(v.count) || v.count<1 || v.count>20 ||
      (v.action==='remove' && v.count!==1 && v.expectedPendingIds===undefined)) return null;
  const ids=v.expectedPendingIds;
  if (ids!==undefined && (!Array.isArray(ids) || ids.length<1 || ids.length>100 ||
      !ids.every(id) || new Set(ids).size!==ids.length || !ids.includes(v.anchorId))) return null;
  return {anchorId:v.anchorId,operationId:v.operationId,action:v.action,count:v.count,
    ...(Array.isArray(ids) ? {expectedPendingIds:[...ids].sort()} : {})};
}
export function loadChangeReceiptId(actor:LoadChangeActor, operationId:string):string {
  return createHash('sha256').update(JSON.stringify([actor.companyId,actor.kind,actor.uid,operationId])).digest('hex');
}
export function loadChangeReceiptMatches(row:Record<string,unknown>, actor:LoadChangeActor, change:LoadChange):boolean {
  return row.companyId===actor.companyId && row.actorUid===actor.uid && row.actorKind===actor.kind &&
    row.operationId===change.operationId && row.anchorId===change.anchorId &&
    row.action===change.action && row.count===change.count &&
    JSON.stringify(row.expectedPendingIds ?? null)===JSON.stringify(change.expectedPendingIds ?? null);
}

const fields=['wellName','ndicWellName','operator','route','jobType','jobTypeId','serviceType','waterTemperature',
  'disposal','disposalName','disposalLat','disposalLng','disposalApiNo','disposalLegalDesc','disposalCounty',
  'notes','priority','bbls','requestedBbls','splitBbls','commodityType','destinationType','isHeavyWater','onsiteBy','hauledTo'] as const;
/** Clone only work definition, never a ticket, invoice, GPS stage or completion. */
export function copyLoadDefinition(row:LoadRow):Record<string,unknown> {
  return Object.fromEntries(fields.filter(key=>row[key]!==undefined).map(key=>[key,row[key]]));
}
function owner(row:LoadRow, actor:LoadChangeActor):boolean {
  if (actor.kind==='staff') return true;
  const builder=row.builderOwnership as {kind?:unknown;actorId?:unknown}|undefined;
  return row.driverId===actor.driverId && builder?.kind==='driver' && builder.actorId===actor.driverId;
}
// Match drawerGroupingCore's independent pending load definition. Builder
// provenance and timestamps describe who/when, not compatibility.
function independentLoadKey(row:LoadRow):string {
  const lower=(value:unknown)=>typeof value==='string' ? value.trim().toLowerCase() : '';
  const destination=[row.disposalName,row.disposal,row.hauledTo].map(lower).find(Boolean) ?? '';
  return JSON.stringify([
    row.companyId,row.driverId,lower(row.ndicWellName || row.wellName),lower(row.operator),
    destination,row.disposalApiNo ?? null,row.destinationType ?? null,
    row.jobType,row.jobTypeId,row.serviceType ?? null,row.packageId,row.packetRevision,
    row.ticketSeriesId ?? null,row.invoiceSeriesId ?? null,row.contentHash ?? null,row.policyHash ?? null,
    row.commodityType ?? null,row.waterTemperature ?? null,row.isHeavyWater ?? null,
    row.bbls ?? null,row.requestedBbls ?? null,row.splitBbls ?? null,
    typeof row.notes==='string' ? row.notes.trim() : '',row.onsiteBy ?? null,
    row.disposalLat ?? null,row.disposalLng ?? null,
  ]);
}

function loadTime(row:LoadRow):number {
  const value=row.createdAt ?? row.assignedAt;
  const stamp=value as {seconds?:number;nanoseconds?:number}|undefined;
  const ms=typeof value==='number' ? value : typeof value==='string' ? Date.parse(value)
    : stamp?.seconds!==undefined ? stamp.seconds*1000+(stamp.nanoseconds ?? 0)/1e6 : NaN;
  return Number.isFinite(ms) && ms>0 ? ms : Number.MAX_SAFE_INTEGER;
}

export function planLoadChange(rows:LoadRow[], actor:LoadChangeActor, change:LoadChange, hybrid=false):
  {ok:true;anchor:LoadRow;groupId:string;children:NonNullable<ReturnType<typeof planIndividualLoads>>;
    removeId?:string; extraRemoveIds?:string[]; bindIds?:string[]} |
  {ok:false;reason:string} {
  const anchor=rows.find(row=>row.id===change.anchorId);
  if (!anchor || anchor.companyId!==actor.companyId || !id(anchor.driverId) ||
      (actor.kind==='driver' && anchor.driverId!==actor.driverId)) return {ok:false,reason:'load_scope_mismatch'};
  const scopedPending=actor.kind==='driver' && hybrid && !!change.expectedPendingIds;
  if (change.expectedPendingIds && !scopedPending) return {ok:false,reason:'dispatch_authority_required'};
  const production = anchor.jobType === 'pw' && anchor.jobTypeId === 'pw';
  const assignedProduction = production && (anchor.builderOwnership as {kind?:unknown}|undefined)?.kind === 'staff';
  if (!scopedPending && !owner(anchor,actor) && !assignedProduction) return {ok:false,reason:'dispatch_authority_required'};
  // A shared plan can join the existing hybrid transaction only when its
  // pending repeats are inside the exact stack the driver saw. Historical
  // siblings never become new binding or removal targets.
  const expected = new Set(change.expectedPendingIds);
  const matchingPendingSet = scopedPending && production && rows.filter(r=>expected.has(r.id)).every(r=>
    owner(r,actor) && r.source==='driver' && r.priority===anchor.priority && r.route===anchor.route &&
    isUntouchedLoad(r) && independentLoadKey(r)===independentLoadKey(anchor));
  // A completed driver load may have joined a multi-haul after it was
  // queued. Its haul ID is history, never inherited by a new pending load.
  // Keep all other structural checks, including those on live haul members.
  const complexForChange = (row:LoadRow) => complex(
    scopedPending && production && row.status==='completed' && row.source==='driver' &&
    owner(row,actor) && row.haulGroupId ? {...row,haulGroupId:undefined} : row);
  const compatibleSibling = (row:LoadRow, other:LoadRow) => {
    if (!scopedPending || !owner(row,actor) || !owner(other,actor) ||
        row.source !== 'driver' || other.source !== 'driver' ||
        other.loadCount !== 1 || complexForChange(other) ||
        independentLoadKey(other) !== independentLoadKey(row)) return false;
    if (other.status === 'completed') {
      return !other.dispatchLoadGroupId || other.dispatchLoadGroupId === row.dispatchLoadGroupId;
    }
    // A minus operation may leave an unbound cancelled sibling or a
    // previously bound tombstone. Never treat a different cancellation as ours.
    const removed = (r:LoadRow) => r.status === 'cancelled' && !!r.loadChangeOperationId &&
      r.cancelReason === 'Removed unstarted load' && isUntouchedLoad({...r,status:'pending'});
    if (removed(other)) return !other.dispatchLoadGroupId || other.dispatchLoadGroupId === row.dispatchLoadGroupId;
    return matchingPendingSet && (removed(row) || row.status === 'completed' || (isUntouchedLoad(row) && expected.has(row.id))) &&
      row.dispatchLoadGroupId === other.dispatchLoadGroupId &&
      isUntouchedLoad(other) && expected.has(other.id) &&
      row.priority === other.priority && row.route === other.route;
  };
  const canUsePlan = (row:LoadRow) => !row.driverPlanId || (production && id(row.driverPlanId) &&
    (scopedPending || ((row.builderOwnership as {kind?:unknown;actorId?:unknown}|undefined)?.kind === 'driver' &&
    (row.builderOwnership as {actorId?:unknown}).actorId === row.driverId)) &&
    !rows.some(other => other.id !== row.id && other.companyId === row.companyId &&
      other.driverId === row.driverId && other.driverPlanId === row.driverPlanId && !compatibleSibling(row,other)));
  if (!live.has(String(anchor.status)) || complex(anchor) || !canUsePlan(anchor) || anchor.loadCount!==1 ||
      (anchor.dispatchLoadGroupId!==undefined && !id(anchor.dispatchLoadGroupId))) {
    return {ok:false,reason:'load_family_needs_review'};
  }
  // Start with simple production water and explicit frac tank refills.
  // Other service work requires an explicit repeatable-load contract.
  if (!production &&
      !(anchor.jobType==='service' && anchor.jobTypeId==='fresh-water-tank-refill' && anchor.serviceType==='Fresh Water Tank Refill')) {
    return {ok:false,reason:'job_type_needs_review'};
  }
  const scope={companyId:actor.companyId,driverId:anchor.driverId};
  const groupId=id(anchor.dispatchLoadGroupId)?anchor.dispatchLoadGroupId:individualLoadGroupId(scope,anchor.id);
  const independent=scopedPending && !anchor.dispatchLoadGroupId;
  if (independent && rows.some(row=>row.dispatchLoadGroupId===groupId)) {
    return {ok:false,reason:'load_stack_changed'};
  }
  const compatibility=independentLoadKey(anchor);
  // Recompute the full visible stack in the transaction. A group ID
  // records provenance, not which pending loads the driver can see.
  // Keep linked history in validation, but never bind an existing group
  // to a different one or use a historical row as an edit target.
  const pendingMatches = scopedPending ? rows.filter(row =>
    (row.dispatchLoadGroupId === undefined || id(row.dispatchLoadGroupId)) &&
    !complex(row) && row.loadCount === 1 && isUntouchedLoad(row) &&
    independentLoadKey(row) === compatibility) : [];
  const matchingIds = new Set(pendingMatches.map(row => row.id));
  const groups = new Set(pendingMatches.map(row => row.dispatchLoadGroupId).filter(id));
  if (id(anchor.dispatchLoadGroupId)) groups.add(anchor.dispatchLoadGroupId);
  const members = rows.filter(row => row.id === anchor.id || matchingIds.has(row.id) ||
    (id(row.dispatchLoadGroupId) && groups.has(row.dispatchLoadGroupId)) ||
    (!scopedPending && row.dispatchLoadGroupId === groupId));
  if (scopedPending) {
    const pendingIds=members.filter(row=>row.status==='pending').map(row=>row.id).sort();
    if (!isUntouchedLoad(anchor) || JSON.stringify(pendingIds)!==JSON.stringify(change.expectedPendingIds)) {
      return {ok:false,reason:'load_stack_changed'};
    }
  }
  if (members.some(row=>row.companyId!==scope.companyId || row.driverId!==scope.driverId || complexForChange(row) || !canUsePlan(row) ||
      row.loadCount!==1 || (scopedPending
        ? String(row.ndicWellName || row.wellName).trim().toLowerCase() !== String(anchor.ndicWellName || anchor.wellName).trim().toLowerCase()
        : row.wellName!==anchor.wellName || row.ndicWellName!==anchor.ndicWellName) ||
      row.jobTypeId!==anchor.jobTypeId || row.packageId!==anchor.packageId ||
      row.packetRevision!==anchor.packetRevision || row.contentHash!==anchor.contentHash ||
      row.policyHash!==anchor.policyHash || row.ticketSeriesId!==anchor.ticketSeriesId ||
      row.invoiceSeriesId!==anchor.invoiceSeriesId)) return {ok:false,reason:'load_group_mismatch'};
  if (scopedPending && members.some(row=>row.status==='pending' && !matchingIds.has(row.id))) {
    return {ok:false,reason:'load_group_mismatch'};
  }
  const bindIds=independent
    ? pendingMatches.filter(row=>row.dispatchLoadGroupId===undefined).map(row=>row.id)
    : undefined;
  if (scopedPending && change.action==='add' && change.expectedPendingIds!.length+change.count>100) {
    return {ok:false,reason:'invalid_load_count'};
  }
  if (scopedPending && change.action==='remove') {
    const targets=members.filter(row=>row.id!==anchor.id && isUntouchedLoad(row))
      .sort((a,b)=>loadTime(b)-loadTime(a) || (a.id<b.id ? 1 : a.id>b.id ? -1 : 0))
      .slice(0,change.count);
    if (targets.length!==change.count) return {ok:false,reason:'no_unstarted_load'};
    const [removeId,...extraRemoveIds]=targets.map(row=>row.id);
    return {ok:true,anchor,groupId,children:[],removeId,extraRemoveIds,bindIds};
  }
  if (change.action==='remove') {
    if (actor.kind === 'driver' && members.filter(row => live.has(String(row.status))).length < 2) {
      return {ok:false,reason:'no_unstarted_load'};
    }
    const removable = members.filter(row => owner(row,actor) &&
      (actor.kind === 'staff' || id(row.loadChangeOperationId)));
    const removeId=selectRemovableLoad(removable.map(row=>({...row,dispatchLoadGroupId:groupId})),scope,groupId);
    return removeId?{ok:true,anchor,groupId,children:[],removeId}:{ok:false,reason:'no_unstarted_load'};
  }
  const children=planIndividualLoads({...scope,operationId:loadChangeReceiptId(actor,change.operationId),groupId,count:change.count});
  return children?{ok:true,anchor,groupId,children,bindIds}:{ok:false,reason:'invalid_load_count'};
}
