import { commitmentDocumentId, conflictingCommitment, reserveDriverCommitment, planNextCommitment } from '../driverCommitment';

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
  const base = { currentJobs: [{ id: 'current', companyId: 'company-a', driverId: 'driver-a', status: 'in_progress' }],
    existingNext: [], companyId: 'company-a', driverId: 'driver-a', requestId: 'next-1', jobId: 'project-1',
    revision: 0, expectedRevision: 0 };
  const first = planNextCommitment(base);
  expect(first).toMatchObject({ ok: true, result: 'queued', revision: 1,
    next: [{ commitmentId: 'next-1', jobId: 'project-1', ordinal: 1 }] });
  if (!first.ok) throw new Error('queue rejected');
  expect(planNextCommitment({ ...base, existingNext: first.next, revision: 1 }))
    .toMatchObject({ ok: true, result: 'already_queued', revision: 1 });
  expect(planNextCommitment({ ...base, existingNext: first.next, revision: 1,
    expectedRevision: 1, requestId: 'next-2', jobId: 'project-2' }))
    .toMatchObject({ ok: true, revision: 2, next: [{ ordinal: 1 }, { ordinal: 2 }] });
  expect(planNextCommitment({ ...base, companyId: 'company-b' }))
    .toEqual({ ok: false, reason: 'no_current_commitment' });
});
