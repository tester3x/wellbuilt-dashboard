jest.mock('firebase-functions/v2/https', () => ({ onCall: (_options: unknown, handler: unknown) => handler,
  HttpsError: class extends Error { constructor(public code: string, message: string) { super(message); } } }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'SERVER_TIME' } }));
jest.mock('../../trustedStaffAuthority', () => ({ TRUSTED_CAPABILITY_MANAGE_DRIVERS: 'manage_drivers',
  requireTrustedCompanyCapability: async () => ({ uid: 'staff', companyId: 'company-a' }) }));
jest.mock('../dispatchPinRuntime', () => ({ loadVerifiedRevision: async () => ({ ok: true,
  envelope: { packageId: 'water-hauling', revision: 4, contentHash: 'content', policyHash: 'policy',
    jobTypes: [{ jobTypeId: 'pw', label: 'Production water' }] } }) }));
jest.mock('firebase-admin', () => ({ database: jest.fn(), firestore: jest.fn() }));

import * as admin from 'firebase-admin';
import { staffQueueNextProject } from '../../staffQueueNextProjectCallable';

const draft = { pickup: 'Gunslinger', dropoff: 'Hydro Clear', bbls: 180, loadCount: 1,
  jobTypeId: 'pw', projectRevision: 2, packetRef: { packageId: 'water-hauling', revision: 4 } };
const invoke = staffQueueNextProject as unknown as (request: unknown) => Promise<unknown>;

function fixture(projectRevision = 2) {
  const writes: Array<{ path: string; value: Record<string, unknown> }> = [];
  (admin.database as unknown as jest.Mock).mockReturnValue({ ref: () => ({ once: async () => ({ exists: () => true,
    val: () => ({ companyId: 'company-a', active: true }) }) }) });
  (admin.firestore as unknown as jest.Mock).mockReturnValue({
    collection: (name: string) => ({ doc: (id: string) => ({ path: `${name}/${id}`,
      get: async () => ({ exists: false, data: () => ({}) }) }),
      where: () => ({ path: `${name}/query` }) }),
    runTransaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      get: async (ref: { path: string }) => {
        if (ref.path === 'projects/project-1') return { exists: true,
          data: () => ({ companyId: 'company-a', status: 'active', jobType: 'pw', revision: projectRevision }) };
        if (ref.path === 'dispatches/query') return { docs: [{ id: 'current', data: () => ({
          companyId: 'company-a', driverId: 'driver-1', status: 'in_progress' }) }] };
        return { exists: false, data: () => ({}) };
      },
      set: (ref: { path: string }, value: Record<string, unknown>) => writes.push({ path: ref.path, value }),
    }),
  });
  return writes;
}

test('queue stores the selected load and verified packet pin, never a project ID alone', async () => {
  const writes = fixture();
  expect(await invoke({ auth: { uid: 'staff' }, data: { driverId: 'driver-1', projectId: 'project-1',
    requestId: 'next-1', expectedRevision: 0, draft } })).toMatchObject({ ok: true, result: 'queued', revision: 1 });
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toMatch(/^driver_commitments\//);
  expect(writes[0].value.lastDispatchId).toBe('current');
  expect(writes[0].value.next).toEqual([expect.objectContaining({ jobId: 'project-1', ordinal: 1,
    afterDispatchId: 'current', queuedByUid: 'staff',
    draft: expect.objectContaining({ pickup: 'Gunslinger', dropoff: 'Hydro Clear', bbls: 180,
      packet: { packageId: 'water-hauling', packetRevision: 4, contentHash: 'content', policyHash: 'policy' } }) })]);
});

test('missing selected load or stale project revision cannot queue', async () => {
  const writes = fixture(3);
  await expect(invoke({ auth: { uid: 'staff' }, data: { driverId: 'driver-1', projectId: 'project-1',
    requestId: 'next-1', expectedRevision: 0, draft } })).rejects.toThrow('stale_project_revision');
  await expect(invoke({ auth: { uid: 'staff' }, data: { driverId: 'driver-1', projectId: 'project-1',
    requestId: 'next-2', expectedRevision: 0 } })).rejects.toThrow('complete_next_load_required');
  expect(writes).toEqual([]);
});
