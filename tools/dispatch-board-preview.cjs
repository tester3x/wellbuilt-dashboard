/** Isolated local UI preview. Actual Dispatch React page + local fake Firebase.
 * Never authenticates or sends network requests to production. */
const fs=require('fs'),path=require('path'),http=require('http'),cp=require('child_process'),ts=require('typescript');
const adminPreview=process.env.WB_ADMIN_PREVIEW==='1';
const root=process.cwd(),out=process.env.WB_DISPATCH_PREVIEW_DIR||'C:/dev/release-artifacts/dispatch-board-preview';fs.mkdirSync(out,{recursive:true});
let esbuild;try{esbuild=require('esbuild');}catch{const cache=path.join(cp.execFileSync('npm.cmd',['config','get','cache'],{encoding:'utf8',shell:true}).trim(),'_npx');const matches=fs.readdirSync(cache).map(n=>path.join(cache,n,'node_modules/esbuild/lib/main.js')).filter(fs.existsSync);matches.sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);esbuild=require(matches[0]);}
const imports=new Map();function walk(dir){for(const d of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,d.name);if(d.isDirectory())walk(f);else if(/\.[tj]sx?$/.test(f)){const source=ts.createSourceFile(f,fs.readFileSync(f,'utf8'),ts.ScriptTarget.Latest,true);source.forEachChild(n=>{if(ts.isImportDeclaration(n)&&n.moduleSpecifier.text?.startsWith('firebase/')){const mod=n.moduleSpecifier.text;imports.set(mod,imports.get(mod)||new Set());for(const el of n.importClause?.namedBindings?.elements||[])imports.get(mod).add(el.propertyName?.text||el.name.text);}});}}}walk(path.join(root,'src'));
const bootstrap=String.raw`
const now=Date.now(),date=new Date(now).toISOString();
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const approved=Object.fromEntries(ids.map((id,i)=>[id,{driverId:id,companyId:'liquid-gold',displayName:i?'Local Driver Two':'Local Driver One',legalName:i?'Local Driver Two':'Local Driver One',active:true}]));
const configs=Object.fromEntries(['LOCAL WELL A','LOCAL WELL B'].map((name,i)=>[name,{wellName:name,route:'Local test route',companyId:'liquid-gold',operator:'Local Operator',ndicName:name,ndicApiNo:'9900000000000'+i,maxLevel:20,bottomLevel:3,tanks:1,tankCapacity:400,tankHeight:20,pullBbls:140,avgFlowRateMinutes:120}]));
const statuses=Object.fromEntries(Object.keys(configs).map((wellName,i)=>[wellName,{wellName,currentLevel:'12\'0"',lastPullBottomLevel:'12\'0"',lastPullTopLevel:'19\'0"',lastPullBbls:'140',lastPullDateTimeUTC:new Date(now-1800000).toISOString(),flowRate:'2:00:00',timestampUTC:date,status:'success',wellDown:false}]));
const wells=Object.keys(configs).map((well_name,i)=>({well_name,api_no:'9900000000000'+i,operator:'Local Operator',latitude:47,longitude:-103}));
const swds=[{well_name:'LOCAL SWD',api_no:'99000000000999',operator:'Local Operator',latitude:47.1,longitude:-103.1,kind:'SWD'}];
const writes=[],jobs=[['local-existing',{companyId:'liquid-gold',driverId:ids[1],driverHash:ids[1],driverName:'Local Driver Two',wellName:'LOCAL WELL B',ndicWellName:'LOCAL WELL B',disposal:'LOCAL SWD',jobType:'pw',jobTypeId:'pw',status:'in_progress',driverStage:'at_pickup',priority:5,assignedBy:'local@example.invalid',assignedAt:{toDate:()=>new Date(now-3600000),toMillis:()=>now-3600000}}]];window.__dispatchPreview={writes,jobs,ids};
const snap=(records)=>({docs:records.map(([id,data])=>({id,data:()=>data,exists:()=>true})),forEach(fn){this.docs.forEach(fn)},empty:!records.length,size:records.length,exists:()=>false,data:()=>({})});
window.__fixture={user:{uid:'local-dispatch-review',role:new URLSearchParams(location.search).get('role')||'admin',companyId:'liquid-gold',email:'local@example.invalid'},company:{id:'liquid-gold',name:'LOCAL PREVIEW',activePackages:['water-hauling'],assignedOperators:['Local Operator']},
 sdk(mod,name,args){
  if(name==='httpsCallable')return async body=>{const call=args[1];if(call==='adminGetDashboardCatalog')return {data:{ok:true,companyId:'liquid-gold',approved,profiles:{},users:{},wellConfig:configs,wellStatus:statuses}};
   if(call==='adminGetWellPool')return {data:{ok:true,canViewWellPool:true,wellConfig:configs,wellStatus:statuses}};
   if(call==='getDispatchLocationCatalog')return {data:{wells,disposals:swds,freshWaterDepots:[],customLocations:[]}};
   if(call==='staffResolveCompanyDriverShifts')return {data:{companyId:'liquid-gold',asOf:date,results:ids.map(driverId=>({driverId,state:'open',asOf:date}))}};
   if(call==='staffWriteDispatch'){writes.push({call,body});return {data:{dispatchId:body.dispatchId||body.id||'local-created',ok:true}};}
   if(/Access|access/i.test(call))return {data:{companyId:'liquid-gold',enabled:false}};
   return {data:{ok:true,rows:[],items:[],companyId:'liquid-gold'}};
  };
  if(name==='getApps')return [];
  if(name==='collection'||name==='doc'||name==='ref')return {path:args.filter(x=>typeof x==='string').join('/')};
  if(name==='query')return args[0];
  if(name==='onSnapshot'){queueMicrotask(()=>args[1](snap(args[0]?.path==='dispatches'?jobs:[])));return ()=>{};}
  if(name==='getDocs')return Promise.resolve(snap(args[0]?.path==='job_packages'?[['water-hauling',{jobTypes:['Service Work','Pressure Wash']}]]:[]));
  if(name==='getDoc'||name==='getDocFromServer')return Promise.resolve({exists:()=>true,data:()=>window.__fixture.company});
  if(name==='get')return Promise.resolve({exists:()=>false,val:()=>null,forEach(){}});
  if(name==='setDoc'||name==='updateDoc'||name==='addDoc'||name==='deleteDoc'||name==='set'){writes.push({call:name,args});return Promise.resolve({id:'local-doc'});}
  if(name==='onValue'||name==='onAuthStateChanged')return ()=>{};
  if(name==='getAuth')return {currentUser:{uid:'local-dispatch-review',getIdToken:async()=> 'local',getIdTokenResult:async()=>({claims:{}})}};
  return {};
 }};
`;
let realBootstrap='';
if(process.env.WB_DISPATCH_PREVIEW_SNAPSHOT){
 const data=JSON.parse(fs.readFileSync(process.env.WB_DISPATCH_PREVIEW_SNAPSHOT,'utf8'));
 const payload=JSON.stringify(data).replace(/</g,'\\u003c');
 realBootstrap=`
const real=JSON.parse(${JSON.stringify(payload)},(k,v)=>v&&v.$timestamp?{toDate:()=>new Date(v.$timestamp),toMillis:()=>Date.parse(v.$timestamp)}:v);
const oldSdk=window.__fixture.sdk;
window.__fixture.user={uid:'local-read-only-review',role:'viewer',companyId:real.companyId,email:'local-preview@example.invalid'};
window.__fixture.company=real.company;
window.__dispatchPreview.snapshotAt=real.capturedAt;window.__dispatchPreview.readOnly=true;
window.__fixture.sdk=(mod,name,args)=>{
 if(name==='httpsCallable')return async body=>{
  const call=args[1];
  if(call==='adminGetDashboardCatalog')return {data:{ok:true,...real.catalog}};
  if(call==='adminGetWellPool')return {data:{ok:true,canViewWellPool:true,wellConfig:real.catalog.wellConfig,wellStatus:real.catalog.wellStatus}};
  if(call==='staffResolveCompanyDriverShifts')return {data:{companyId:real.companyId,asOf:real.capturedAt,results:real.shifts}};
  if(call==='getDispatchLocationCatalog')return {data:{wells:Object.entries(real.catalog.wellConfig).map(([well_name,c])=>({well_name,api_no:c.ndicApiNo||'',operator:c.operator||'',latitude:c.latitude,longitude:c.longitude})),disposals:[],freshWaterDepots:[],customLocations:[]}};
  if(/Access|access/.test(call))return {data:{companyId:real.companyId,enabled:false}};
  throw Error('Read-only preview: action blocked');
 };
 if(['setDoc','updateDoc','addDoc','deleteDoc','set','remove','update','runTransaction','writeBatch'].includes(name))throw Error('Read-only preview: writes blocked');
 if(name==='onSnapshot'){queueMicrotask(()=>args[1](snap(args[0]?.path==='dispatches'?real.jobs:[])));return ()=>{};}
 if(name==='getDocs')return Promise.resolve(snap(args[0]?.path==='job_packages'?real.packages:args[0]?.path==='dispatches'?real.jobs:[]));
 return oldSdk(mod,name,args);
};
// UI defense in addition to rejecting every mutation at the SDK boundary.
const lock=()=>{for(const el of document.querySelectorAll('button,a')){
 const label=(el.textContent||'').trim();
 if(/^(Dispatch$|Dispatch |Cancel Job|Cancel Dispatch|Delete|Remove|Assign$|Approve|Reject|Send|View .*WB-M|Fresh Water Tanks)/i.test(label)||el.tagName==='A'){
 el.setAttribute('disabled','');el.setAttribute('aria-disabled','true');el.style.pointerEvents='none';el.style.opacity='.4';el.title='Read-only local preview';
 }
}};
new MutationObserver(lock).observe(document.getElementById('root'),{childList:true,subtree:true});
`;
}
const mock={
 '@/contexts/AuthContext':`export const useAuth=()=>({user:window.__fixture.user,loading:false,userCompany:window.__fixture.company,operatingCompanyId:'liquid-gold'});`,
 '@/components/AppHeader':`import React from 'react';export const AppHeader=()=> <header style={{padding:12,color:'#67e8f9',background:'#172233'}}>{window.__dispatchPreview.readOnly ? 'WellBuilt | READ ONLY | real Liquid Gold snapshot | '+window.__dispatchPreview.snapshotAt : 'WellBuilt | SYNTHETIC LOCAL PREVIEW'}</header>;`,
 '@/lib/companySettings':`export const loadCompanyById=async()=>window.__fixture.company;`,
 'next/navigation':`const router={push:()=>{},replace:()=>{}};export const useRouter=()=>router;export const useSearchParams=()=>new URLSearchParams(location.search);export const usePathname=()=>'/dispatch';`,
 'next/link':`import React from 'react';export default function Link(p){return <a {...p}/>;}`,
};
if(adminPreview){
 const operatorCatalog=process.env.WB_ADMIN_OPERATOR_SNAPSHOT?JSON.parse(fs.readFileSync(process.env.WB_ADMIN_OPERATOR_SNAPSHOT,'utf8')).rows:[];
 delete mock['@/lib/companySettings'];
 mock['@/lib/useVerifiedAdmin']=`export const useVerifiedAdmin=()=>({session:{status:'verified'},refreshAccess:async()=>{}});`;
 mock['@/lib/adminDashboardCatalog']=`export const adminGetDashboardCatalog=async()=>window.__adminCatalog;export const catalogErrorCode=()=> 'preview_read_error';`;
 mock['@/lib/firestoreWells']=`const examples=[{well_name:'LOCAL SETUP 1-1H',api_no:'990001',operator:'PREVIEW OPERATOR',state:'ND'},{well_name:'LOCAL SETUP 2-1H',api_no:'990002',operator:'PREVIEW OPERATOR',state:'ND'}];const rows=()=>[...examples,...Object.entries(window.__adminCatalog?.wellConfig||{}).map(([name,c])=>({well_name:c.ndicName||name,api_no:c.ndicApiNo||name,operator:c.operator||'Catalog operator',state:'ND'}))];export const loadOperators=async()=>[{name:'PREVIEW OPERATOR',state:'ND'},...window.__adminOperatorCatalog,...(window.__fixture.company.assignedOperators||[]).map(name=>({name}))];export const loadWellsForOperator=async name=>rows().filter(r=>r.operator===name);export const loadInactiveWellsForOperator=async()=>[];export const searchOfficialWells=async term=>{(window.__wellSetupLookups??=[]).push({kind:'all',term});return rows().filter(r=>r.well_name.toLowerCase().startsWith(term.toLowerCase())).slice(0,20)};export const loadWellSetupOperator=async name=>{(window.__wellSetupLookups??=[]).push({kind:'operator',name});return {wells:rows().filter(r=>r.operator===name),inactiveUnavailable:false}};export const searchWellsByName=(term,values)=>values.filter(r=>r.well_name.toLowerCase().includes(term.toLowerCase()));export const searchOperators=(term,values)=>values.filter(r=>r.name.toLowerCase().includes(term.toLowerCase()));export const findWellByName=async()=>null;`;

 mock['next/dynamic']=`import React from'react';export default function dynamic(loader){return React.lazy(loader);}`;
 mock['@/components/AppHeader']=`import React from'react';export const AppHeader=()=> <header style={{padding:'16px 24px',color:'#b8d5ee',background:'#101b2d',borderBottom:'1px solid #334155',fontSize:13}}>WellBuilt | LOCAL DESIGN PREVIEW | saved catalog + test search | all writes blocked</header>;`;
 realBootstrap+=`window.__fixture.user={uid:'local-admin-design-review',role:'admin',companyId:'liquid-gold',email:'preview@example.invalid'};window.__adminCatalog=real.catalog;window.__adminOperatorCatalog=${JSON.stringify(operatorCatalog)};
 const disableWrites=()=>{for(const el of document.querySelectorAll('button')){const text=el.textContent.trim();if(/^(Save$|Add$|Add Well$|Link Well First$|Save Changes$|Rename Route$|Delete Route$|Review removal options$|Review route removal$)/.test(text)||el.matches('[data-add-well-click],[data-edit-well-save]')){el.disabled=true;el.title='Read-only design preview';}}};new MutationObserver(disableWrites).observe(document.getElementById('root'),{childList:true,subtree:true});`;
}
for(const [name,exports]of Object.entries({WaterOrderBuilder:['WaterOrderBuilder'],AddPullModal:['AddPullModal'],LoadTransferPanel:['LoadTransferPanel'],ExternalAssignmentDeliveryPanel:['ExternalAssignmentDeliveryPanel'],DriverArrivalRecommendations:['DriverArrivalRecommendations']}))mock['@/components/'+name]=exports.map(x=>`export const ${x}=()=>null;`).join('\n');
const plugin={name:'local-only-firebase',setup(b){b.onResolve({filter:/^(firebase\/|next\/|@\/)/},a=>{if(mock[a.path]||imports.has(a.path))return {path:a.path,namespace:'fixture'};});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'jsx',resolveDir:root,contents:mock[a.path]||[...imports.get(a.path)].map(name=>name==='Timestamp'?`export class Timestamp{constructor(seconds){this.seconds=seconds;}static now(){return Timestamp.fromDate(new Date());}static fromDate(d){return new Timestamp(d.getTime()/1000);}toDate(){return new Date(this.seconds*1000);}toMillis(){return this.seconds*1000;}}`:`export const ${name}=(...args)=>window.__fixture.sdk(${JSON.stringify(a.path)},${JSON.stringify(name)},args);`).join('\n')}));}};
(async()=>{await esbuild.build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import Dispatch from '${adminPreview?'./src/app/admin/page.tsx':'./src/app/dispatch/page.tsx'}';${bootstrap};${realBootstrap};createRoot(document.getElementById('root')).render(<Dispatch/>);`,resolveDir:root,loader:'jsx'},bundle:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[plugin],alias:{'@':path.join(root,'src')},outfile:path.join(out,'bundle.js'),logLevel:'silent'});
const cssDir=path.join(root,'out/_next/static/css');const css=fs.existsSync(cssDir)?fs.readdirSync(cssDir).filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join(cssDir,f),'utf8')).join('\n'):'';
// Raw board CSS supplies local edits even before the final exact-source build.
const rawCss=fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8');
fs.writeFileSync(path.join(out,'index.html'),`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data:"><style>${css}\n${rawCss.slice(rawCss.indexOf('/* Viewport shell'))}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`);
if(process.env.WB_DISPATCH_PREVIEW_BUILD_ONLY==='1')return;
const server=http.createServer((req,res)=>{const js=req.url==='/bundle.js';res.setHeader('Content-Type',js?'text/javascript':'text/html');res.end(fs.readFileSync(path.join(out,js?'bundle.js':'index.html')));});server.listen(Number(process.env.PORT||4177),'127.0.0.1',()=>console.log('Isolated '+(adminPreview?'Administration':'Dispatch')+' preview http://127.0.0.1:'+server.address().port));

})().catch(error=>{console.error(error.message);process.exitCode=1;});
