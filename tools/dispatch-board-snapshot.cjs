const fs=require('fs'),path=require('path');
(async()=>{
 const lib=path.join(process.env.APPDATA,'npm/node_modules/firebase-tools/lib');
 await require(path.join(lib,'requireAuth')).requireAuth({project:'wellbuilt-sync',...require(path.join(lib,'auth')).getGlobalDefaultAccount()});
 const {Client}=require(path.join(lib,'apiv2'));
 const rt=new Client({urlPrefix:'https://wellbuilt-sync-default-rtdb.firebaseio.com',auth:true});
 const fire=new Client({urlPrefix:'https://firestore.googleapis.com',apiVersion:'v1',auth:true});
 const read=async p=>(await rt.get('/'+p+'.json')).body;
 const decode=v=>v.stringValue??v.booleanValue??(v.integerValue!==undefined?Number(v.integerValue):undefined)??v.doubleValue??(v.timestampValue?{$timestamp:v.timestampValue}:undefined)??(v.mapValue?Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,decode(x)])):undefined)??(v.arrayValue?(v.arrayValue.values||[]).map(decode):null);
 const query=async(collection,filter)=>{const r=await fire.post('/projects/wellbuilt-sync/databases/(default)/documents:runQuery',{structuredQuery:{from:[{collectionId:collection}],...(filter?{where:{fieldFilter:{field:{fieldPath:'companyId'},op:'EQUAL',value:{stringValue:'liquid-gold'}}}}:{})}});return r.body.filter(x=>x.document).map(x=>[x.document.name.split('/').pop(),Object.fromEntries(Object.entries(x.document.fields||{}).map(([k,v])=>[k,decode(v)]))]);};
 const [approved,profiles,wellConfig,outgoing,companies,jobs,packages]=await Promise.all([read('drivers/approved'),read('drivers/profiles'),read('well_config'),read('packets/outgoing'),query('companies',false),query('dispatches',true),query('job_packages',false)]);
 const {projectDashboardCatalog}=require('../functions/lib/security/dashboardCatalogProjection');
 const catalog=projectDashboardCatalog({approved,profiles,users:{},wellConfig,outgoing,caller:{companyId:'liquid-gold',isPlatformAdmin:false}});
 const company=companies.find(([id])=>id==='liquid-gold')?.[1];if(!company)throw Error('Company missing');
 const ids=[...new Set([...Object.keys(catalog.approved||{}),...Object.keys(catalog.profiles||{})])];
 const {decideResolve}=require('../functions/lib/security/operational/shiftAuthority');
 const shifts=[];for(const driverId of ids){try{const r=await fire.get('/projects/wellbuilt-sync/databases/(default)/documents/driver_shift_authority/'+encodeURIComponent(driverId));const d=Object.fromEntries(Object.entries(r.body.fields||{}).map(([k,v])=>[k,decode(v)]));const result=d.companyId==='liquid-gold'?decideResolve(d,{driverId,companyId:d.companyId}):{state:'unverifiable'};shifts.push({driverId,state:result.state,asOf:new Date().toISOString()});}catch(e){if(e.status!==404)throw e;shifts.push({driverId,state:'unverifiable'});}}
 const snapshot={capturedAt:new Date().toISOString(),companyId:'liquid-gold',catalog,company:Object.fromEntries(['id','name','activePackages','assignedOperators','customJobTypes'].map(k=>[k,k==='id'?'liquid-gold':company[k]])),jobs,packages,shifts};
 fs.writeFileSync('C:/dev/release-artifacts/dispatch-board-real-snapshot.json',JSON.stringify(snapshot));
 console.log(JSON.stringify({capturedAt:snapshot.capturedAt,wells:Object.keys(catalog.wellConfig||{}).length,drivers:ids.length,jobs:jobs.length,shifts:shifts.length}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});

