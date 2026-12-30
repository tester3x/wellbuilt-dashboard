import {displayStops} from './jsaStopDisplay';
import {jsaNumber} from './jsaNumber';
import {decideInvoiceJobFields} from './jsaReceiptCore';
import {parseArtifactInput} from './jsaArtifactCore';
import {matchesOffShiftPeriod,offShiftJsaExpired,OFF_SHIFT_JSA_WINDOW_MS} from './jsaWorkPeriod';
type Row=Record<string,any>;
export type HomeDeps={
  nowMs?():number;
  shift():Promise<{state:'none'|'open'|'unverifiable';periodId?:string;lastClosedShiftId?:string|null}>;
  activeOffShiftPeriod?():Promise<Row|null>;
  list(collection:string,shiftId:string,periodIds:string[]):Promise<Row[]>;
  artifact(id:string):Promise<Row|null>;
  job?(id:string):Promise<Row|null>;
  companyName?():Promise<string>;
};
/** No date-derived scope or lifecycle mutations. Off-shift Resume uses only
 * the driver's current open work period, never arbitrary historical open rows. */
export async function readJsaHomeState(deps:HomeDeps,owner:{companyId:string;driverId:string},body:unknown){
 const b=body as Row;
 if(!b||Array.isArray(b)||Object.keys(b).some(k=>!['protocolVersion','operation'].includes(k))||b.protocolVersion!==1||!['status','read'].includes(b.operation))throw Error('invalid_input');
 const shift=await deps.shift();
 if(shift.state==='unverifiable')throw Error('shift_unavailable');
 const base={protocolVersion:1,...owner,shiftState:shift.state,shiftId:shift.state==='open'?shift.periodId||null:null};
 const owned=(r:Row)=>r.companyId===owner.companyId&&r.driverId===owner.driverId;
 const checked=(rows:Row[])=>{if(rows.length>2000||rows.some(r=>!owned(r)))throw Error('scope_or_size');return rows;};
 let periods:Row[];
 if(shift.state==='none'){
  const period=await deps.activeOffShiftPeriod?.();
  if(!period)return {...base,action:'new',active:null};
  if(!owned(period))throw Error('scope_or_size');
  if(!matchesOffShiftPeriod(period,shift.lastClosedShiftId))return {...base,action:'new',active:null};
  if(typeof period.id!=='string'||!/^[a-f0-9]{48}$/.test(period.id))throw Error('scope_or_size');
  if(!Number.isFinite(period.createdAtMs))throw Error('scope_or_size');
  if(offShiftJsaExpired({shiftId:period.shiftId,createdAtMs:period.createdAtMs},deps.nowMs?.()??Date.now()))
   return {...base,action:'new',active:null,offShiftWindowExpired:true};
  periods=[period];
 }else{
  if(!shift.periodId||!/^\d{4}-\d{2}-\d{2}_\d{6}$/.test(shift.periodId))throw Error('shift_unavailable');
  periods=checked(await deps.list('jsa_work_periods',shift.periodId,[])).filter(r=>r.shiftId===shift.periodId&&r.state==='open');
 }
 const scopeShift=shift.state==='open'?shift.periodId!:'';
 const scopeBase={...base,...(shift.state==='none'?{jsaPeriodId:periods[0].id,
  ...(periods[0].shiftId===null?{offShiftExpiresAtMs:periods[0].createdAtMs+OFF_SHIFT_JSA_WINDOW_MS}:{})}:{})};
 const ids=periods.map(r=>r.id);if(ids.length>20)throw Error('scope_or_size');
 const [requests,standalone]=await Promise.all(['jsa_governed_requests','standalone'].map(c=>deps.list(c,scopeShift,ids).then(checked)));
 const inScope=(r:Row)=>r.binding?.jsaPeriodId?ids.includes(r.binding.jsaPeriodId):shift.state==='open'&&(r.binding?.associatedPeriodId===scopeShift||r.binding?.periodId===scopeShift);
 const reads=requests.filter(r=>inScope(r)&&r.state==='completed'&&['read_completed','read_and_acknowledged'].includes(r.action)&&Number.isFinite(r.completedAtMs)).sort((a,b)=>a.completedAtMs-b.completedAtMs||String(a.requestId).localeCompare(String(b.requestId)));
 if(reads.length){
  const r=reads[0],a=await deps.artifact(r.requestId);
  const parsed=a&&parseArtifactInput({requestId:r.requestId,snapshot:a.snapshot});
  if(!a||!owned(a)||a.requestId!==r.requestId||a.jobRef!==r.jobRef||a.action!==r.action||!parsed?.ok)throw Error('record_unavailable');
  const active={kind:'governed',id:r.requestId,jsaNumber:jsaNumber('JSA-'+r.requestId,r.completedAtMs,r.jsaNumber)};
  if(b.operation!=='read')return {...scopeBase,action:'resume',active};
  return {...scopeBase,action:'resume',active,record:await governedJsaDocument(deps,owner,r,scopeShift,ids)};
 }
 const open=standalone.filter(r=>r.state==='open'&&(r.jsaPeriodId?ids.includes(r.jsaPeriodId):shift.state==='open'&&r.shiftId===scopeShift)).sort((a,b)=>a.signedAtMs-b.signedAtMs||String(a.id).localeCompare(String(b.id)))[0];
 if(!open)return {...scopeBase,action:'new',active:null};
 const record=standaloneJsaDocument(open);
 const active={kind:'standalone',id:open.id,jsaNumber:record.jsaNumber};
 return {...scopeBase,action:'resume',active,...(b.operation==='read'?{record}:{})};
}

/** Shared saved-document projection for WB JSA and the read-only WB T viewer. */
export async function governedJsaDocument(deps:HomeDeps,owner:{companyId:string;driverId:string},r:Row,shiftId:string,ids:string[]){
 const owned=(row:Row)=>row.companyId===owner.companyId&&row.driverId===owner.driverId;
 const checked=(rows:Row[])=>{if(rows.length>2000||rows.some(row=>!owned(row)))throw Error('scope_or_size');return rows;};
 if(!owned(r))throw Error('scope_or_size');
 const a=await deps.artifact(r.requestId),parsed=a&&parseArtifactInput({requestId:r.requestId,snapshot:a.snapshot});
 if(!a||!owned(a)||a.requestId!==r.requestId||a.jobRef!==r.jobRef||a.action!==r.action||!parsed?.ok)throw Error('record_unavailable');
 const active={jsaNumber:jsaNumber('JSA-'+r.requestId,r.completedAtMs,r.jsaNumber)};
  const [job,companyName,acks,coverage]=await Promise.all([
    deps.job?deps.job(r.jobRef):Promise.resolve(null),deps.companyName?deps.companyName():Promise.resolve(''),
    deps.list('jsa_job_acknowledgments',shiftId,ids).then(checked),
    deps.list('jsa_job_read_coverage',shiftId,ids).then(checked),
  ]);
  if(job&&!decideInvoiceJobFields({expectedCompanyId:owner.companyId,expectedDriverId:owner.driverId,invoice:{...job,exists:true}}).ok)throw Error('scope_or_size');
  const activity=(v:Row)=>String(v.commodityType||v.jobType||'');
  const originalJob=job?{wellName:String(job.wellName||''),jobType:activity(job),dropOff:String(job.hauledTo||job.disposal||'')}:null;
  const coveredJobs=[...(originalJob?[{...originalJob,jobRef:r.jobRef,recordedAtMs:r.completedAtMs,method:'read_and_acknowledged'}]:[]),
    ... (await displayStops([...acks,...coverage].filter(x=>x.fullReadId===r.requestId&&['acknowledged','scope_read'].includes(x.method)&&Number.isFinite(x.recordedAtMs)&&x.recordedAtMs>=r.completedAtMs&&x.job),owner,deps.job))
      .map(x=>({jobRef:x.jobRef,wellName:String(x.job.wellName||''),jobType:String(x.job.jobType||''),dropOff:String(x.job.dropOff||''),recordedAtMs:x.recordedAtMs,method:x.method}))]
    .sort((a,b)=>a.recordedAtMs-b.recordedAtMs||String(a.jobRef).localeCompare(String(b.jobRef)));

  return {...parsed.value.snapshot,id:r.requestId,jsaNumber:active.jsaNumber,driverName:parsed.value.snapshot.printedName,date:parsed.value.snapshot.formDate||'',timestamp:new Date(r.completedAtMs).toISOString(),signatureImage:'data:image/png;base64,'+parsed.value.snapshot.signature.data,wellName:originalJob?.wellName||'',jobActivityName:originalJob?.jobType||'',wells:originalJob?[{name:originalJob.wellName,jobType:originalJob.jobType}]:[],operator:String(job?.operator||''),companyName,coveredJobs,assessmentArchiveUnavailable:true,state:'open'};
}

export function standaloneJsaDocument(open:Row){
 const parsed=parseArtifactInput({requestId:'A'.repeat(43),snapshot:open.snapshot});if(!parsed.ok)throw Error('record_unavailable');
 return {...parsed.value.snapshot,id:open.id,jsaNumber:jsaNumber('JSA-'+String(open.id).toUpperCase(),open.signedAtMs,open.jsaNumber),driverName:parsed.value.snapshot.printedName,date:parsed.value.snapshot.formDate||'',timestamp:new Date(open.signedAtMs).toISOString(),signatureImage:'data:image/png;base64,'+parsed.value.snapshot.signature.data,jobActivityName:open.job?.activity||'',wells:open.job?.wells||[],additions:open.additions||[],state:open.state,workflow:'standalone'};
}
