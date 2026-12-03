import {createHash} from 'crypto';
const mockStore = new Map<string, any>();
let mockTransactions = Promise.resolve();
class Ref {
  constructor(public path: string) {}
  collection(name: string) {return new Col(this.path + '/' + name);}
  async get() {return snap(this.path);}
  async create(data: any) {if(mockStore.has(this.path))throw Error('exists');mockStore.set(this.path,data);}
}
class Col {constructor(public path: string) {} doc(id: string) {return new Ref(this.path + '/' + id);}}
function snap(path: string) {return {exists:mockStore.has(path),data:()=>mockStore.get(path)};}
const mockDb = {collection:(name:string)=>new Col(name),runTransaction:(fn:any)=>{
  const run=mockTransactions.then(async()=>{
    const writes:Array<()=>void>=[];
    const tx={get:async(ref:Ref)=>snap(ref.path),create:(ref:Ref,data:any)=>writes.push(()=>{if(mockStore.has(ref.path))throw Error('exists');mockStore.set(ref.path,data);}),
      set:(ref:Ref,data:any)=>writes.push(()=>mockStore.set(ref.path,data)),update:(ref:Ref,data:any)=>writes.push(()=>mockStore.set(ref.path,{...mockStore.get(ref.path),...data}))};
    const result=await fn(tx);writes.forEach(write=>write());return result;
  });mockTransactions=run.then(()=>undefined,()=>undefined);return run;
}};
jest.mock('firebase-admin',()=>({firestore:()=>mockDb}));
jest.mock('../../security/independentDispatchAuthority',()=>({requireIndependentDispatchAuthority:async(uid:string)=>{
  if(uid!=='trusted-test')throw Object.assign(Error('denied'),{code:'permission-denied'});return {uid,companyId:'test-company'};
}}));
jest.mock('../../security/trustedStaffAuthority',()=>({requireTrustedCompanyCapability:async(uid:string)=>{
  if(uid!=='trusted-test')throw Error('denied');return {uid,companyId:'test-company'};
}}));
import {acceptWbpCapture,authorizeWbpArchive,createWbpPairing,exchangeWbpPairing,wbpTicketDevice} from '../archiveService';
const deviceId='12345678-1234-1234-1234-123456789abc', secret='0'.repeat(64);
const authorization='Bearer '+deviceId+'.'+secret;
const capture={schemaVersion:1,provider:'patchcmd',ticketId:'22345678-1234-1234-1234-123456789abc',ticketNumber:'TEST-1',loadId:'pickup-1',
  capturedAtUTC:'2026-12-03T08:00:00Z',stage:'pickup',haulingCompany:'Test Hauler',wellName:'Test Well',topLevelFeet:null,bottomLevelFeet:null,
  barrelsPulled:140,actualPickupTimeUTC:null,startedAtUTC:'2026-12-03T07:00:00Z',completedAtUTC:null,notes:'',driverName:'Test Driver'};
beforeEach(()=>{mockStore.clear();mockTransactions=Promise.resolve();process.env.WBP_REGISTER_ENABLED='true';
  jest.useFakeTimers().setSystemTime(new Date('2026-12-03T09:00:00Z'));
  mockStore.set('companies/test-company',{status:'active'});
  mockStore.set('wbp_devices/'+deviceId,{enabled:true,companyId:'test-company',enrolledAtUTC:'2026-12-03T06:00:00Z',
    credentialHash:createHash('sha256').update('wbp-device/v1/'+secret).digest('hex')});});
afterEach(()=>{delete process.env.WBP_REGISTER_ENABLED;jest.useRealTimers();});
test('HTTP delivery receipt is echoed only after archive admission',async()=>{
  let output:any, status=200;
  const deliveryId='a'.repeat(64);
  const req:any={method:'POST',headers:{},rawBody:Buffer.from('{}'),body:{action:'capture',capture,deliveryId},
    get:(name:string)=>name==='authorization'?authorization:undefined,is:()=>true};
  const res:any={on:()=>res,set:()=>res,status:(code:number)=>{status=code;return res;},json:(value:any)=>{output=value;return res;}};
  await wbpTicketDevice(req,res);
  expect(status).toBe(200);expect(output.deliveryId).toBe(deliveryId);expect(output.status).toBe('recorded');
  expect([...mockStore.keys()].filter(k=>k.includes('/loads/')&&!k.includes('/revisions/'))).toHaveLength(1);
  req.get=()=>undefined;await wbpTicketDevice(req,res);
  expect(status).toBe(401);expect(output.deliveryId).toBeUndefined();
});
test('feature remains off without the explicit deployment switch',async()=>{
  delete process.env.WBP_REGISTER_ENABLED;await expect(acceptWbpCapture(capture,authorization)).rejects.toMatchObject({code:'failed-precondition'});
});
test('concurrent reprints commit one load and one immutable revision',async()=>{
  const result=await Promise.all([acceptWbpCapture(capture,authorization),acceptWbpCapture(capture,authorization)]);
  expect(result.map(r=>r.status).sort()).toEqual(['duplicate','recorded']);
  expect([...mockStore.keys()].filter(k=>k.includes('/loads/')&&!k.includes('/revisions/'))).toHaveLength(1);
  expect([...mockStore.keys()].filter(k=>k.includes('/revisions/'))).toHaveLength(1);
  expect([...mockStore.keys()].some(k=>k.startsWith('tickets/')||k.startsWith('packets/'))).toBe(false);
});
test('a later correction preserves history while retaining one load',async()=>{
  await acceptWbpCapture(capture,authorization);
  expect((await acceptWbpCapture({...capture,barrelsPulled:160,capturedAtUTC:'2026-12-03T08:30:00Z'},authorization)).status).toBe('updated');
  expect([...mockStore.keys()].filter(k=>k.includes('/revisions/'))).toHaveLength(2);
  const rows=[...mockStore.entries()].filter(([k])=>k.includes('/loads/')&&!k.includes('/revisions/'));
  expect(rows).toHaveLength(1);expect(rows[0][1].capture.barrelsPulled).toBe(160);
});
test('revoked or forged device credentials cannot archive records',async()=>{
  await expect(acceptWbpCapture(capture,authorization.slice(0,-1)+'1')).rejects.toMatchObject({code:'unauthenticated'});
  mockStore.get('wbp_devices/'+deviceId).enabled=false;
  await expect(acceptWbpCapture(capture,authorization)).rejects.toMatchObject({code:'unauthenticated'});
});
test('pre-enrollment tickets acknowledge ignored without writing archive rows',async()=>{
  expect((await acceptWbpCapture({...capture,startedAtUTC:'2026-12-02T07:00:00Z'},authorization)).status).toBe('ignored_pre_enrollment');
  expect([...mockStore.keys()].some(k=>k.includes('/loads/'))).toBe(false);
});
test('staff cannot select another company or assert their own role',async()=>{
  await expect(authorizeWbpArchive({auth:{uid:'trusted-test',token:{}},data:{companyId:'other-company'}})).rejects.toMatchObject({code:'permission-denied'});
  await expect(authorizeWbpArchive({auth:{uid:'forged-admin',token:{}},data:{companyId:'test-company',role:'admin'}})).rejects.toThrow();
});
test('pairing is single-use, retry-safe for the same device, and stores only credential hashes',async()=>{
  const pair=await createWbpPairing({auth:{uid:'trusted-test',token:{}},data:{companyId:'test-company',label:'Test Device'}});
  const newId='32345678-1234-1234-1234-123456789abc',deviceSecret='2'.repeat(64);
  const input={code:pair.code,deviceId:newId,deviceSecret};
  expect(await exchangeWbpPairing(input)).toMatchObject({companyId:'test-company',deviceId:newId});
  expect(await exchangeWbpPairing(input)).toMatchObject({companyId:'test-company',deviceId:newId});
  await expect(exchangeWbpPairing({...input,deviceId:'42345678-1234-1234-1234-123456789abc'})).rejects.toMatchObject({code:'permission-denied'});
  expect(JSON.stringify([...mockStore.values()])).not.toContain(deviceSecret);
  expect(JSON.stringify([...mockStore.values()])).not.toContain(pair.code);
});
