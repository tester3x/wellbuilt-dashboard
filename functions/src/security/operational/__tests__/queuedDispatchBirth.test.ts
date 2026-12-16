jest.mock('firebase-functions/v2/https', () => ({ onCall: (_options: unknown, handler: unknown) => handler,
  HttpsError: class extends Error { constructor(public code: string, message: string) { super(message); } } }));
jest.mock('firebase-admin', () => ({ firestore: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'COMMIT_TIME' } }));
jest.mock('../../requireDriverAuth', () => ({ requireSecureDriver: async () => ({ companyId: 'company', driverId: 'driver' }) }));
jest.mock('../dispatchPacketPin', () => ({ parsePacketRef: () => ({ ok: true, packetRef: {} }) }));
jest.mock('../dispatchPinRuntime', () => ({ loadAuthorizedWellCatalog: async () => ({ok:true,names:[],ambiguous:[]}), checkWell: () => ({ ok: true }),
  loadVerifiedRevision: async () => ({ ok: true, envelope: {} }) }));
jest.mock('../createDriverDispatch', () => ({ ...jest.requireActual('../createDriverDispatch'),
  driverMayJoinProject: () => true, evaluateDriverDispatchBirth: jest.fn() }));
import * as admin from 'firebase-admin';
import { evaluateDriverDispatchBirth } from '../createDriverDispatch';
import { createDriverDispatchIfAbsent } from '../../createDriverDispatchCallable';

test('creation writes assignment and immutable birth in one transaction; lost-ack replay never backfills birth', async () => {
  const writes: any[] = [];
  let exists = false;
  const doc = (collection: string, id: string) => ({ path: `${collection}/${id}` });
  (admin.firestore as unknown as jest.Mock).mockReturnValue({
    collection: (name: string) => ({ doc: (id: string) => doc(name, id),
      where: () => ({ path: `${name}/query` }) }),
    runTransaction: async (run: any) => run({
      get: async (ref: any) => ref.path === 'dispatches/query' ? { docs: [] }
        : ({ exists: ref.path === 'dispatches/job' && exists, data: () => ({}) }),
      create: (ref: any, data: any) => writes.push({ path: ref.path, data }),
      set: (ref: any, data: any) => writes.push({ path: ref.path, data }),
    }),
  });
  (evaluateDriverDispatchBirth as jest.Mock).mockReturnValue({ ok: true, result: 'created', fields: { status: 'pending' } });
  const invoke = createDriverDispatchIfAbsent as unknown as (request: any) => Promise<any>;
  await invoke({ data: { dispatchId: 'job', record: {}, packetRef: {} } });
  expect(writes).toEqual(expect.arrayContaining([
    { path: 'dispatches/job', data: { status: 'pending', assignedAt: 'COMMIT_TIME', driverCreateAssignedAt: 'COMMIT_TIME' } },
    { path: 'driver_dispatch_births/job', data: { dispatchId: 'job', companyId: 'company', driverId: 'driver', assignedAt: 'COMMIT_TIME' } },
  ]));
  expect(writes.some(row => row.path.startsWith('driver_commitments/'))).toBe(true);
  writes.length = 0; exists = true;
  (evaluateDriverDispatchBirth as jest.Mock).mockReturnValue({ ok: true, result: 'already_exists' });
  expect(await invoke({ data: { dispatchId: 'job', record: {}, packetRef: {} } })).toMatchObject({ result: 'already_exists' });
  expect(writes).toEqual([]);
});

test('driver birth validates both series against enabled company, kind and active state', async () => {
  const writes: any[] = [];
  const ticketId = 'a'.repeat(64), invoiceId = 'b'.repeat(64);
  const docs: Record<string, Record<string, unknown>> = {
    'companies/company': {managedTicketSeriesEnabled: true, managedInvoiceSeriesEnabled: true},
    [`numberSeries/${ticketId}`]: {id: ticketId, companyId: 'company', kind: 'ticket', active: true},
    [`numberSeries/${invoiceId}`]: {id: invoiceId, companyId: 'company', kind: 'invoice', active: true},
  };
  (admin.firestore as unknown as jest.Mock).mockReturnValue({
    collection: (name: string) => ({doc: (id: string) => ({path: `${name}/${id}`}),
      where: () => ({path: `${name}/query`})}),
    runTransaction: async (run: any) => run({
      get: async (ref: any) => ref.path === 'dispatches/query' ? {docs: []}
        : ({exists: !!docs[ref.path], data: () => docs[ref.path]}),
      create: (ref: any, data: any) => writes.push({path: ref.path, data}),
      set: (ref: any, data: any) => writes.push({path: ref.path, data}),
    }),
  });
  (evaluateDriverDispatchBirth as jest.Mock).mockReturnValue({ok: true, result: 'create',
    fields: {ticketSeriesId: ticketId, invoiceSeriesId: invoiceId}});
  const invoke = createDriverDispatchIfAbsent as unknown as (request: any) => Promise<any>;
  await invoke({data: {dispatchId: 'job', record: {}, packetRef: {}}});
  expect(writes.some(row => row.path === 'dispatches/job')).toBe(true);
  writes.length = 0;
  docs[`numberSeries/${invoiceId}`].active = false;
  await expect(invoke({data: {dispatchId: 'job2', record: {}, packetRef: {}}})).rejects.toThrow('invoice_series_unavailable');
  expect(writes).toEqual([]);
  docs[`numberSeries/${invoiceId}`].active = true;
  docs[`numberSeries/${invoiceId}`].companyId = 'other';
  await expect(invoke({data: {dispatchId: 'job3', record: {}, packetRef: {}}})).rejects.toThrow('invoice_series_unavailable');
  expect(writes).toEqual([]);
});
