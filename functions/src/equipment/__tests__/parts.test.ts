const mockStore = new Map<string, Record<string, unknown>>();
const mockDriver = jest.fn(async (request: any) => ({uid:request.auth.uid,driverId:'driver-1',companyId:request.auth.token.companyId}));
const mockStaff = jest.fn(async (uid?:string) => {if(!uid)throw Object.assign(new Error('Sign in required'),{code:'unauthenticated'});return {uid,companyId:'demo'};});

jest.mock('firebase-functions/v2/https',()=>({
  HttpsError:class HttpsError extends Error { constructor(public code:string,message:string){super(message);} },
  onCall:(_options:unknown,handler:unknown)=>handler,
}));
jest.mock('../../security/requireDriverAuth',()=>({requireSecureDriver:(request:unknown)=>mockDriver(request)}));
jest.mock('../../security/trustedStaffAuthority',()=>({requireTrustedCompanyCapability:(uid:string)=>mockStaff(uid)}));
jest.mock('firebase-admin',()=>{
  const snapshot=(path:string)=>({exists:mockStore.has(path),data:()=>mockStore.get(path),id:path.split('/').pop()});
  const reference=(path:string):any=>({
    path,id:path.split('/').pop(),get:async()=>snapshot(path),
    set:async(value:Record<string,unknown>,opts?:{merge?:boolean})=>{mockStore.set(path,opts?.merge?{...mockStore.get(path),...value}:value);},
  });
  const collection=(path:string):any=>({
    doc:(id?:string)=>reference(`${path}/${id||'new-truck'}`),
    get:async()=>({docs:[...mockStore.keys()].filter(key=>key.startsWith(`${path}/`)&&key.slice(path.length+1).split('/').length===1).map(snapshot)}),
    where:(field:string,op:string,value:unknown)=>({path,field,value,get:async()=>({docs:[...mockStore.keys()].filter(key=>key.startsWith(`${path}/`)&&key.slice(path.length+1).split('/').length===1&&mockStore.get(key)?.[field]===value).map(snapshot)})}),
  });
  const database={collection,runTransaction:async(work:(tx:unknown)=>Promise<unknown>)=>work({
    get:(ref:{path:string;field?:string;get?:()=>Promise<unknown>})=>ref.field?ref.get?.():Promise.resolve(snapshot(ref.path)),
    set:(ref:{path:string},value:Record<string,unknown>,opts?:{merge?:boolean})=>{mockStore.set(ref.path,opts?.merge?{...mockStore.get(ref.path),...value}:value);},
    create:(ref:{path:string},value:Record<string,unknown>)=>{if(mockStore.has(ref.path))throw Error('exists');mockStore.set(ref.path,value);},
  })};
  return {firestore:()=>database};
});

import {eQuipmentParts} from '../parts';
const call=eQuipmentParts as unknown as (request:unknown)=>Promise<any>;
const request=(op:string,extra:Record<string,unknown>={},companyId='demo')=>({
  auth:{uid:'driver',token:{kind:'driver',companyId}},data:{op,...extra},
});
const root='companies/demo';
const cap={name:'Engine oil fill cap',category:'engine / lubrication',manufacturer:'Automann',partNumber:'572.4002',
  references:['4962608','4962608CUM'],dimensions:'1.875 in outer diameter',referencePrice:11.35,referencePriceDate:'2027-01-01'};
beforeEach(()=>{mockStore.clear();mockDriver.mockClear();mockStaff.mockClear();mockStore.set(`${root}/equipment/truck121`,{
  companyId:'demo',equipmentId:'truck121',equipmentTypeId:'truck',unitNumber:'121',active:true,
});});

test('catalog-only save is idempotent and creates no replacement event',async()=>{
  const first=await call(request('savePart',{equipmentId:'truck121',part:cap}));
  const second=await call(request('savePart',{equipmentId:'truck121',part:cap}));
  expect(first.part.id).toBe(second.part.id);
  const list=await call(request('list',{equipmentId:'truck121'}));
  expect(list.parts).toHaveLength(1);expect(list.replacements).toHaveLength(0);
  expect(list.parts[0].referencePrice).toBe(11.35);
});

test('ensure truck reuses existing unit without overwriting and creates missing one once',async()=>{
  const prior=mockStore.get(`${root}/equipment/truck121`);
  const existing=await call(request('ensureTruck',{unitNumber:'121'}));
  expect(existing.truck.equipmentId).toBe('truck121');
  expect(mockStore.get(`${root}/equipment/truck121`)).toBe(prior);
  const created=await call(request('ensureTruck',{unitNumber:'123'}));
  expect(created.truck.unitNumber).toBe('123');
  expect((await call(request('ensureTruck',{unitNumber:'123'}))).truck.equipmentId).toBe(created.truck.equipmentId);
});

test('same replacement event id counts once and corrections retain prior values',async()=>{
  const saved=await call(request('savePart',{equipmentId:'truck121',part:cap}));
  const input={eventId:'event1',equipmentId:'truck121',partId:saved.part.id,replacement:{date:'2027-01-01',quantity:1,actualCost:14}};
  await call(request('logReplacement',input));
  await call(request('logReplacement',input));
  let list=await call(request('list',{equipmentId:'truck121'}));
  expect(list.replacements).toHaveLength(1);expect(list.replacements[0].revision).toBe(1);
  await call(request('correctReplacement',{...input,replacement:{date:'2027-01-02',quantity:2,actualCost:16}}));
  list=await call(request('list',{equipmentId:'truck121'}));
  expect(list.replacements).toHaveLength(1);expect(list.replacements[0].revision).toBe(2);
  expect(list.replacements[0].corrections[0].previous.actualCost).toBe(14);
});

test('shared part association requires explicit confirmed fitment',async()=>{
  mockStore.set(`${root}/equipment/truck122`,{companyId:'demo',equipmentId:'truck122',equipmentTypeId:'truck',unitNumber:'122',active:true});
  const first=await call(request('savePart',{equipmentId:'truck121',part:cap}));
  await expect(call(request('savePart',{equipmentId:'truck122',part:cap}))).rejects.toMatchObject({code:'failed-precondition'});
  const second=await call(request('savePart',{equipmentId:'truck122',part:cap,confirmSharedFitment:true}));
  expect(second.part.id).toBe(first.part.id);
  expect(second.part.equipmentIds).toEqual(['truck121','truck122']);
});

test('cross-company, missing part and unauthenticated writes are rejected',async()=>{
  await expect(call(request('savePart',{equipmentId:'truck121',part:cap},'other'))).rejects.toMatchObject({code:'not-found'});
  await expect(call(request('logReplacement',{eventId:'event1',equipmentId:'truck121',partId:'absent',replacement:{date:'2027-01-01',quantity:1}}))).rejects.toMatchObject({code:'not-found'});
  await expect(call({data:{op:'savePart',equipmentId:'truck121',part:cap}})).rejects.toMatchObject({code:'unauthenticated'});
});
