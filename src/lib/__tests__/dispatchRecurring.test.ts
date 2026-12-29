import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DispatchBoardDrivers } from '../../components/DispatchBoardDrivers';
import type { RecurringRoute } from '../dispatchMakeover';

test('recurring cards remain visible between jobs without changing the assignment controls or load count', () => {
  const roster = (recurring: RecurringRoute[]) => renderToStaticMarkup(createElement(DispatchBoardDrivers, {
    rows: [{key:'driver',name:'Driver',shift:'On shift',currentWork:'',stage:'',active:0,queued:0,canSelect:true,recurring}],
    selected:new Set<string>(),onSelect:()=>{},loading:false
  }));
  const card = {pickup:'Gabriel 7',destination:'SWD',operator:'Operator',activity:'PW'};
  assert.doesNotMatch(roster([]), /DRV ∞/);
  const html = roster([card, {...card,pickup:'Gabriel 5'}]);
  assert.match(html, /DRV ∞.*2 recurring routes/);
  assert.match(html, /Gabriel 7 → SWD/);
  assert.match(html, /Gabriel 5 → SWD/);
  assert.match(html, /No active job/);
  assert.doesNotMatch(html, /\d+ queued/);
  assert.equal(html.match(/<button/g)?.length, 1);
});

import { dispatchMatchesBoardFocus, groupActiveBoardJobs, projectActiveBoardDispatches, type BoardDispatchSource } from '../dispatchMakeover';

test('S24 plan plus grouped repeat stacks across plans, with both original IDs accessible', () => {
  const a: BoardDispatchSource = {id:'a',source:'driver',companyId:'lg',driverId:'s24',driverPlanId:'plan-a',
    wellName:'Gabriel 6',disposal:'SWD',operator:'Slawson',loadCount:1,status:'pending',
    packageId:'water-hauling',packetRevision:4,jobType:'pw',jobTypeId:'pw'};
  const b = {...a,id:'b',driverPlanId:'plan-b',dispatchLoadGroupId:'other'};
  const fold = {...b,id:'c',driverId:'fold'};
  const route = {pickup:'Gabriel 6',destination:'SWD',operator:'Slawson',activity:'Production Water'};
  const group = (rows: BoardDispatchSource[]) => groupActiveBoardJobs(projectActiveBoardDispatches(rows, [], [], {}, {fold:[route]}));
  const [stack, single] = group([a,b,b,fold]);
  assert.equal(stack.loadsAssigned,2);
  assert.equal(stack.loads,2);
  assert.equal(stack.loadControl,undefined);
  assert.equal(stack.recurringRoute,false);
  assert.equal(single.recurringRoute,true);
  assert.equal(single.loads,1);
  assert.deepEqual([a,b,fold].filter(j=>dispatchMatchesBoardFocus(j,stack.id)).map(j=>j.id),['a','b']);
  assert.equal(group([b,a])[0].id,stack.id);
  assert.equal(group([{...fold,source:'dispatch'}])[0].recurringRoute,false);
  for(const change of [{disposal:'Elsewhere'},{status:'accepted'},{packetRevision:5},{source:'dispatch'},
    {splitGroupId:'split'},{lockedForTransfer:true},{driverStage:'departed'},{invoiceDocId:'invoice'},
    {projectId:'project'},{notes:'different'},{driverId:'other'},{companyId:'other'}]) {
    assert.equal(group([a,{...b,...change}]).length,2);
  }
});
