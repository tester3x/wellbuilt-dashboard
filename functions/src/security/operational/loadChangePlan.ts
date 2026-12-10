import { createHash } from 'node:crypto';
import { individualLoadGroupId, planIndividualLoads, selectRemovableLoad, type LoadRow } from './individualDispatchLoads';

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const live = new Set(['pending','pending_approval','accepted','in_progress','paused']);
const complex = (row: LoadRow) => !!(row.splitGroupId || row.haulGroupId || row.projectId ||
  row.serviceGroupId || row.staffBatchId || row.type === 'transfer' ||
  row.sourceInvoiceDocId || row.removalState);

export type LoadChange = { anchorId:string; operationId:string; action:'add'|'remove'; count:number };
export type LoadChangeActor = { companyId:string; uid:string; kind:'staff'|'driver'; driverId?:string };
export function parseLoadChange(raw: unknown): LoadChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v=raw as Record<string,unknown>;
  if (Object.keys(v).some(k=>!['anchorId','operationId','action','count'].includes(k)) ||
      !id(v.anchorId) || !id(v.operationId) || (v.action!=='add' && v.action!=='remove') ||
      typeof v.count!=='number' || !Number.isInteger(v.count) || v.count<1 || v.count>20 ||
      (v.action==='remove' && v.count!==1)) return null;
  return {anchorId:v.anchorId,operationId:v.operationId,action:v.action,count:v.count};
}
export function loadChangeReceiptId(actor:LoadChangeActor, operationId:string):string {
  return createHash('sha256').update(JSON.stringify([actor.companyId,actor.kind,actor.uid,operationId])).digest('hex');
}
export function loadChangeReceiptMatches(row:Record<string,unknown>, actor:LoadChangeActor, change:LoadChange):boolean {
  return row.companyId===actor.companyId && row.actorUid===actor.uid && row.actorKind===actor.kind &&
    row.operationId===change.operationId && row.anchorId===change.anchorId &&
    row.action===change.action && row.count===change.count;
}

const fields=['wellName','ndicWellName','operator','route','jobType','jobTypeId','serviceType','waterTemperature',
  'disposal','disposalName','disposalLat','disposalLng','disposalApiNo','disposalLegalDesc','disposalCounty',
  'notes','priority','bbls','isHeavyWater','onsiteBy','hauledTo'] as const;
/** Clone only work definition, never a ticket, invoice, GPS stage or completion. */
export function copyLoadDefinition(row:LoadRow):Record<string,unknown> {
  return Object.fromEntries(fields.filter(key=>row[key]!==undefined).map(key=>[key,row[key]]));
}
function owner(row:LoadRow, actor:LoadChangeActor):boolean {
  if (actor.kind==='staff') return true;
  const builder=row.builderOwnership as {kind?:unknown;actorId?:unknown}|undefined;
  return row.driverId===actor.driverId && builder?.kind==='driver' && builder.actorId===actor.driverId;
}
export function planLoadChange(rows:LoadRow[], actor:LoadChangeActor, change:LoadChange):
  {ok:true;anchor:LoadRow;groupId:string;children:NonNullable<ReturnType<typeof planIndividualLoads>>;removeId?:string} |
  {ok:false;reason:string} {
  const anchor=rows.find(row=>row.id===change.anchorId);
  if (!anchor || anchor.companyId!==actor.companyId || !id(anchor.driverId) ||
      (actor.kind==='driver' && anchor.driverId!==actor.driverId)) return {ok:false,reason:'load_scope_mismatch'};
  const production = anchor.jobType === 'pw' && anchor.jobTypeId === 'pw';
  const assignedProduction = production && (anchor.builderOwnership as {kind?:unknown}|undefined)?.kind === 'staff';
  if (!owner(anchor,actor) && !assignedProduction) return {ok:false,reason:'dispatch_authority_required'};
  const canUsePlan = (row:LoadRow) => !row.driverPlanId || (production && id(row.driverPlanId) &&
    (row.builderOwnership as {kind?:unknown;actorId?:unknown}|undefined)?.kind === 'driver' &&
    (row.builderOwnership as {actorId?:unknown}).actorId === row.driverId &&
    !rows.some(other => other.id !== row.id && other.companyId === row.companyId &&
      other.driverId === row.driverId && other.driverPlanId === row.driverPlanId));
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
  const members=rows.filter(row=>row.id===anchor.id || row.dispatchLoadGroupId===groupId);
  if (members.some(row=>row.companyId!==scope.companyId || row.driverId!==scope.driverId || complex(row) || !canUsePlan(row) ||
      row.loadCount!==1 || row.wellName!==anchor.wellName || row.ndicWellName!==anchor.ndicWellName ||
      row.jobTypeId!==anchor.jobTypeId || row.packageId!==anchor.packageId ||
      row.packetRevision!==anchor.packetRevision || row.contentHash!==anchor.contentHash ||
      row.policyHash!==anchor.policyHash || row.ticketSeriesId!==anchor.ticketSeriesId ||
      row.invoiceSeriesId!==anchor.invoiceSeriesId)) return {ok:false,reason:'load_group_mismatch'};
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
  return children?{ok:true,anchor,groupId,children}:{ok:false,reason:'invalid_load_count'};
}
