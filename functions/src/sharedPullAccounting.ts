import {createHash} from 'crypto';
import {isProvisionalPull} from './watchdog/barrelDecision';
import {resolveTankBblPerFoot} from './tankCalibration';

export const SHARED_PULL_WELLS = ['ICEMAN FED CTB', 'MAVERICK FED CTB'];
/** Prospective opt-in only. The frozen production rate must not be learned from
 * the same uncertain gauge reports being checked against it. */
export function sharedPullPolicy(well:string, config:any) {
 const p=config?.sharedPullAccounting;
 if(!SHARED_PULL_WELLS.includes(well)||p?.enabled!==true||p.version!==1||
   !Number.isFinite(Date.parse(p.enabledAt))||!Number.isFinite(p.rateMinutesPerFoot)||p.rateMinutesPerFoot<=0)return null;
 return {enabledAt:p.enabledAt as string,rateMinutesPerFoot:p.rateMinutesPerFoot as number};
}
export function sharedPullApplies(well:string,config:any,at:string):boolean {
 const policy=sharedPullPolicy(well,config);
 return !!policy&&Number.isFinite(Date.parse(at))&&Date.parse(at)>=Date.parse(policy.enabledAt);
}
export interface SharedPullGroup {
 version:1; groupId:string; wellName:string; packetIds:string[]; totalBarrels:number;
 firstCompletionUTC:string; lastCompletionUTC:string; latestPacketId:string;
 possibleOverlap:boolean; timingBasis:'estimated_12_15_minutes_per_140_bbl';
 productionMinutesRange:number[]; productionBarrelsRange:number[];
 bottomFeetRange:number[]; estimatedBottomFeet:number; rateMinutesPerFoot:number;
 bankBblPerFoot:number; trainsFlowRate:false; reportedBottomsVerified:false;
}
function wouldRegressMembership(old:any,next:SharedPullGroup):boolean {
 return !!old&&Date.parse(old.lastCompletionUTC)>=Date.parse(next.lastCompletionUTC)&&
  Array.isArray(old.packetIds)&&old.packetIds.some((id:string)=>!next.packetIds.includes(id));
}

/** Pure replay. Never combines/replaces receipts or treats reported drops as
 * additional withdrawals. A 45-minute completion gap is a conservative overlap
 * candidate, not proof of simultaneous pumping. Loading times are an envelope,
 * not fabricated actual timestamps. A quiet gap starts a new observation group.
 */
export function sharedPullGroups(history:Record<string,any>,well:string,config:any):SharedPullGroup[] {
 const policy=sharedPullPolicy(well,config);if(!policy)return [];
 const bank=resolveTankBblPerFoot(config),cutoff=Date.parse(policy.enabledAt);
 const rows=Object.entries(history).filter(([key,p])=>p?.wellName===well&&!p.deleted&&
   !/^(edit_|delete_|history_)/.test(key)&&(p.requestType||'pull')==='pull')
   .map(([key,p])=>({id:String(p.packetId||key),p,time:Date.parse(p.dateTimeUTC||'')}))
   .filter(r=>Number.isFinite(r.time)&&r.time>=cutoff).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id));
 const groups:SharedPullGroup[]=[],seen=new Map<string,string>();
 let members:typeof rows=[];
 const flush=()=>{
  if(!members.length)return;
  const first=members[0],last=members[members.length-1];
  // An indefinitely busy bank needs a verified observation, not an ever-growing
  // guessed loading window. Do not silently split it and reset the inventory.
  if(last.time-first.time>2*3600000){members=[];return;}
  const duration=(last.time-first.time)/60000;
  const loading=[12,15].map(m=>m*Number(first.p.bblsTaken)/140);
  const minutes=loading.map(m=>duration+m);
  const production=minutes.map(m=>m/policy.rateMinutesPerFoot*bank);
  const total=members.reduce((s,r)=>s+Number(r.p.bblsTaken),0);
  // Same-time top reports have no established order; retain their uncertainty.
  const firstTops=members.filter(r=>r.time===first.time).map(r=>Number(r.p.tankLevelFeet));
  const bottom=[Math.min(...firstTops)+(production[0]-total)/bank,
   Math.max(...firstTops)+(production[1]-total)/bank];
  if(bottom[0]>=0&&bottom[1]<=Number(config.tankHeight||Infinity))groups.push({
   version:1,groupId:createHash('sha256').update(well+':'+first.id).digest('hex'),wellName:well,
   packetIds:members.map(r=>r.id),totalBarrels:total,firstCompletionUTC:new Date(first.time).toISOString(),
   lastCompletionUTC:new Date(last.time).toISOString(),latestPacketId:last.id,possibleOverlap:members.length>1,
   timingBasis:'estimated_12_15_minutes_per_140_bbl',productionMinutesRange:minutes,
   productionBarrelsRange:production,bottomFeetRange:bottom,estimatedBottomFeet:(bottom[0]+bottom[1])/2,
   rateMinutesPerFoot:policy.rateMinutesPerFoot,bankBblPerFoot:bank,trainsFlowRate:false,reportedBottomsVerified:false,
  });
  members=[];
 };
 for(const r of rows){
  const fingerprint=JSON.stringify([r.time,r.p.tankLevelFeet,r.p.bblsTaken]);
  if(seen.has(r.id)){if(seen.get(r.id)!==fingerprint)return [];continue;}seen.set(r.id,fingerprint);
  const b=Number(r.p.bblsTaken),top=Number(r.p.tankLevelFeet);
  const bad=isProvisionalPull(r.p)||r.p.noLevel||r.p.pipelineRunning||r.p.wellDown===true||r.p.wellDown==='true'||
   !Number.isFinite(b)||b<=0||b>1000||!Number.isFinite(top)||top<=0;
  // Never bridge a missing quantity or an unclassified observation.
  if(bad){flush();continue;}
  if(members.length&&r.time-members[members.length-1].time>45*60000)flush();
  members.push(r);
 }
 flush();return groups;
}

/** Separate derived ledger + current projection only. Original processed rows,
 * individual barrels, driver identities, tickets and reported gauges are never
 * rewritten. Recompute from unique IDs, so retry/order cannot subtract twice.
 */
export async function refreshSharedPullProjection(db:any,well:string,config:any):Promise<boolean> {
 const policy=sharedPullPolicy(well,config);if(!policy)return false;
 const history=(await db.ref('packets/processed').orderByChild('wellName').equalTo(well).once('value')).val()||{};
 const groups=sharedPullGroups(history,well,config),group=groups.at(-1);
 const latest=Object.values(history).filter((p:any)=>!p.deleted&&(p.requestType||'pull')==='pull'&&
   Date.parse(p.dateTimeUTC)>=Date.parse(policy.enabledAt)).sort((a:any,b:any)=>Date.parse(b.dateTimeUTC)-Date.parse(a.dateTimeUTC)||String(b.packetId).localeCompare(String(a.packetId)))[0] as any;
 if(!group||group.latestPacketId!==latest?.packetId)return true;
 const ledger=db.ref('shared_pull_accounting/'+well+'/current');
 const listener=()=>{};ledger.on('value',listener);
 try {
  await ledger.once('value');
  const saved=await ledger.transaction((old:any)=>{
   if(old&&Date.parse(old.lastCompletionUTC)>Date.parse(group.lastCompletionUTC))return undefined;
   if(wouldRegressMembership(old,group))return undefined;
   return group;
  });
  if(!saved.committed)return true;
 }finally{ledger.off('value',listener);}
 const inches=group.estimatedBottomFeet*12;
 const label=`${Math.floor(inches/12)}'${Math.floor(inches%12)}\"`;
 const needed=Math.max(0,Number(config.bottomLevel??config.allowedBottom??1)+Number(config.pullBbls||140)/group.bankBblPerFoot-group.estimatedBottomFeet);
 const next=new Date(Date.parse(group.lastCompletionUTC)+needed*policy.rateMinutesPerFoot*60000).toISOString();
 const outgoing=(await db.ref('packets/outgoing').orderByChild('wellName').equalTo(well).once('value')).val()||{};
 // No update is allowed after a newer group has taken ownership of the ledger.
 const stillCurrent=async()=>JSON.stringify((await ledger.once('value')).val())===JSON.stringify(group);
 for(const key of Object.keys(outgoing)){
  if(!await stillCurrent())return true;
  const ref=db.ref('packets/outgoing/'+key);ref.on('value',listener);
  try{await ref.once('value');await ref.transaction((p:any)=>{
   if(!p||p.lastPullPacketId!==group.latestPacketId||p.lastPullDateTimeUTC!==group.lastCompletionUTC||wouldRegressMembership(p.sharedPullAccounting,group))return undefined;
   return {...p,currentLevel:label,lastPullBottomLevel:label,sharedPullAccounting:group,
    nextPullTimeUTC:next,timeTillPull:needed===0?'0:00':`${Math.floor(needed*policy.rateMinutesPerFoot/60)}:${String(Math.floor(needed*policy.rateMinutesPerFoot%60)).padStart(2,'0')}`};
  });}finally{ref.off('value',listener);}
 }
 if(!await stillCurrent())return true;
 const status=db.ref('wells/'+well+'/status');status.on('value',listener);
 try{await status.once('value');await status.transaction((s:any)=>s?.lastPull?.packetId===group.latestPacketId&&!wouldRegressMembership(s.sharedPullAccounting,group)?{
  ...s,current:{...s.current,level:label,levelInches:inches,asOf:group.lastCompletionUTC},
  sharedPullAccounting:group,calculated:{...s.calculated,nextPullTimeUTC:next},
 }:undefined);}finally{status.off('value',listener);}
 return true;
}
