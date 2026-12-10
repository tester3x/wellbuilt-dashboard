jest.mock('firebase-functions/v2/https', () => ({
  onCall: (_options: unknown, fn: unknown) => ({ run: fn }),
  HttpsError: class HttpsError extends Error { constructor(public code: string, message: string) { super(message); } },
}));
jest.mock('firebase-admin', () => ({ firestore: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'SERVER_TIME' } }));
jest.mock('../trustedStaffAuthority', () => ({
  TRUSTED_CAPABILITY_MANAGE_DRIVERS: 'manage_drivers',
  requireTrustedCompanyCapability: jest.fn(async () => ({ uid: 'staff', companyId: 'company-a' })),
}));

import * as admin from 'firebase-admin';
import { staffSetDispatchRemoval } from '../staffSetDispatchRemovalCallable';

type Row = Record<string, any>;
const call = (data: Row) => (staffSetDispatchRemoval as unknown as { run: (request: Row) => Promise<Row> })
  .run({ auth: { uid: 'staff' }, data });

function fixture() {
  const rows = new Map<string, Row>([
    ['dispatches/a', { companyId: 'company-a', projectId: 'p', driverId: 'driver-a', driverName: 'Alex',
      status: 'accepted', invoiceDocId: 'invoice-a', removalRevision: 0 }],
    ['dispatches/b', { companyId: 'company-a', projectId: 'p', driverId: 'driver-b', driverName: 'Blair', status: 'pending' }],
    ['dispatches/foreign', { companyId: 'company-b', projectId: 'p', driverId: 'foreign', status: 'pending' }],
    ['invoices/invoice-a', { status: 'open' }],
  ]);
  const ref = (path: string): any => ({ path });
  const snap = (path: string) => ({ exists: rows.has(path), data: () => rows.get(path), get: (key: string) => rows.get(path)?.[key] });
  const db: any = { collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`),
    where: (field: string, _op: string, value: string) => ({ limit: (n: number) => ({ query: name, field, value, n }) }) }),
    runTransaction: async (fn: any) => {
      const pending: Array<() => void> = [];
      const result = await fn({ get: async (r: any) => r.query ? {
        size: [...rows].filter(([path, row]) => path.startsWith(`${r.query}/`) && row[r.field] === r.value).slice(0, r.n).length,
        forEach: (cb: any) => [...rows].filter(([path, row]) => path.startsWith(`${r.query}/`) && row[r.field] === r.value)
          .slice(0, r.n).forEach(([path]) => cb(snap(path))),
      } : snap(r.path),
      update: (r: any, data: Row) => pending.push(() => rows.set(r.path, { ...rows.get(r.path), ...data })),
      create: (r: any, data: Row) => pending.push(() => { if (rows.has(r.path)) throw new Error('duplicate'); rows.set(r.path, data); }),
      });
      pending.forEach(write => write());
      return result;
    },
  };
  (admin.firestore as unknown as jest.Mock).mockReturnValue(db);
  return rows;
}

beforeEach(() => jest.clearAllMocks());

test('active driver finishes current load, retry is idempotent, X undo is revisioned and crew notice captures both drivers', async () => {
  const rows = fixture();
  const first = await call({ dispatchId: 'a', operationId: 'remove-a', expectedRevision: 0 });
  expect(first).toMatchObject({ result: 'after_current_load', revision: 1 });
  expect(rows.get('dispatches/a')).toMatchObject({ removalState: 'after_current_load', removalRevision: 1 });
  const events = () => [...rows].filter(([path]) => path.startsWith('dispatch_crew_change_outbox/'));
  expect(events()).toHaveLength(1);
  expect(events()[0][1]).toMatchObject({ companyId: 'company-a', recipientDriverIds: ['driver-a', 'driver-b'] });
  expect(await call({ dispatchId: 'a', operationId: 'remove-a', expectedRevision: 0 })).toMatchObject({ result: 'already_applied' });
  expect(events()).toHaveLength(1);
  await expect(call({ dispatchId: 'a', operationId: 'stale', expectedRevision: 0 })).rejects.toThrow('stale_removal_revision');
  expect(await call({ dispatchId: 'a', operationId: 'undo-a', expectedRevision: 1 })).toMatchObject({ result: 'undone', revision: 2 });
  expect(rows.get('dispatches/a')?.removalState).toBe('none');
  expect(events()).toHaveLength(2);
});

test('untouched pending cancels immediately and foreign-company dispatch is refused', async () => {
  const rows = fixture();
  expect(await call({ dispatchId: 'b', operationId: 'remove-b', expectedRevision: 0 })).toMatchObject({ result: 'cancelled' });
  expect(rows.get('dispatches/b')?.status).toBe('cancelled');
  await expect(call({ dispatchId: 'foreign', operationId: 'remove-f', expectedRevision: 0 })).rejects.toThrow('dispatch_not_found');
  expect(rows.get('dispatches/foreign')?.status).toBe('pending');
});

test('production never removes an underway single load and queued cancellation refuses a concurrent start', async () => {
  const rows = fixture();
  rows.set('dispatches/a', { ...rows.get('dispatches/a'), jobType: 'pw', loadCount: 1, status: 'in_progress' });
  for (const productionIntent of ['cancel_queued', 'finish_current', undefined]) {
    await expect(call({ dispatchId: 'a', operationId: 'single', expectedRevision: 0, productionIntent }))
      .rejects.toThrow('production_load_state_changed');
  }
  rows.set('dispatches/b', { ...rows.get('dispatches/b'), jobType: 'pw', loadCount: 1, driverStage: 'en_route_pickup' });
  await expect(call({ dispatchId: 'b', operationId: 'queued', expectedRevision: 0, productionIntent: 'cancel_queued' }))
    .rejects.toThrow('production_load_state_changed');
  expect(rows.get('dispatches/a')?.status).toBe('in_progress');
  expect(rows.get('dispatches/b')?.status).toBe('pending');
});

test('production cancels a separate queued load or schedules the remainder of a legacy multi-load dispatch', async () => {
  const rows = fixture();
  rows.set('dispatches/a', { ...rows.get('dispatches/a'), jobType: 'pw', loadCount: 3, loadsCompleted: 1, status: 'in_progress' });
  rows.set('dispatches/b', { ...rows.get('dispatches/b'), jobType: 'pw', loadCount: 1 });
  expect(await call({ dispatchId: 'b', operationId: 'queued', expectedRevision: 0, productionIntent: 'cancel_queued' }))
    .toMatchObject({ result: 'cancelled' });
  const later = { dispatchId: 'a', operationId: 'later', expectedRevision: 0, productionIntent: 'finish_current' };
  expect(await call(later)).toMatchObject({ result: 'after_current_load' });
  expect(await call(later)).toMatchObject({ result: 'already_applied' });
  expect(rows.get('dispatches/a')).toMatchObject({ status: 'in_progress', loadCount: 3, loadsCompleted: 1, invoiceDocId: 'invoice-a' });
  expect(await call({ dispatchId: 'a', operationId: 'undo', expectedRevision: 1, productionIntent: 'undo' }))
    .toMatchObject({ result: 'undone' });
});
