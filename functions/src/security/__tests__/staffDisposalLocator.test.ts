const mockRows = new Map<string, Record<string, unknown>>();
class MockRef {
  constructor(public path: string) {}
  collection(name: string) { return new MockRef(this.path + '/' + name); }
  doc(name: string) { return new MockRef(this.path + '/' + name); }
  limit() { return { get: async () => ({ docs: [...mockRows].flatMap(([key, value]) => {
    const id = key.startsWith(this.path + '/') ? key.slice(this.path.length + 1) : '';
    return id && !id.includes('/') ? [{ id, data: () => value }] : [];
  }) }) }; }
  async set(value: Record<string, unknown>, options?: { merge: boolean }) {
    mockRows.set(this.path, options?.merge ? { ...mockRows.get(this.path), ...value } : value);
  }
  async get() {
    const row = mockRows.get(this.path);
    return { exists: !!row, data: () => row, get: (field: string) => row?.[field] };
  }
}
jest.mock('firebase-admin', () => ({ firestore: () => ({
  collection: (name: string) => new MockRef(name),
  runTransaction: async (run: (tx: unknown) => Promise<unknown>) => run({
    get: (ref: MockRef) => ref.get(),
    set: (ref: MockRef, value: Record<string, unknown>) => ref.set(value),
    create: (ref: MockRef, value: Record<string, unknown>) => ref.set(value),
  }),
}) }));
jest.mock('../trustedStaffAuthority', () => ({
  requireTrustedCompanyCapability: async (uid: string, capability: string) => {
    if (capability !== 'createDispatch' || uid !== 'dispatcher') throw Error('permission-denied');
    return { uid, companyId: 'carrier' };
  },
}));
import { disposalOperatorKey, staffDisposalLocatorHandler } from '../staffDisposalLocator';
import { ADMIN_POLICY_VERSION, WELLBUILT_ADMIN_CLAIM } from '../../admin/authority';

const request = (data: Record<string, unknown>, uid = 'dispatcher') =>
  staffDisposalLocatorHandler({ data: { companyId: 'carrier', gateId: 'prairie', ...data }, auth: { uid } } as any);
const gate = 'companies/carrier/disposalLocatorGates/prairie';
const job = 'invoices/job-a';
const policy = 'companies/carrier/disposalLocatorOperators/' + disposalOperatorKey('Operator A') + '/gates/prairie';
const approval = 'companies/carrier/disposalLocatorJobs/job-a';
const material = 'tank_bottoms';
const validUntil = () => Date.now() + 3600000;
const verification = () => ({
  action: 'verify', catalogId: 'yard', latitude: 48.2, longitude: -103.5,
  materials: [material], washout: true, mapVerified: true, publicTruckAccess: true,
  evidence: 'Synthetic facility confirmation', receivingFrom: Date.now() - 1000, receivingUntil: validUntil(),
});

beforeEach(() => {
  mockRows.clear();
  mockRows.set(job, { companyId: 'carrier', status: 'open', driverId: 'driver-a', operator: 'Operator A' });
  mockRows.set('companies/carrier/swd_directory/yard', { displayName: 'Synthetic yard' });
});

test('requires trusted dispatch, a same-company catalog entry and operator-confirmed truck access', async () => {
  await expect(request(verification(), 'driver-a')).rejects.toThrow('permission-denied');
  await expect(request({ ...verification(), companyId: 'other' })).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(request({ ...verification(), mapVerified: false })).rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(request({ ...verification(), catalogId: 'foreign' })).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mockRows.has(gate)).toBe(false);
  await request(verification());
  expect(mockRows.get(gate)).toMatchObject({ verifiedBy: 'dispatcher', truckEntranceVerified: true, materials: [material] });
  await request({ action: 'hold' });
  expect(mockRows.get(gate)).toMatchObject({ truckEntranceVerified: false });
  expect(mockRows.get(job)?.status).toBe('open');
});

test('company dispatch can save a candidate once without access to other tenants or the shared list writer', async () => {
  mockRows.set('companies/carrier', {});
  const input = { action: 'addCandidate', scope: 'company', name: '  New Solids  ', location: 'Watford City',
    latitude: 48.1, longitude: -103.2, materials: 'Tank bottoms, call for acceptance', status: 'verified' };
  await expect(request({ ...input, companyId: 'foreign' })).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(request({ ...input, scope: 'shared' })).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(request({ ...input, latitude: 100 })).rejects.toMatchObject({ code: 'invalid-argument' });
  const a = await request(input), b = await request({ ...input, name: 'new solids' });
  expect(a).toEqual(b);
  await expect(request({ action: 'loadCandidates' })).resolves.toMatchObject({ candidates: [
    { name: 'New Solids', scope: 'company', status: 'candidate', publishedOvernight: false,
      pin: { lat: 48.1, lon: -103.2, verifiedEntrance: false } },
  ] });
  expect([...mockRows.keys()].filter(key => key.includes('/disposalCandidates/'))).toHaveLength(1);
  expect(mockRows.has(gate)).toBe(false);
});

test('the shared list requires the verified platform claim and a currently enabled admin record', async () => {
  const input = { action: 'addCandidate', scope: 'shared', name: 'Shared test site', location: 'North Dakota' };
  const adminRequest = () => staffDisposalLocatorHandler({ data: input,
    auth: { uid: 'platform', token: { [WELLBUILT_ADMIN_CLAIM]: true } } } as any);
  await expect(adminRequest()).rejects.toThrow('permission-denied');
  mockRows.set('platform_admins/platform', { enabled: true, policyVersion: ADMIN_POLICY_VERSION });
  await expect(adminRequest()).resolves.toMatchObject({ ok: true });
  mockRows.set('companies/carrier', {});
  const response = await request({ action: 'loadCandidates' });
  if (!('candidates' in response)) throw new Error('Expected a candidate list');
  expect(response.candidates).toEqual([expect.objectContaining({ scope: 'shared', status: 'candidate' })]);
  expect(response.candidates?.[0]).not.toHaveProperty('addedBy');
});

test('stands by the exact material rule, grants only one owned job and supports revocation', async () => {
  await request(verification());
  const input = { jobId: 'job-a', material, validUntil: validUntil() };
  await request({ ...input, action: 'rule', permission: 'not_allowed' });
  await expect(request({ ...input, action: 'grant' })).rejects.toMatchObject({ code: 'failed-precondition' });
  await request({ ...input, action: 'rule', permission: 'dispatch_permission' });
  await expect(request({ ...input, action: 'grant', material: 'dry_solids' })).rejects.toMatchObject({ code: 'failed-precondition' });
  mockRows.set('invoices/foreign', { companyId: 'other', status: 'open', driverId: 'driver-b', operator: 'Operator A' });
  await expect(request({ ...input, action: 'grant', jobId: 'foreign' })).rejects.toMatchObject({ code: 'permission-denied' });
  await request({ ...input, action: 'grant' });
  expect(mockRows.get(approval)).toMatchObject({
    driverId: 'driver-a',
    approvals: [{ jobId: 'job-a', companyId: 'carrier', material, gateId: 'prairie', approvedBy: 'dispatcher',
      gateVerifiedAt: mockRows.get(gate)?.verifiedAt }],
  });
  expect(mockRows.get(policy)).toMatchObject({ rules: [{ material, permission: 'dispatch_permission' }] });
  await request({ ...input, action: 'revoke' });
  expect(mockRows.get(approval)?.approvals).toEqual([]);
});
