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
