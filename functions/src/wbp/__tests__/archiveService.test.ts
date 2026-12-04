import {createHash} from 'crypto';
const mockStore = new Map<string, any>();
let mockTransactions = Promise.resolve();
class Ref {
  constructor(public path: string) {}
  collection(name: string) {return new Col(this.path + '/' + name);}
  async get() {return snap(this.path);}
  async create(data: any) {if(mockStore.has(this.path))throw Error('exists');mockStore.set(this.path,data);}
}
class Col {
  constructor(public path: string) {} doc(id: string) {return new Ref(this.path + '/' + id);}
  where(field:string,op:string,value:any){return new Query(this.path).where(field,op,value);}
}
class Query {
  filters:Array<[string,string,any]>=[];max=1000;
  constructor(public path:string){}
  where(field:string,op:string,value:any){this.filters.push([field,op,value]);return this;}
  orderBy(){return this;}limit(n:number){this.max=n;return this;}startAfter(){return this;}
  async get(){return {docs:[...mockStore.entries()].filter(([key,data])=>key.startsWith(this.path+'/')&&!key.slice(this.path.length+1).includes('/')&&
    this.filters.every(([field,op,value])=>op==='=='?data[field]===value:op==='>='?data[field]>=value:data[field]<value))
    .slice(0,this.max).map(([key,data])=>({id:key.slice(this.path.length+1),data:()=>data,get:(field:string)=>data[field]}))};}
}
function snap(path: string) {return {exists:mockStore.has(path),data:()=>mockStore.get(path)};}
const mockDb = {collection:(name:string)=>new Col(name),runTransaction:(fn:any)=>{
  const run=mockTransactions.then(async()=>{
    const writes:Array<()=>void>=[];
    const tx={get:async(ref:Ref)=>snap(ref.path),create:(ref:Ref,data:any)=>writes.push(()=>{if(mockStore.has(ref.path))throw Error('exists');mockStore.set(ref.path,data);}),
      set:(ref:Ref,data:any)=>writes.push(()=>mockStore.set(ref.path,data)),update:(ref:Ref,data:any)=>writes.push(()=>mockStore.set(ref.path,{...mockStore.get(ref.path),...data}))};
    const result=await fn(tx);writes.forEach(write=>write());return result;
  });mockTransactions=run.then(()=>undefined,()=>undefined);return run;
}};
jest.mock('firebase-admin',()=>({firestore:Object.assign(()=>mockDb,{FieldPath:{documentId:()=> '__name__'}})}));
jest.mock('../../security/independentDispatchAuthority',()=>({requireIndependentDispatchAuthority:async(uid:string)=>{
  if(uid!=='trusted-test')throw Object.assign(Error('denied'),{code:'permission-denied'});return {uid,companyId:'test-company'};
}}));
jest.mock('../../security/trustedStaffAuthority',()=>({requireTrustedCompanyCapability:async(uid:string)=>{
  if(uid!=='trusted-test')throw Error('denied');return {uid,companyId:'test-company'};
}}));
import {acceptWbpCapture,authorizeWbpArchive,createWbpPairing,exchangeWbpPairing,wbpTicketDevice,
  registerWbpCaptureDevice,acceptWbpCarrierCapture,wbpCarrierPolicy,companyWbpCapturePolicy,bindWbpCarrierAccess,listWbpCarrierAccess,searchWbpArchive} from '../archiveService';
import {carrierIdentity} from '../carrierIdentity';
const deviceId='12345678-1234-1234-1234-123456789abc', secret='0'.repeat(64);
const authorization='Bearer '+deviceId+'.'+secret;
const capture={schemaVersion:1,provider:'patchcmd',ticketId:'22345678-1234-1234-1234-123456789abc',ticketNumber:'TEST-1',loadId:'pickup-1',
  capturedAtUTC:'2026-12-03T08:00:00Z',stage:'pickup',haulingCompany:'Test Hauler',wellName:'Test Well',topLevelFeet:null,bottomLevelFeet:null,
  barrelsPulled:140,actualPickupTimeUTC:null,startedAtUTC:'2026-12-03T07:00:00Z',completedAtUTC:null,notes:'',driverName:'Test Driver'};
beforeEach(()=>{mockStore.clear();mockTransactions=Promise.resolve();process.env.WBP_REGISTER_ENABLED='true';
  jest.useFakeTimers().setSystemTime(new Date('2026-12-03T09:00:00Z'));
  mockStore.set('companies/test-company',{status:'active'});
  // Explicit test-company opt-in; absence of this record is tested separately below.
  mockStore.set('wbp_company_capture/test-company',{enabled:true,enabledAtUTC:'2026-12-03T06:00:00.000Z'});
  for (const printedName of ['Test Hauler','Brand New Hauler LLC','Test Hauler LLC']) {
    mockStore.set('wbp_carrier_access/'+carrierIdentity(printedName).key,
      {companyId:'test-company',printedName,verified:true,enabled:true});
  }

  mockStore.set('wbp_devices/'+deviceId,{enabled:true,companyId:'test-company',enrolledAtUTC:'2026-12-03T06:00:00Z',
    credentialHash:createHash('sha256').update('wbp-device/v1/'+secret).digest('hex')});});
afterEach(()=>{delete process.env.WBP_REGISTER_ENABLED;delete process.env.WBP_CARRIER_CAPTURE_ENABLED;jest.useRealTimers();});
const anonymous={deviceId:'92345678-1234-1234-1234-123456789abc',deviceSecret:'9'.repeat(64),captureStartedAtUTC:'2026-12-03T06:00:00.000Z'};
const anonBearer='Bearer '+anonymous.deviceId+'.'+anonymous.deviceSecret;
test('toggle capture registers without a WB account/code and admits the first offline captures',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';
  await registerWbpCaptureDevice(anonymous);await registerWbpCaptureDevice(anonymous);
  expect(mockStore.get('wbp_devices/'+anonymous.deviceId).companyId).toBeUndefined();
  expect(mockStore.get('wbp_devices/'+anonymous.deviceId).mode).toBe('carrier-write-only');
  expect(JSON.stringify([...mockStore.values()])).not.toContain(anonymous.deviceSecret);
  const first=await acceptWbpCarrierCapture({...capture,haulingCompany:'Brand New Hauler LLC'},anonBearer);
  expect(first.status).toBe('recorded');
  expect((await acceptWbpCarrierCapture({...capture,haulingCompany:'Brand New Hauler LLC'},anonBearer)).status).toBe('duplicate');
  expect([...mockStore.keys()].filter(k=>k.startsWith('wbp_archive_carriers/')&&k.includes('/loads/')&&!k.includes('/revisions/'))).toHaveLength(1);
  expect([...mockStore.keys()].some(k=>k.startsWith('wbp_archive_companies/'))).toBe(false);
  expect([...mockStore.keys()].some(k=>/review/i.test(k))).toBe(false);
  await expect(registerWbpCaptureDevice({...anonymous,deviceSecret:'8'.repeat(64)})).rejects.toMatchObject({code:'permission-denied'});
});
test('carrier capture is separately gated and missing carrier is never guessed',async()=>{
  await expect(registerWbpCaptureDevice(anonymous)).rejects.toMatchObject({code:'failed-precondition'});
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';await registerWbpCaptureDevice(anonymous);
  await expect(acceptWbpCarrierCapture({...capture,haulingCompany:''},anonBearer)).rejects.toThrow();
  await expect(acceptWbpCapture(capture,anonBearer)).rejects.toThrow();
  expect([...mockStore.keys()].some(k=>k.includes('/loads/'))).toBe(false);
});
test('a newly printed in-progress ticket is captured even when its job started before opt-in',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';
  await registerWbpCaptureDevice({...anonymous,captureStartedAtUTC:'2026-12-03T08:00:00.000Z'});
  const result=await acceptWbpCarrierCapture(capture,anonBearer);
  expect(result.status).toBe('recorded');
  const row=[...mockStore.entries()].find(([key])=>key.includes('/loads/')&&!key.includes('/revisions/'))![1];
  expect(row.capture.startedAtUTC).toBe('2026-12-03T07:00:00.000Z');
  expect(row.capture.actualPickupTimeUTC).toBeNull();
});
test('changed printed carriers form separate groups; no alias is guessed or company access granted',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';await registerWbpCaptureDevice(anonymous);
  const first=await acceptWbpCarrierCapture(capture,anonBearer);
  const second=await acceptWbpCarrierCapture({...capture,haulingCompany:'Test Hauler LLC'},anonBearer);
  expect(first.carrierKey).not.toBe(second.carrierKey);
  expect(mockStore.get('wbp_carrier_access/'+first.carrierKey).verified).toBe(true);
});
test('printed name and staff role cannot claim private groups; verified platform grant is required',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';await registerWbpCaptureDevice(anonymous);await acceptWbpCarrierCapture(capture,anonBearer);
  const key=carrierIdentity(capture.haulingCompany).key;
  mockStore.delete('wbp_carrier_access/'+key);
  const staff={auth:{uid:'trusted-test',token:{}},data:{companyId:'test-company',printedName:capture.haulingCompany,authorizationVerified:true}};
  await expect(bindWbpCarrierAccess(staff)).rejects.toMatchObject({code:'permission-denied'});
  const filter={startUTC:'2026-12-03T00:00:00Z',endUTC:'2026-12-04T00:00:00Z',timeZone:'UTC',timeBasis:'startedAtUTC',well:'',destination:'',search:''};
  await expect(searchWbpArchive({...staff,data:{companyId:'test-company',carrierKey:key,filter}})).rejects.toMatchObject({code:'permission-denied'});
  mockStore.set('platform_admins/platform-test',{enabled:true,policyVersion:1});
  const root={...staff,auth:{uid:'platform-test',token:{wellbuiltAdmin:true}}};
  await expect(bindWbpCarrierAccess({...root,data:{...root.data,authorizationVerified:false}})).rejects.toMatchObject({code:'invalid-argument'});
  await bindWbpCarrierAccess(root);
  expect((await listWbpCarrierAccess(staff)).carriers).toContainEqual({key,printedName:capture.haulingCompany});
  const result=await searchWbpArchive({...staff,data:{companyId:'test-company',carrierKey:key,filter}});
  expect(result.rows).toHaveLength(1);expect(result.rows[0].companyId).toBe('test-company');
  mockStore.set('companies/other-company',{status:'active'});
  await expect(bindWbpCarrierAccess({...root,data:{...root.data,companyId:'other-company'}})).rejects.toMatchObject({code:'already-exists'});
});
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


test('company capture is off by default; lookup is minimal and cannot claim account access',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';
  mockStore.delete('wbp_company_capture/test-company');
  const key=carrierIdentity(capture.haulingCompany).key;
  const policy=await wbpCarrierPolicy({carrierKey:key});
  expect(policy.enabled).toBe(false);expect(policy).not.toHaveProperty('companyId');
  await registerWbpCaptureDevice(anonymous);
  await expect(acceptWbpCarrierCapture(capture,anonBearer)).rejects.toMatchObject({code:'permission-denied'});
  expect([...mockStore.keys()].some(k=>k.includes('/loads/'))).toBe(false);
});
test('company switch validates authority, scope and input; off immediately denies older uploads',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';
  const admin={auth:{uid:'trusted-test',token:{}},data:{companyId:'test-company',enabled:false}};
  await expect(companyWbpCapturePolicy({...admin,auth:null})).rejects.toMatchObject({code:'unauthenticated'});
  await expect(companyWbpCapturePolicy({...admin,data:{companyId:'other-company',enabled:true}})).rejects.toMatchObject({code:'permission-denied'});
  await expect(companyWbpCapturePolicy({...admin,data:{companyId:'test-company',enabled:'true'}})).rejects.toMatchObject({code:'invalid-argument'});
  await companyWbpCapturePolicy(admin);
  expect((await wbpCarrierPolicy({carrierKey:carrierIdentity(capture.haulingCompany).key})).enabled).toBe(false);
  await registerWbpCaptureDevice(anonymous);
  await expect(acceptWbpCarrierCapture(capture,anonBearer)).rejects.toMatchObject({code:'permission-denied'});
  await expect(acceptWbpCapture(capture,authorization)).rejects.toMatchObject({code:'permission-denied'});
  await companyWbpCapturePolicy({...admin,data:{companyId:'test-company',enabled:true}});
  expect((await wbpCarrierPolicy({carrierKey:carrierIdentity(capture.haulingCompany).key})).enabled).toBe(true);
  await expect(acceptWbpCarrierCapture(capture,anonBearer)).rejects.toMatchObject({code:'permission-denied'});
  const current={...capture,capturedAtUTC:'2026-12-03T09:00:00Z'};
  expect((await acceptWbpCarrierCapture(current,anonBearer)).status).toBe('recorded');
  mockStore.set('companies/test-company',{status:'inactive'});
  expect((await wbpCarrierPolicy({carrierKey:carrierIdentity(capture.haulingCompany).key})).enabled).toBe(false);
});

test('unlinked, disabled or inactive carriers never receive an automatic capture grant',async()=>{
  process.env.WBP_CARRIER_CAPTURE_ENABLED='true';
  const key=carrierIdentity('Unlinked Hauler').key;
  expect((await wbpCarrierPolicy({carrierKey:key})).enabled).toBe(false);
  const linked=carrierIdentity(capture.haulingCompany).key;
  mockStore.set('wbp_carrier_access/'+linked,{companyId:'test-company',verified:true,enabled:false});
  expect((await wbpCarrierPolicy({carrierKey:linked})).enabled).toBe(false);
  await expect(companyWbpCapturePolicy({auth:{uid:'untrusted',token:{}},data:{companyId:'test-company',enabled:true}})).rejects.toThrow();
});
