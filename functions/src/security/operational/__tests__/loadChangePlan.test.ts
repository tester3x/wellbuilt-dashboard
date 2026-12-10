import { copyLoadDefinition, loadChangeReceiptId, loadChangeReceiptMatches, parseLoadChange, planLoadChange, type LoadChangeActor, type LoadChange } from '../loadChangePlan';
import { individualLoadGroupId } from '../individualDispatchLoads';

const driver:LoadChangeActor={companyId:'company-a',kind:'driver',uid:'uid-a',driverId:'driver-a'};
const staff:LoadChangeActor={companyId:'company-a',kind:'staff',uid:'staff-a'};
const group=individualLoadGroupId({companyId:'company-a',driverId:'driver-a'},'anchor');
const anchor={id:'anchor',companyId:'company-a',driverId:'driver-a',wellName:'Gabriel 7',
  ndicWellName:'Gabriel 7',jobType:'pw',jobTypeId:'pw',packageId:'water-hauling',
  packetRevision:1,contentHash:'hash-a',policyHash:'policy-a',loadCount:1,
  dispatchLoadGroupId:group,status:'in_progress',loadsCompleted:1,invoiceDocId:'existing-invoice',
  invoiceNumber:'existing-number',driverStage:'en_route',builderOwnership:{kind:'driver',actorId:'driver-a'}};
const add:LoadChange={anchorId:'anchor',operationId:'op-1',action:'add',count:2};
const minus:LoadChange={...add,action:'remove',count:1};
const pending={...anchor,id:'waiting',status:'pending',loadsCompleted:0,invoiceDocId:undefined,invoiceNumber:undefined,driverStage:undefined,
  loadChangeOperationId:'added-op'};
test('validates input and refuses caller supplied authority',()=>{
  expect(parseLoadChange(add)).toEqual(add);
  expect(parseLoadChange({...add,companyId:'foreign'})).toBeNull();
  expect(parseLoadChange({...add,count:21})).toBeNull();
  expect(parseLoadChange({...minus,count:2})).toBeNull();
});
test('receipt is actor scoped and detects reused operation payload',()=>{
  const row={...add,companyId:driver.companyId,actorUid:driver.uid,actorKind:driver.kind};
  expect(loadChangeReceiptMatches(row,driver,add)).toBe(true);
  expect(loadChangeReceiptMatches(row,driver,minus)).toBe(false);
  expect(loadChangeReceiptId(driver,add.operationId)).not.toBe(loadChangeReceiptId(staff,add.operationId));
});
test('adds only separate pending load identities with no copied execution state',()=>{
  const plan=planLoadChange([anchor],driver,add);
  expect(plan.ok).toBe(true);
  if (!plan.ok) return;
  expect(plan.children).toHaveLength(2);
  expect(new Set(plan.children.map(x=>x.id)).size).toBe(2);
  expect(plan.children.every(x=>x.loadCount===1 && x.loadsCompleted===0)).toBe(true);
  expect(planLoadChange([anchor],driver,add)).toEqual(plan);
  expect(copyLoadDefinition(anchor)).not.toHaveProperty('invoiceDocId');
  expect(copyLoadDefinition(anchor)).not.toHaveProperty('invoiceNumber');
  expect(copyLoadDefinition(anchor)).not.toHaveProperty('driverStage');
  expect(copyLoadDefinition(anchor)).not.toHaveProperty('loadsCompleted');
});
test('requires correct ownership and matching original identity',()=>{
  const assigned={...anchor,builderOwnership:{kind:'staff',actorId:'staff-a'}};
  expect(planLoadChange([assigned],driver,add).ok).toBe(true);
  expect(planLoadChange([assigned,{...pending,builderOwnership:assigned.builderOwnership}],driver,minus))
    .toEqual({ok:false,reason:'no_unstarted_load'});
  expect(planLoadChange([assigned,pending],driver,minus)).toMatchObject({ok:true,removeId:'waiting'});
  expect(planLoadChange([assigned],{...driver,driverId:'driver-b'},add)).toEqual({ok:false,reason:'load_scope_mismatch'});
  expect(planLoadChange([{...assigned,jobType:'service',jobTypeId:'service-work'}],driver,add)).toEqual({ok:false,reason:'dispatch_authority_required'});
  expect(planLoadChange([assigned],staff,add).ok).toBe(true);
  expect(planLoadChange([{...anchor,companyId:'foreign'}],staff,add).ok).toBe(false);
  expect(planLoadChange([anchor,{...pending,ticketSeriesId:'other'}],driver,add)).toEqual({ok:false,reason:'load_group_mismatch'});
  expect(planLoadChange([{...anchor,splitGroupId:'split'}],driver,add).ok).toBe(false);
});
test('minus can only select untouched work and never removes an active or completed load',()=>{
  expect(planLoadChange([anchor,pending],driver,minus)).toMatchObject({ok:true,removeId:'waiting'});
  expect(planLoadChange([anchor,{...pending,startedAt:123}],driver,minus)).toEqual({ok:false,reason:'no_unstarted_load'});
  expect(planLoadChange([anchor,{...pending,status:'completed'}],driver,minus)).toEqual({ok:false,reason:'no_unstarted_load'});
  expect(planLoadChange([anchor,{...pending,ticketNumber:'0123'}],driver,minus)).toEqual({ok:false,reason:'no_unstarted_load'});
  expect(planLoadChange([anchor,{...pending,loadChangeOperationId:undefined}],driver,minus)).toEqual({ok:false,reason:'no_unstarted_load'});
});

test('a single driver-planned job can take extra loads while a multi-stop plan stays separate',()=>{
  const planned={...anchor,driverPlanId:'one-plan'};
  expect(planLoadChange([planned],driver,add).ok).toBe(true);
  expect(planLoadChange([planned,pending],driver,minus)).toMatchObject({ok:true,removeId:'waiting'});
  expect(planLoadChange([planned,{...pending,driverPlanId:'one-plan',status:'completed'}],driver,add))
    .toEqual({ok:false,reason:'load_family_needs_review'});
});
test('supports the explicitly repeatable tank refill without treating every service job alike',()=>{
  const refill={...anchor,jobType:'service',jobTypeId:'fresh-water-tank-refill',serviceType:'Fresh Water Tank Refill'};
  expect(planLoadChange([refill],driver,add).ok).toBe(true);
  expect(planLoadChange([{...refill,jobTypeId:'service-work',serviceType:'Hot Shot'}],driver,add).ok).toBe(false);
});
