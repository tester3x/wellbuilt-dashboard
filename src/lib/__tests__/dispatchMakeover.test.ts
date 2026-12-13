import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actualCompletedInvoiceBarrels, assignBoardCrew, boardStaffing, dispatchMatchesBoardFocus, groupActiveBoardJobs, hasActiveDriverCommitment, projectActiveBoardDispatches, projectBarrelProgress, sortBoardDrivers, uniqueBoardJobs } from '../dispatchMakeover';

test('a pickup-stage destination stays out of Drop-off until the driver departs pickup', () => {
  const job = { id: 'load', status: 'in_progress', wellName: 'Demo 7', ndicWellName: 'Demo Federal 7',
    jobType: 'pw', driverId: 'driver-a', invoiceDropoff: 'New SWD', disposal: 'Original SWD' };
  const project = (driverStage: string, driverDest?: string) =>
    projectActiveBoardDispatches([{ ...job, driverStage, driverDest }], [], [])[0];
  assert.equal(project('on_site_pickup', 'Demo Federal 7').dropoff, 'Original SWD');
  assert.equal(project('en_route_dropoff', 'New SWD').dropoff, 'New SWD');
  assert.equal(project('en_route_dropoff', ' demo federal 7 ').destination, 'New SWD');
  assert.equal(project('on_site_dropoff', 'Newer SWD').dropoff, 'Newer SWD');
  const stale = projectActiveBoardDispatches([{ ...job, driverStage: 'en_route_dropoff',
    driverDest: 'Demo 7', invoiceDropoff: undefined, disposal: undefined }], [], [])[0];
  assert.equal(stale.dropoff, undefined);
  assert.equal(stale.destination, undefined);
});

test('production cards distinguish the current load, untouched queues and later work on a multi-load dispatch', () => {
  const base = { id: 'load', status: 'in_progress', wellName: 'Demo', jobType: 'pw', driverId: 'd1' };
  const cases = [
    [{...base, loadCount: 1, loadsCompleted: 1}, undefined],
    [{...base, loadCount: 3, loadsCompleted: 1}, 'finish_current'],
    [{...base, status: 'pending', loadCount: 1}, 'cancel_queued'],
    [{...base, status: 'pending', loadCount: 1, driverStage: 'en_route_pickup'}, undefined],
    [{...base, loadCount: 3, removalState: 'after_current_load'}, 'undo'],
    [{...base, loadCount: 3, invoiceSeriesId: 'managed'}, undefined],
  ] as const;
  for (const [job, expected] of cases) {
    assert.equal(projectActiveBoardDispatches([job], [], [])[0].crewMembers?.[0].productionCancellation, expected);
  }
});

test('requested driver count is a warning, never an assignment cap', () => {
  for (const [count, short] of [[0, true], [1, true], [2, false], [3, false]] as const) {
    const crewMembers = Array.from({ length: count }, (_, index) => ({ dispatchId: String(index), name: String(index), removable: true, removalRevision: 0 }));
    assert.deepEqual(boardStaffing({ id: 'project:p', title: 'P', kind: 'project', requestedDrivers: 2, crewMembers }),
      { assigned: count, requested: 2, belowTarget: short });
  }
});

test('three selected drivers save once each; partial failure retains only remaining drivers for retry', async () => {
  const saved: string[] = [];
  let fail = true;
  const save = async (key: string) => { if (key === 'b' && fail) throw new Error('stale commitment'); saved.push(key); };
  const first = await assignBoardCrew(['a', 'b', 'c', 'a'], save);
  assert.deepEqual(first.saved, ['a']);
  assert.deepEqual(first.remaining, ['b', 'c']);
  assert.match(String(first.error), /stale commitment/);
  fail = false;
  const second = await assignBoardCrew(first.remaining, save);
  assert.deepEqual(second.remaining, []);
  assert.deepEqual(saved, ['a', 'b', 'c']);
});

test('available drivers lead and status changes preserve stable name order within each group', () => {
  const rows = [
    { key: 'late', name: 'Late', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, nextAvailableAt: 200 },
    { key: 'off', name: 'Off', eligible: true, onShift: false, activeJobs: 0, queuedJobs: 0 },
    { key: 'unknown', name: 'Unknown', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0 },
    { key: 'early', name: 'Early', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, nextAvailableAt: 100 },
    { key: 'free', name: 'Free', eligible: true, onShift: true, activeJobs: 0, queuedJobs: 0 },
  ];
  assert.deepEqual(sortBoardDrivers(rows).map(row => row.key), ['free', 'early', 'late', 'unknown', 'off']);
  assert.deepEqual(sortBoardDrivers(rows.map(row => row.key === 'late' ? { ...row, working: false } : row)).map(row => row.key),
    ['free', 'late', 'early', 'unknown', 'off']);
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

test('same-well jobs remain separate unless a durable family ID links them', () => {
  const drivers = ['a', 'b', 'c'].map(key => ({ key, driverId: key, companyId: 'company', displayName: key }));
  const source = drivers.map(driver => ({ id: `dispatch-${driver.key}`, companyId: 'company', driverId: driver.key,
    wellName: 'Gunslinger', jobType: 'pw', status: 'pending', loadCount: 1 }));
  const jobs = groupActiveBoardJobs(projectActiveBoardDispatches(source, [], drivers));
  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.map(job => job.id), ['dispatch:dispatch-a', 'dispatch:dispatch-b', 'dispatch:dispatch-c']);
  assert(jobs.every(job => job.crewMembers?.length === 1));
  const family = groupActiveBoardJobs(projectActiveBoardDispatches(source.map(row => ({ ...row, projectId: 'current-job' })),
    [{ id: 'current-job', name: 'Current job' }], drivers));
  assert.equal(family.length, 1);
  assert.equal(family[0].crewMembers?.length, 3);
});

test('active PW can be copied to a free driver while service stays a crew job; managed and multi-haul remain gated', () => {
  const driver = { key: 'driver-a', driverId: 'driver-a', companyId: 'company', displayName: 'Driver A' };
  const root = { id: 'job-a', companyId: 'company', driverId: 'driver-a', wellName: 'Gabriel 7',
    jobType: 'pw', jobTypeId: 'pw', packageId: 'water-hauling', status: 'in_progress', loadCount: 5 };
  const [pw] = projectActiveBoardDispatches([root], [], [driver]);
  assert.equal(pw.kind, 'production');
  assert.equal(pw.assignable, true);
  assert.equal(pw.loads, 5);
  assert.equal(pw.crewMembers?.[0].removable, true);
  const [project] = projectActiveBoardDispatches([{ ...root, projectId: 'project-1' }],
    [{ id: 'project-1', name: 'Five-load project' }], [driver]);
  assert.equal(project.groupId, 'project:project-1');
  assert.equal(project.kind, 'production');
  const [service] = projectActiveBoardDispatches([{ ...root, jobType: 'service', serviceType: 'Hot Oiler', disposal: 'Yard' }], [], [driver]);
  assert.equal(service.kind, 'service');
  assert.equal(service.assignable, true);
  const [managed] = projectActiveBoardDispatches([{ ...root, ticketSeriesId: 'managed-series' }], [], [driver]);
  assert.equal(managed.assignable, false);
  assert.equal(managed.crewMembers?.[0].removable, false);
  const [haul] = projectActiveBoardDispatches([{ ...root, verifiedHaulGroupId: 'haul-1' }], [], [driver]);
  assert.equal(haul.assignable, false);
});

test('drawer identity admits exact dispatch or explicit family, never a well alias', () => {
  const current = { id: 'dec7', wellName: 'Gabriel 7', projectId: 'job-dec7', status: 'in_progress' };
  const older = { id: 'july', wellName: 'Gabriel 7', projectId: 'job-july', status: 'completed' };
  const sameDay = { id: 'dec7-other', wellName: 'Gabriel 7', status: 'completed' };
  const child = { id: 'child', wellName: 'Gabriel 7', projectId: 'job-dec7', status: 'pending' };
  assert.deepEqual([current, older, sameDay, child].filter(row => dispatchMatchesBoardFocus(row, 'project:job-dec7')).map(row => row.id), ['dec7', 'child']);
  assert.deepEqual([current, older, sameDay, child].filter(row => dispatchMatchesBoardFocus(row, 'dispatch:dec7')).map(row => row.id), ['dec7']);
  assert.deepEqual([current, older, sameDay, child].filter(row => dispatchMatchesBoardFocus(row, 'well:Gabriel 7')), []);
  assert.equal(dispatchMatchesBoardFocus({ ...current, id: undefined }, 'project:job-dec7'), false);
  assert.equal(dispatchMatchesBoardFocus({ ...current, projectId: undefined }, 'project:job-dec7'), false);
  assert.equal(dispatchMatchesBoardFocus({ ...current, serviceGroupId: 'crew' }, 'service:crew'), true);
  assert.equal(dispatchMatchesBoardFocus({ ...current, splitGroupId: 'split' }, 'split:split'), true);
});

test('active card projection uses real stage, destination, update and load counters', () => {
  const [card] = projectActiveBoardDispatches([{ id: 'dec7', wellName: 'Gabriel 7', status: 'in_progress',
    jobType: 'pw', driverName: 'Mike', driverStage: 'en_route_dropoff', driverDest: 'Hydro Clear',
    stageUpdatedAt: 123, loadsCompleted: 1, loadCount: 1 }], [], []);
  assert.equal(card.stage, 'en route dropoff');
  assert.equal(card.stageCode, 'en_route_dropoff');
  assert.equal(card.destination, 'Hydro Clear');
  assert.equal(card.stageUpdatedAt, 123);
  assert.deepEqual([card.loadsCompleted, card.loads, card.loadsAssigned], [1, 0, 1]);
});

test('Service Work crew and split legs count distinct drivers, not dispatch records', () => {
  const drivers = ['a', 'b', 'c'].map(key => ({ key, driverId: key, companyId: 'company', displayName: key }));
  const source = drivers.flatMap(driver => [1, 2].map(leg => ({ id: `${driver.key}-${leg}`, companyId: 'company', driverId: driver.key,
    wellName: 'Pad', jobType: 'service', serviceGroupId: 'crew-1', splitGroupId: `split-${driver.key}`, status: 'pending',
    requestedDrivers: 2, splitSequence: leg, loadCount: 1 })));
  const jobs = groupActiveBoardJobs(projectActiveBoardDispatches(source, [], drivers));
  assert.equal(jobs.length, 1);
  assert.deepEqual(boardStaffing(jobs[0]), { assigned: 3, requested: 2, belowTarget: false });
  const soloSplit = groupActiveBoardJobs(projectActiveBoardDispatches(source.slice(0, 2).map(row => ({ ...row, serviceGroupId: undefined })), [], drivers));
  assert.equal(soloSplit.length, 1);
  assert.deepEqual(boardStaffing(soloSplit[0]), { assigned: 1, requested: 2, belowTarget: true });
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
  assert.equal(projected[0].crewMembers?.[0].removable, false);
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

test('only final actual invoice BBL reduces project target, with legacy fallback', () => {
  const completed = actualCompletedInvoiceBarrels({ status: 'closed', totalBBL: 185, totalBarrels: 370 });
  const draft = actualCompletedInvoiceBarrels({ status: 'open', totalBBL: 400 });
  const legacy = actualCompletedInvoiceBarrels({ status: 'approved', totalBarrels: 40 });
  assert.deepEqual(projectBarrelProgress(1000, [completed, draft, legacy]),
    { required: 1000, hauled: 225, remaining: 775, targetMet: false });
});

test('one project card uses actual remaining BBL and future crew capacity without multiplying target', () => {
  const drivers = [{ key: 'd1', driverId: 'd1', companyId: 'c', displayName: 'One' },
    { key: 'd2', driverId: 'd2', companyId: 'c', displayName: 'Two' }];
  const source = [
    { id: 'a', status: 'accepted', companyId: 'c', driverId: 'd1', wellName: 'Pad', projectId: 'p', bbls: 200, loadCount: 2, loadsCompleted: 0 },
    { id: 'b', status: 'pending', companyId: 'c', driverId: 'd2', wellName: 'Pad', projectId: 'p', bbls: 200, loadCount: 2, loadsCompleted: 0 },
  ];
  const project = [{ id: 'p', name: 'Project', requiredBarrels: 1000, plannedLoads: 3 }];
  const enough = groupActiveBoardJobs(projectActiveBoardDispatches(source, project, drivers, { p: { hauled: 400, complete: true } }));
  assert.equal(enough.length, 1);
  assert.equal(enough[0].remainingBarrels, 600);
  assert.equal(enough[0].needsDriver, false);
  const departing = groupActiveBoardJobs(projectActiveBoardDispatches([{ ...source[0], removalState: 'after_current_load' }, source[1]],
    project, drivers, { p: { hauled: 400, complete: true } }));
  assert.equal(departing[0].needsDriver, true, 'outgoing driver is excluded from future coverage');
  assert.equal(departing[0].crewMembers?.[0].removable, true);
  assert.equal(departing[0].crewMembers?.[0].removalState, 'after_current_load');
  assert.equal(departing[0].crewMembers?.[0].removalRevision, 0);
  const stillCovered = groupActiveBoardJobs(projectActiveBoardDispatches([{ ...source[0], removalState: 'after_current_load' },
    { ...source[1], bbls: 400 }], project, drivers, { p: { hauled: 400, complete: true } }));
  assert.equal(stillCovered[0].needsDriver, false, 'covered multi-driver work does not false-alarm');
  const unknown = groupActiveBoardJobs(projectActiveBoardDispatches(source, project, drivers, { p: { hauled: 0, complete: false } }));
  assert.equal(unknown[0].remainingBarrels, undefined);
  assert.equal(unknown[0].needsDriver, false, 'failed invoice read must not fabricate a shortage');
});

test('replacement action requires a complete staff service load, not an invented destination', () => {
  const driver = [{ key: 'd', driverId: 'd', companyId: 'c', displayName: 'Driver' }];
  const base = { id: 'a', status: 'accepted', companyId: 'c', driverId: 'd', wellName: 'Pickup',
    jobType: 'service', jobTypeId: 'service-work', packageId: 'water-hauling', projectId: 'p' };
  const project = [{ id: 'p', name: 'Project' }];
  assert.equal(projectActiveBoardDispatches([base], project, driver)[0].assignable, false);
  assert.equal(projectActiveBoardDispatches([{ ...base, disposal: 'Disposal' }], project, driver)[0].assignable, true);
  assert.equal(projectActiveBoardDispatches([{ ...base, disposal: 'Disposal', splitGroupId: 'split' }], project, driver)[0].assignable, false);
});

test('active board preserves app-assigned ticket and invoice numbers per dispatch', () => {
  const rows = projectActiveBoardDispatches([
    { id: 'n1', status: 'in_progress', wellName: 'Example', ticketNumber: 'T-0007', invoiceNumber: 'I-0008' },
  ], [], []);
  assert.equal(rows[0].crewMembers?.[0].ticketNumber, 'T-0007');
  assert.equal(rows[0].crewMembers?.[0].invoiceNumber, 'I-0008');
});

test('verified multi-haul groups only same tenant, driver, and open-invoice linkage', () => {
  const jobs = [
    { id: 'g4', status: 'in_progress', companyId: 'c', driverId: 'd', wellName: 'Gabriel 4', verifiedHaulGroupId: 'h', ticketNumber: 'T-0004', invoiceNumber: 'I-0004', totalBBL: 65 },
    { id: 'g5', status: 'in_progress', companyId: 'c', driverId: 'd', wellName: 'Gabriel 5', verifiedHaulGroupId: 'h', ticketNumber: 'T-0005', invoiceNumber: 'I-0005' },
    { id: 'other-driver', status: 'in_progress', companyId: 'c', driverId: 'x', wellName: 'Other', verifiedHaulGroupId: 'h' },
    { id: 'unverified', status: 'in_progress', companyId: 'c', driverId: 'd', wellName: 'Unlinked' },
  ];
  const projected = groupActiveBoardJobs(projectActiveBoardDispatches(jobs, [], []));
  const group = projected.find(job => job.id === 'haul:c:d:h');
  assert.equal(group?.title, 'MULTI-HAUL');
  assert.deepEqual(group?.crewMembers?.map(member => [member.pickup, member.ticketNumber, member.invoiceNumber, member.actualBarrels]),
    [['Gabriel 4', 'T-0004', 'I-0004', 65], ['Gabriel 5', 'T-0005', 'I-0005', undefined]]);
  assert.equal(projected.length, 3);
});

test('mixed pending jobs survive current completion and only the canceled ID disappears', () => {
  const driver = { key: 'driver-a', driverId: 'driver-a', companyId: 'company', displayName: 'Driver A' };
  const base = { companyId: 'company', driverId: 'driver-a', driverName: 'Driver A', loadCount: 1 };
  const pw = { ...base, id: 'pending-pw', wellName: 'North Pad', jobType: 'pw', status: 'pending', assignedAt: Date.UTC(2026, 11, 12) };
  const sw = { ...base, id: 'pending-sw', wellName: 'South Pad', jobType: 'service', status: 'pending', assignedAt: Date.UTC(2026, 11, 13) };
  const current = { ...base, id: 'current', wellName: 'Central Pad', jobType: 'pw', status: 'in_progress' };
  const ids = (rows: typeof current[]) => projectActiveBoardDispatches(rows, [], [driver]).map(row => row.id);
  assert.deepEqual(ids([current, pw, sw]), ['dispatch:current', 'dispatch:pending-pw', 'dispatch:pending-sw']);
  assert.deepEqual(ids([{ ...current, status: 'completed' }, pw, sw]), ['dispatch:pending-pw', 'dispatch:pending-sw']);
  assert.deepEqual(ids([{ ...current, status: 'completed' }, { ...pw, status: 'cancelled' }, sw]), ['dispatch:pending-sw']);
});
