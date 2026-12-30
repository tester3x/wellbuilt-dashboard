import {readShiftJsaPreview} from '../jsaShiftPreview';
import {readJsaHomeState,type HomeDeps} from '../jsaHomeState';
const owner={companyId:'company',driverId:'driver'},shiftId='2026-11-01_100747',period='a'.repeat(48),id='A'.repeat(43);
const snapshot={prepared:{trained:true},locationAcks:{},locations:[],stepsAcknowledged:true,stepAcks:{one:true},ppeSelected:{gloves:true},ppeOtherItems:[],notes:'Signed notes',pusher:'',otherInfo:'',printedName:'Real Driver',signature:{mimeType:'image/png',data:Buffer.from([137,80,78,71,13,10,26,10,1]).toString('base64')}};
const read={...owner,requestId:id,jobRef:'gabriel2',binding:{jsaPeriodId:period,associatedPeriodId:shiftId},state:'completed',action:'read_and_acknowledged',completedAtMs:100};
const ack={...owner,fullReadId:id,jobRef:'burger',method:'acknowledged',recordedAtMs:200,job:{wellName:'Burger 1',jobType:'Production Water',dropOff:'SWD'}};
const body={protocolVersion:1};
const deps=(extra:Partial<HomeDeps>={}):HomeDeps=>({
 shift:async()=>({state:'open',periodId:shiftId}),
 list:async c=>c==='jsa_work_periods'?[{...owner,id:period,shiftId,state:'open'}]:c==='jsa_governed_requests'?[read]:c==='jsa_job_acknowledgments'?[ack]:[],
 artifact:async()=>({...read,snapshot,receiptHandle:'secret'}),job:async()=>({...owner,wellName:'Gabriel 2',commodityType:'Production Water',hauledTo:'SWD'}),
 ...extra,
});
test('current preview equals WB JSA record, includes first job with empty snapshot locations and later stops',async()=>{
 const d=deps(),preview=await readShiftJsaPreview(d,owner,body),home=await readJsaHomeState(d,owner,{protocolVersion:1,operation:'read'});
 expect(preview.record).toEqual((home as any).record);expect((preview.record as any).coveredJobs.map((r:any)=>r.wellName)).toEqual(['Gabriel 2','Burger 1']);
 expect(preview).toMatchObject({shiftState:'open',viewOnly:true,shiftId});expect(JSON.stringify(preview)).not.toContain('secret');
});
test('new shift without a signed JSA never borrows old history',async()=>{
 const out=await readShiftJsaPreview(deps({list:async()=>[]}),owner,body);expect(out.record).toBeNull();
});
test('off shift with no open period leaves the current view empty without reading signed history',async()=>{
 const list=jest.fn(deps().list),artifact=jest.fn(deps().artifact);
 const out=await readShiftJsaPreview(deps({shift:async()=>({state:'none'}),list,artifact}),owner,body);
 expect(out).toMatchObject({shiftState:'none',viewOnly:true,shiftId:null,record:null});
 expect(list).not.toHaveBeenCalled();expect(artifact).not.toHaveBeenCalled();
});
test('an off-shift standalone JSA appears only while its record and period are open',async()=>{
 const r={...owner,id:'B'.repeat(43),jsaPeriodId:period,state:'open',signedAtMs:300,snapshot,job:{activity:'Service Work',wells:[{name:'Site'}]},additions:[{wells:[{name:'Second site'}]}]};
 const d=deps({nowMs:()=>400,shift:async()=>({state:'none'}),
  activeOffShiftPeriod:async()=>({...owner,id:period,state:'open',createdAtMs:1,shiftId:null})});
 for(const state of ['open','closed']){
  const out=await readShiftJsaPreview({...d,list:async c=>c==='standalone'?[{...r,state}]:[]},owner,body);
  if(state==='open')expect(out.record).toMatchObject({id:r.id,state,additions:r.additions});
  else expect(out.record).toBeNull();
  expect(out).not.toHaveProperty('closePeriodId');
 }
});
test('after dispatch ends the shift, only the exact retained open JSA appears',async()=>{
 const open={...owner,id:period,state:'open',createdAtMs:1,shiftId};
 const d=deps({shift:async()=>({state:'none',lastClosedShiftId:shiftId}),activeOffShiftPeriod:async()=>open});
 const result=await readShiftJsaPreview(d,owner,body);
 const standalone=await readJsaHomeState(d,owner,{protocolVersion:1,operation:'read'});
 expect(result).toMatchObject({shiftState:'none',record:{id},closePeriodId:period});
 expect(standalone).toMatchObject({shiftState:'none',action:'resume',jsaPeriodId:period,active:{id}});
 const closed=await readShiftJsaPreview({...d,activeOffShiftPeriod:async()=>({...open,state:'finalized'})},owner,body);
 expect(closed).not.toHaveProperty('closePeriodId');
 expect(closed.record).toBeNull();
 const active=await readShiftJsaPreview({...d,shift:deps().shift},owner,body);
 expect(active).not.toHaveProperty('closePeriodId');
});
test('unknown shift and missing selected artifact fail without a historical fallback',async()=>{
 await expect(readShiftJsaPreview(deps({shift:async()=>({state:'unverifiable'})}),owner,body)).rejects.toThrow('shift_unavailable');
 await expect(readShiftJsaPreview(deps({artifact:async()=>null}),owner,body)).rejects.toThrow('record_unavailable');
});
test.each(['companyId','driverId'])('foreign period %s is rejected',async field=>{
 await expect(readShiftJsaPreview(deps({shift:async()=>({state:'none'}),
  activeOffShiftPeriod:async()=>({...owner,[field]:'foreign',id:period,state:'open',createdAtMs:1,shiftId:null})}),owner,body)).rejects.toThrow('scope_or_size');
});
test('rejects caller-selected shift/job/owner',async()=>{
 for(const b of [null,[],{...body,jobRef:'burger'},{...body,shiftId},{...body,driverId:'other'}])await expect(readShiftJsaPreview(deps(),owner,b)).rejects.toThrow('invalid_input');
});

test('trailer read displays the final owned destination and preserves the signed plan',async()=>{
 const stop={...ack,offlineGrantId:'g'};
 const view=(driverId:string,status:string)=>readShiftJsaPreview(deps({
  artifact:async()=>({...read,snapshot:{...snapshot,trailerNumber:'T30'}}),
  list:async c=>c==='jsa_job_acknowledgments'?[stop]:deps().list(c,shiftId,[]),
  job:async ref=>ref==='burger'?{...owner,driverId,status,wellName:'Burger 1',hauledTo:'Final'}:deps().job!(ref),
 }),owner,body);
 const result=(await view(owner.driverId,'closed')).record as any;
 expect(result.trailerNumber).toBe('T30');
 expect(result.coveredJobs[1].dropOff).toBe('Final');
 expect(stop.job.dropOff).toBe('SWD');
 expect(((await view(owner.driverId,'open')).record as any).coveredJobs[1].dropOff).toBe('SWD');
 await expect(view('other','closed')).rejects.toThrow('scope_or_size');
});
