jest.mock('firebase-functions/v2/https', () => ({
  onCall: (_options: unknown, handler: unknown) => handler,
  HttpsError: class extends Error { constructor(public code: string, message: string) { super(message); } },
}));
jest.mock('firebase-admin', () => ({ database: jest.fn(), firestore: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'fixture-time' } }));
jest.mock('../../../../../src/lib/firebase', () => ({ getFirestoreDb: () => ({}) }));
jest.mock('../../../../../src/lib/companySettings', () => ({ JOB_TYPE_ALIASES: {} }));
jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({path: name}),
  doc: (_db: unknown, name: string, id: string) => ({path: name + '/' + id}),
  query: (ref: unknown) => ref,
  where: jest.fn(),
  orderBy: jest.fn(),
  Timestamp: {fromDate: (date: Date) => date},
  getDoc: jest.fn(),
  getDocs: jest.fn(),
}));

import * as admin from 'firebase-admin';
import { getDoc, getDocs } from 'firebase/firestore';
import { createDriverDispatchIfAbsent } from '../../createDriverDispatchCallable';
import { acceptDriverDispatch } from '../../acceptDriverDispatchCallable';
import { upsertDriverDispatch, upsertDriverInvoice } from '../invoiceOps';
import { REVISION_COLLECTION, persistJobPacketRevision, validatePublishInput } from '../jobPacketRevisionStore';
import { fetchBillingData } from '../../../../../src/lib/billing';
import { filterTestWells, generateInvoiceJSON, groupInvoiceData } from '../../../../../src/lib/billingExport';

type Row = Record<string, unknown>;
type Ref = {path: string; by?: string; value?: unknown};
const companyId = 'fixture-hauler';
const driverId = 'fixture-driver';
const dispatchId = 'fixture-job';
const invoiceId = 'fixture-invoice';
const label = 'Pad 372';
const packetRef = {packageId: 'water-hauling', revision: 1};
const auth = {uid: 'fixture-user', token: {kind: 'driver', companyId, driverId}};
const create = createDriverDispatchIfAbsent as unknown as (request: {auth?: typeof auth; data: Row}) => Promise<unknown>;
const accept = acceptDriverDispatch as unknown as typeof create;
const saveInvoice = upsertDriverInvoice as unknown as typeof create;
const updateDispatch = upsertDriverDispatch as unknown as typeof create;
const pad = {wellName: label, ndicWellName: label, operator: 'Synthetic Operator', jobTypeId: 'service-work'};
const pwWell = {wellName: 'Fixture 1', ndicWellName: 'FIXTURE 1-01H', jobTypeId: 'pw'};
const rows = new Map<string, Row>();

const snapshot = (key: string) => ({id: key.split('/').at(-1), exists: rows.has(key), data: () => rows.get(key)});
const documents = ({path, by, value}: Ref) => [...rows.keys()]
  .filter(key => key.startsWith(path + '/') && (!by || rows.get(key)?.[by] === value))
  .map(snapshot);

beforeEach(async () => {
  rows.clear();
  (admin.database as unknown as jest.Mock).mockReturnValue({ref: (key: string) => ({
    once: async () => ({exists: () => true, val: () => key === 'well_config' ? {
      'Fixture 1': {companyId, ndicName: 'FIXTURE 1-01H'},
      'Private 1': {companyId: 'other-company', ndicName: 'PRIVATE 1-01H'},
      'Private 2': {companyId: 'other-company', ndicWellName: 'PRIVATE 2-01H'},
    } : {active: true}}),
  })});
  (admin.firestore as unknown as jest.Mock).mockReturnValue({
    collection: (path: string) => ({
      doc: (id: string) => ({id, path: path + '/' + id, get: async () => snapshot(path + '/' + id)}),
      where: (by: string, _operator: string, value: unknown) => ({path, by, value}),
      add: async (_row: Row) => ({}),
    }),
    doc: (path: string) => ({path}),
    runTransaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const writes: (() => void)[] = [];
      const store = ({path}: Ref, data: Row, merge = false) => writes.push(() => {
        rows.set(path, merge ? {...rows.get(path), ...data} : data);
      });
      const result = await run({
        get: async (ref: Ref) => ref.by ? {docs: documents(ref)} : snapshot(ref.path),
        create: (ref: Ref, data: Row) => store(ref, data),
        update: (ref: Ref, data: Row) => store(ref, data, true),
        set: (ref: Ref, data: Row, opts?: {merge?: boolean}) => store(ref, data, opts?.merge),
      });
      writes.forEach(write => write());
      return result;
    },
  });
  (getDoc as jest.Mock).mockImplementation(async ({path}) => snapshot(path));
  (getDocs as jest.Mock).mockImplementation(async (ref: Ref) => ({docs: documents(ref)}));
  const revision = validatePublishInput({
    packageId: packetRef.packageId, revision: 1, displayVersion: '1.0.0', industryId: 'oil-gas', segmentId: 'produced-water',
    capabilities: [{capabilityId: 'lifecycle', moduleVersion: 1, configuration: {}}],
    jobTypes: [
      {jobTypeId: 'pw', label: 'Production Water', capabilities: ['lifecycle']},
      {jobTypeId: 'service-work', label: 'Service Work', capabilities: ['lifecycle']},
    ],
    definition: {schemaVersion: 1, packetId: packetRef.packageId, industryId: 'oil-gas', segmentId: 'produced-water', label: 'Water Hauling'},
    policyRefs: [], supersedes: null,
  }, {companyId, publishedByUid: 'fixture-admin'});
  if (!revision.ok) throw Error(revision.reason);
  const persisted = await persistJobPacketRevision({
    getRevision: async id => rows.get(REVISION_COLLECTION + '/' + id) || null,
    getClaim: async () => null,
    createRevision: (id, row) => { rows.set(REVISION_COLLECTION + '/' + id, row); },
    createClaim: () => {},
  }, revision, 'fixture-time');
  if (!persisted.ok) throw Error(persisted.reason);
});

const createData = (record: Row) => ({auth, data: {dispatchId, packetRef, record}});

test('starts and closes Pad 372 with four waiting jobs and preserves them and the billing label', async () => {
  const waiting = [
    ['dplan_fixture1_01', {source: 'driver', driverPlanId: 'fixture1', driverPlanSlot: 1, driverPlanCount: 1}],
    ['dplan_fixture2_01', {source: 'driver', driverPlanId: 'fixture2', driverPlanSlot: 1, driverPlanCount: 1}],
    ['dplan_fixture3_01', {source: 'driver', driverPlanId: 'fixture3', driverPlanSlot: 1, driverPlanCount: 1}],
    ['load_fixture', {source: 'staff', dispatchLoadGroupId: 'lg_fixture'}],
  ] as const;
  for (const [id, fields] of waiting) rows.set('dispatches/' + id, {...pwWell, ...fields, companyId, driverId, status: 'pending'});
  const queuedBefore = waiting.map(([id]) => ['dispatches/' + id, {...rows.get('dispatches/' + id)}] as const);
  const dispatchKey = 'dispatches/' + dispatchId;
  await expect(create(createData(pad))).resolves.toMatchObject({result: 'created'});
  expect(rows.get(dispatchKey)).toMatchObject({wellName: label, ndicWellName: '', locationKind: 'service_site', status: 'pending'});
  await expect(create(createData(pad))).resolves.toMatchObject({result: 'already_exists'});
  await expect(create(createData({...pad, wellName: 'Pad 373', ndicWellName: 'Pad 373'}))).rejects.toThrow('conflict:wellName');

  const start = {dispatchId, invoiceDocId: invoiceId, targetStatus: 'in_progress'};
  await expect(accept({auth: {...auth, token: {...auth.token, driverId: 'other-driver'}}, data: start})).rejects.toMatchObject({code: 'permission-denied'});
  await expect(accept({auth, data: start})).resolves.toMatchObject({status: 'in_progress', result: 'accepted'});
  await expect(accept({auth, data: start})).resolves.toMatchObject({status: 'in_progress', result: 'already_accepted'});

  const invoice = {dispatchId, wellName: label, commodityType: 'Service Work', operator: pad.operator, totalHours: 2, date: '2026-12-16'};
  await saveInvoice({auth, data: {invoiceId, invoice: {...invoice, status: 'open'}}});
  const close = {invoiceId, invoice: {...invoice, status: 'closed'}};
  await expect(saveInvoice({auth, data: {...close, invoiceId: 'different-invoice'}})).rejects.toThrow('Service site invoice binding could not be verified');
  await expect(saveInvoice({auth, data: close})).resolves.toMatchObject({ok: true, invoiceId});
  await expect(saveInvoice({auth, data: close})).resolves.toMatchObject({ok: true, invoiceId});
  expect(rows.get('invoices/' + invoiceId)).toMatchObject({wellName: label, locationKind: 'service_site', status: 'closed', totalHours: 2});
  await saveInvoice({auth, data: {invoiceId, invoice: {notes: 'Fixture update'}}});
  expect(rows.get('invoices/' + invoiceId)).toMatchObject({wellName: label, locationKind: 'service_site', status: 'closed'});

  // A legacy invoice row alone cannot claim the exception in the test-well filter.
  rows.set('invoices/forged-invoice', {...rows.get('invoices/' + invoiceId), wellName: 'Pad 999'});
  const period = {type: 'custom' as const, label: 'Fixture', start: new Date('2026-12-14'), end: new Date('2026-12-20')};
  const summaries = await fetchBillingData(period, new Map(), companyId);
  const filtered = filterTestWells(summaries, new Set(['fixture 1']));
  expect(filtered.flatMap(summary => summary.lineItems.map(item => item.wellName))).toEqual([label]);
  const groups = groupInvoiceData(filtered, 'well_period');
  const config = {name: 'Synthetic Hauler'} as Parameters<typeof generateInvoiceJSON>[2];
  const json = JSON.parse(generateInvoiceJSON(groups, ['INV-001'], config, undefined, period, {}));
  expect(json.invoices[0].well).toBe(label);
  expect(json.invoices[0].lineItems[0]).toMatchObject({wellName: label, hours: 2});
  for (const [key, before] of queuedBefore) expect(rows.get(key)).toEqual(before);
});

test.each([
  {status: 'accepted'}, {status: 'in_progress'}, {status: 'paused'},
  {status: 'pending', startedAt: 'fixture-time'}, {status: 'pending_approval', invoiceDocId: 'existing-invoice'},
])('blocks self-start when another job is underway (%j)', async lifecycle => {
  const current = {...pwWell, source: 'staff', companyId, driverId, ...lifecycle};
  rows.set('dispatches/current', current);
  await expect(create(createData(pad))).rejects.toThrow('driver_commitment_conflict');
  expect(rows.has('dispatches/' + dispatchId)).toBe(false);
  expect(rows.get('dispatches/current')).toEqual(current);
});

test.each([
  { label: 'verified pre-pickup hard pause', pickup: false, explicit: true, starts: true },
  { label: 'legacy or soft pause', pickup: false, explicit: false, starts: false },
  { label: 'hard-pause request while carrying a load', pickup: true, explicit: true, starts: false },
])('driver creation and acceptance respect $label', async ({pickup, explicit, starts}) => {
  const currentId = 'fixture-first-pickup';
  const currentKey = 'dispatches/' + currentId;
  const currentInvoiceId = 'fixture-first-invoice';
  const start = (id: string, linkedInvoiceId: string) =>
    accept({auth, data: {dispatchId: id, invoiceDocId: linkedInvoiceId, targetStatus: 'in_progress'}});
  const stage = (driverStage: string, stageUpdatedAt: number, release = false) => updateDispatch({
    auth, data: {dispatchId: currentId, dispatch: {driverStage, stageUpdatedAt, ...(release ? {prePickupHardPause: true} : {})}},
  });
  await create({auth, data: {dispatchId: currentId, packetRef, record: pwWell}});
  await start(currentId, currentInvoiceId);
  await stage('en_route_pickup', 100);
  if (pickup) {
    await stage('on_site_pickup', 200);
    await stage('en_route_dropoff', 300);
  }
  await stage('paused', 400, explicit);
  const pausedBefore = {...rows.get(currentKey)};
  expect(pausedBefore).toMatchObject({
    status: 'in_progress', driverStage: 'paused', invoiceDocId: currentInvoiceId, prePickupHardPause: starts,
  });
  if (pickup) expect(pausedBefore.pickupReached).toBe(true);
  if (starts) {
    await expect(create(createData(pwWell))).resolves.toMatchObject({result: 'created', dispatchId});
    await expect(create(createData(pwWell))).resolves.toMatchObject({result: 'already_exists', dispatchId});
    await expect(start(dispatchId, invoiceId)).resolves.toMatchObject({result: 'accepted', status: 'in_progress'});
    await expect(start(currentId, currentInvoiceId)).rejects.toThrow('finish_current_load_before_starting_another');
  } else {
    await expect(create(createData(pwWell))).rejects.toThrow('driver_commitment_conflict');
    expect(rows.has('dispatches/' + dispatchId)).toBe(false);
  }
  expect(rows.get(currentKey)).toEqual(pausedBefore);
});

test.each([false, true])('only one of two staged jobs can start (Pad 372 first: %s)', async padFirst => {
  const otherDispatchId = 'other-job';
  await create(createData(pad));
  await create({auth, data: {dispatchId: otherDispatchId, packetRef, record: pwWell}});
  const first = padFirst ? dispatchId : otherDispatchId;
  const second = padFirst ? otherDispatchId : dispatchId;
  if (padFirst) rows.set('dispatches/' + second, {...rows.get('dispatches/' + second), source: 'staff'});
  const start = (id: string) => accept({auth, data: {dispatchId: id, invoiceDocId: id + '-invoice', targetStatus: 'in_progress'}});
  await expect(start(first)).resolves.toMatchObject({status: 'in_progress'});
  await expect(start(second)).rejects.toThrow('finish_current_load_before_starting_another');
  expect(rows.get('dispatches/' + second)).toMatchObject({status: 'pending'});
});

test.each(['pw', 'service-work'])('recognized well for %s still uses both well identities', async jobTypeId => {
  const record = {...pwWell, jobTypeId};
  await expect(create(createData(record))).resolves.toMatchObject({result: 'created'});
  expect(rows.get('dispatches/' + dispatchId)).toMatchObject(record);
  expect(rows.get('dispatches/' + dispatchId)).not.toHaveProperty('locationKind');
});

test.each([
  {...pad, jobTypeId: 'pw'},
  {...pad, serviceType: 'Production Water'},
  {...pad, splitGroupId: 'split-fixture', splitSequence: 1},
  {...pad, wellName: 'Private 1', ndicWellName: 'Private 1'},
  {...pad, wellName: 'Private  1', ndicWellName: ''},
  {...pad, wellName: 'PRIVATE 1-01H', ndicWellName: ''},
  {...pad, wellName: 'PRIVATE 2-01H', ndicWellName: ''},
  {...pad, ndicWellName: 'unrelated'},
])('keeps physical-well checks for ineligible service sites %#', async record => {
  await expect(create(createData(record))).rejects.toThrow('well_unauthorized:wellName');
  expect(rows.has('dispatches/' + dispatchId)).toBe(false);
});

test('rejects unauthenticated creation and a client-provided location classification', async () => {
  await expect(create({...createData(pad), auth: undefined})).rejects.toMatchObject({code: 'unauthenticated'});
  await expect(create(createData({...pad, locationKind: 'service_site'}))).rejects.toThrow('unexpected_field:locationKind');
});
