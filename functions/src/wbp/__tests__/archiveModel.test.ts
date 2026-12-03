import {planArchiveCapture, summarizeArchive, matchesArchiveTerms, validateArchiveFilter} from '../archiveModel';
import {WbpTicketCapture} from '../ticketCapture';
const capture: WbpTicketCapture = {schemaVersion:1, provider:'patchcmd', ticketId:'12345678-1234-1234-1234-123456789abc', ticketNumber:'TEST-1', loadId:'pickup-1',
  capturedAtUTC:'2026-12-03T08:00:00Z', stage:'pickup', haulingCompany:'Test Hauler', wellName:'Test Well',
  topLevelFeet:null, bottomLevelFeet:null, barrelsPulled:140, actualPickupTimeUTC:null,
  startedAtUTC:'2026-12-03T07:00:00Z', completedAtUTC:null, notes:'Waiting at pickup', driverName:'Test Driver',
  destinationName:'White Owl Watford', destinationApiNumber:'33-001-00001', wellApiNumber:'33-001-00002'};
const enroll='2026-12-03T06:00:00Z', received='2026-12-03T09:00:00Z';
function first() {const plan=planArchiveCapture(capture,'test-company',enroll,received,null); if(!('row' in plan))throw Error('missing row');return plan.row;}
test('forward-only enrollment ignores old tickets even if printed today',()=>{
  expect(planArchiveCapture({...capture,startedAtUTC:'2026-12-02T07:00:00Z'},'test-company',enroll,received,null).status).toBe('ignored_pre_enrollment');
});
test('service loads without levels or actual pickup are archived, not made-up pulls',()=>{
  const row=first();expect(row.capture.topLevelFeet).toBeNull();expect(row.actualPickupTimeUTC).toBeNull();
  expect(summarizeArchive([row])).toMatchObject({loads:1,totalBarrels:140});
});
test('reprint does not create a second record or change first-recorded time',()=>{
  const row=first();const plan=planArchiveCapture({...capture,capturedAtUTC:'2026-12-03T08:30:00Z'},'test-company',enroll,received,row);
  expect(plan.status).toBe('duplicate');if(!('row'in plan))throw Error('missing row');
  expect(summarizeArchive([row,plan.row]).loads).toBe(1);
});
test('completion retains earlier known fields; delayed pickup cannot overwrite completion',()=>{
  const row=first();const done=planArchiveCapture({...capture,stage:'completed',topLevelFeet:null,barrelsPulled:null,completedAtUTC:'2026-12-03T08:30:00Z',capturedAtUTC:'2026-12-03T08:45:00Z'},'test-company',enroll,received,row);
  if(!('row'in done))throw Error('missing row');expect(done.row.capture.barrelsPulled).toBe(140);
  const late=planArchiveCapture({...capture,barrelsPulled:100},'test-company',enroll,received,done.row);
  if(!('row'in late))throw Error('missing row');expect(late.row.capture.stage).toBe('completed');expect(late.row.capture.barrelsPulled).toBe(140);
});
test('missing barrels make the total incomplete, not zero',()=>{
  const a=first(),b={...a,identity:'another',capture:{...a.capture,barrelsPulled:null}};
  expect(summarizeArchive([a,b])).toMatchObject({loads:2,knownBarrels:140,missingBarrels:1,totalBarrels:null});
});
test('destination name and full API both searchable; leading zeros retained',()=>{
  const row=first(),filter=validateArchiveFilter({startUTC:enroll,endUTC:received,timeZone:'America/Chicago',timeBasis:'startedAtUTC',well:'',destination:'3300100001',search:''});
  expect(matchesArchiveTerms(row,filter)).toBe(true);expect(matchesArchiveTerms(row,{...filter,destination:'white owl'})).toBe(true);
  expect(row.capture.destinationApiNumber).toBe('33-001-00001');expect(matchesArchiveTerms(row,{...filter,destination:'---'})).toBe(false);
});
test('mismatched tenant projection and future capture clock are rejected',()=>{
  expect(()=>planArchiveCapture(capture,'other-company',enroll,received,first())).toThrow('identity_mismatch');
  expect(()=>planArchiveCapture({...capture,capturedAtUTC:'2026-12-04T08:00:00Z'},'test-company',enroll,received,null)).toThrow('clock_in_future');
});
