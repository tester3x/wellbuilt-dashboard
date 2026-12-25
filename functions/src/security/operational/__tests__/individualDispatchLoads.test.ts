import { groupedLoadStartConflict, planChatBirthLoads, individualLoadGroupId, planIndividualLoads, resolveExtraLoadTarget, selectRemovableLoad } from '../individualDispatchLoads';
import { isIndependentDriverPlan } from '../createDriverDispatch';
import { projectPrePickupPause } from '../prePickupPause';

const scope = {companyId:'company-a',driverId:'driver-a'};
const group = individualLoadGroupId(scope,'anchor');
const anchor = {...scope,id:'anchor',wellName:'Gabriel 7',jobType:'pw',status:'in_progress',
  dispatchLoadGroupId:group,loadCount:1,loadsCompleted:0};
const pending = {...anchor,id:'pending',status:'pending'};
test('every planned load has its own retry-stable ID and one load', () => {
  const input={...scope,operationId:'request-1',groupId:group,count:5};
  const first=planIndividualLoads(input)!;
  expect(first).toHaveLength(5);
  expect(new Set(first.map(row=>row.id)).size).toBe(5);
  expect(first.every(row=>row.loadCount===1 && row.loadsCompleted===0 && row.dispatchLoadGroupId===group)).toBe(true);
  expect(planIndividualLoads(input)).toEqual(first);
  expect(planIndividualLoads({...input,operationId:'request-2'})!.some(row=>first.some(old=>old.id===row.id))).toBe(false);
  expect(planIndividualLoads({...input,count:21})).toBeNull();
});
test('current load is distinct from waiting cards and foreign driver work', () => {
  const other={...pending,id:'other',wellName:'Gabriel 5',dispatchLoadGroupId:'other-group'};
  const rows=[anchor,pending,other,{...anchor,id:'foreign',driverId:'other-driver'}];
  expect(resolveExtraLoadTarget(rows,scope,{kind:'current_job'})).toMatchObject({ok:true,anchor:{id:'anchor'},groupId:group});
  expect(resolveExtraLoadTarget(rows,scope,{kind:'named_well',well:'Gabriel 5'})).toMatchObject({ok:true,anchor:{id:'other'}});
  expect(resolveExtraLoadTarget([...rows,{...other,status:'accepted'}],scope,{kind:'current_job'})).toEqual({ok:false,reason:'ambiguous_job'});
});
test('named well does not collapse different groups or guess complex families', () => {
  expect(resolveExtraLoadTarget([anchor,{...pending,dispatchLoadGroupId:'another'}],scope,{kind:'named_well',well:'Gabriel 7'})).toEqual({ok:false,reason:'ambiguous_job'});
  expect(resolveExtraLoadTarget([{...anchor,splitGroupId:'split'}],scope,{kind:'current_job'})).toEqual({ok:false,reason:'complex_family_needs_review'});
  expect(resolveExtraLoadTarget([{...anchor,status:'completed'}],scope,{kind:'current_job'})).toEqual({ok:false,reason:'job_not_found'});
});
test('minus selects only an unstarted single-load child and protects history', () => {
  expect(selectRemovableLoad([anchor,pending],scope,group)).toBe('pending');
  expect(selectRemovableLoad([anchor,{...pending,loadCount:4},{...pending,id:'invoice',invoiceDocId:'inv'},
    {...pending,id:'completed',status:'completed'},{...pending,id:'foreign',companyId:'foreign'}],scope,group)).toBeNull();
});

test('initial chat assignment keeps its first ID and creates distinct one-load children', () => {
  const requestId='chat_'+'a'.repeat(64);
  const rows=planChatBirthLoads(scope,requestId,5)!;
  expect(rows).toHaveLength(5);
  expect(rows[0].id).toBe(requestId);
  expect(new Set(rows.map(row=>row.id)).size).toBe(5);
  expect(new Set(rows.map(row=>row.dispatchLoadGroupId)).size).toBe(1);
  expect(rows.every(row=>row.loadCount===1 && row.loadsCompleted===0)).toBe(true);
  expect(planChatBirthLoads(scope,requestId,5)).toEqual(rows);
  expect(planChatBirthLoads(scope,'not-a-request',5)).toBeNull();
});

test('advance assignments remain pending until independent active work finishes', () => {
  const other={...pending,id:'other',wellName:'Gabriel 5',dispatchLoadGroupId:'other-group'};
  expect(groupedLoadStartConflict([anchor,other],scope,other)).toBe('anchor');
  expect(groupedLoadStartConflict([{...anchor,status:'completed'},other],scope,other)).toBeNull();
  expect(groupedLoadStartConflict([anchor,pending],scope,anchor)).toBeNull();
  expect(groupedLoadStartConflict([anchor,{...other,driverId:'foreign',status:'accepted'}],scope,anchor)).toBeNull();
  const service={...other,dispatchLoadGroupId:undefined,jobType:'service'};
  expect(groupedLoadStartConflict([anchor,service],scope,service)).toBe('anchor');
});

test('only an explicit pickup-bound hard pause frees the driver slot', () => {
  const target = { ...pending, id: 'another-job' };
  const before = { ...anchor, driverStage: 'en_route_pickup', stageUpdatedAt: 100 };
  const pause = { driverStage: 'paused', stageUpdatedAt: 200, prePickupHardPause: true };
  const paused = { ...before, ...pause, ...projectPrePickupPause(before, pause) };
  expect(groupedLoadStartConflict([paused, target], scope, target)).toBeNull();
  expect(groupedLoadStartConflict([paused, { ...target, status: 'in_progress' }], scope, paused)).toBe(target.id);
  for (const previous of [
    { ...before, driverStage: 'on_site_pickup' },
    { ...before, driverStage: 'en_route_dropoff' },
    { ...before, pickupReached: true },
    { ...before, lastPullPacketId: 'submitted-pull' },
    { ...before, splitGroupId: 'split' },
    { ...before, sourceInvoiceDocId: 'handoff' },
    { ...before, stageUpdatedAt: 200 },
    { ...before, driverStage: undefined },
  ]) {
    const blocked = { ...previous, ...pause, ...projectPrePickupPause(previous, pause) };
    expect(groupedLoadStartConflict([blocked, target], scope, target)).toBe(anchor.id);
  }
  const softPause = { driverStage: 'paused', stageUpdatedAt: 200 };
  expect(groupedLoadStartConflict([{ ...before, ...softPause, ...projectPrePickupPause(before, softPause) }, target],
    scope, target)).toBe(anchor.id);
  const carrying = { ...before, dispatchLoadGroupId: undefined, pickupReached: true, ...softPause };
  const ordinary = { ...target, dispatchLoadGroupId: undefined };
  expect(groupedLoadStartConflict([carrying, ordinary], scope, ordinary)).toBe(anchor.id);
  expect(projectPrePickupPause(paused, { driverStage: 'on_site_pickup' }))
    .toEqual({ pickupReached: true, prePickupHardPause: false });
  expect(projectPrePickupPause(paused, { status: 'pending' }))
    .toEqual({ pickupReached: false, prePickupHardPause: false });
});

test('authenticated one-load drawer plans wait without weakening either direction of the start fence', () => {
  const plan = {...scope, id:'dplan_plan123_01', status:'pending', source:'driver',
    driverPlanId:'plan123', driverPlanSlot:1, driverPlanCount:2};
  const next = {...plan, id:'dplan_plan123_02', driverPlanSlot:2};
  const current = {...scope, id:'ordinary', status:'in_progress'};
  expect(isIndependentDriverPlan(plan.id, plan)).toBe(true);
  expect(isIndependentDriverPlan(next.id, next)).toBe(true);
  expect(isIndependentDriverPlan('different', plan)).toBe(false);
  for (const patch of [{projectId:'project'}, {splitGroupId:'split'}, {splitSequence:1}, {haulGroupId:'haul'},
    {driverPlanCount:0}, {driverPlanCount:21}, {driverPlanSlot:3}]) {
    expect(isIndependentDriverPlan(plan.id, {...plan, ...patch})).toBe(false);
  }
  expect(groupedLoadStartConflict([current, plan, next], scope, plan)).toBe('ordinary');
  expect(groupedLoadStartConflict([{...current,status:'completed'}, plan, next], scope, plan)).toBeNull();
  const started = {...plan,status:'in_progress'};
  expect(groupedLoadStartConflict([started, next], scope, next)).toBe(plan.id);
  expect(groupedLoadStartConflict([started, {...current,status:'pending'}], scope, current)).toBe(plan.id);
  expect(groupedLoadStartConflict([{...started,companyId:'foreign'}, next], scope, next)).toBeNull();
});
