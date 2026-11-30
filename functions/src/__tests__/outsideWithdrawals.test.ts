import {inferOutsideWithdrawal as infer, OutsideWithdrawalPolicy} from '../watchdog/outsideWithdrawals';
const policy: OutsideWithdrawalPolicy = {enabled: true, enabledAt: '2026-11-30T00:00:00Z',
  bankBblPerFoot: 60, rateMinutesPerFoot: 60, rateSource: 'frozen_pre_activation', calibrationVerified: false};
const row = (time: string, top: number, bbl = 160, extra = {}) => ({wellName: 'ICEMAN FED CTB',
  source: 'whatsapp_watchdog', dateTimeUTC: time, tankLevelFeet: top, bblsTaken: bbl,
  watchdogProvenance: {principalId: 'laptop-watchdog-v2', barrelSource: 'written'}, ...extra});
const first = row('2026-11-30T01:00:00Z', 16);
const next = row('2026-11-30T03:00:00Z', 10);
test('separates unexplained loss, accounts for prior stated load, excludes current load', () => {
  const result = infer({a: first, b: next}, 'b', policy);
  expect(result.estimatedBarrels).toBe(320); // 360 inventory + 120 production - 160 posted
  expect(infer({a: first, b: {...next, bblsTaken: 185}}, 'b', policy).estimatedBarrels).toBe(320);
  expect(result).toMatchObject({trainsFlowRate: false, createsLoad: false, driverId: null,
    haulerCompanyId: null, ticketId: null, withdrawalTime: null, status: 'estimated_unverified', calibrationVerified: false});
});
test('posted pull alone does not invent outside withdrawal', () => {
  expect(infer({a: first, b: {...next, tankLevelFeet: 16 - 160 / 60 + 2}}, 'b', policy)).toBeNull();
});
test('measured gauge-only posts detect loss without pretending that post is a load', () => {
  const gauge = (p: any) => ({...p, bblsTaken: 0, watchdogProvenance: {principalId: 'laptop-watchdog-v2', observationKind: 'top_only'}});
  const result = infer({a: gauge(first), b: gauge(next)}, 'b', policy);
  expect(result.postedWithdrawalsBarrels).toBe(0);expect(result.estimatedBarrels).toBe(480);
});
test('normal growth and modest model drift stay quiet', () => {
  expect(infer({a: first, b: {...next, tankLevelFeet: 16}}, 'b', policy)).toBeNull();
});
test.each(['MAVERICK FED CTB', 'ICEMAN FED CTB'])('only intended well %s', wellName => {
  expect(infer({a: {...first, wellName}, b: {...next, wellName}}, 'b', policy)).not.toBeNull();
});
test('no other well, disabled or historical activation', () => {
  expect(infer({a: {...first, wellName: 'Gabriel 1'}, b: {...next, wellName: 'Gabriel 1'}}, 'b', policy)).toBeNull();
  expect(infer({a: first, b: next}, 'b', {...policy, enabled: false})).toBeNull();
  expect(infer({a: first, b: next}, 'b', {...policy, enabledAt: '2026-12-01T00:00:00Z'})).toBeNull();
});
test.each([{bblsTaken: 0}, {bblsTaken: null}, {wellDown: true}, {pipelineRunning: true},
  {flowIntervalBarrier: true}, {noLevel: true}, {watchdogProvenance: {principalId: 'laptop-watchdog-v2', barrelSource: 'estimated'}},
  {watchdogProvenance: {principalId: 'laptop-watchdog-v2', barrelSource: 'written', timeEstimate: {status: 'estimated'}}}])('uncertain intervening evidence blocks inference: %j', extra => {
  expect(infer({a: first, middle: row('2026-11-30T02:00:00Z', 14, 160, extra), b: next}, 'b', policy)).toBeNull();
});
test('no zero interval, long interval or simultaneous ordering guess', () => {
  expect(infer({a: first, b: {...next, dateTimeUTC: first.dateTimeUTC}}, 'b', policy)).toBeNull();
  expect(infer({a: first, b: {...next, dateTimeUTC: '2026-12-02T03:00:00Z'}}, 'b', policy)).toBeNull();
  expect(infer({a: first, duplicate: first, b: next}, 'b', policy)).toBeNull();
});
test('retry identity is stable; inference records cannot become observations', () => {
  const result = infer({a: first, b: next}, 'b', policy);
  expect(infer({a: first, b: next}, 'b', policy).identity).toBe(result.identity);
  expect(infer({a: first, b: next, inferred: result}, 'b', policy)).toEqual(result);
});
