import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseTankText,consensusTank} from './chord-screen-reader.mjs';
test('decimal feet remain decimal feet, pressure and barrel-like numbers ignored',()=>{
  assert.deepEqual(parseTankText('Top: 19.5 ft\nOil: 0.7 ft\nSw: 18.8 ft\nPressure: 3.63 PSI\n185 bbl'),
    {totalFeet:19.5,oilFeet:0.7,saltwaterFeet:18.8});
  assert.deepEqual(parseTankText('Top: 19 5\nBBL: 185'),{});
});
test('two repeated consistent reads confirm fields without deriving new numbers',()=>{
  const r={totalFeet:19.5,oilFeet:.7,saltwaterFeet:18.8};
  assert.deepEqual(consensusTank([r,r,{totalFeet:19.6}]),r);
  assert.deepEqual(consensusTank([{oilFeet:.7,saltwaterFeet:18.8},{oilFeet:.7,saltwaterFeet:18.8}]),
    {totalFeet:null,oilFeet:.7,saltwaterFeet:18.8});
});
test('conflicts, glare and inconsistent totals are held, never repaired into a measurement',()=>{
  const r={totalFeet:15.1,oilFeet:1.3,saltwaterFeet:16.8};
  assert.equal(consensusTank([r,r]).totalFeet,null);
  assert.equal(consensusTank([{totalFeet:15.1},{totalFeet:15.1}]).totalFeet,null);
  assert.equal(consensusTank([{saltwaterFeet:16.8},{saltwaterFeet:16.8},{saltwaterFeet:16.3},{saltwaterFeet:16.3}]).saltwaterFeet,null);
});
