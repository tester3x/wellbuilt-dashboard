import * as admin from 'firebase-admin';
import { createHash } from 'crypto';
import { jsaOffShiftPeriod } from '../jsaOffShiftPeriod';

jest.mock('firebase-functions/v2/https', () => ({ onCall: (handler: unknown) => handler,
  HttpsError: class extends Error { constructor(public code: string, message: string) { super(message); } } }));
jest.mock('firebase-admin', () => ({ firestore: jest.fn() }));
jest.mock('../jsaReceiptCore', () => ({ parseAuthPrincipal: () => ({ ok: true,
  value: { uid: 'u', companyId: 'c', driverId: 'd', app: 'wbt' } }), requireAudience: () => ({ ok: true }) }));
jest.mock('../../security/operational/shiftAuthorityCallables', () => ({ resolveSubject: async () => ({ companyId: 'c', driverId: 'd' }) }));
jest.mock('../../security/operational/shiftAuthority', () => ({ shiftAuthorityPath: () => 'driver_shift_authority/d',
  decideResolve: (row?: { open?: boolean }) => ({ state: row?.open ? 'open' : 'none' }) }));

const period = 'a'.repeat(48);
const intent = { version: 1, intentId: 'close:invoice-1', companyId: 'c', driverId: 'd',
  invoiceId: 'invoice-1', dispatchId: 'dispatch-1', ticketIds: ['ticket-1'],
  jsa: { mode: 'per_shift', periodId: period, endPeriodId: period,
    endIntent: 'requested', obligation: 'required' } };
const activeId = createHash('sha256').update(JSON.stringify(['c', 'd'])).digest('hex');
const receiptId = createHash('sha256').update(JSON.stringify(['c', 'd', intent.intentId])).digest('hex');
const run = (body: unknown) => (jsaOffShiftPeriod as unknown as Function)({ data: body, auth: { uid: 'u', token: {} } });
let docs: Map<string, Record<string, unknown>>;
let writes: string[];

beforeEach(() => {
  writes = [];
  const workPeriod = { id: period, companyId: 'c', driverId: 'd', shiftId: null, state: 'open', createdAtMs: 100 };
  docs = new Map<string, Record<string, unknown>>([
    ['invoices/invoice-1', { companyId: 'c', driverId: 'd', dispatchId: 'dispatch-1', status: 'closed',
      ticketSummaries: [{ docId: 'ticket-1' }], closeEvidenceIntent: intent }],
    ['dispatches/dispatch-1', { companyId: 'c', driverId: 'd' }],
    ['companies/c', { jsaMode: 'per_shift' }],
    ['jsa_work_periods/' + period, workPeriod],
    ['jsa_active_work_periods/' + activeId, workPeriod],
    ['jsa_governed_requests/read-1', { companyId: 'c', driverId: 'd', jobRef: 'invoice-1',
      binding: { jsaPeriodId: period }, state: 'completed' }],
  ]);
  const snap = (path: string) => ({ exists: docs.has(path), data: () => docs.get(path) });
  const ref = (path: string) => ({ path });
  const collection = (name: string) => ({ doc: (id: string) => ref(name + '/' + id),
    where(field: string, _op: string, value: unknown) { return query(name, [[field, value]]); } });
  const query = (name: string, filters: Array<[string, unknown]>) => ({ name, filters,
    where(field: string, _op: string, value: unknown) { return query(name, [...filters, [field, value]]); },
    limit() { return this; } });
  (admin.firestore as unknown as jest.Mock).mockReturnValue({ doc: ref, collection,
    runTransaction: async (fn: Function) => {
      const pending: Array<[string, Record<string, unknown>]> = [];
      const result = await fn({ get: async (target: { path?: string; name?: string; filters?: Array<[string, unknown]> }) => {
        if (target.path) return snap(target.path);
        const rows = [...docs.entries()].filter(([path, data]) => path.startsWith(target.name + '/')
          && (target.filters || []).every(([field, value]) => field.split('.').reduce<any>((item, key) => item?.[key], data) === value));
        return { docs: rows.map(([path, data]) => ({ id: path.split('/')[1], data: () => data })), empty: rows.length === 0 };
      }, set: (target: { path: string }, data: Record<string, unknown>) => pending.push([target.path, data]),
      create: (target: { path: string }, data: Record<string, unknown>) => {
        if (docs.has(target.path)) throw Error('already exists');
        pending.push([target.path, data]);
      } });
      for (const [path, data] of pending) { docs.set(path, data); writes.push(path); }
      return result;
    } });
});

test('ends exact job period once and returns same receipt on retry', async () => {
  expect(await run({ operation: 'end_for_job', intent })).toMatchObject({ ended: true, alreadyEnded: false });
  expect(docs.get('jsa_work_periods/' + period)?.state).toBe('finalized');
  expect(docs.has('jsa_off_shift_end_receipts/' + receiptId)).toBe(true);
  const count = writes.length;
  expect(await run({ operation: 'end_for_job', intent })).toMatchObject({ ended: true, alreadyEnded: true });
  expect(writes).toHaveLength(count);
});

test('after a dispatch cut, explicit end closes the retained signed period once without touching work',async()=>{
  const shiftId='2026-11-01_100747';
  const activePath='jsa_active_work_periods/'+activeId;
  const periodPath='jsa_work_periods/'+period;
  const retained={...docs.get(periodPath),shiftId};
  docs.set(activePath,retained);
  docs.set(periodPath,retained);
  docs.set('driver_shift_authority/d',{lastClosedPeriodId:shiftId});
  expect(await run({operation:'read'})).toEqual({periodId:null}); // Job-summary contract.
  docs.set('driver_shift_authority/d',{open:true,lastClosedPeriodId:shiftId});
  await expect(run({operation:'end',periodId:period})).rejects.toThrow('No open');
  expect(writes).toHaveLength(0);
  docs.set('driver_shift_authority/d',{lastClosedPeriodId:shiftId});
  await expect(run({operation:'end',periodId:period})).resolves.toMatchObject({ended:true,periodId:period});
  expect(writes).toEqual([activePath,periodPath]);
  await expect(run({operation:'end',periodId:period})).resolves.toMatchObject({ended:true});
  expect(writes).toHaveLength(2);
  expect(docs.get('invoices/invoice-1')?.status).toBe('closed');
});

test('changed ticket or period cannot replay the receipt', async () => {
  await run({ operation: 'end_for_job', intent });
  await expect(run({ operation: 'end_for_job', intent: { ...intent, ticketIds: ['other'] } })).rejects.toThrow();
  await expect(run({ operation: 'end_for_job', intent: { ...intent,
    jsa: { ...intent.jsa, periodId: 'b'.repeat(48), endPeriodId: 'b'.repeat(48) } } })).rejects.toThrow();
});

test('missing job coverage or changed company policy cannot finalize', async () => {
  docs.delete('jsa_governed_requests/read-1');
  await expect(run({ operation: 'end_for_job', intent })).rejects.toMatchObject({ code: 'unavailable' });
  expect(writes).toEqual([]);
  docs.set('jsa_governed_requests/read-1', { companyId: 'c', driverId: 'd', jobRef: 'invoice-1',
    binding: { jsaPeriodId: period }, state: 'completed' });
  docs.set('companies/c', { jsaMode: 'off' });
  await expect(run({ operation: 'end_for_job', intent })).rejects.toThrow();
  expect(writes).toEqual([]);
});

test('foreign company, missing closed invoice, and prior finalization without receipt cannot claim success', async () => {
  await expect(run({ operation: 'end_for_job', intent: { ...intent, companyId: 'foreign' } })).rejects.toThrow();
  expect(writes).toEqual([]);
  docs.set('invoices/invoice-1', { ...docs.get('invoices/invoice-1'), status: 'open' });
  await expect(run({ operation: 'end_for_job', intent })).rejects.toMatchObject({ code: 'unavailable' });
  expect(writes).toEqual([]);
  docs.set('invoices/invoice-1', { ...docs.get('invoices/invoice-1'), status: 'closed' });
  docs.set('jsa_work_periods/' + period, { ...docs.get('jsa_work_periods/' + period), state: 'finalized' });
  await expect(run({ operation: 'end_for_job', intent })).rejects.toThrow();
  expect(writes).toEqual([]);
});

function afterShiftStart() {
  const path = 'jsa_work_periods/' + period;
  docs.set(path, { ...docs.get(path), state:'finalized', finalizedAtMs:300, finalizationReason:'shift_started' });
  docs.set('jsa_active_work_periods/' + activeId, { id:'b'.repeat(48), state:'open', shiftId:'new', driverId:'d', companyId:'c' });
  docs.set('driver_shift_authority/d', { open:true });
}
test('late job close acknowledges exact finalized history with zero writes, including on retry',async()=>{
  afterShiftStart();
  for (let i=0;i<2;i++) expect(await run({operation:'end_for_job',intent})).toEqual({
    ended:true,alreadyEnded:true,periodId:period,intentId:intent.intentId});
  expect(writes).toEqual([]);
  expect(docs.has('jsa_off_shift_end_receipts/'+receiptId)).toBe(false);
});
test.each(['different ticket','other driver','different period','missing coverage','current still open','missing invoice','shift period'])(
  'historical acknowledgment rejects %s',async reason=>{
    afterShiftStart();
    const path='jsa_work_periods/'+period;
    if(reason==='different ticket') docs.get('invoices/invoice-1')!.ticketSummaries=[{docId:'other'}];
    if(reason==='other driver') docs.get(path)!.driverId='other';
    if(reason==='different period') docs.get(path)!.id='x';
    if(reason==='missing coverage') docs.delete('jsa_governed_requests/read-1');
    if(reason==='current still open') docs.get('jsa_active_work_periods/'+activeId)!.id=period;
    if(reason==='missing invoice') docs.delete('invoices/invoice-1');
    if(reason==='shift period') docs.get(path)!.shiftId='old';
    await expect(run({operation:'end_for_job',intent})).rejects.toThrow();
    expect(writes).toEqual([]);
  });
