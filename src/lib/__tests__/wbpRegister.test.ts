import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localRegisterTimeUTC,registerTotals,registerExportRows, type ArchiveRow} from '../wbpRegister';
test('Central wall time produces exact UTC interval across midnight',()=>{
  assert.equal(localRegisterTimeUTC('2026-12-02T23:00','America/Chicago'),'2026-12-03T05:00:00.000Z');
  assert.equal(localRegisterTimeUTC('2026-12-03T03:00','America/Chicago'),'2026-12-03T09:00:00.000Z');
});
test('DST gaps, repeats and impossible dates are not guessed',()=>{
  assert.throws(()=>localRegisterTimeUTC('2026-03-08T02:30','America/Chicago'));
  assert.throws(()=>localRegisterTimeUTC('2026-11-01T01:30','America/Chicago'));
  assert.throws(()=>localRegisterTimeUTC('2026-02-30T01:00','UTC'));
});
const row={companyId:'test',identity:'test-row',firstRecordedAtUTC:'2026-12-03T08:00:00Z',startedAtUTC:'2026-12-03T07:00:00Z',capture:{stage:'completed',ticketNumber:'TEST-1',barrelsPulled:140,destinationName:'Test SWD',destinationApiNumber:'03-001-00001'}} as ArchiveRow;
test('totals count reprints once and distinguish missing volume',()=>{
  assert.deepEqual(registerTotals([row,row]),{loads:1,knownBarrels:140,missingBarrels:0,prePickup:0});
  assert.equal(registerTotals([row,{...row,identity:'other',capture:{...row.capture,barrelsPulled:null}}]).missingBarrels,1);
});
test('register exports retain destination API as a string and reject foreign rows',()=>{
  const exported=registerExportRows([row],'test','startedAtUTC')[0];
  assert.equal(exported[22],'03-001-00001');assert.throws(()=>registerExportRows([row],'other','startedAtUTC'));
});
