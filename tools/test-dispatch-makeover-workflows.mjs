import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Keep the real page bridge inside Live Dispatch. The board fixture below
// exercises the click; these assertions catch a later rewire to legacy cards.
const dispatchPage = readFileSync('src/app/dispatch/page.tsx', 'utf8');
const openHandler = dispatchPage.match(/onOpen=\{jobId => \{([\s\S]*?)\}\}\s*onEdit=/)?.[1] || '';
assert.match(openHandler, /setBoardFocus\(jobId\)/);
assert.doesNotMatch(openHandler, /setBoardMode\('builder'\)|setWorkspaceTab\('jobs'\)|router\.push/);
const detailDrawer = dispatchPage.match(/boardMode === 'overview' && boardFocus[\s\S]*?boardMode === 'overview' && boardCompleted/)?.[0] || '';
assert.match(detailDrawer, /LiveDispatchProjectDetails/);
assert.doesNotMatch(detailDrawer, /renderProjectPanel\(project\)|<ProjectDetailPanel/);
assert.match(detailDrawer, /well && assignments\.length === 0 && canCreateDispatch/,
  'an active production job must not offer a second assignment from its details');
assert.match(detailDrawer, /dispatchMatchesBoardFocus\(row, boardFocus\)/,
  'current details must join by exact dispatch or family identity');
assert.doesNotMatch(detailDrawer, /boardFocus === `well:\$\{row\.wellName\}`/,
  'a well name cannot join previous jobs into current details');
assert.match(detailDrawer, /Well History — separate completed jobs/);
assert.match(detailDrawer, /Live well status suggestion · no saved job to cancel/);
const boardAssignHandlers = dispatchPage.match(/onAssign=\{async \(jobId, driverKey, loads\) => \{([\s\S]*?)onCrewToggle=/)?.[1] || '';
assert.match(boardAssignHandlers, /preDispatchBlocked\(/, 'dated day-off safeguards remain');
assert.doesNotMatch(boardAssignHandlers, /driverShiftDot\(driver\)\.title !== 'On shift'/,
  'off-shift drivers must remain assignable for pre-dispatch');
assert.match(dispatchPage, /chatRequestCompany = user && viewedCompanyId && \(user\.companyId === viewedCompanyId \|\| isPlatformAdmin\(user\)\)/,
  'an Owner using a selected company can reach the server-authorized request list');
const chatAssign = dispatchPage.match(/async function planChatRequest[\s\S]*?function openAssignModal/)?.[0] || '';
assert.match(dispatchPage, /onAssignRequest=\{planChatRequest\}/);
assert.match(dispatchPage, /getRequestAssignment=\{getRequestAssignment\}[\s\S]*onDirectAssignRequest=\{assignChatRequest\}/);
assert.match(dispatchPage, /async function assignChatRequest[\s\S]*?await submitPWDispatch\(\{[\s\S]*?chat: \{ companyId: chatRequestCompany, request \}/);
assert.match(detailDrawer, /chatRequest\?\.chatWellKey[\s\S]*catalogRouteWells\.find[\s\S]*availableWellFacts\(well/);
assert.match(detailDrawer, /Last measured after pull[\s\S]*Pullable volume[\s\S]*BBL at last reading/);
assert.match(detailDrawer, /planChatRequest\(chatRequest\)/,
  'planning from the detail drawer uses the same request-bound job form as the card');
assert.match(dispatchPage, /renderRequestForm=\{renderChatRequestForm\}/);
assert.match(detailDrawer, /renderChatRequestForm\(chatRequest\)/);
assert.match(dispatchPage, /renderDropoffEditor=\{renderAvailableDropoff\}/);
assert.match(detailDrawer, /renderAvailableDropoff\(job\)/);
assert.match(boardAssignHandlers, /dropoff: availableDropoff\(jobId\)/);
assert.match(dispatchPage, /dropoff: availableDropoff\(request.id\)/);
assert.match(dispatchPage, /onProduction=\{\(\) => assignChatRequest\(request, count, true\)\}/);
assert.match(dispatchPage, /showWellFacts = \(job\.chatRequestedType == null \|\| job\.chatRequestedType === 'Production Water'\)/);
const hotOiler = dispatchPage.match(/async function assignChatServiceRequest[\s\S]*?function renderChatRequestForm/)?.[0] || '';
assert.match(hotOiler, /bbls: barrels[\s\S]*?await staffCreateDispatch\([\s\S]*?setDispatches/);
assert.doesNotMatch(hotOiler, /dispatchPlanningLoadBbls|chatWellAvailability|reason:/);
assert.match(chatAssign, /openAssignModal\(well\)[\s\S]*setBuilderChatRequest[\s\S]*setAssignDriverHash[\s\S]*setAssignLoadCount/,
  'the request prefills the standard builder with the catalog well, driver and quantity');
assert.doesNotMatch(chatAssign, /staffCreateDispatch|submitPWDispatch|window\.confirm/,
  'opening a request is a planning step with no dispatch or confirmation');
const pwSubmit = dispatchPage.match(/async function submitPWDispatch[\s\S]*?(?=\s+const builderChatWell)/)?.[0] || '';
assert.match(pwSubmit, /markedDown && !window\.confirm\([\s\S]*?\)\) return;[\s\S]*?fromChat\?\.request\.id\.slice\(5\)[\s\S]*?staffCreateDispatch\(/,
  'the standard form submission confirms a down well and dispatches with the original request ID');
assert.match(pwSubmit, /quick && !quick\.reviewed && \(markedDown \|\| pausedWellKeys\?\.has\(well\.wellName\)\)[\s\S]*?throw new Error/,
  'a direct assignment must recheck that the well needs no exception review');
assert.match(pwSubmit, /if \(availabilityIssue\) throw new Error\(availabilityIssue\)/);
assert.match(dispatchPage, /builderChatIssue && <p role="status"[\s\S]*?submitPWDispatch\(\)/);
const manualRequestAvailability = dispatchPage.match(/function getRequestAssignment[\s\S]*?async function assignChatRequest/)?.[0] || '';
assert.match(manualRequestAvailability, /maxLoads: needsReview \? 0 : 20/);
assert.doesNotMatch(pwSubmit + manualRequestAvailability, /\b(?:availableLoads|planningLoadBbls|dispatchPlanningLoadBbls)\b/);
assert.doesNotMatch(pwSubmit, /\bbbls:/, 'a reviewed PW pickup must not attach an estimated or actual quantity');
assert.match(pwSubmit, /await staffCreateDispatch\([\s\S]*?if \(fromChat\) \{[^}]*setChatRequestRefresh\([\s\S]*?\}\s*if \(!quick\) \{[^}]*setBoardMode\('overview'\);\s*setWorkspaceTab\('jobs'\);\s*setRightPanelTab\('jobs'\)/,
  'confirmed form assignments return to the jobs board, including when opened from Review');
const serviceSubmit = dispatchPage.match(/async function submitServiceWork\(\) \{[\s\S]*?await executeServiceWorkWorkflow\(/)?.[0] || '';
assert.match(serviceSubmit, /assertCanPredispatch/);
assert.doesNotMatch(serviceSubmit, /chatWellAvailability|chatPartialLoadBarrels|dispatchPlanningLoadBbls|availableLoads/,
  'the Production Water planning threshold must not gate Service Work');

const output = await build({ stdin: { contents: `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DispatchMakeoverBoard } from './src/components/DispatchMakeoverBoard';
import { DispatchChatRequestForm } from './src/components/DispatchChatRequestForm';
import { AvailableDropoffEditor } from './src/components/AvailableDropoffEditor';
import { chatWellReadingIssue } from './src/lib/dispatchAvailableWell';
function Fixture() {
  const [available, setAvailable] = useState([
    {id:'chat:gabriel6',title:'Gabriel 6 Federal 1H',kind:'production',chatWellKey:'Gabriel 6',chatRequesterId:'d2',chatRequesterName:'Driver Two',chatRequestedType:'Production Water',chatRequestedAt:1,chatRequestedLoads:1,chatWellDown:true,assignable:false,
      wellFacts:{route:'North',tankCount:1,measuredLevel:"11'",measuredAge:'10h ago',readyThreshold:"10'",
        estimatedLevel:null,estimatedAtMs:null,availableLoads:1,pullableBarrels:160,trend:'Inflow projection unavailable'}},

    {id:'chat:ready',title:'Ready request',kind:'production',chatWellKey:'Ready',chatRequesterId:'d2',chatRequesterName:'Driver Two',chatRequestedType:'Production Water',chatRequestedLoads:1,assignable:false},
    {id:'chat:partial',title:'Partial request',kind:'production',chatWellKey:'Partial',chatRequesterId:'d2',chatRequesterName:'Driver Two',chatRequestedType:'Production Water',chatRequestedLoads:1,assignable:false,
      wellFacts:{route:'North',tankCount:1,measuredLevel:"11'",measuredAge:'10h ago',readyThreshold:"13'",
        estimatedLevel:"11'",availableLoads:0,pullableBarrels:130,planningLoadBbls:185,trend:'Inflow projection unavailable'}},
    {id:'chat:unknown',title:'Unresolved request',kind:'production',chatRequestedLoads:1,assignable:false},
    {id:'chat:hot',title:'Example Hot Oiler',kind:'service',subtitle:'60 BBL requested · Hot Oiler',chatWellKey:'Example 1',chatRequestedServiceType:'Hot Oiler',chatRequestedBbls:60,assignable:false},
    {id:'chat:choose',title:'Example Choose Type',kind:'production',chatWellKey:'Example Choice',chatRequestedLoads:1,assignable:false,
      wellFacts:{route:'North',tankCount:1,measuredLevel:"11'",measuredAge:'10h ago',readyThreshold:"13'",
        estimatedLevel:"11'",estimatedAtMs:Date.now(),availableLoads:0,pullableBarrels:130,planningLoadBbls:185,trend:'Inflow projection unavailable'}},
    {id:'project:p1',title:'Saved project',kind:'project',subtitle:'Two drivers requested',assignable:false},
    {id:'well:Gabriel 4',title:'Gabriel 4',kind:'production',subtitle:'Ready well',wellFacts:{
      measuredLevel:"10'",measuredAtMs:Date.now()-48*3600000,measuredAge:'2d ago',measurementStale:true,
      estimatedLevel:"12'",estimatedAtMs:Date.now(),readyThreshold:"10'",readyAge:'2d ago',
      trend:'Rising 1 ft every 24h',availableLoads:1,pullableBarrels:140,planningLoadBbls:140,tankCount:1,route:'North'}},
    {id:'well:Gabriel 5',title:'Gabriel 5',kind:'production',wellFacts:{
      measuredLevel:"8'",measuredAtMs:Date.now()-3600000,measuredAge:'1h ago',measurementStale:false,
      estimatedLevel:null,estimatedAtMs:null,readyThreshold:"10'",readyAge:null,
      trend:'Inflow projection unavailable',availableLoads:0,pullableBarrels:100,planningLoadBbls:140,tankCount:1,route:'North'}},
  ]);
  const [allowCancel, setAllowCancel] = useState(true);
  const [pausedWells, setPausedWells] = useState([]);
  const [assignedRequests, setAssignedRequests] = useState([]);
  const [showInlineRequests, setShowInlineRequests] = useState(false);
  const [requestTypes, setRequestTypes] = useState({});
  const [dropoff, setDropoff] = useState('');
  const [detailId, setDetailId] = useState(null);
  window.events ||= [];
  window.setCancelPermission = setAllowCancel;
  window.showInlineRequests = () => setShowInlineRequests(true);
  const renderDropoffEditor = job => job.id === 'chat:choose' ? <AvailableDropoffEditor value={dropoff}
    findOptions={query => 'example swd 1'.includes(query.toLowerCase()) ? [{ well_name:'Example SWD 1', kind:'SWD' }] : []}
    onChange={row => setDropoff(row?.well_name || '')} /> : null;
  const renderRequestForm = job => ['chat:choose','chat:hot'].includes(job.id) ? <DispatchChatRequestForm request={job}
    serviceTypes={['Hot Oiler','Maintenance']} disabled={false} selection={requestTypes[job.id] || ''}
    onSelectionChange={type => setRequestTypes(previous => ({...previous,[job.id]:type}))}
    onProduction={async () => {window.events.push(['choose-pw',job.id]);}}
    onService={async type => {window.events.push(['choose-service',job.id,type,job.chatRequestedBbls ?? null]);}} /> : null;
  return <><DispatchMakeoverBoard drivers={[
    {key:'service',name:'Service Driver',eligible:false,onShift:true,activeJobs:0,queuedJobs:0,serviceHold:true},
    {key:'pw',name:'Water Driver',recurring:[{pickup:'Gabriel 4',destination:'Hydro Clear'},{pickup:'Kahuna 5',destination:'Alati Arnegard',activity:'Production Water',operator:'Example Operator'},{pickup:'Long Route',destination:'South'}],eligible:true,onShift:true,activeJobs:1,queuedJobs:2,nextAvailableAt:12345,availabilityNote:'Est. finish ~2:30 PM'},
    {key:'d1',name:'Driver One',eligible:true,onShift:true,activeJobs:0,queuedJobs:0},
    {key:'d2',name:'Michael ZFold7 Burger',eligible:true,onShift:false,activeJobs:0,queuedJobs:0},
    {key:'d3',name:'Driver Day Off',eligible:false,onShift:false,activeJobs:0,queuedJobs:0}]}
    planningLoadBbls={140} canManagePlanningSize={true} onSavePlanningSize={async size => window.events.push(['size',size])}
    available={available.filter(job => (showInlineRequests || !['chat:choose','chat:hot'].includes(job.id))
      && !pausedWells.some(well => job.id === 'well:' + well.wellName))}
    pausedWells={pausedWells}
    onSetWellPaused={async (wellName, paused) => {
      window.events.push(['pause',wellName,paused]);
      setPausedWells(current => paused ? [...current,{wellName,name:wellName}] : current.filter(well => well.wellName !== wellName));
    }}
    active={[{id:'dispatch:dec7',title:'Gabriel 7',kind:'production',status:'in progress',
      pickup:'Gabriel 7',dropoff:'Hydro Clear',stageCode:'en_route_dropoff',destination:'Hydro Clear',
      loadsCompleted:1,loads:4,loadsAssigned:5,assignable:true,crewMembers:[{dispatchId:'dec7',name:'Driver One',removable:true,removalRevision:0,stage:'en route dropoff',productionCancellation:'finish_current'}]},
      {id:'dispatch:pickup',title:'Pickup test',kind:'service',status:'in progress',stageCode:'en_route_pickup',
      pickup:'Pad 2',dropoff:'SWD 2',loadsCompleted:0,loads:1,loadsAssigned:1,
      crewMembers:[{dispatchId:'pickup',name:'Service Driver',removable:true,removalRevision:0,stage:'en route pickup'}]},
      {id:'dispatch:single',title:'Last production load',kind:'production',status:'in progress',stageCode:'en_route_dropoff',
      pickup:'Example Pad',dropoff:'Driver-selected SWD',loadsCompleted:1,loads:0,loadsAssigned:1,assignable:false,
      crewMembers:[{dispatchId:'single',name:'Driver One',removable:true,removalRevision:0,stage:'en route dropoff',destination:'Driver-selected SWD'}]}, ...assignedRequests]} loading={false} canAssign={true} canAddCrew={true} canManageCrew={true} canCancel={allowCancel}
    onAssign={async (...args) => {
      window.assignAttempts = (window.assignAttempts || 0) + 1;
      if (window.failFirstAssign && window.assignAttempts === 1) throw Error('temporary connection failure');
      window.events.push(['assign',...args]);
    }}
    getRequestAssignment={job => job.id === 'chat:partial' ? {
      driverName: 'Driver Two', maxLoads: chatWellReadingIssue(job.wellFacts) ? 0 : 20,
    } : job.chatWellKey && !job.chatRequestedServiceType ? { driverName: 'Driver Two', maxLoads: job.chatWellDown ? 0 : 20 } : null}
    onAssignRequest={async (job, loads) => {window.events.push(['plan-chat',job.id,loads]);}}
    renderRequestForm={renderRequestForm}
    renderDropoffEditor={renderDropoffEditor}
    onDirectAssignRequest={async (job, loads) => {
      window.events.push(['assign-chat',job.id,loads]);
      await new Promise(resolve => { window.finishRequest = resolve; });
      if (window.rejectRequest) throw Error('Request needs a fresh well reading.');
      setAvailable(rows => rows.filter(row => row.id !== job.id));
      setAssignedRequests(rows => [...rows,{id:'dispatch:'+job.id.slice(5),title:job.title,kind:'production',driver:'Driver Two',stageCode:'pending',loadsAssigned:loads}]);
    }}
    onOpen={id => { window.events.push(['open',id]); if(id==='chat:choose') setDetailId(id); }}
    onAssignActive={async (...args) => window.events.push(['active-assign',...args])}
    onCrewToggle={async member => window.events.push(['crew-toggle',member.dispatchId])}
    onCancelActive={async job => window.events.push(['active-cancel',job.id])}
    onCreate={() => window.events.push(['create'])}
    onCompleted={() => window.events.push(['completed'])}
    onCancel={async (id, reason) => {window.events.push(['cancel',id,reason]);if(window.rejectCancel) throw Error('project_changed');setAvailable(rows => rows.filter(row => row.id !== id));}} />
    {detailId && <section role="dialog" aria-label="Request details">
      {renderDropoffEditor(available.find(job => job.id === detailId))}
      {renderRequestForm(available.find(job => job.id === detailId))}
      <button onClick={() => setDetailId(null)}>Close details</button>
    </section>}
  </>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, jsx: 'automatic', alias: { '@': process.cwd() + '/src' } });
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', req.url === '/bundle.js' ? 'text/javascript; charset=utf-8' : req.url === '/styles.css' ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8');
  res.end(req.url === '/bundle.js' ? output.outputFiles[0].text : req.url === '/styles.css'
    ? readFileSync('src/app/globals.css', 'utf8')
    : '<link rel="stylesheet" href="/styles.css"><div id="root"></div><script src="/bundle.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator('.driver-card').first().waitFor();
  assert.deepEqual((await page.locator('.driver-card .dispatch-driver-name').allTextContents()).slice(0,3), ['Driver One','Water Driver','Service Driver']);
  assert(await page.getByText(/Est. finish ~2:30 PM · 2 queued/).isVisible());
  assert(await page.getByText('Unavailable · SW').isVisible());
  assert(await page.getByRole('button',{name:'Select Service Driver'}).isDisabled());
  const routeCard = page.locator('.driver-card').filter({hasText:'Water Driver'});
  const routes = routeCard.getByRole('list',{name:'Driver recurring routes'});
  assert.deepEqual(await routes.locator('li').allTextContents(),['Gabriel 4 → Hydro Clear','Kahuna 5 → Alati Arnegard']);
  for (const width of [344, 1280]) {
    await page.setViewportSize({width,height:800});
    assert(await routes.getByText('Kahuna 5').isVisible());
    assert(await routes.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await routeCard.getByRole('button',{name:'Show 1 more'}).click();
  assert(await routes.getByText('Long Route').isVisible());
  assert(await routes.getByText('Production Water · Example Operator').isVisible());
  await routeCard.getByRole('button',{name:'Show less'}).click();
  assert.equal(await routes.locator('li').count(),2);
  assert(await routeCard.getByText(/2 queued/).isVisible());
  assert.equal(await routeCard.getByRole('button',{name:'Select Water Driver'}).getAttribute('aria-pressed'),'false');
  for (const width of [1920, 1366, 1181, 1280]) {
    await page.setViewportSize({width, height:800});
    const layout = await page.locator('.dispatch-makeover-panel').evaluateAll(panels => panels.map(panel => ({
      header: panel.querySelector('header').getBoundingClientRect().height,
      top: panel.querySelector('article').getBoundingClientRect().top
    })));
    assert.equal(layout.length, 3);
    for (const item of layout) {
      assert(Math.abs(item.header-layout[0].header)<1 && Math.abs(item.top-layout[0].top)<1,
        'Headers and first cards align at '+width+'px '+JSON.stringify(layout));
    }
  }
  const activeCard = page.locator('.active-card').filter({hasText:'Gabriel 7'});
  const availableWell = page.locator('.job-card').filter({hasText:'Gabriel 4'});
  const driverRequest = page.locator('.job-card[data-work-type="request"]').filter({hasText:'Gabriel 6'});
  assert(await driverRequest.isVisible(), 'a driver request is visible in Full loads without well inventory');
  assert.equal(await driverRequest.getByText('Marked down', { exact: true }).count(), 1);
  assert(await driverRequest.getByText('Last measured:', { exact: false }).isVisible());
  assert(await driverRequest.getByText('160 BBL', { exact: true }).isVisible());
  assert(await driverRequest.getByText('At last reading', { exact: true }).isVisible());
  assert.equal(await driverRequest.getByText(/estimate unavailable|time unknown|pull at/i).count(), 0);

  assert.match(await page.locator('.available .job-card').first().textContent(), /Gabriel 6 Federal 1H/);
  await driverRequest.getByRole('button', { name: 'Review' }).click();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['plan-chat', 'chat:gabriel6', 1]]);
  const partialRequest = page.locator('.job-card').filter({ hasText:'Partial request' });
  assert(await partialRequest.getByText('130 BBL', {exact:true}).isVisible());
  assert.equal(await partialRequest.getByRole('button', { name:'Review' }).count(), 0);
  const readyRequest = page.locator('.job-card').filter({ hasText:'Ready request' });
  const readyLoads = readyRequest.getByRole('spinbutton', { name:'Loads' });
  assert.equal(await readyLoads.inputValue(), '1');
  await readyLoads.fill('3');
  assert(await readyRequest.getByRole('button', { name:'Assign to Driver Two' }).isEnabled());
  await page.locator('.job-card').filter({ hasText:'Unresolved request' }).getByRole('button', { name:'Review' }).click();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['open', 'chat:unknown']]);
  await readyLoads.fill('2');
  await page.evaluate(() => { window.rejectRequest = true; });
  await readyRequest.getByRole('button', { name:'Assign to Driver Two' }).dblclick();
  assert(await readyRequest.getByRole('button', { name:'Assigning…' }).isDisabled());
  assert.equal(await page.locator('.active-card').filter({ hasText:'Ready request' }).count(), 0);
  await page.evaluate(() => window.finishRequest());
  await page.getByRole('alert').filter({ hasText:'Request needs a fresh well reading.' }).waitFor();
  assert(await readyRequest.isVisible());
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['assign-chat', 'chat:ready', 2]]);
  await page.evaluate(() => { window.rejectRequest = false; });
  await readyRequest.getByRole('button', { name:'Assign to Driver Two' }).click();
  await page.evaluate(() => window.finishRequest());
  await page.locator('.active-card').filter({ hasText:'Ready request' }).getByText('Assigned · waiting').waitFor();
  assert.equal(await readyRequest.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['assign-chat', 'chat:ready', 2]]);
  const driverPanel = await page.getByRole('region', { name: 'Drivers' }).boundingBox();
  const workPanel = await page.getByRole('region', { name: 'Available work' }).boundingBox();
  const activePanel = await page.getByRole('region', { name: 'Active jobs' }).boundingBox();
  assert(driverPanel && workPanel && activePanel && driverPanel.x < workPanel.x && workPanel.x < activePanel.x
    && Math.abs(driverPanel.y - workPanel.y) < 5 && Math.abs(workPanel.y - activePanel.y) < 5,
    'desktop Dispatch must keep Drivers, Available Work, and Active Jobs in three columns');
  const desktopHeight = (await availableWell.boundingBox())?.height || 0;
  assert(desktopHeight < 250, `available work should be compact on desktop; measured ${desktopHeight}px`);
  const identityBox = await availableWell.locator('.dispatch-available-identity').boundingBox();
  const volumeBox = await availableWell.locator('.dispatch-available-summary').boundingBox();
  assert(identityBox && volumeBox && volumeBox.x > identityBox.x + identityBox.width && Math.abs((volumeBox.y + volumeBox.height / 2) - (identityBox.y + identityBox.height / 2)) < 5,
    'desktop well identity and estimated volume must occupy one horizontal row');
  if (process.env.WB_COMPACT_SCREENSHOT_DIR) await availableWell.screenshot({path:`${process.env.WB_COMPACT_SCREENSHOT_DIR}/available-desktop.png`});
  assert(await availableWell.locator('.dispatch-available-reading').getByText('Level:', { exact:true }).isVisible());
  assert(await availableWell.getByText("Est. level: 12'", { exact:true }).isVisible());
  assert(await availableWell.getByText('Verify current level').isVisible());
  assert(await availableWell.getByText('1 Load').isVisible());
  assert(await availableWell.getByText('Pull at', { exact:false }).isVisible());
  assert.equal(await availableWell.getByText('Live well status suggestion · no saved job to cancel').count(), 0);
  assert.equal(await page.locator('.job-card').filter({hasText:'Gabriel 5'}).count(), 0);
  await page.getByRole('button', { name: 'Partials' }).click();
  assert(await driverRequest.isVisible(), 'the Partials filter also leaves driver requests visible');
  assert(await page.locator('.job-card').filter({hasText:'Gabriel 5'}).getByText('100 BBL', { exact:true }).isVisible());
  assert(await page.locator('.job-card').filter({hasText:'Gabriel 5'}).getByText('Current estimate unavailable', { exact:false }).isVisible());
  assert.equal(await page.locator('.job-card').filter({hasText:'Gabriel 4'}).count(), 0);
  await page.getByRole('button', { name: 'All', exact:true }).click();
  assert.equal(await page.locator('.job-card').filter({hasText:'Gabriel 4'}).count(), 1);
  assert.equal(await page.locator('.job-card').filter({hasText:'Gabriel 5'}).count(), 1);
  assert(await activeCard.getByText('Driver One').isVisible());
  assert(await activeCard.getByText('En route to drop-off').isVisible());
  assert(await activeCard.getByText('Toward Hydro Clear').isVisible());
  assert(await activeCard.getByText('1 completed · 4 remaining · 5 assigned').isVisible());
  const colors = await page.locator('.active-card').evaluateAll(cards => cards.map(card => getComputedStyle(card).borderLeftColor));
  assert.notEqual(colors[0], colors[1], 'operational stages need distinct high-contrast accents');
  assert(await page.locator('.active-card').filter({hasText:'Pickup test'}).getByText('Service work').isVisible());
  await activeCard.getByRole('button', { name: 'Open job' }).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['open','dispatch:dec7']);
  for (const width of [1897, 1440, 1280, 1024, 768, 390, 344]) {
    await page.setViewportSize({ width, height: 800 });
    if (process.env.WB_COMPACT_SCREENSHOT_DIR && (width === 1280 || width === 390)) await page.screenshot({path:`${process.env.WB_COMPACT_SCREENSHOT_DIR}/board-${width}.png`, fullPage:true});
    if (width === 390 && process.env.WB_COMPACT_SCREENSHOT_DIR) await availableWell.screenshot({path:`${process.env.WB_COMPACT_SCREENSHOT_DIR}/available-mobile.png`});
    for (const card of [driverRequest, availableWell]) {
      const overflow = await card.locator('.dispatch-available-summary').evaluate(summary => {
        const boundary = summary.getBoundingClientRect();
        return Array.from(summary.children).some(child => {
          const range = document.createRange();
          range.selectNodeContents(child);
          return Array.from(range.getClientRects()).some(rect =>
            rect.left < boundary.left - 1 || rect.right > boundary.right + 1 ||
            (child.tagName !== 'B' && (rect.top < boundary.top - 1 || rect.bottom > boundary.bottom + 1)));
        });
      });
      assert.equal(overflow, false, `Available Work summary text must stay inside its box at ${width}px`);
      const titleFits = await card.locator('.dispatch-available-name strong').evaluate(title => {
        const range = document.createRange();
        range.selectNodeContents(title);
        return getComputedStyle(title).whiteSpace === 'nowrap' &&
          range.getClientRects().length === 1 && title.scrollWidth <= title.clientWidth + 1;
      });
      assert.equal(titleFits, true, `The well name must fit on one line at ${width}px`);

      const actionsFit = await card.locator('.dispatch-available-compact .card-actions button').evaluateAll(buttons =>
        buttons.every(button => getComputedStyle(button).whiteSpace === 'nowrap' && button.scrollWidth <= button.clientWidth + 1));
      assert.equal(actionsFit, true, `Available Work buttons must fit on one line at ${width}px`);
      const order = await card.locator('.dispatch-available-compact').evaluate(layout => {
        const cardBox = layout.getBoundingClientRect();
        const summaryBox = layout.querySelector('.dispatch-available-summary').getBoundingClientRect();
        const readingBox = layout.querySelector('.dispatch-available-reading').getBoundingClientRect();
        const actionBox = layout.querySelector('.card-actions').getBoundingClientRect();
        return Math.abs(cardBox.right - summaryBox.right) < 2 && Math.abs(cardBox.right - actionBox.right) < 2 &&
          Math.abs(cardBox.left - readingBox.left) < 2 && actionBox.top >= summaryBox.bottom;
      });
      assert.equal(order, true, `Readings, status and actions must align to their own edges at ${width}px`);

    }
    const driverNamesFit = await page.locator('.dispatch-driver-name').evaluateAll(names => names.every(name => {
      const range = document.createRange();
      range.selectNodeContents(name);
      const fullName = name.getAttribute('title');
      const status = name.nextElementSibling;
      const lines = Array.from(range.getClientRects());
      return lines.length > 0 && lines.every(rect => Math.abs(rect.top - lines[0].top) < 1) &&
        fullName === name.textContent && status != null &&
        name.getBoundingClientRect().bottom <= status.getBoundingClientRect().top + 1;
    }));
    assert.equal(driverNamesFit, true, `Driver names need a single row above their status at ${width}px`);
    const requestAction = await driverRequest.getByRole('button', { name: 'Review' }).boundingBox();
    const regularAction = await availableWell.getByRole('button', { name: 'Assign', exact: true }).boundingBox();
    assert(requestAction && regularAction && Math.abs(requestAction.width - regularAction.width) < 2,
      `Available Work action widths should match at ${width}px`);
    assert(await activeCard.getByText('1 completed · 4 remaining · 5 assigned').isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
      `active board must not overflow at ${width}px`);
  }
  await page.getByRole('spinbutton', { name: /Company planning load/ }).fill('185');
  await page.getByRole('button', { name: 'Save', exact:true }).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['size',185]);
  await page.locator('.job-card').filter({ hasText: 'Saved project' }).getByRole('button', { name: 'Details' }).click();
  await page.getByRole('button', { name: 'Completed' }).click();
  await page.getByRole('button', { name: '+ Create job' }).click();
  assert.deepEqual((await page.evaluate(() => window.events)).slice(2,5), [
    ['open','project:p1'],['completed'],['create'],
  ]);
  assert.equal(await page.getByRole('button', { name: 'Cancel saved job', exact: true }).count(), 1,
    'derived ready wells cannot be canceled like saved work');
  await page.evaluate(() => window.setCancelPermission(false));
  await page.waitForFunction(() => !document.querySelector('.dispatch-cancel-saved'));
  assert.equal(await page.getByRole('button', { name: 'Cancel saved job', exact: true }).count(), 0,
    'view-only role cannot cancel a saved job');
  await page.evaluate(() => window.setCancelPermission(true));
  await page.waitForFunction(() => !!document.querySelector('.dispatch-cancel-saved'));
  assert.equal(await page.getByText('Live well status suggestion · no saved job to cancel').count(), 0,
    'secondary explanation belongs in Details, not the compact card');
  await page.getByRole('button', { name: 'Cancel saved job', exact: true }).click();
  assert(await page.getByRole('dialog', { name: 'Cancel Saved project?' }).isVisible());
  await page.getByRole('button', { name: 'Keep job' }).click();
  assert.equal((await page.evaluate(() => window.events)).length, 5);
  await page.getByRole('button', { name: 'Cancel saved job', exact: true }).click();
  await page.getByRole('textbox', { name: 'Reason (optional)' }).fill('No longer needed');
  await page.evaluate(() => window.rejectCancel = true);
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  assert(await page.getByRole('alert').getByText('project_changed').isVisible());
  assert(await page.getByText('Saved project').first().isVisible());
  await page.evaluate(() => window.rejectCancel = false);
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  assert.equal(await page.getByText('Saved project').count(), 0);
  assert.deepEqual((await page.evaluate(() => window.events)).filter(row => row[0] === 'cancel'), [
    ['cancel','project:p1','No longer needed'],['cancel','project:p1','No longer needed'],
  ]);
  const offShift = page.locator('.driver-card').filter({hasText:'Michael ZFold7 Burger'});
  assert(await offShift.getByText('Off shift · pre-assign').isVisible());
  assert(await offShift.getByRole('button', {name:'Select Michael ZFold7 Burger'}).isEnabled());
  assert(await page.locator('.driver-card').filter({hasText:'Driver Day Off'})
    .getByRole('button', {name:'Select Driver Day Off'}).isDisabled());
  await offShift.getByRole('button', {name:'Select Michael ZFold7 Burger'}).click();
  await page.locator('.job-card').filter({hasText:'Gabriel 4'}).getByRole('button', {name:'Assign'}).click();
  const assignDialog = page.getByRole('dialog', {name:'Assign drivers to Gabriel 4'});
  assert(await assignDialog.getByText(/Pre-assignment: this job is sent as pending/).isVisible());
  const loadInput = assignDialog.getByRole('textbox', {name:'Loads'});
  assert.equal(await loadInput.inputValue(), '1');
  assert.equal(await loadInput.evaluate(input => document.activeElement === input && input.selectionStart === 0 && input.selectionEnd === 1), true,
    'opening assignment selects the default count so typing replaces it');
  await page.keyboard.type('3');
  assert.equal(await loadInput.inputValue(), '3');
  await page.keyboard.type('4');
  assert.equal(await loadInput.inputValue(), '4', 'each digit replaces the previous load count');
  await loadInput.fill('');
  assert.equal(await loadInput.inputValue(), '', 'the field can be cleared before entering a new count');
  assert(await assignDialog.getByRole('button', {name:'Assign now'}).isDisabled());
  await loadInput.fill('34');
  assert.equal(await loadInput.inputValue(), '4', 'mobile keypad input uses the newest digit');
  assert.equal(await loadInput.evaluate(input => Number.parseFloat(getComputedStyle(input).fontSize)), 48,
    'load count should be visually prominent');
  const actions = assignDialog.locator('.assignment-actions button');
  const cancelBox = await actions.nth(0).boundingBox();
  const assignBox = await actions.nth(1).boundingBox();
  assert(cancelBox && assignBox && assignBox.y > cancelBox.y + cancelBox.height - 1 && assignBox.width < 130,
    'compact actions should stack on the right');
  await page.setViewportSize({width:344,height:800});
  assert.equal(await assignDialog.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), true,
    'assignment controls must fit a narrow phone');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
    'assignment popup must not cause horizontal page overflow');
  await loadInput.focus();
  await page.evaluate(() => window.failFirstAssign = true);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.assignAttempts), 2, 'an uncertain response retries only the selected driver once');
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['assign','well:Gabriel 4','d2',4]);
  assert.equal(await page.getByText('Drivers save one at a time', {exact:false}).count(), 0,
    'the assignment popup should not preannounce a technical failure');
  await assignDialog.waitFor({state:'hidden'});
  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(() => window.scrollTo(0, 0));
  await availableWell.scrollIntoViewIfNeeded();
  await offShift.scrollIntoViewIfNeeded();
  await availableWell.dragTo(offShift);
  const dropDialog = page.getByRole('dialog', {name:'Assign drivers to Gabriel 4'});
  await dropDialog.waitFor({state:'visible', timeout:4000});
  await dropDialog.getByRole('button', {name:'Cancel'}).click();
  assert.equal(await dropDialog.count(), 0);
  await activeCard.dragTo(offShift);
  assert.match(readFileSync('src/app/globals.css','utf8'), /driver-card\[data-drop-target=true\][^\n]*dashed/,
    'driver hover target uses the dashed drop treatment');
  const activeDialog = page.getByRole('dialog', {name:'Assign same well to Gabriel 7'});
  assert(await activeDialog.isVisible());
  await activeDialog.getByRole('textbox',{name:'Loads'}).fill('2');
  await activeDialog.getByRole('textbox',{name:'Loads'}).press('Enter');
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['active-assign','dispatch:dec7','d2',2]);
  const lastProduction = page.locator('.active-card').filter({hasText:'Last production load'});
  assert.equal(await lastProduction.getByRole('button',{name:/Remove|Cancel/}).count(), 0);
  assert.equal(await lastProduction.locator('.dispatch-makeover-crew').innerText(), 'Driver One');
  assert(await lastProduction.getByText('Driver-selected SWD',{exact:true}).isVisible());
  const serviceCard = page.locator('.active-card').filter({hasText:'Pickup test'});
  await serviceCard.getByRole('button',{name:'Remove after current load for Service Driver'}).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['crew-toggle','pickup']);
  await activeCard.getByRole('button',{name:'Cancel remaining loads'}).click();
  assert(await page.getByRole('dialog',{name:'Cancel remaining loads for Gabriel 7?'}).isVisible());
  await page.getByRole('button',{name:'Confirm cancellation'}).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['active-cancel','dispatch:dec7']);
  await driverRequest.getByRole('button',{name:'Cancel Gabriel 6 Federal 1H'}).click();
  const cancelRequest = page.getByRole('dialog',{name:'Cancel Gabriel 6 Federal 1H?'});
  assert(await cancelRequest.getByText(/original messages remain in chat/).isVisible());
  await cancelRequest.getByRole('textbox',{name:'Reason (optional)'}).fill('Already pulled');
  await cancelRequest.getByRole('button',{name:'Confirm cancellation'}).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['cancel','chat:gabriel6','Already pulled']);
  assert.equal(await driverRequest.count(),0);
  await availableWell.getByRole('button',{name:'Pause Gabriel 4'}).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['pause','Gabriel 4',true]);
  assert.equal(await availableWell.count(),0);
  await page.getByText('Paused Available Work (1)', {exact:true}).click();
  await page.getByRole('button', {name:'Resume Gabriel 4'}).click();
  assert.deepEqual((await page.evaluate(() => window.events)).at(-1), ['pause','Gabriel 4',false]);
  assert(await availableWell.isVisible());
  await page.evaluate(() => window.events.splice(0));
  await partialRequest.getByRole('button', { name:'Assign to Driver Two' }).click();
  await page.evaluate(() => window.finishRequest());
  await page.locator('.active-card').filter({ hasText:'Partial request' }).getByText('Assigned · waiting').waitFor();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['assign-chat', 'chat:partial', 1]]);
  await page.evaluate(() => window.showInlineRequests());
  const hotRequest = page.locator('.job-card').filter({ hasText:'Example Hot Oiler' });
  await hotRequest.getByText('60 BBL requested · Hot Oiler').waitFor();
  await hotRequest.getByRole('button', { name:'Dispatch Hot Oiler' }).click();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['choose-service', 'chat:hot', 'Hot Oiler', 60]]);
  const chooseType = page.locator('.job-card').filter({ hasText:'Example Choose Type' });
  assert(await chooseType.getByText('130 BBL', {exact:true}).isVisible());
  for (const width of [1897, 1280, 768, 390, 344]) {
    await page.setViewportSize({width,height:800});
    const layout = await chooseType.evaluate(card => {
      const meta = card.querySelector('.dispatch-available-meta').getBoundingClientRect();
      const actions = card.querySelector('.dispatch-request-actions').getBoundingClientRect();
      return meta.bottom <= actions.top;
    });
    assert(layout, `request actions stay below estimate text at ${width}px`);
  }
  await page.setViewportSize({width:1280,height:800});
  const form = chooseType.getByRole('form', { name:'Driver request job form' });
  await chooseType.getByRole('button', { name:'Set drop-off' }).click();
  await chooseType.getByRole('combobox', { name:'Search drop-off' }).fill('Ex');
  await chooseType.getByRole('option', { name:/Example SWD 1/ }).click();
  assert(await chooseType.getByText('Example SWD 1', {exact:true}).isVisible());
  assert.equal(await chooseType.getByRole('combobox', { name:'Search drop-off' }).count(), 0);
  assert(await form.getByRole('button', { name:'Dispatch' }).isDisabled());
  await form.getByRole('combobox', { name:'Job type' }).selectOption('pw');
  await form.getByRole('button', { name:'Dispatch' }).click();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['choose-pw', 'chat:choose']]);
  await form.getByRole('combobox', { name:'Job type' }).selectOption('Maintenance');
  await chooseType.getByRole('button', { name:'Details' }).click();
  const details = page.getByRole('dialog', { name:'Request details' });
  assert(await details.getByText('Example SWD 1', {exact:true}).isVisible());
  await details.getByRole('button', { name:'Edit drop-off' }).click();
  await details.getByRole('combobox', { name:'Search drop-off' }).fill('Other');
  await details.getByRole('button', { name:'Cancel drop-off edit' }).click();
  assert(await details.getByText('Example SWD 1', {exact:true}).isVisible());
  assert.equal(await details.getByRole('combobox', { name:'Job type' }).inputValue(), 'Maintenance');
  await details.getByRole('combobox', { name:'Job type' }).selectOption('Hot Oiler');
  await details.getByRole('button', { name:'Close details' }).click();
  assert.equal(await form.getByRole('combobox', { name:'Job type' }).inputValue(), 'Hot Oiler');
  await chooseType.getByRole('button', { name:'Edit drop-off' }).click();
  await chooseType.getByRole('button', { name:'Remove drop-off' }).click();
  await chooseType.getByText('Not set', {exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['open', 'chat:choose']]);
  await form.getByRole('combobox', { name:'Job type' }).selectOption('Maintenance');
  await form.getByRole('button', { name:'Dispatch' }).click();
  assert.deepEqual(await page.evaluate(() => window.events.splice(0)), [['choose-service', 'chat:choose', 'Maintenance', null]]);
  console.log('PASS Live Dispatch board actions, confirmation, optional reason, server refusal and retained ready well.');
} finally { await browser.close(); server.close(); }
