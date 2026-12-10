import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableWellFacts, chatPartialLoadBarrels } from '../dispatchAvailableWell';
import type { WellResponse } from '../wellPoolCore';

const now = Date.parse('2026-12-08T12:00:00Z');
const base = (wellName: string, overrides: Partial<WellResponse> = {}): WellResponse => ({
  wellName, currentLevel: '10\'0"', etaToMax: '', flowRate: '24:00:00', timestamp: '',
  lastPullBottomLevel: '10\'0"', lastPullDateTimeUTC: '2026-12-06T12:00:00Z',
  bottomLevel: 3, bblPerFoot: 20, tanks: 1, route: 'North', ...overrides,
});

test('Review can offer the estimated barrels for one partial load only', () => {
  const facts = availableWellFacts(base('Example well'), now);
  const partial = { ...facts, availableLoads: 0, measurementStale: false, pullableBarrels: 120.88 };
  assert.equal(chatPartialLoadBarrels(partial, 1), 121);
  assert.equal(chatPartialLoadBarrels(partial, 2), null);
  assert.equal(chatPartialLoadBarrels({ ...partial, pullableBarrels: 139.8 }, 1), 139);
  assert.equal(chatPartialLoadBarrels({ ...partial, pullableBarrels: 0 }, 1), null);
  assert.equal(chatPartialLoadBarrels({ ...partial, pullableBarrels: null }, 1), null);
  assert.equal(chatPartialLoadBarrels({ ...partial, measurementStale: true }, 1), null);
  assert.equal(chatPartialLoadBarrels({ ...partial, availableLoads: 1 }, 1), null);
});

test('old measured bottom and live inflow estimate remain separately labeled', () => {
  const fast = availableWellFacts(base('Gabriel 7'), now);
  const slow = availableWellFacts(base('Gabriel 8', { flowRate: '576:00:00' }), now);
  assert.equal(fast.measuredLevel, "10'");
  assert.equal(fast.measuredAge, '2d ago');
  assert.equal(fast.measurementStale, true);
  assert.equal(fast.estimatedLevel, "12'");
  assert.equal(slow.measuredLevel, "10'");
  assert.equal(slow.estimatedLevel, "10'1\"");
  assert.equal(fast.readyThreshold, "10'");
  assert.equal(fast.estimatedAtMs, now);
  assert.equal(fast.route, 'North');
  assert(fast.readyAge);
});

test('fresh reading updates independently and no-flow snapshot is not current estimate', () => {
  const fresh = availableWellFacts(base('Gabriel 7', { lastPullBottomLevel: '11\'2"',
    lastPullDateTimeUTC: '2026-12-08T11:00:00Z' }), now);
  assert.equal(fresh.measuredLevel, "11'2\"");
  assert.equal(fresh.measurementStale, false);
  const noFlow = availableWellFacts(base('Gabriel 9', { flowRate: 'Unknown', currentLevel: '13\'0"' }), now);
  assert.equal(noFlow.measuredLevel, "10'");
  assert.equal(noFlow.estimatedLevel, null);
  assert.equal(noFlow.trend, 'Inflow projection unavailable');
  const missing = availableWellFacts(base('Gabriel 10', { lastPullBottomLevel: undefined, currentLevel: '13\'0"' }), now);
  assert.equal(missing.measuredLevel, 'Unavailable');
  assert.equal(missing.estimatedLevel, null);
});

test('company planning sizes change whole loads and ready height, never estimated barrels', () => {
  const well = base('Sizing', { lastPullBottomLevel: "10'", bottomLevel: 3,
    lastPullDateTimeUTC: '2026-12-08T12:00:00Z', flowRate: '24:00:00' });
  const small = availableWellFacts(well, now, 130);
  const normal = availableWellFacts(well, now, 140);
  const large = availableWellFacts(well, now, 185);
  assert.equal(small.pullableBarrels, 140);
  assert.equal(normal.pullableBarrels, 140);
  assert.equal(large.pullableBarrels, 140);
  assert.deepEqual([small.availableLoads, normal.availableLoads, large.availableLoads], [1, 1, 0]);
  assert.deepEqual([small.readyThreshold, normal.readyThreshold, large.readyThreshold], ["9'6\"", "10'", "12'3\""]);
});

test('partial load remains visible from recent measurement; stale unprojected data is unknown', () => {
  const recent = availableWellFacts(base('Partial', { lastPullBottomLevel: "8'", flowRate: 'Unknown',
    lastPullDateTimeUTC: '2026-12-08T11:00:00Z' }), now, 140);
  assert.equal(recent.pullableBarrels, 100);
  assert.equal(recent.availableLoads, 0);
  const stale = availableWellFacts(base('Stale', { lastPullBottomLevel: "8'", flowRate: 'Unknown' }), now, 140);
  assert.equal(stale.pullableBarrels, null);
  assert.equal(stale.availableLoads, null);
  const missingBank = availableWellFacts(base('Unknown bank', { tanks: undefined, bblPerFoot: undefined }), now, 140);
  assert.equal(missingBank.pullableBarrels, null);
});

test('near-full accent requires a known tank height and usable level', () => {
  const high = availableWellFacts(base('High', { tankHeight: 20, lastPullBottomLevel: "19'",
    lastPullDateTimeUTC: '2026-12-08T11:00:00Z', flowRate: 'Unknown' }), now);
  assert.equal(high.nearFull, true);
  const noHeight = availableWellFacts(base('Unknown height', { tankHeight: undefined,
    lastPullBottomLevel: "19'", lastPullDateTimeUTC: '2026-12-08T11:00:00Z', flowRate: 'Unknown' }), now);
  assert.equal(noHeight.nearFull, false);
  const stale = availableWellFacts(base('Stale high', { tankHeight: 20,
    lastPullBottomLevel: "19'", flowRate: 'Unknown' }), now);
  assert.equal(stale.nearFull, false);
});

test('marked-down well retains volume from its measured level without an inflow forecast', () => {
  const well = base('Down', { isDown: true, currentLevel: 'DOWN', lastPullBottomLevel: "11'" });
  const facts = availableWellFacts(well, now);
  assert.equal(facts.measuredLevel, "11'");
  assert.equal(facts.measuredAge, '2d ago');
  assert.equal(facts.pullableBarrels, 160);
  assert.equal(facts.estimatedLevel, null);
  assert.equal(facts.readyAge, null);
  assert.equal(availableWellFacts({...well, lastPullDateTimeUTC: undefined}, now).pullableBarrels, null);
  assert.equal(availableWellFacts({...well, bblPerFoot: undefined, tanks: undefined}, now).pullableBarrels, null);
  assert.equal(availableWellFacts({...well, lastPullBottomLevel: "3'"}, now).pullableBarrels, 0);
});
