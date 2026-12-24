import * as admin from 'firebase-admin';
import {createHash,randomBytes} from 'crypto';
import {decideResolve,shiftAuthorityPath,type ShiftAuthorityRecord} from '../security/operational/shiftAuthority';
import {advanceJsaWorkPeriod,offShiftJsaExpired,type JsaWorkPeriod} from './jsaWorkPeriod';

export async function resolveJsaWorkPeriod(companyId:string,driverId:string,day:string,options:{rolloverExpiredOffShift?:boolean;prepareOnly?:boolean}={}):Promise<JsaWorkPeriod & {preparedAfter?:string}>{
 const db=admin.firestore(),key=createHash('sha256').update(JSON.stringify([companyId,driverId])).digest('hex');
 const ref=db.doc('jsa_active_work_periods/'+key),newId=randomBytes(24).toString('hex');
 return db.runTransaction(async tx=>{
  const authority=await tx.get(db.doc(shiftAuthorityPath(driverId)));
  const shift=decideResolve((authority.data()||null) as ShiftAuthorityRecord|null,{driverId,companyId});
  const old=(await tx.get(ref)).data() as JsaWorkPeriod|undefined;
  const now=Date.now();
  if(options.prepareOnly && shift.state==='unverifiable')throw Error('shift_state_unverified');
  const {current,finalized}=advanceJsaWorkPeriod(old||null,{companyId,driverId,day,shift,now,newId,rolloverExpiredOffShift:options.rolloverExpiredOffShift});
  // Warming the phone after clock-out must neither close the signed report nor
  // authorize new work under its signature. Stage a separate, unsigned period.
  if(options.prepareOnly && shift.state==='none' && old?.shiftId &&
      old.shiftId===authority.data()?.lastClosedPeriodId){
    const staging=db.doc('jsa_offline_staging/'+key);
    const saved=(await tx.get(staging)).data();
    if(saved && saved.preparedAfter===old.id && saved.companyId===companyId && saved.driverId===driverId &&
        saved.state==='open' && saved.shiftId===null && /^[a-f0-9]{48}$/.test(saved.id) &&
        Number.isFinite(saved.createdAtMs) && !offShiftJsaExpired({shiftId:null,createdAtMs:saved.createdAtMs},now)){
      return saved as JsaWorkPeriod & {preparedAfter:string};
    }
    if(old.state==='open'){
      const staged={...current,preparedAfter:old.id};
      tx.set(staging,staged);
      return staged;
    }
  }
  if(finalized)tx.set(db.doc('jsa_work_periods/'+finalized.id),finalized);
  if(!old||old.id!==current.id||old.state!==current.state||old.shiftId!==current.shiftId){tx.set(ref,current);tx.set(db.doc('jsa_work_periods/'+current.id),current);}
  return current;
 });
}

/** Preserve immutable signed content; closure is lifecycle metadata. */
export function withJsaPeriodFinalization(record:Record<string,unknown>,period:Record<string,unknown>|undefined){
 if(record.state==='closed')return record;
 if(!period||period.id!==record.jsaPeriodId||period.companyId!==record.companyId||period.driverId!==record.driverId||period.state!=='finalized'||!Number.isFinite(period.finalizedAtMs))return record;
 return {...record,state:'closed',closedAtMs:period.finalizedAtMs,finalizationReason:period.finalizationReason||'shift_ended'};
}
