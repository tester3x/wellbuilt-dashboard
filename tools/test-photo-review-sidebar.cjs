// Local browser regression with synthetic photos and no backend access. Optional screenshot directory in argv[2].
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
const build=await require('esbuild').build({stdin:{contents:"import {createRoot} from 'react-dom/client';import Page from './src/app/photo-review/page';createRoot(document.getElementById('app')).render(<Page/>);",loader:'tsx',resolveDir:process.cwd()},write:false,bundle:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(b){
b.onResolve({filter:/^(next\/navigation|@\/(contexts|components)\/|@\/lib\/(auth|companySettings|adminDashboardCatalog|dispatchPhotoReview))/},a=>({path:a.path,namespace:'mock'}));
b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
const auth={user:{companyId:'tenant'},authResolved:true};
export const useAuth=()=>auth,useRouter=()=>({}),hasCapability=()=>true,AppHeader=()=>null,WellBuiltDialog=()=>null,loadAllCompanies=async()=>[],adminGetDashboardCatalog=async()=>({approved:{d:{companyId:'tenant',displayName:'Sample Driver'}}});
export const listDispatchPhotoReviews=async()=>({items:[{status:'pass'},{status:'fail',overrideUsed:true,score:1},{status:'fail',overrideUsed:true,reason:'Offline — accepted manually without verification'},{status:'pass',redFlag:true}].map((compliance,i)=>({compliance,requirementId:'slot',invoiceId:'invoice',companyId:'tenant',driverId:'d',photoId:String(i),reviewStatus:'unreviewed',photoType:'Sample '+i,deliveryPending:true}))});
export const reviewDispatchPhoto=async()=>{throw Error('Unexpected mutation')};
`}));
}}]});
const browser=await chromium.launch({headless:true});
try{
const p=await browser.newPage();p.setDefaultTimeout(3500);p.on('pageerror',e=>console.log(e.message));const fs=require('fs'),path=require('path');
const css=(await require('postcss')([require('@tailwindcss/postcss')({base:process.cwd()})]).process(fs.readFileSync('src/app/globals.css','utf8'),{from:path.resolve('src/app/globals.css')})).css;
await p.setViewportSize({width:1280,height:720});
await p.setContent('<header class="dashboard-global-header sticky top-0 z-40" style="height:100px"></header><div id="app"></div>');await p.addStyleTag({content:css});await p.addScriptTag({content:build.outputFiles[0].text});
const click=name=>p.getByRole('button',{name,exact:true}).click();
const check=async name=>p.getByText(name,{exact:true}).first().waitFor();
const shot=async file=>{if(process.argv[2])await p.screenshot({path:process.argv[2]+'/'+file+'.png'});};
await click('Today');await shot('desktop');assert.ok((await p.locator('#action-search').boundingBox()).y<680);await click('Search');await check('Needs Review · 3');
await click('All Photos');await check('All Photos · 4');
await click('Driver Statistics');await check('33.3%');
await p.locator('tbody th button').click();await check('All Photos · 1');await check('Sample 1');
await click('Recognition unavailable · 1');await check('Sample 2');
await shot('results');await click('Clear filters');await check('Load recent photos');
for(const width of [1536,1024,768,622,390,344]) {
await p.setViewportSize({width,height:760});
await p.evaluate(()=>window.scrollTo(0,0));
if(width<768)await click('Show filters');
await click('Last 7 days');
const dims=await p.evaluate(()=>[document.documentElement.scrollWidth,document.querySelector('#action-search').getBoundingClientRect().bottom,document.querySelector('#filter-date-from').value,document.querySelector('#filter-date-to').value]);
console.log(width,dims);
await shot('w'+width);
const sidebar=await p.getByRole('complementary').boundingBox(),tabs=await p.getByRole('button',{name:'Driver Statistics',exact:true}).boundingBox();
if(width>=768)assert.ok(sidebar.x+sidebar.width<tabs.x);
await click('Last 30 days');assert.ok(await p.locator('#filter-date-from').inputValue());
assert.ok(dims[0]<=width && (width<768||dims[1]<=760));
await p.getByText('Pickup',{exact:true}).first().click();
await p.getByText('rejected',{exact:true}).first().click();
await click('Search');await check('All Photos · 4');
if(width<768)await check('Show filters');
await click('Clear filters');
}
console.log('PASS rendered queue, all photos, driver rate, override drill-down, unavailable slice and clear');
}finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
