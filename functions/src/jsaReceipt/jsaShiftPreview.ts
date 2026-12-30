import {readJsaHomeState,type HomeDeps} from './jsaHomeState';
/** Viewing only. No reads, acknowledgements, shift starts or coverage are created. */
export async function readShiftJsaPreview(deps:HomeDeps,owner:{companyId:string;driverId:string},body:unknown){
 if(!body||typeof body!=='object'||!('protocolVersion' in body)||body.protocolVersion!==1
  ||Object.keys(body).some(k=>k!=='protocolVersion'))throw Error('invalid_input');
 const shift=await deps.shift();
 if(shift.state==='unverifiable')throw Error('shift_unavailable');
 const base={protocolVersion:1,...owner,shiftState:shift.state,shiftId:shift.periodId||null,viewOnly:true};
 const home=await readJsaHomeState({...deps,shift:async()=>shift},owner,{protocolVersion:1,operation:'read'});
 if(home.action!=='resume'||!('record' in home)||!home.record)return {...base,record:null};
 const closePeriodId=shift.state==='none'&&home.active?.kind==='governed'&&'jsaPeriodId' in home
  ? home.jsaPeriodId : undefined;
 return {...base,record:home.record,...(closePeriodId?{closePeriodId}:{})};
}
