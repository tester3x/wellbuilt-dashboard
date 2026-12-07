jest.mock('firebase-functions/v2/firestore', () => ({ onDocumentWritten: (_: unknown, fn: unknown) => fn,
  onDocumentUpdated: (_: unknown, fn: unknown) => fn,
  onDocumentCreated: (_: unknown, fn: unknown) => fn }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'SERVER_TIME' } }));
jest.mock('../dispatchPacketPin', () => {
  const actual = jest.requireActual('../dispatchPacketPin');
  return { ...actual, loadVerifiedRevisionFromData: jest.fn(async () => ({ ok: true, envelope: {
    packageId: 'water-hauling', revision: 4, contentHash: 'content', policyHash: 'policy',
    jobTypes: [{ jobTypeId: 'pw', label: 'Production water' }],
  } })) };
});
jest.mock('firebase-admin', () => ({ firestore: jest.fn(), database: jest.fn() }));

import * as admin from 'firebase-admin';
import { loadVerifiedRevisionFromData } from '../dispatchPacketPin';
import { queuedDispatchId } from '../driverCommitment';
import { promoteQueueAfterDispatch } from '../../queueNextPromotion';

type Row = Record<string, unknown>;
const companyId = 'company-a', driverId = 'driver-1', currentId = 'current';
const nextId = queuedDispatchId(companyId, driverId, 'next-1');
const draft = { pickup: 'Gunslinger', dropoff: 'Hydro Clear', bbls: 180, loadCount: 1,
  jobTypeId: 'pw', projectRevision: 2,
  packet: { packageId: 'water-hauling', packetRevision: 4, contentHash: 'content', policyHash: 'policy' } };
const next = { commitmentId: 'next-1', jobKind: 'project', jobId: 'project-1', ordinal: 1,
  afterDispatchId: currentId, dispatchId: nextId, queuedByUid: 'staff', draft };

function fixture() {
  const rows = new Map<string, Row>([
    ['dispatches/current', { companyId, driverId, status: 'completed' }],
    ['invoices/closed-1', { companyId, driverId, dispatchId: currentId, status: 'closed',
      ticketSummaries: [{ docId: 'ticket-1', ticketNumber: '101' }] }],
    ['dispatch_close_receipts/closed-1', { companyId, driverId, dispatchId: currentId,
      invoiceId: 'closed-1', status: 'verified', ticketVerified: true, jsaState: 'acknowledged' }],
    ['tickets/ticket-1', { companyId, driverId, dispatchId: currentId,
      invoiceDocId: 'closed-1', ticketNumber: '101' }],
    ['ticket_submit_receipts/ticket-1', { schemaVersion: 1, ticketId: 'ticket-1',
      companyId, driverId, dispatchId: currentId, invoiceDocId: 'closed-1', ticketNumber: '101' }],
    ['projects/project-1', { companyId, status: 'active', jobType: 'pw', revision: 2 }],
    ['driver_shift_authority/driver-1', { companyId, driverId, initialized: true,
      openPeriodId: '2026-12-07_070000', originLocalDate: '2026-12-07', version: 1 }],
    ['companies/company-a', { companyId }],
    ['driver_commitments/guard', { companyId, driverId, lastDispatchId: currentId,
      queueRevision: 1, next: [next] }],
  ]);
  const changes: string[] = [];
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) });
  const snap = (path: string) => ({ exists: rows.has(path), id: path.split('/').at(-1),
    createTime: { isEqual: (other: { value: number }) => other.value === 1, value: 1 },
    updateTime: { value: rows.get(path)?.corrected ? 2 : 1 },
    data: () => rows.get(path) });
  let transactionChain = Promise.resolve();
  (admin.database as unknown as jest.Mock).mockReturnValue({ ref: () => ({ once: async () => ({
    exists: () => true, val: () => ({ companyId, active: true, legalName: 'Test Driver' }),
  }) }) });
  (admin.firestore as unknown as jest.Mock).mockReturnValue({
    collection: (name: string) => ({ doc: (id: string) => ({ ...ref(name === 'driver_commitments' ? 'driver_commitments/guard' : `${name}/${id}`),
      get: async () => snap(`${name}/${id}`) }),
      where: (field: string, _op: string, value: string) => ({
        name, field, value, limit: (_count: number) => ({ name, field, value }),
      }),
    }),
    runTransaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const execute = async () => {
        const writes: Array<() => void> = [];
        const result = await run({
          get: async (target: { path?: string; name?: string; field?: string; value?: string }) => {
            if (target.path) return snap(target.path);
            const docs = [...rows.keys()].filter(path => path.startsWith(`${target.name}/`)
              && rows.get(path)?.[String(target.field)] === target.value).map(path => ({
                ...snap(path), ref: ref(path), id: path.split('/').at(-1),
              }));
            return { docs, size: docs.length };
          },
          create: (target: { path: string }, data: Row) => writes.push(() => {
            if (rows.has(target.path)) throw new Error('duplicate_create');
            rows.set(target.path, data); changes.push(`create:${target.path}`);
          }),
          update: (target: { path: string }, data: Row) => writes.push(() => {
            rows.set(target.path, { ...rows.get(target.path), ...data }); changes.push(`update:${target.path}`);
          }),
        });
        writes.forEach(write => write());
        return result;
      };
      const result = transactionChain.then(execute);
      transactionChain = result.then(() => undefined, () => undefined);
      return result;
    },
  });
  return { rows, changes };
}

beforeEach(() => {
  (loadVerifiedRevisionFromData as jest.Mock).mockResolvedValue({ ok: true, envelope: {
    packageId: 'water-hauling', revision: 4, contentHash: 'content', policyHash: 'policy',
    jobTypes: [{ jobTypeId: 'pw', label: 'Production water' }],
  } });
});

test('server close and terminal dispatch promote once under duplicate/reordered events', async () => {
  const { rows, changes } = fixture();
  const results = await Promise.all([promoteQueueAfterDispatch(currentId), promoteQueueAfterDispatch(currentId)]);
  expect(results.map(row => row.state).sort()).toEqual(['none', 'promoted']);
  expect(rows.get(`dispatches/${nextId}`)).toMatchObject({ companyId, driverId, status: 'pending',
    projectId: 'project-1', wellName: 'Gunslinger', disposal: 'Hydro Clear',
    builderOwnership: { kind: 'staff', actorId: 'staff' } });
  expect(rows.get(`dispatch_assignment_outbox/${nextId}`)).toMatchObject({ dispatchId: nextId, driverId });
  expect(rows.get('driver_commitments/guard')).toMatchObject({ lastDispatchId: nextId, next: [],
    lastPromotedCommitmentId: 'next-1' });
  expect(changes.filter(value => value === `create:dispatches/${nextId}`)).toHaveLength(1);
  expect(changes.filter(value => value === `create:dispatch_assignment_outbox/${nextId}`)).toHaveLength(1);
});

test('delayed offline close and open/paused current work cannot promote', async () => {
  const { rows } = fixture();
  rows.set('invoices/closed-1', { companyId, driverId, dispatchId: currentId, status: 'open' });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({ state: 'waiting', reason: 'current_invoice_not_closed' });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
  rows.set('invoices/closed-1', { companyId, driverId, dispatchId: currentId, status: 'closed',
    ticketSummaries: [{ docId: 'ticket-1', ticketNumber: '101' }] });
  rows.set('dispatches/current', { companyId, driverId, status: 'paused' });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({ state: 'waiting', reason: 'current_dispatch_not_completed' });
  rows.set('dispatches/current', { companyId, driverId, status: 'completed' });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({ state: 'promoted' });
});

test.each([
  ['stale project', (rows: Map<string, Row>) => rows.set('projects/project-1', { companyId, status: 'active', jobType: 'pw', revision: 3 }), 'project_changed'],
  ['competing driver job', (rows: Map<string, Row>) => rows.set('dispatches/competing', { companyId, driverId, status: 'pending' }), 'competing_driver_commitment'],
  ['off shift', (rows: Map<string, Row>) => rows.delete('driver_shift_authority/driver-1'), 'driver_off_shift'],
] as const)('%s holds the plan for Dispatch review', async (_label, change, reason) => {
  const { rows } = fixture();
  change(rows);
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({ state: 'review', reason });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
  expect(rows.get('driver_commitments/guard')?.next).toEqual([expect.objectContaining({ reviewReason: reason })]);
});

test('a changed packet hold preserves queue and creates no chat', async () => {
  const { rows } = fixture();
  (loadVerifiedRevisionFromData as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'revision_not_found' });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({ state: 'review', reason: 'packet_changed' });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
  expect(rows.has(`dispatch_assignment_outbox/${nextId}`)).toBe(false);
});

test('driver status alone cannot authorize a successor without server ticket/JSA receipt', async () => {
  const { rows } = fixture();
  rows.delete('dispatch_close_receipts/closed-1');
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({
    state: 'review', reason: 'close_authority_unverified' });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
  expect(rows.has(`dispatch_assignment_outbox/${nextId}`)).toBe(false);
});

test('a receipt without confirmed JSA closure cannot authorize a successor', async () => {
  const { rows } = fixture();
  rows.set('dispatch_close_receipts/closed-1', { companyId, driverId, dispatchId: currentId,
    invoiceId: 'closed-1', status: 'verified', ticketVerified: true, jsaState: 'pending' });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({
    state: 'review', reason: 'close_authority_unverified' });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
});

test('direct or corrected ticket without a matching submit proof remains in review', async () => {
  const { rows } = fixture();
  rows.delete('ticket_submit_receipts/ticket-1');
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({
    state: 'review', reason: 'ticket_submit_unverified' });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
  rows.set('ticket_submit_receipts/ticket-1', { schemaVersion: 1, ticketId: 'ticket-1',
    companyId, driverId, dispatchId: currentId, invoiceDocId: 'closed-1', ticketNumber: '101' });
  rows.set('tickets/ticket-1', { ...rows.get('tickets/ticket-1'), corrected: true });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({
    state: 'review', reason: 'ticket_submit_unverified' });
});

test('two queued jobs promote in order only after each predecessor closes', async () => {
  const { rows } = fixture();
  const secondId = queuedDispatchId(companyId, driverId, 'next-2');
  const guard = rows.get('driver_commitments/guard')!;
  guard.next = [next, { ...next, commitmentId: 'next-2', jobId: 'project-2', ordinal: 2,
    afterDispatchId: nextId, dispatchId: secondId }];
  rows.set('projects/project-2', { companyId, status: 'active', jobType: 'pw', revision: 2 });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({ state: 'promoted', dispatchId: nextId });
  expect(rows.has(`dispatches/${secondId}`)).toBe(false);
  expect(rows.get('driver_commitments/guard')?.next).toEqual([expect.objectContaining({
    commitmentId: 'next-2', ordinal: 1, afterDispatchId: nextId })]);
  expect(await promoteQueueAfterDispatch(nextId)).toMatchObject({ state: 'waiting' });
  rows.set(`dispatches/${nextId}`, { ...rows.get(`dispatches/${nextId}`), status: 'completed' });
  rows.set('invoices/closed-2', { companyId, driverId, dispatchId: nextId, status: 'closed',
    ticketSummaries: [{ docId: 'ticket-2', ticketNumber: '102' }] });
  rows.set('tickets/ticket-2', { companyId, driverId, dispatchId: nextId,
    invoiceDocId: 'closed-2', ticketNumber: '102' });
  rows.set('ticket_submit_receipts/ticket-2', { schemaVersion: 1, ticketId: 'ticket-2',
    companyId, driverId, dispatchId: nextId, invoiceDocId: 'closed-2', ticketNumber: '102' });
  rows.set('dispatch_close_receipts/closed-2', { companyId, driverId, dispatchId: nextId,
    invoiceId: 'closed-2', status: 'verified', ticketVerified: true, jsaState: 'not_required' });
  expect(await promoteQueueAfterDispatch(nextId)).toMatchObject({ state: 'promoted', dispatchId: secondId });
  expect(rows.get('driver_commitments/guard')?.next).toEqual([]);
  expect(rows.has(`dispatch_assignment_outbox/${secondId}`)).toBe(true);
});

test('company-mismatched invoice cannot authorize promotion', async () => {
  const { rows } = fixture();
  rows.set('invoices/closed-1', { companyId: 'other-company', driverId,
    dispatchId: currentId, status: 'closed' });
  expect(await promoteQueueAfterDispatch(currentId)).toMatchObject({
    state: 'review', reason: 'invoice_scope_mismatch' });
  expect(rows.has(`dispatches/${nextId}`)).toBe(false);
});
