import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupActiveBoardJobs, projectBarrelProgress, sortBoardDrivers, uniqueBoardJobs } from '../dispatchMakeover';

test('free drivers lead, followed by projected return time and then off-shift drivers', () => {
  const rows = [
    { key: 'late', name: 'Late', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, nextAvailableAt: 200 },
    { key: 'off', name: 'Off', eligible: true, onShift: false, activeJobs: 0, queuedJobs: 0 },
    { key: 'unknown', name: 'Unknown', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0 },
    { key: 'early', name: 'Early', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, nextAvailableAt: 100 },
    { key: 'free', name: 'Free', eligible: true, onShift: true, activeJobs: 0, queuedJobs: 0 },
  ];
  assert.deepEqual(sortBoardDrivers(rows).map(row => row.key), ['free', 'early', 'late', 'unknown', 'off']);
  assert.equal(rows[0].key, 'late', 'input roster remains untouched');
});

test('one dispatch identity produces one board card', () => {
  const job = { id: 'dispatch:one', title: 'Well', kind: 'production' as const };
  assert.deepEqual(uniqueBoardJobs([job, job]), [job]);
});

test('multi-driver project remains one job card with one crew and summed active loads', () => {
  const jobs = groupActiveBoardJobs([
    { id: 'dispatch:one', groupId: 'project:alpha', title: 'Alpha', kind: 'project', driver: 'Jordan Lee', loads: 2 },
    { id: 'dispatch:two', groupId: 'project:alpha', title: 'Alpha', kind: 'project', driver: 'Alex Morgan', loads: 3 },
  ]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, 'project:alpha');
  assert.deepEqual(jobs[0].crew, ['Jordan Lee', 'Alex Morgan']);
  assert.equal(jobs[0].loads, 5);
});

test('barrels, not planned load count, determine project target progress', () => {
  const short = projectBarrelProgress(1000, [260, 320, 140]);
  assert.deepEqual(short, { required: 1000, hauled: 720, remaining: 280, targetMet: false });
  const met = projectBarrelProgress(1000, [260, 320, 140, 300]);
  assert.equal(met.targetMet, true);
  assert.equal(met.remaining, 0);
  assert.deepEqual(projectBarrelProgress(undefined, [200]), { required: null, hauled: 200, remaining: null, targetMet: false });
});
