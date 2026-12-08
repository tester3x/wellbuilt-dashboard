import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableWellFacts } from '../dispatchAvailableWell';
import type { WellResponse } from '../wellPoolCore';

const now = Date.parse('2026-12-08T12:00:00Z');
const base = (wellName: string, overrides: Partial<WellResponse> = {}): WellResponse => ({
  wellName, currentLevel: '10\'0"', etaToMax: '', flowRate: '24:00:00', timestamp: '',
  lastPullBottomLevel: '10\'0"', lastPullDateTimeUTC: '2026-12-06T12:00:00Z',
  bottomLevel: 3, bblPerFoot: 20, tanks: 1, route: 'North', ...overrides,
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
