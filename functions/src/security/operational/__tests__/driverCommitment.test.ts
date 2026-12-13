import { commitmentDocumentId, conflictingCommitment, reserveDriverCommitment, planNextCommitment, parseQueuedProjectDraft } from '../driverCommitment';

const input = { companyId: 'company-a', driverId: 'driver-a', dispatchId: 'dispatch-a', source: 'driver' as const };

test('company and canonical driver form a stable, scoped contention key', () => {
  expect(commitmentDocumentId('company-a', 'driver-a')).toBe(commitmentDocumentId('company-a', 'driver-a'));
  expect(commitmentDocumentId('company-a', 'driver-a')).not.toBe(commitmentDocumentId('company-b', 'driver-a'));
  expect(commitmentDocumentId('company-a', 'driver-a')).not.toBe(commitmentDocumentId('company-a', 'driver-b'));
});

test('same dispatch replay and split siblings pass, different live job conflicts', () => {
  const jobs = [
    { id: 'dispatch-a', companyId: 'company-a', driverId: 'driver-a', status: 'in_progress' },
    { id: 'old', companyId: 'company-a', driverId: 'driver-a', status: 'completed' },
    { id: 'foreign', companyId: 'company-b', driverId: 'driver-a', status: 'pending' },
  ];
  expect(conflictingCommitment(jobs, input)).toBeNull();
  expect(conflictingCommitment(jobs, { ...input, dispatchId: 'dispatch-b' })).toBe('dispatch-a');
  expect(conflictingCommitment([{ ...jobs[0], builderOwnership: { kind: 'driver', actorId: 'driver-a' } }],
    { ...input, dispatchId: 'staff-b', source: 'staff' })).toBe('dispatch-a');
  expect(conflictingCommitment([{ ...jobs[0], driverCreateAssignedAt: 'timestamp' }],
    { ...input, dispatchId: 'staff-b', source: 'staff' })).toBe('dispatch-a');
  expect(conflictingCommitment([{ ...jobs[0], builderOwnership: { kind: 'staff', actorId: 'staff-a' } }],
    { ...input, dispatchId: 'staff-b', source: 'staff' })).toBe('dispatch-a');
  expect(conflictingCommitment([{ ...jobs[0], staffBatchId: 'batch-1' }],
    { ...input, dispatchId: 'staff-b', source: 'staff', staffBatchId: 'batch-1' })).toBeNull();
  expect(conflictingCommitment([{ ...jobs[0], staffBatchId: 'batch-1' }],
    { ...input, dispatchId: 'staff-b', source: 'staff', staffBatchId: 'batch-2' })).toBe('dispatch-a');
  expect(conflictingCommitment([{ ...jobs[0], splitGroupId: 'split-1' }],
    { ...input, dispatchId: 'split-b', splitGroupId: 'split-1' })).toBeNull();
});

test('two serialized births from staff and driver paths cannot both claim different jobs', async () => {
  const rows: Array<{ id: string; companyId: string; driverId: string; status: string }> = [];
  const guards: string[] = [];
  const fs = { collection: (name: string) => ({
    doc: (id: string) => ({ kind: 'doc', name, id }),
    where: () => ({ kind: 'query', name }),
  }) };
  async function attempt(dispatchId: string) {
    const tx = {
      get: async (ref: { kind: string }) => ref.kind === 'query'
        ? { docs: rows.map(row => ({ id: row.id, data: () => row })) }
        : { exists: guards.length > 0 },
      set: () => guards.push(dispatchId),
    };
    const conflict = await reserveDriverCommitment(tx as never, fs as never, { ...input, dispatchId,
      source: dispatchId === 'staff-job' ? 'staff' : 'driver' });
    if (!conflict) rows.push({ id: dispatchId, companyId: input.companyId, driverId: input.driverId, status: 'pending' });
    return conflict;
  }
  expect(await attempt('staff-job')).toBeNull();
  expect(await attempt('driver-job')).toBe('staff-job');
  expect(guards).toEqual(['staff-job']);
  expect(rows).toHaveLength(1);
});

test('ordered next project is distinct from current, retry stable, and company scoped', () => {
  const draft = { pickup: 'Gunslinger', dropoff: 'Hydro Clear', bbls: 180, loadCount: 1,
    jobTypeId: 'pw', projectRevision: 2,
    packet: { packageId: 'water-hauling', packetRevision: 4, contentHash: 'content', policyHash: 'policy' } };
  const base = { currentJobs: [{ id: 'current', companyId: 'company-a', driverId: 'driver-a', status: 'in_progress' }],
    existingNext: [], companyId: 'company-a', driverId: 'driver-a', requestId: 'next-1', jobId: 'project-1',
    draft, queuedByUid: 'staff', revision: 0, expectedRevision: 0 };
  const first = planNextCommitment(base);
  expect(first).toMatchObject({ ok: true, result: 'queued', revision: 1,
    next: [{ commitmentId: 'next-1', jobId: 'project-1', ordinal: 1 }] });
  if (!first.ok) throw new Error('queue rejected');
  expect(planNextCommitment({ ...base, existingNext: first.next, revision: 1 }))
    .toMatchObject({ ok: true, result: 'already_queued', revision: 1 });
  expect(planNextCommitment({ ...base, existingNext: [{ ...first.next[0], draft: {
    packet: { policyHash: 'policy', contentHash: 'content', packetRevision: 4, packageId: 'water-hauling' },
    projectRevision: 2, jobTypeId: 'pw', loadCount: 1, bbls: 180, dropoff: 'Hydro Clear', pickup: 'Gunslinger',
  } }], revision: 1 })).toMatchObject({ ok: true, result: 'already_queued' });
  expect(planNextCommitment({ ...base, existingNext: first.next, revision: 1,
    draft: { ...draft, pickup: 'Another site' } })).toEqual({ ok: false, reason: 'queue_request_reused' });
  expect(planNextCommitment({ ...base, existingNext: first.next, revision: 1,
    expectedRevision: 1, requestId: 'next-2', jobId: 'project-2' }))
    .toMatchObject({ ok: true, revision: 2, next: [{ ordinal: 1 }, { ordinal: 2 }] });
  expect(planNextCommitment({ ...base, companyId: 'company-b' }))
    .toEqual({ ok: false, reason: 'no_current_commitment' });
});

test('a queue draft needs the exact selected pickup, destination, quantity, load count and packet revision', () => {
  const draft = { pickup: ' Gunslinger ', dropoff: ' Hydro Clear ', bbls: 180, loadCount: 2,
    jobTypeId: 'pw', projectRevision: 3, packetRef: { packageId: 'water-hauling', revision: 4 } };
  expect(parseQueuedProjectDraft(draft)).toMatchObject({ pickup: 'Gunslinger', dropoff: 'Hydro Clear',
    bbls: 180, loadCount: 2, projectRevision: 3, packetRef: { revision: 4 } });
  for (const invalid of [
    { ...draft, pickup: '' }, { ...draft, dropoff: '' }, { ...draft, bbls: 0 },
    { ...draft, loadCount: 0 }, { ...draft, projectRevision: -1 },
    { ...draft, packetRef: { packageId: 'water-hauling', revision: 'latest' } },
    { ...draft, extra: 'caller authority' },
  ]) expect(parseQueuedProjectDraft(invalid)).toBeNull();
});

test('verified staff pending reservations do not change existing work or authorize driver bypass', () => {
  const jobs = [{id:'active',companyId:'company-a',driverId:'driver-a',status:'in_progress'}];
  expect(conflictingCommitment(jobs,{...input,source:'staff',allowPendingStaffAssignment:true})).toBeNull();
  expect(conflictingCommitment(jobs,{...input,source:'staff'})).toBe('active');
  expect(conflictingCommitment(jobs,{...input,source:'driver',allowPendingStaffAssignment:true})).toBe('active');
});

test('another pending staff job preserves the active job and queued-project predecessor', async () => {
  const current = { id: 'current', companyId: input.companyId, driverId: input.driverId, status: 'in_progress' };
  const guard = { lastDispatchId: 'current', next: [{ afterDispatchId: 'current' }] };
  const query = { kind: 'query' };
  const writes: unknown[] = [];
  const db = { collection: () => ({ doc: () => ({}), where: () => query }) };
  const tx = {
    get: async (ref: unknown) => ref === query ?
      { docs: [{ id: current.id, data: () => current }] } : { data: () => guard },
    set: (_ref: unknown, patch: unknown) => writes.push(patch),
  };
  await expect(reserveDriverCommitment(tx as never, db as never, {
    ...input, dispatchId: 'waiting-service', source: 'staff', allowPendingStaffAssignment: true,
  })).resolves.toBeNull();
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toHaveProperty('lastDispatchId');
  expect(writes[0]).not.toHaveProperty('next');
  expect(current.status).toBe('in_progress');
});

test('a verified driver drawer plan retains the active job and project predecessor', async () => {
  const current = {...input, id:'current', status:'in_progress'};
  const guard = {lastDispatchId:current.id, next:[{afterDispatchId:current.id}]};
  const query = {kind:'query'};
  const patch = jest.fn();
  const fs = {collection:()=>({doc:()=>({}), where:()=>query})};
  const tx = {get:async (ref:unknown)=>ref === query
    ? {docs:[{id:current.id, data:()=>current}]} : {data:()=>guard}, set:patch};
  const planned = {...input, dispatchId:'dplan_plan123_01'};
  await expect(reserveDriverCommitment(tx as never, fs as never, planned)).resolves.toBe('current');
  expect(patch).not.toHaveBeenCalled();
  await expect(reserveDriverCommitment(tx as never, fs as never, {...planned, allowPendingDriverPlan:true})).resolves.toBeNull();
  expect(patch).toHaveBeenCalledTimes(1);
  expect(patch.mock.calls[0][1]).not.toHaveProperty('lastDispatchId');
  expect(patch.mock.calls[0][1]).not.toHaveProperty('next');
});
