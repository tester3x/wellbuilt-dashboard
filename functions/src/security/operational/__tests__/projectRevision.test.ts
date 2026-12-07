import { completedProjectBarrels, decideProjectRevision } from '../projectRevision';

const project = { companyId: 'company-a', revision: 2, requiredBarrels: 2000, plannedLoads: 5, name: 'Hydro Clear' };
const input = { project, companyId: 'company-a', expectedRevision: 2, patch: { requiredBarrels: 1000 }, hauledBbl: 600 };

test('closed ticket-derived BBL alone contributes, never estimated loads or open drafts', () => {
  expect(completedProjectBarrels([
    { status: 'closed', totalBBL: 400, totalBarrels: 999 },
    { status: 'submitted', totalBBL: 200 },
    { status: 'open', totalBBL: 700 },
    { status: 'closed', totalBBL: -20 },
  ])).toBe(600);
  expect(decideProjectRevision(input)).toMatchObject({ ok: true, revision: 3, remainingBbl: 400,
    changes: { requiredBarrels: { from: 2000, to: 1000 } } });
});

test('stale and cross-company edits fail before any event', () => {
  expect(decideProjectRevision({ ...input, expectedRevision: 1 })).toEqual({ ok: false, reason: 'stale_revision' });
  expect(decideProjectRevision({ ...input, companyId: 'company-b' })).toEqual({ ok: false, reason: 'wrong_company' });
  expect(decideProjectRevision({ ...input, patch: { requiredBarrels: 500 } })).toEqual({ ok: false, reason: 'target_below_completed_barrels' });
});

test('unchanged values do not advance revision or require a notification', () => {
  expect(decideProjectRevision({ ...input, patch: { requiredBarrels: 2000 } })).toMatchObject({ ok: true,
    revision: 2, changes: {}, remainingBbl: 1400 });
  expect(decideProjectRevision({ ...input, patch: { status: 'completed' } })).toEqual({ ok: false, reason: 'invalid_patch' });
});

test('requested staffing target can be revised and never caps actual crew', () => {
  expect(decideProjectRevision({ ...input, patch: { requestedDrivers: 2 } })).toMatchObject({ ok: true,
    revision: 3, changes: { requestedDrivers: { from: null, to: 2 } } });
  expect(decideProjectRevision({ ...input, project: { ...project, requestedDrivers: 2, crew: ['a', 'b', 'c'] }, patch: { requestedDrivers: 3 } })).toMatchObject({ ok: true, revision: 3 });
  expect(decideProjectRevision({ ...input, patch: { requestedDrivers: 0 } })).toEqual({ ok: false, reason: 'invalid_requested_drivers' });
});
