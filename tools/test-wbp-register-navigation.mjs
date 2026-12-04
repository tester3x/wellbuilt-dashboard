import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';

// Static Hosting has no server-side Next router. The register must work without RSC navigation.
assert.match(fs.readFileSync('src/app/tickets/page.tsx','utf8'), /<a href="\/tickets\/wbp\/"/);
const mocks = {
  '@/contexts/AuthContext': `const user={uid:'test',role:'it',...(window.mode==='staff'?{companyId:window.company}:{})};export function useAuth(){return {user,userCompany:null,operatingCompanyId:window.company,authResolved:true,loading:false}}`,
  '@/components/AppHeader': `import React from 'react';export function AppHeader(){return <header>Company in header: {window.company||'Show all companies'}</header>}`,
  '@/components/TicketDetailModal': `export const TicketDetailModal=()=>null;`,
  '@/lib/auth': `export const isPlatformAdmin=()=>window.mode!=='staff';export const hasCapability=()=>window.mode!=='denied';`,
  '@/lib/companySettings': `export async function loadCompanyById(id){return {id,name:id==='fixture-hauler'?'Fixture Hauling LLC':'Other Test Hauler',assignedOperators:['Fixture Oil Customer']}}`,
  '@/lib/tickets': `export const fetchTickets=async()=>[];export const searchTicketsArchive=async()=>[];`,
  '@/lib/loadExports': `export const downloadLoads=async()=>{};export const ticketExportRows=()=>[];`,
  '@/lib/freshWater': `export const freshWaterLabel=value=>value;`,
  '@/lib/wbpRegister': `export const localRegisterTimeUTC=value=>value;export const registerTotals=()=>({loads:0,knownBarrels:0,missingBarrels:0,prePickup:0});export const searchRegister=async()=>[];`,
  '@/lib/wbpReconciliationExport': `export const downloadReconciliation=async()=>{};`,
  '@/lib/firebase': `export const getFirebaseFunctions=()=>({});`,
  'firebase/functions': `export function httpsCallable(_,name){return async data=>{window.calls.push({name,data});return {data:name==='wbpCompanyCapturePolicy'?{enabled:data.enabled===true}:name==='wbpListCarrierAccess'?{carriers:[{key:'a'.repeat(64),printedName:'Fixture Hauling LLC'}]}:{key:'a'.repeat(64),printedName:data.printedName}}}}`,
  'next/navigation': `const params=new URLSearchParams(location.search);const router={push(){},replace(){}};export const useRouter=()=>router;export const useSearchParams=()=>params;`,
};
const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Tickets from './src/app/tickets/page';import Register from './src/app/tickets/wbp/page';createRoot(document.getElementById('root')).render(location.pathname==='/tickets/wbp/'?<Register/>:<Tickets/>);`,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'mock-read-only-sources',setup(plugin){
    plugin.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);
    plugin.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'tsx',resolveDir:process.cwd(),contents:mocks[args.path]}));
  }}]});
const server=http.createServer((req,res)=>{
  res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');
  res.end(req.url==='/bundle.js'?bundle.outputFiles[0].contents:`<div id="root"></div><script>const p=new URLSearchParams(location.search);window.company=p.get('company')==='none'?null:p.get('company')||'fixture-hauler';window.mode=p.get('mode');window.calls=[];sessionStorage.loads=String(Number(sessionStorage.loads||0)+1);</script><script src="/bundle.js"></script>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch();
try {
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const base=`http://127.0.0.1:${server.address().port}`;
  await page.goto(base+'/tickets/');
  await page.getByText('Hauling company: Fixture Hauling LLC.',{exact:false}).waitFor();
  assert.equal(await page.getByText('Select a company.',{exact:false}).count(),0);
  await page.getByRole('link',{name:'WBP Ticket Register'}).click();
  await page.waitForURL('**/tickets/wbp/');
  await page.getByRole('heading',{name:'WBP ticket register',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>Number(sessionStorage.loads)),2,'Must perform real document navigation, not depend on RSC');
  await page.getByRole('status').filter({hasText:'Fixture Hauling LLC'}).waitFor();
  await page.getByRole('option',{name:'Fixture Hauling LLC',exact:true}).waitFor({state:'attached'});
  assert.equal(await page.getByRole('button',{name:'Create pairing code'}).count(),0);
  assert.equal(await page.getByRole('textbox',{name:'Phone or driver label'}).count(),0);
  const captureSwitch=page.getByRole('checkbox',{name:'Automatically save WBP tickets'});
  await captureSwitch.waitFor(); await page.waitForFunction(()=>!document.querySelector('input[type="checkbox"]').disabled);
  assert.equal(await captureSwitch.isChecked(),false,'Capture must default off');
  await captureSwitch.check();
  await page.waitForFunction(()=>window.calls.some(c=>c.name==='wbpCompanyCapturePolicy'&&c.data.enabled===true));
  assert.equal(await captureSwitch.isChecked(),true);
  await captureSwitch.uncheck();
  await page.waitForFunction(()=>window.calls.some(c=>c.name==='wbpCompanyCapturePolicy'&&c.data.enabled===false));
  await page.getByText('Verified company access' ,{exact:true}).click();
  const link=page.getByRole('button',{name:'Link verified carrier access'});
  await page.getByRole('textbox',{name:'Verified printed carrier name'}).fill('Fixture Hauling LLC');
  assert.equal(await link.isDisabled(),true);
  await page.getByRole('checkbox',{name:'I verified this company account is authorized for that carrier.'}).check();await link.click();
  await page.waitForFunction(()=>window.calls.some(c=>c.name==='wbpBindCarrierAccess'));
  assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='wbpBindCarrierAccess')),{name:'wbpBindCarrierAccess',data:{companyId:'fixture-hauler',printedName:'Fixture Hauling LLC',authorizationVerified:true}});
  await page.goto(base+'/tickets/wbp/?company=none');
  await page.getByRole('status').filter({hasText:'Choose a hauling company using Company in the header'}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'Automatically save WBP tickets'}).isDisabled(),true);
  await page.getByText('Verified company access' ,{exact:true}).click();
  await page.getByRole('textbox',{name:'Verified printed carrier name'}).fill('Fixture Hauling LLC');await page.getByRole('checkbox',{name:'I verified this company account is authorized for that carrier.'}).check();
  assert.equal(await page.getByRole('button',{name:'Link verified carrier access'}).isDisabled(),true);
  assert.deepEqual(await page.evaluate(()=>window.calls),[]);
  await page.goto(base+'/tickets/wbp/?mode=staff');
  await page.getByRole('option',{name:'Fixture Hauling LLC',exact:true}).waitFor({state:'attached'});
  assert.equal(await page.getByText('Verified company access',{exact:true}).count(),0);
  await page.goto(base+'/tickets/wbp/?mode=denied');
  await page.getByText('Dispatch or company administration access is required.').waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Phone or driver label'}).count(),0);
  assert.deepEqual(errors,[]);
  console.log('WBP register: native navigation, no driver pairing flow, exact verified account scope, no-company and staff/permission gates passed. No live writes.');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
