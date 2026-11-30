const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('fs');
(async()=>{const browser=await chromium.launch({headless:true});const report={at:new Date().toISOString(),checks:[],writes:[]};try{
const context=await browser.newContext({viewport:{width:1600,height:1000}});let external=0;await context.route('**/*',route=>{if(new URL(route.request().url()).hostname!=='127.0.0.1'){external++;return route.abort();}return route.continue();});
const page=await context.newPage();page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:4177');await page.getByRole('button',{name:'Choose Local Driver One for assignment'}).waitFor();
const button=n=>page.getByRole('button',{name:n,exact:true});
async function selectLocation(label,query,text){await page.getByRole('combobox',{name:label,exact:true}).fill(query===text?query.slice(0,-1):query);try{await page.getByRole('option').filter({hasText:text}).first().click();}catch(e){await page.screenshot({path:'C:/dev/release-artifacts/dispatch-board-test-failure.png',fullPage:true});console.log(await page.locator('body').innerText());console.log('WRITES',JSON.stringify(await page.evaluate(()=>window.__dispatchPreview.writes)));throw e;}}
async function paneBoxes(){return Promise.all(['.dispatch-queue','.dispatch-pane-jobs','.dispatch-builder'].map(s=>page.locator(s).boundingBox()));}
let boxes=await paneBoxes();assert.ok(boxes[0].x<boxes[1].x&&boxes[1].x<boxes[2].x);assert.ok(Math.abs(boxes[0].y-boxes[2].y)<2);report.checks.push('Desktop wells, drivers and assignment visible together');
await page.setViewportSize({width:1280,height:720});boxes=await paneBoxes();assert.ok(boxes.every(Boolean));assert.ok(boxes[0].x<boxes[1].x&&boxes[1].x<boxes[2].x);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));report.checks.push('Three panes fit short desktop 1280×720');await page.setViewportSize({width:1600,height:1000});
await page.locator('.dispatch-queue tbody tr').filter({hasText:'LOCAL WELL A'}).getByRole('button',{name:'Assign',exact:true}).click();await button('Choose Local Driver One for assignment').click();await selectLocation('Search SWD disposal','LOCAL','LOCAL SWD');await page.locator('[data-pw-builder] input[type=number]').fill('2');await page.locator('[data-demo-builder-target=notes]').fill('Local PW test');await button('Dispatch 2 Loads').click();await page.waitForFunction(()=>window.__dispatchPreview.writes.some(w=>w.call==='staffWriteDispatch'));
let writes=await page.evaluate(()=>window.__dispatchPreview.writes);report.writes.push(...writes);report.checks.push('Real production-water handler submitted multi-load payload to local fake callable');
await button('Service work').click();await selectLocation('Well / location','LOCAL WELL A','LOCAL WELL A');await page.locator('[data-sw-builder] select').selectOption('Service Work');await button('Choose Local Driver Two for assignment').click();await page.locator('[data-sw-builder]').getByRole('button',{name:'Dispatch',exact:true}).click();await page.waitForFunction(()=>window.__dispatchPreview.writes.filter(w=>w.call==='staffWriteDispatch').length>=2);report.checks.push('Real service-work handler submitted to local fake callable');report.writes=await page.evaluate(()=>window.__dispatchPreview.writes);
await page.reload();await button('Choose Local Driver One for assignment').waitFor();await button('Service work').click();await page.getByRole('checkbox',{name:/Split Ticket/}).check();await selectLocation('Split A pickup well / location','LOCAL WELL A','LOCAL WELL A');await page.locator('#sw-split-a-bbls').fill('120');await selectLocation('Split B destination','LOCAL WELL B','LOCAL WELL B');await page.locator('#sw-split-b-bbls').fill('35');await page.locator('[data-sw-builder] select').selectOption('Service Work');
await button('+ Add Split Job').click();
await selectLocation('Split C destination','LOCAL','LOCAL SWD');
await page.locator('[data-sw-builder] input[id$="-bbls"]').last().fill('85');
await page.locator('[data-sw-builder]').getByRole('button',{name:'Change',exact:true}).click();
await page.getByRole('checkbox',{name:'Choose Local Driver One for job',exact:true}).check();
await page.getByRole('button',{name:'Done',exact:true}).click();
assert.equal(await page.locator('.dispatch-pane-jobs').isVisible(),false,'Split gets the wider editor');
report.splitText=await page.locator('[data-sw-builder]').innerText();
await page.screenshot({path:'C:/dev/release-artifacts/dispatch-board-split-local.png',fullPage:true});
await page.locator('[data-sw-builder]').getByRole('button',{name:'Dispatch',exact:true}).click();
await page.waitForFunction(()=>window.__dispatchPreview.writes.filter(w=>w.call==='staffWriteDispatch').length===3);
const splitWrites=await page.evaluate(()=>window.__dispatchPreview.writes.filter(w=>w.call==='staffWriteDispatch'));
assert.equal(new Set(splitWrites.map(w=>w.body.dispatchId)).size,3);
const splitRecords=splitWrites.map(w=>w.body.record);assert.equal(new Set(splitRecords.map(r=>r.splitGroupId)).size,1);
assert.ok(splitRecords.every(r=>r.splitGroupId));
report.checks.push('Real A/B/C split handler preserves shared group and three distinct dispatch IDs');
report.writes.push(...splitWrites);
await button('Production water').click();
await page.screenshot({path:'C:/dev/release-artifacts/dispatch-board-desktop-local.png',fullPage:true});
await page.setViewportSize({width:344,height:740});await button('Assignment').click();
await page.locator('[data-demo-builder-target=notes]').fill('preserve local draft');
await button('Wells to pull').click();assert.equal(await page.locator('.dispatch-queue').isVisible(),true);
assert.equal(await page.locator('.dispatch-builder').isVisible(),false);
await button('Assignment').click();assert.equal(await page.locator('[data-demo-builder-target=notes]').inputValue(),'preserve local draft');
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
report.checks.push('Fold-size pane switching preserves assignment draft without horizontal overflow');
await page.screenshot({path:'C:/dev/release-artifacts/dispatch-board-mobile-local.png',fullPage:true});
const viewer=await context.newPage();await viewer.goto('http://127.0.0.1:4177/?role=viewer');
await viewer.getByRole('button',{name:'Choose Local Driver One for assignment'}).waitFor();
assert.equal(await viewer.getByRole('button',{name:'Choose Local Driver One for assignment'}).isEnabled(),false);
assert.equal((await viewer.evaluate(()=>window.__dispatchPreview.writes)).length,0);
report.checks.push('View-only permissions keep driver assignment selection disabled');
assert.equal(external,0);assert.deepEqual(errors,[]);


report.externalRequests=external;report.errors=errors;
fs.writeFileSync('C:/dev/release-artifacts/dispatch-board-local-test.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({checks:report.checks,externalRequests:report.externalRequests,errors:report.errors,localDispatches:report.writes.filter(w=>w.call==='staffWriteDispatch').length},null,2));
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
