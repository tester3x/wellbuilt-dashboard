import * as admin from 'firebase-admin';
import { managedAcceptanceFields, managedAcceptanceId, stageManagedAcceptanceProof } from '../managedAcceptanceProof';

const H = 'a'.repeat(64);
const J = 'b'.repeat(64);
const actor = { uid: 'user_1', driverId: 'driver_1', companyId: 'company_1' };
const dispatch = { companyId: actor.companyId, driverId: actor.driverId,
  ticketSeriesId: H, invoiceSeriesId: J, packageId: 'water-hauling', packetRevision: 4,
  contentHash: 'c'.repeat(64), policyHash: 'd'.repeat(64), jobTypeId: 'pw' };
const invoice = { companyId: actor.companyId, dispatchId: 'dispatch_1',
  ticketSeriesId: H, invoiceSeriesId: J };
const base = { actor, dispatchId: 'dispatch_1', invoiceDocId: 'invoice_1', deviceId: 'device_1',
  dispatch, invoice, company: { managedTicketSeriesEnabled: true }, jobTypeId: 'pw',
  result: 'accepted' as const };

test('root acceptance proof uses exact authenticated, verified and immutable series pins', () => {
  expect(managedAcceptanceFields(base)).toEqual({
    version: 1, authority: 'acceptDriverDispatch', ...actor,
    deviceId: 'device_1', invoiceDocId: 'invoice_1', dispatchId: 'dispatch_1',
    ticketSeriesId: H, invoiceSeriesId: J, packageId: 'water-hauling', packetRevision: 4,
    contentHash: 'c'.repeat(64), policyHash: 'd'.repeat(64), jobTypeId: 'pw',
    rootDispatchId: 'dispatch_1', parentDispatchId: null, splitGroupId: null, splitSequence: null,
  });
  expect(managedAcceptanceId(actor.companyId, 'dispatch_1', 'invoice_1')).toHaveLength(64);
  expect(managedAcceptanceId(actor.companyId, 'dispatch_1', 'invoice_1'))
    .not.toBe(managedAcceptanceId(actor.companyId, 'dispatch_1', 'invoice_2'));
});

test('legacy acceptance is unchanged when managed ticket series is not enabled or bound', () => {
  expect(managedAcceptanceFields({ ...base, company: {}, dispatch })).toBeNull();
  expect(managedAcceptanceFields({ ...base, dispatch: { ...dispatch, ticketSeriesId: undefined } })).toBeNull();
});

test('missing device or mismatched invoice, owner and series fail closed', () => {
  for (const changed of [
    { deviceId: '' },
    { actor: { ...actor, driverId: 'driver_2' } },
    { invoice: { ...invoice, dispatchId: 'other' } },
    { invoice: { ...invoice, invoiceSeriesId: H } },
    { dispatch: { ...dispatch, ticketSeriesId: 'display-only' } },
  ]) expect(() => managedAcceptanceFields({ ...base, ...changed })).toThrow();
});

test('a root proof cannot authorize a split child or transfer', () => {
  for (const changed of [
    { dispatch: { ...dispatch, splitGroupId: 'group_1', splitSequence: 2 } },
    { dispatch: { ...dispatch, parentDispatchId: 'parent_1' } },
    { invoice: { ...invoice, transferRequestId: 'request_1' } },
  ]) expect(() => managedAcceptanceFields({ ...base, ...changed })).toThrow();
});

test('new acceptance creates once; exact retry reads immutable proof without rewriting', async () => {
  const proofId = managedAcceptanceId(actor.companyId, base.dispatchId, base.invoiceDocId);
  const proofPath = `managed_job_acceptances/${proofId}`;
  const stored = new Map<string, Record<string, unknown>>([['invoices/invoice_1', invoice]]);
  const writes: string[] = [];
  const createdAt = admin.firestore.Timestamp.now();
  const db = { collection: (name: string) => ({ doc: (docId: string) => ({ path: `${name}/${docId}` }) }) };
  const tx = {
    get: async (ref: { path: string }) => ({ exists: stored.has(ref.path),
      data: () => stored.get(ref.path), createTime: createdAt, updateTime: createdAt }),
    create: (ref: { path: string }, row: Record<string, unknown>) => { writes.push(ref.path); stored.set(ref.path, row); },
  };
  await stageManagedAcceptanceProof(tx as unknown as admin.firestore.Transaction,
    db as unknown as admin.firestore.Firestore, base);
  expect(writes).toEqual([proofPath]);
  await stageManagedAcceptanceProof(tx as unknown as admin.firestore.Transaction,
    db as unknown as admin.firestore.Firestore, { ...base, result: 'already_accepted' });
  expect(writes).toEqual([proofPath]);
  await expect(stageManagedAcceptanceProof(tx as unknown as admin.firestore.Transaction,
    db as unknown as admin.firestore.Firestore, { ...base, result: 'already_accepted', deviceId: 'other_device' }))
    .rejects.toThrow('managed_acceptance_replay_conflict');
});

test('already accepted managed row without protected proof cannot be backfilled', async () => {
  const db = { collection: (name: string) => ({ doc: (docId: string) => ({ path: `${name}/${docId}` }) }) };
  const tx = { get: async (ref: { path: string }) => ({ exists: ref.path === 'invoices/invoice_1',
    data: () => ref.path === 'invoices/invoice_1' ? invoice : undefined }),
    create: () => { throw Error('must not create'); } };
  await expect(stageManagedAcceptanceProof(tx as unknown as admin.firestore.Transaction,
    db as unknown as admin.firestore.Firestore, { ...base, result: 'already_accepted' }))
    .rejects.toThrow('managed_acceptance_proof_missing');
});
