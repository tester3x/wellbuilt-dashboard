import { projectDriverCommitmentState } from '../driverCommitmentState';

test('driver sees only own current IDs and ordered next project plans', () => {
  const state = projectDriverCommitmentState({ companyId: 'a', driverId: 'd',
    guard: { companyId: 'a', driverId: 'd', queueRevision: 2,
      next: [{ commitmentId: 'b', jobKind: 'project', jobId: 'p2', ordinal: 2 },
        { commitmentId: 'a', jobKind: 'project', jobId: 'p1', ordinal: 1 }] },
    jobs: [{ id: 'current', companyId: 'a', driverId: 'd', status: 'in_progress' },
      { id: 'done', companyId: 'a', driverId: 'd', status: 'completed' },
      { id: 'foreign', companyId: 'b', driverId: 'd', status: 'pending' }] });
  expect(state.currentDispatchIds).toEqual(['current']);
  expect(state.next.map(row => row.jobId)).toEqual(['p1', 'p2']);
  expect(state.queueRevision).toBe(2);
});

test('cross-company guard fails closed', () => {
  expect(() => projectDriverCommitmentState({ companyId: 'a', driverId: 'd',
    guard: { companyId: 'b', driverId: 'd' }, jobs: [] })).toThrow('commitment_scope_mismatch');
});
