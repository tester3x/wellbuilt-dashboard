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

const first={...pending,id:'anchor',dispatchLoadGroupId:undefined,assignedAt:1,driverPlanId:'plan-a'};
const last={...first,id:'newest',driverPlanId:'plan-c',assignedAt:3,builderOwnership:{kind:'staff',actorId:'staff-a'}};
const middle={...first,id:'middle',driverPlanId:'plan-b',assignedAt:2,builderOwnership:undefined};
const addition={...add,expectedPendingIds:['anchor','middle','newest']};
const subtraction:LoadChange={...addition,action:'remove',count:2};

test('Hybrid binds independent loads, ignores creator for add and removes newest first',()=>{
  const rows=[middle,last,first];
  expect(planLoadChange(rows,driver,addition,true)).toMatchObject({ok:true,bindIds:['middle','newest','anchor']});
  expect(planLoadChange(rows,driver,subtraction,true)).toMatchObject({ok:true,removeId:'newest',extraRemoveIds:['middle']});
  expect(planLoadChange(rows.map(row=>({...row,builderOwnership:first.builderOwnership})),driver,addition,true).ok).toBe(true);
  expect(planLoadChange(rows,driver,{...subtraction,count:3},true)).toEqual({ok:false,reason:'no_unstarted_load'});
  expect(planLoadChange([middle],driver,{...addition,anchorId:'middle',expectedPendingIds:['middle']},true).ok).toBe(true);
});
test('Hybrid refuses stale lists, cross-driver targets, protected loads and incompatible definitions',()=>{
  const rows=[first,middle,last];
  expect(planLoadChange(rows,driver,addition,false)).toEqual({ok:false,reason:'dispatch_authority_required'});
  expect(planLoadChange(rows,{...driver,driverId:'other'},addition,true)).toEqual({ok:false,reason:'load_scope_mismatch'});
  for (const replacement of [
    {id:'replaced'}, {jobTypeId:'service-work'}, {disposal:'other site'}, {driverId:'other'},
    {splitGroupId:'split'}, {invoiceDocId:'invoice'}, {ticketNumber:'ticket'}, {status:'completed'},
    {lockedForTransfer:true}, {startedAt:2}, {contentHash:'different'},
  ]) {
    expect(planLoadChange([first,middle,{...last,...replacement}],driver,subtraction,true).ok).toBe(false);
  }
  expect(planLoadChange([...rows,{...last,id:'another'}],driver,addition,true).ok).toBe(false);
});
test('Hybrid works on a canonical group and protects an accepted member',()=>{
  const rows=[first,middle,last].map(row=>({...row,dispatchLoadGroupId:group}));
  expect(planLoadChange(rows,driver,subtraction,true)).toMatchObject({ok:true,removeId:'newest',extraRemoveIds:['middle']});
  rows[1]={...rows[1],status:'accepted'};
  expect(planLoadChange(rows,driver,{...subtraction,expectedPendingIds:['anchor','newest']},true)).toEqual({ok:false,reason:'no_unstarted_load'});
  expect(planLoadChange(rows,driver,{...subtraction,count:1,expectedPendingIds:['anchor','newest']},true)).toMatchObject({ok:true,removeId:'newest'});
});
test('Hybrid receipt binds canonical expected ID set and multi-remove limits',()=>{
  expect(parseLoadChange({...subtraction,expectedPendingIds:['middle','newest','anchor']})).toEqual(subtraction);
  expect(parseLoadChange({...subtraction,expectedPendingIds:['anchor','middle','middle']})).toBeNull();
  expect(parseLoadChange({...subtraction,count:21})).toBeNull();
  const receipt={...subtraction,companyId:driver.companyId,actorKind:driver.kind,actorUid:driver.uid};
  expect(loadChangeReceiptMatches(receipt,driver,subtraction)).toBe(true);
  expect(loadChangeReceiptMatches(receipt,driver,{...subtraction,expectedPendingIds:['anchor','newest']})).toBe(false);
});

test('last pending driver PW load can grow without binding a completed plan sibling',()=>{
  const last={...first,source:'driver',driverPlanSlot:2,driverPlanCount:2};
  const done={...last,id:'done',status:'completed',driverPlanSlot:1,loadsCompleted:1,invoiceDocId:'signed'};
  const change={...addition,expectedPendingIds:[last.id],count:1};
  const result=planLoadChange([done,last],driver,change,true);
  expect(result).toMatchObject({ok:true,bindIds:[last.id]});
  if(!result.ok) throw Error(result.reason);
  expect(result.children).toHaveLength(1);
  const bound={...last,dispatchLoadGroupId:result.groupId};
  const added={...bound,id:'extra',driverPlanId:undefined,loadChangeOperationId:'add-1'};
  expect(planLoadChange([done,bound,added],driver,{...change,action:'remove',expectedPendingIds:['anchor','extra']},true))
    .toMatchObject({ok:true,removeId:'extra'});
  for(const patch of [{status:'accepted'},{status:'pending'},{disposal:'different'},{wellName:'other',ndicWellName:'other'},
    {splitGroupId:'split'},{builderOwnership:{kind:'staff',actorId:'staff'}}]){
    expect(planLoadChange([{...done,...patch},last],driver,change,true).ok).toBe(false);
  }
  expect(planLoadChange([done,last],driver,add,false).ok).toBe(false);
});

test('identical unstarted driver PW plan supports + and - and remains editable after removal',()=>{
  const a={...first,source:'driver',driverPlanSlot:1};
  const b={...a,id:'second',driverPlanSlot:2};
  const change={...addition,count:1,expectedPendingIds:[a.id,b.id]};
  const remove:LoadChange={...change,action:'remove'};
  const result=planLoadChange([a,b],driver,change,true);
  expect(result).toMatchObject({ok:true,bindIds:[a.id,b.id]});
  if(!result.ok) throw Error(result.reason);
  expect(result.children).toHaveLength(1);
  expect(planLoadChange([a,b],driver,remove,true)).toMatchObject({ok:true,removeId:b.id});
  const bound={...a,dispatchLoadGroupId:result.groupId};
  const boundB={...b,dispatchLoadGroupId:result.groupId};
  expect(planLoadChange([a,b,last],driver,{...change,expectedPendingIds:[a.id,b.id,last.id]},true).ok).toBe(false);
  const removed={...b,status:'cancelled',loadChangeOperationId:'minus',cancelReason:'Removed unstarted load'};
  for(const history of [removed,{...removed,dispatchLoadGroupId:result.groupId},{...boundB,status:'completed',invoiceDocId:'closed'}]){
    expect(planLoadChange([bound,history],driver,{...change,expectedPendingIds:[a.id]},true).ok).toBe(true);
  }
  expect(planLoadChange([bound,boundB],driver,remove,true)).toMatchObject({ok:true,removeId:b.id});
  expect(planLoadChange([a,b],driver,{...change,expectedPendingIds:[a.id]},true).ok).toBe(false);
  expect(planLoadChange([a,b],driver,add,false).ok).toBe(false);
  for(const patch of [{source:'staff'},{builderOwnership:{kind:'staff',actorId:'staff'}},{status:'accepted'},
    {status:'cancelled'},{status:'paused'},{ticketNumber:'used'},{invoiceDocId:'open'},{startedAt:1},
    {priority:'urgent'},{route:'other'},{disposal:'another'},{splitGroupId:'leg'},{dispatchLoadGroupId:'another'}]){
    for(const request of [change,remove]){
      expect(planLoadChange([a,{...b,...patch}],driver,request,true).ok).toBe(false);
    }
  }
});

test('a completed multi-haul does not block edits to the remaining driver PW queue',()=>{
  const past={...anchor,source:'driver',status:'completed',haulGroupId:'history',ticketNumber:'21545'};
  const next={...pending,source:'driver'};
  const request={...add,anchorId:next.id,count:1,expectedPendingIds:[next.id]};
  const plan=planLoadChange([past,next],driver,request,true);
  expect(plan.ok).toBe(true);
  if(!plan.ok) throw Error(plan.reason);
  expect(plan.children).toHaveLength(1);
  expect(copyLoadDefinition(plan.anchor)).not.toHaveProperty('haulGroupId');
  expect(past.haulGroupId).toBe('history');
  const extra={...next,id:'extra'};
  expect(planLoadChange([past,next,extra],driver,{...request,action:'remove',expectedPendingIds:['extra',next.id]},true))
    .toMatchObject({ok:true,removeId:'extra'});
  for(const patch of [{status:'in_progress'},{status:'accepted'},{status:'paused'},{status:'pending'},
    {splitGroupId:'split'},{companyId:'foreign'},{driverId:'other'},{source:'staff'},{packetRevision:2}]){
    expect(planLoadChange([{...past,...patch},next],driver,request,true).ok).toBe(false);
  }
  expect(planLoadChange([past,{...next,haulGroupId:'active'}],driver,request,true).ok).toBe(false);
  expect(planLoadChange([past,next],driver,{...request,expectedPendingIds:undefined},false).ok).toBe(false);
});

test('mixed builder and repeat stacks validate the exact pending set without reparenting existing groups',()=>{
  const old={...first,dispatchLoadGroupId:'old-group'};
  const repeat={...middle,dispatchLoadGroupId:'second-group'};
  const active={...old,id:'working',status:'in_progress',invoiceDocId:'live',loadsCompleted:1,driverPlanId:undefined};
  const rows=[old,repeat,last,active];
  for(const anchorId of addition.expectedPendingIds!){
    const plan=planLoadChange(rows,driver,{...addition,anchorId},true);
    if(!plan.ok) throw Error(plan.reason);
    expect(plan.children).toHaveLength(2);
    expect(plan.bindIds ?? []).toEqual(anchorId===last.id ? [last.id] : []);
    expect(plan.children.every(item=>item.dispatchLoadGroupId===plan.groupId)).toBe(true);
  }
  expect(planLoadChange(rows,driver,subtraction,true)).toMatchObject({ok:true,removeId:last.id,extraRemoveIds:[middle.id]});
  expect(planLoadChange(rows,driver,{...addition,expectedPendingIds:[first.id]},true).ok).toBe(false);
  for(const patch of [{status:'accepted'},{invoiceDocId:'live'},{haulGroupId:'multi'},{splitGroupId:'split'},
    {driverId:'foreign'},{companyId:'foreign'},{disposal:'other'},{contentHash:'different'}]){
    expect(planLoadChange([old,repeat,{...last,...patch}],driver,addition,true).ok).toBe(false);
  }
  expect(planLoadChange(rows,driver,addition,false).ok).toBe(false);
});
