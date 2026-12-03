import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reconciliationExportData,reconciliationPdf} from '../wbpReconciliationExport';
import type {ArchiveRow,ArchiveFilter} from '../wbpRegister';
const row={companyId:'verified-account',identity:'fixture',startedAtUTC:'2026-12-03T12:00:00Z',actualPickupTimeUTC:null,completedAtUTC:null,firstRecordedAtUTC:'2026-12-03T13:00:00Z',
  capture:{ticketNumber:'TEST-1',haulingCompany:'Example Hauling, LLC',customer:'Example Customer',driverName:'Test Driver',wellName:'Example Pad',destinationName:'Example SWD',barrelsPulled:null,stage:'pickup'}} as ArchiveRow;
const filter:ArchiveFilter={startUTC:'2026-12-03T00:00:00Z',endUTC:'2026-12-04T00:00:00Z',timeZone:'UTC',timeBasis:'startedAtUTC',well:'',destination:'',search:''};
test('all structured exports retain the printed carrier separately from the verified account',()=>{
  const data=reconciliationExportData([row],'verified-account',filter);
  assert.equal(data.records[0][data.columns.indexOf('Printed carrier')],'Example Hauling, LLC');
  assert.equal(data.records[0].length,data.columns.length);
  assert.throws(()=>reconciliationExportData([row],'foreign-account',filter));
});
test('reconciliation PDF includes printed carrier and keeps missing barrels unknown',async()=>{
  const bytes=await reconciliationPdf([row],filter),text=Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-'));assert.ok(text.includes('Printed carrier'));assert.ok(text.includes('Example Hauling, LLC'));
  assert.ok(text.includes('Unknown'));assert.ok(text.includes('total is incomplete'));
});
