jest.mock('firebase-functions/v2/https', () => ({
  onCall: (_options: unknown, fn: unknown) => ({ run: fn }),
  HttpsError: class HttpsError extends Error { constructor(public code: string, message: string) { super(message); } },
}));
jest.mock('firebase-admin', () => ({ firestore: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: {
  serverTimestamp: () => 'SERVER_TIME', increment: (n: number) => ({ increment: n }),
} }));
jest.mock('../trustedStaffAuthority', () => ({
  TRUSTED_CAPABILITY_MANAGE_DRIVERS: 'manage_drivers',
  requireTrustedCompanyCapability: jest.fn(async () => ({ uid: 'staff', companyId: 'company-a' })),
}));

import * as admin from 'firebase-admin';
import { staffCancelAvailableProject } from '../staffCancelAvailableProjectCallable';

type Row = Record<string, any>;
const call = (data: Row) => (staffCancelAvailableProject as unknown as {run: (request: Row) => Promise<Row>})
  .run({ auth: { uid: 'staff' }, data });

function fixture() {
  const rows = new Map<string, Row>([
    ['projects/available', { companyId: 'company-a', status: 'active', revision: 2, name: 'Open job' }],
    ['projects/foreign', { companyId: 'company-b', status: 'active', revision: 0 }],
  ]);
  const ref = (path: string): any => ({ path });
  const db: any = { collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`),
    where: (field: string, _op: string, value: string) => ({ limit: (n: number) => ({ collection: name, field, value, n }) }),
  }), runTransaction: async (fn: any) => {
    const writes: Array<() => void> = [];
    const result = await fn({
      get: async (r: any) => r.collection ? {
        empty: ![...rows].some(([path, row]) => path.startsWith(`${r.collection}/`) && row[r.field] === r.value),
      } : { exists: rows.has(r.path), data: () => rows.get(r.path) },
      update: (r: any, fields: Row) => writes.push(() => rows.set(r.path, { ...rows.get(r.path), ...fields })),
    });
    writes.forEach(write => write());
    return result;
  } };
  (admin.firestore as unknown as jest.Mock).mockReturnValue(db);
  return rows;
}

beforeEach(() => jest.clearAllMocks());

test('confirmation retains a canceled project and optional reason without creating a dispatch', async () => {
  const rows = fixture();
  await expect(call({ projectId: 'available', expectedRevision: 2, reason: '  no longer needed  ' }))
    .resolves.toMatchObject({ status: 'cancelled', revision: 3 });
  expect(rows.get('projects/available')).toMatchObject({ status: 'cancelled', revision: 3,
    cancelReason: 'no longer needed', cancelledBy: 'staff', assignmentGateRevision: { increment: 1 } });
  expect([...rows.keys()].filter(key => key.startsWith('dispatches/'))).toHaveLength(0);
  await expect(call({ projectId: 'available', expectedRevision: 2 })).rejects.toThrow('project_not_available');
});

test('foreign, stale and already assigned jobs cannot be canceled', async () => {
  const rows = fixture();
  await expect(call({ projectId: 'foreign', expectedRevision: 0 })).rejects.toThrow('project_not_found');
  await expect(call({ projectId: 'available', expectedRevision: 1 })).rejects.toThrow('project_changed');
  rows.set('dispatches/assigned', { projectId: 'available', companyId: 'company-a', status: 'pending' });
  await expect(call({ projectId: 'available', expectedRevision: 2 })).rejects.toThrow('project_has_dispatch_history');
  expect(rows.get('projects/available')?.status).toBe('active');
});
