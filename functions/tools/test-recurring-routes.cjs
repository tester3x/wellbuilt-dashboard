const assert=require('node:assert/strict');
const admin=require('firebase-admin');
let mode=true,profile={companyId:'co'},reads=0;
const card={pickup:'Site',destination:'Plant',activity:'Production Water',operator:'Operator'};
const raw=JSON.stringify({entries:[{key:'r:deleted',value:null},{key:'t:private',value:card},{key:'r:test',value:{...card,internal:'omit'}}]});
const id='00000000-0000-0000-0000-000000000001';
const db={doc:path=>({get:async()=>({data:()=>path==='companies/co'?{liveDispatchSync:mode}:undefined})}),
  collection:name=>({doc:key=>({get:async()=>{reads++;assert.equal(key,'co:'+id);assert.equal(name,'wbt_private_route_books');return {data:()=>({book:raw})}}})})};
Object.defineProperty(admin,'firestore',{value:()=>db});
Object.defineProperty(admin,'database',{value:()=>({ref:()=>({once:async()=>({val:()=>profile})})})});
const staff=require('../lib/security/trustedStaffAuthority');
staff.requireTrustedCompanyCapability=async(uid,cap)=>{assert.equal(cap,'viewDispatch');return {companyId:'co'}};
const {staffListRecurringRoutes,recurringCards}=require('../lib/security/dispatchRecurringRoutes');
const call=(companyId='co',driverIds=[id])=>staffListRecurringRoutes.run({auth:{uid:'fixture',token:{}},data:{companyId,driverIds}});
(async()=>{
 assert.deepEqual(recurringCards(raw),[card]);
 assert.deepEqual(recurringCards('{'),[]);
 await assert.rejects(staffListRecurringRoutes.run({data:{}}),e=>e.code==='unauthenticated');
 await assert.rejects(call('other'),e=>e.code==='permission-denied');
 await assert.rejects(call('co',['../other']),e=>e.code==='invalid-argument');
 for(mode of [false,null,undefined])assert.deepEqual((await call()).routes,{});
 mode=true;
 for(profile of [{companyId:'other'},{companyId:'co',active:false},null])assert.deepEqual((await call()).routes,{});
 assert.equal(reads,0);
 profile={companyId:'co',active:true};
 assert.deepEqual((await call('co',[id,id])).routes,{[id]:[card]});
 assert.equal(reads,1);
 console.log('PASS hybrid-only, driver roster, staff scope, redaction and deletion checks');
})().catch(error=>{console.error(error);process.exitCode=1});
