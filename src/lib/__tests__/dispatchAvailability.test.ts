import {test} from 'node:test';
import assert from 'node:assert/strict';
import {driverAvailability, finishSamples} from '../dispatchAvailability';
import {sortBoardDrivers} from '../dispatchMakeover';

const now = Date.UTC(2026,11,28), minute=60000;
const identity = {companyId:'company', driverId:'driver',wellName:'A',hauledTo:'B'};
const invoices = [1,2,3].map(day=>({...identity,id:String(day),status:'closed',commodityType:'Production Water',
  timeline:['depart','arrive','depart_site','arrive','close'].map((type,i)=>({type,
    timestamp:new Date(now-day*86400000+[0,20,30,70,80][i]*minute).toISOString(),
    locationName:i<2?'A':'B',lat:48,lng:-103}))}));
const samples = finishSamples(invoices,'company');
const job = {...identity,status:'in_progress',jobType:'pw',driverStage:'on_site_dropoff',stageUpdatedAt:now};
const pending = {...job,status:'pending',loadCount:12};
const route = {activity:'Production Water',pickup:'A',destination:'B',operator:'Op'};
const estimate = (jobs: Parameters<typeof driverAvailability>[0])=>driverAvailability(jobs,[],samples,'company',now);

test('PW finish covers only current load, independent of queued and recurring PW',()=>{
  const result = driverAvailability([pending,{...job,loadCount:3}],[route],samples,'company',now);
  assert.equal(result.nextAvailableAt,now+10*minute);
  assert.equal(result.queueCount,14);
  assert.equal(estimate([pending]).pendingPwOnly,true);
  assert.equal(estimate([{...job,driverStage:'en_route_dropoff'}]).nextAvailableAt,now+50*minute);
});
test('any active, queued or recurring service blocks the estimate',()=>{
  for(const status of ['accepted','in_progress','paused','pending','pending_approval']){
    const result=estimate([job,{...pending,status,jobType:'service'}]);
    assert.equal(result.serviceHold,true);
    assert.equal(result.nextAvailableAt,undefined);
  }
  assert.equal(driverAvailability([],[{...route,activity:'Service'}],samples,'company',now).serviceHold,true);
  assert.equal(estimate([job,{...job,status:'completed',jobType:'service'}]).serviceHold,undefined);
});
test('pickup drive needs a matching GPS origin from this stage',()=>{
  const drive={...job,driverStage:'en_route_pickup',driverLat:48,driverLng:-103,driverGpsAt:new Date(now).toISOString()};
  assert.equal(estimate([drive]).nextAvailableAt,now+80*minute);
  assert.equal(estimate([{...drive,driverLat:47}]).nextAvailableAt,undefined);
  assert.equal(estimate([{...drive,driverGpsAt:new Date(now-5*minute).toISOString()}]).nextAvailableAt,undefined);
});
test('skip overdue, sparse, cross-company, ambiguous or paused trips',()=>{
  for(const change of [{stageUpdatedAt:now-11*minute},{companyId:'other'},{hauledTo:'C'},
    {status:'paused'},{splitGroupId:'s'},{haulGroupId:'h'}]){
    assert.equal(estimate([{...job,...change}]).nextAvailableAt,undefined);
  }
  assert.equal(finishSamples(invoices,'other').length,0);
  const sparse=finishSamples([invoices[0],invoices[0],invoices[1]],'company');
  assert.equal(driverAvailability([job],[],sparse,'company',now).nextAvailableAt,undefined);
  assert.equal(estimate([job,job]).nextAvailableAt,undefined);
  const linked={...job,verifiedHaulGroupId:'h'};
  assert.equal(estimate([linked,linked]).nextAvailableAt,now+10*minute);
});
test('sort idle and PW queue first, then estimates, unknown finish, SW and off shift',()=>{
  const row={name:'driver',eligible:true,onShift:true,activeJobs:1,queuedJobs:0};
  const rows=sortBoardDrivers([{...row,key:'sw',serviceHold:true},{...row,key:'off',onShift:false},
    {...row,key:'unknown'},{...row,key:'later',nextAvailableAt:200},{...row,key:'soon',nextAvailableAt:100},
    {...row,key:'waiting',pendingPwOnly:true,queuedJobs:2}]);
  assert.deepEqual(rows.map(r=>r.key),['waiting','soon','later','unknown','sw','off']);
});
