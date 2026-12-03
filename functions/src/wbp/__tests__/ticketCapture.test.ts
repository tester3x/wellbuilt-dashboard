import {planWbpCapture, validateWbpCapture, WbpTicketCapture} from '../ticketCapture';
const capture: WbpTicketCapture = {schemaVersion: 1, provider: 'patchcmd',
  ticketId: '12345678-1234-1234-1234-123456789abc', ticketNumber: 'TEST-1', loadId: 'pickup-1',
  capturedAtUTC: '2026-12-03T01:00:00Z', stage: 'pickup', haulingCompany: 'Test Hauler', wellName: 'Test Well',
  topLevelFeet: 18.5, bottomLevelFeet: null, barrelsPulled: 140, actualPickupTimeUTC: '2026-12-03T00:30:00Z',
  startedAtUTC: '2026-12-03T00:00:00Z', completedAtUTC: null, notes: '', driverName: 'Test Driver'};
const principal = {companyId: 'test-hauler', deviceId: 'test-device', enabled: true};
const mapping = {companyId: principal.companyId, sourceWellName: 'Test Well', wellName: 'CANONICAL TEST WELL', verified: true};
test('disabled delivery plans shadow capture without a packet', () => {
  expect(planWbpCapture(capture, principal, mapping, null).status).toBe('shadow');
});
test('ticket summaries can never masquerade as a verified physical pull segment', () => {
  const p = planWbpCapture({...capture, loadId: 'ticket-summary'}, principal, mapping, null, [], true);
  expect(p.status).toBe('review');
  expect(p.issues).toContain('physical_pull_segment_not_verified');
  expect(p.packet).toBeUndefined();
});
test('ready plan uses existing incoming queue and actual pickup, never job start', () => {
  const p = planWbpCapture(capture, principal, mapping, null, [], true);
  expect(p.status).toBe('ready');
  expect(p.packet?.dateTimeUTC).toBe('2026-12-03T00:30:00.000Z');
  expect(p.packet?.wellName).toBe(mapping.wellName);
  expect(p.destination).toBe('packets/incoming/' + p.record.identity);
});
test('reprint and another device cannot create another physical pull', () => {
  const first = planWbpCapture(capture, principal, mapping, null, [], true);
  const again = planWbpCapture({...capture, capturedAtUTC: '2026-12-03T02:00:00Z'}, {...principal, deviceId: 'second-device'}, mapping, first.record, [], true);
  expect(again.status).toBe('duplicate');
  expect(again.record.identity).toBe(first.record.identity);
});
test('completed notes archive separately; measurement corrections cannot become new pulls', () => {
  const first = planWbpCapture(capture, principal, mapping, null, [], true);
  expect(planWbpCapture({...capture, stage: 'completed', notes: 'Waited'}, principal, mapping, first.record, [], true).status).toBe('archive_only');
  expect(planWbpCapture({...capture, barrelsPulled: 160}, principal, mapping, first.record, [], true).status).toBe('correction_review');
});
test.each(['topLevelFeet', 'barrelsPulled', 'actualPickupTimeUTC'])('missing %s stays unknown and held', key => {
  expect(planWbpCapture({...capture, [key]: null}, principal, mapping, null, [], true).status).toBe('review');
});
test('missing bottom is allowed, foreign mappings and possible Watchdog duplicates held', () => {
  expect(planWbpCapture(capture, principal, {...mapping, companyId: 'other'}, null, [], true).status).toBe('review');
  expect(planWbpCapture(capture, principal, mapping, null, ['watchdog-test'], true).status).toBe('review');
});
test('tenant IDs affect dedup identity; disabled devices rejected', () => {
  const a = planWbpCapture(capture, principal, mapping, null);
  const b = planWbpCapture(capture, {...principal, companyId: 'other'}, null, null);
  expect(a.record.identity).not.toBe(b.record.identity);
  expect(() => planWbpCapture(capture, {...principal, enabled: false}, mapping, null)).toThrow('unauthorized');
});
test.each([undefined, '', '140', NaN, -1])('invalid barrels rejected rather than coerced to zero: %s', value => {
  expect(() => validateWbpCapture({...capture, barrelsPulled: value})).toThrow();
});
test('ambiguous local timestamps and impossible calendar dates rejected', () => {
  expect(() => validateWbpCapture({...capture, actualPickupTimeUTC: '12/03/2026 1:00 AM'})).toThrow();
  expect(() => validateWbpCapture({...capture, actualPickupTimeUTC: '2026-02-30T00:00:00Z'})).toThrow();
});
test('WBP forwards destination as optional metadata without substituting it for the pickup well',()=>{
  const p=planWbpCapture({...capture,destinationName:'Hydro Clear',destinationId:'facility-1',destinationApiNumber:'03-001-00001'},principal,mapping,null,[],true);
  expect(p.packet).toMatchObject({wellName:mapping.wellName,destinationName:'Hydro Clear',destinationId:'facility-1',destinationApiNumber:'03-001-00001',bblsTaken:140});
});
