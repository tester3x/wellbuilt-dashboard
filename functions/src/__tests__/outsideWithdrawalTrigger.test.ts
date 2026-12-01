const read = jest.fn(), transaction = jest.fn();
const ref = jest.fn((path: string) => ({
  once: () => read(path), orderByChild: () => ({equalTo: () => ({once: () => read('history')})}), transaction,
}));
let handler: any;
jest.mock('firebase-admin', () => ({database: () => ({ref})}));
jest.mock('firebase-functions/v1', () => ({runWith: () => ({database: {ref: () => ({onCreate: (fn: any) => {handler = fn; return fn;}})}})}));
import '../watchdog/outsideWithdrawalTrigger';
const well = 'ICEMAN FED CTB';
const policy = {enabled: true, enabledAt: '2026-11-30T00:00:00Z', bankBblPerFoot: 60,
  rateMinutesPerFoot: 60, rateSource: 'frozen', calibrationVerified: false};
const row = (dateTimeUTC: string, tankLevelFeet: number) => ({wellName: well, dateTimeUTC, tankLevelFeet,
  bblsTaken: 160, source: 'whatsapp_watchdog', watchdogProvenance: {principalId: 'laptop-watchdog-v2', barrelSource: 'written'}});
beforeEach(() => {jest.clearAllMocks();read.mockImplementation(async p => ({val: () => p === 'history'
  ? {a: row('2026-11-30T01:00:00Z', 16)} : policy}));transaction.mockResolvedValue({committed: true});});
test('writes only separate ledger; deterministic transaction preserves first result on retries', async () => {
  const b = row('2026-11-30T03:00:00Z', 10), context = {params: {packetId: 'b'}};
  await handler({val: () => b}, context);await handler({val: () => b}, context);
  const writes = ref.mock.calls.map(c => c[0]).filter(p => p.startsWith('outside_hauler_withdrawals/'));
  expect(writes).toHaveLength(2);expect(writes[0]).toBe(writes[1]);
  expect(transaction.mock.calls[0][0](null)).toMatchObject({createsLoad: false, trainsFlowRate: false});
  const existing = {identity: 'existing'};expect(transaction.mock.calls[1][0](existing)).toBe(existing);
  expect(ref.mock.calls.map(c => c[0]).every(p => p.startsWith('outside_') || p.startsWith('well_config/') || p === 'packets/processed')).toBe(true);
});
test('disabled or unrelated well cannot read history or write anything', async () => {
  await handler({val: () => ({wellName: 'Gabriel 1'})}, {params: {packetId: 'b'}});
  expect(ref).not.toHaveBeenCalled();
  read.mockResolvedValue({val: () => ({...policy, enabled: false})});
  await handler({val: () => row('2026-11-30T03:00:00Z', 10)}, {params: {packetId: 'b'}});
  expect(read).toHaveBeenCalledTimes(1);expect(transaction).not.toHaveBeenCalled();
});
test('pre-activation reports do not backfill', async () => {
  await handler({val: () => row('2026-11-29T03:00:00Z', 10)}, {params: {packetId: 'b'}});
  expect(read).toHaveBeenCalledTimes(1);expect(transaction).not.toHaveBeenCalled();
});
test('write failure is surfaced for platform retry', async () => {
  transaction.mockRejectedValueOnce(Error('temporarily offline'));
  await expect(handler({val: () => row('2026-11-30T03:00:00Z', 10)}, {params: {packetId: 'b'}})).rejects.toThrow('temporarily offline');
});

test('shared bank opt-in suppresses outside-withdrawal inference before reading history',async()=>{
 read.mockImplementation(async(path:string)=>({val:()=>path.startsWith('well_config/')?{sharedPullAccounting:{enabled:true,version:1,enabledAt:policy.enabledAt,rateMinutesPerFoot:33}}:policy}));
 await handler({val:()=>row('2026-11-30T03:00:00Z',10)},{params:{packetId:'b'}});
 expect(transaction).not.toHaveBeenCalled();expect(ref.mock.calls.some(c=>c[0]==='packets/processed')).toBe(false);
});
