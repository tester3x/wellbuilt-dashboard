import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupActiveBoardJobs, hasActiveDriverCommitment, projectActiveBoardDispatches, projectBarrelProgress, sortBoardDrivers, uniqueBoardJobs } from '../dispatchMakeover';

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

test('driver-created dispatch projects once by document ID and commits its driver in the roster', () => {
  const driver = { key: 'driver-1', driverId: 'driver-1', companyId: 'company-1', displayName: 'Mara Driver' };
  const birth = { id: 'driver-job-1', companyId: 'company-1', driverId: 'driver-1', driverHash: 'legacy-1',
    driverName: 'login-alias', builderOwnership: { kind: 'driver' }, status: 'in_progress', jobType: 'service',
    wellName: 'North Pad', serviceType: 'Hot Oiler', invoiceDocId: 'invoice-1', loadCount: 2, loadsCompleted: 1 };
  const projected = projectActiveBoardDispatches([birth, { ...birth }], [], [driver]);
  assert.equal(projected.length, 1);
  assert.equal(projected[0].id, 'dispatch:driver-job-1');
  assert.equal(projected[0].crewMembers?.[0].name, 'Mara Driver');
  assert.equal(projected[0].crewMembers?.[0].dispatchId, 'driver-job-1');
  assert.equal(projected[0].loads, 1);
  assert.equal(projected[0].assignable, false);
  assert.equal(hasActiveDriverCommitment([birth], [driver], driver.key), true);
  assert.equal(sortBoardDrivers([
    { key: driver.key, name: driver.displayName, eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0 },
    { key: 'free', name: 'Free Driver', eligible: true, onShift: true, activeJobs: 0, queuedJobs: 0 },
  ])[0].key, 'free');
  assert.equal(projectActiveBoardDispatches([{ ...birth, status: 'completed' }], [], [driver]).length, 0);
  assert.equal(projected[0].assignable, false, 'driver-built work cannot receive a staff crew by presentation alias');
});

test('fresh conflict check sees a driver-created commitment before staff adds a crew load', () => {
  const drivers = [{ key: 'same', driverId: 'same', companyId: 'company', displayName: 'Same Driver' }];
  const driverBirth = { id: 'driver-birth', companyId: 'company', driverId: 'same', status: 'pending', wellName: 'A', source: 'driver' };
  assert.equal(hasActiveDriverCommitment([driverBirth], drivers, 'same'), true);
  assert.equal(hasActiveDriverCommitment([{ ...driverBirth, status: 'completed' }], drivers, 'same'), false);
});

test('barrels, not planned load count, determine project target progress', () => {
  const short = projectBarrelProgress(1000, [260, 320, 140]);
  assert.deepEqual(short, { required: 1000, hauled: 720, remaining: 280, targetMet: false });
  const met = projectBarrelProgress(1000, [260, 320, 140, 300]);
  assert.equal(met.targetMet, true);
  assert.equal(met.remaining, 0);
  assert.deepEqual(projectBarrelProgress(undefined, [200]), { required: null, hauled: 200, remaining: null, targetMet: false });
});
