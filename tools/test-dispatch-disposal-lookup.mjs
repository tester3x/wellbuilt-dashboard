import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { driverDisposalDecision } from '../src/lib/dispatchDisposalLookup.ts';

const scope = { companyId: 'test-company', operatorId: 'test-operator', gateId: 'test-gate', load: 'solids' };
const input = { scope, jobId: 'test-job', facilityConfirmed: true, arrivalAt: 100 };
const date = { effectiveAt: 50, validUntil: 110 };
const requiresDispatch = { ...scope, ...date, permission: 'dispatch_permission' };
const approved = { ...scope, ...date, jobId: 'test-job', approved: true };
assert.equal(driverDisposalDecision({ ...input, rules: [] }), 'candidate_hold');
assert.equal(driverDisposalDecision({ ...input, rules: [{ ...requiresDispatch, permission: 'preapproved' }] }), 'preapproved');
assert.equal(driverDisposalDecision({ ...input, rules: [requiresDispatch] }), 'dispatch_permission');
assert.equal(driverDisposalDecision({ ...input, rules: [requiresDispatch], jobApprovals: [approved] }), 'dispatch_approved');
assert.equal(driverDisposalDecision({ ...input, rules: [requiresDispatch], jobApprovals: [{ ...approved, jobId: 'other-job' }] }), 'dispatch_permission');
assert.equal(driverDisposalDecision({ ...input, rules: [requiresDispatch, { ...requiresDispatch, permission: 'not_allowed' }], jobApprovals: [approved] }), 'not_allowed');
assert.equal(driverDisposalDecision({ ...input, rules: [requiresDispatch], arrivalAt: 120 }), 'candidate_hold');
assert.equal(driverDisposalDecision({ ...input, rules: [requiresDispatch], jobApprovals: [approved], facilityConfirmed: false }), 'candidate_hold');

const require = createRequire(import.meta.url);
const webpack = require('next/dist/compiled/webpack/webpack').webpack;
const repo = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-disposal-lookup-'));
let browser, server;
try {
  fs.writeFileSync(path.join(scratch, 'loader.cjs'), `
    const ts = require(${JSON.stringify(require.resolve('typescript'))});
    module.exports = source => ts.transpileModule(source, {compilerOptions: {
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
    }}).outputText;
  `);
  fs.writeFileSync(path.join(scratch, 'chat.cjs'), `
    exports.staffChatCall = async data => {
      window.calls.push(data);
      if(data.action === 'directory') return {
        companyId: window.wrongCompany ? 'other-company' : 'test-company',
        drivers: [{ name: 'Synthetic driver', hash: 'test-driver' }]
      };
      return {ok:true, threadId:'test-thread'};
    };
    exports.sendStaffChat = async (threadId, text, companyId) =>
      window.calls.push({action:'send', threadId, text, companyId});
  `);
  fs.writeFileSync(path.join(scratch, 'entry.tsx'), `
    import { createRoot } from 'react-dom/client';
    import { DispatchDisposalLookup } from ${JSON.stringify(path.join(repo, 'src/components/DispatchDisposalLookup'))};
    const params=new URLSearchParams(location.search);
    window.calls=[];
    window.wrongCompany=params.has('wrongCompany');
    createRoot(document.getElementById('root')).render(
      <DispatchDisposalLookup companyId="test-company" canSend={!params.has('readOnly')} canManage={params.has('manage')} />
    );
  `);
  fs.writeFileSync(path.join(scratch, 'approvals.cjs'), `
    let gate = null, rule = null, approval = false;
    exports.staffDisposalLocator = async data => {
      window.calls.push(data);
      if(data.action === 'load') return { gate, jobs: [{id:'job-one', label:'Synthetic job'}], catalog: [{id:'gate-one', name:'Synthetic gate'}] };
      if(data.action === 'verify') { gate = {...data, truckEntranceVerified:true, confirmedUntil:data.receivingUntil}; return {ok:true}; }
      if(data.action === 'rule') { rule = data; return {ok:true}; }
      if(data.action === 'grant') { approval = true; return {ok:true}; }
      if(data.action === 'revoke') { approval = false; return {ok:true}; }
      if(data.action === 'job') return { operator:'Synthetic operator', rules:rule ? [rule] : [],
        approvals:approval ? [{material:'tank_bottoms',validUntil:Date.now()+3600000}] : [] };
      throw Error('Unexpected action');
    };
  `);
  await new Promise((resolve, reject) => webpack({
    mode: 'development', context: repo, entry: path.join(scratch, 'entry.tsx'),
    output: { path: scratch, filename: 'bundle.js', hashFunction: 'sha256' },
    resolve: {
      extensions: ['.tsx', '.ts', '.js'], modules: [path.join(repo, 'node_modules')],
      alias: { '@/lib/staffChatClient': path.join(scratch, 'chat.cjs'),
        '@/lib/staffDisposalLocatorClient': path.join(scratch, 'approvals.cjs'), '@': path.join(repo, 'src') },
    },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [path.join(scratch, 'loader.cjs')] }] },
  }, (error, stats) => error || stats.hasErrors()
    ? reject(error || new Error(stats.toString({ all: false, errors: true }))) : resolve()));
  server = http.createServer((req, res) => {
    const js = req.url === '/bundle.js';
    res.setHeader('Content-Type', js ? 'application/javascript; charset=utf-8' : 'text/html; charset=utf-8');
    res.end(js ? fs.readFileSync(path.join(scratch, 'bundle.js'))
      : '<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: 'Disposal lookup' }).click();
  await page.getByRole('searchbox').fill('13 Mile');
  await page.getByRole('checkbox', { name: 'Published overnight hours' }).check();
  assert.equal(await page.getByRole('button', { name: /13 Mile Landfill/ }).count(), 0);
  await page.getByRole('button', { name: /13 Mile WPF/ }).click();
  await page.getByText('Research candidate', { exact: true }).waitFor();
  const send = page.getByRole('button', { name: 'Send to driver chat' });
  assert.equal(await send.isEnabled(), false);
  await page.getByLabel('Driver · Dispatch team chat').selectOption('test-driver');
  await page.getByLabel('Load to check (optional)').fill('60 bbl to verify');
  const preview = await page.getByLabel('Driver chat message').inputValue();
  assert.match(preview, /HOLD.*13 Mile WPF/);
  assert.match(preview, /48\.348084, -103\.624031.*truck entrance unverified/);
  assert.match(preview, /google\.com\/maps\/search/);
  assert.deepEqual(await page.evaluate(() => window.calls.map(item => item.action)), ['directory']);
  await send.click();
  await page.getByText('Message queued for Synthetic driver in Dispatch team chat.').waitFor();
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.map(item => item.action), ['directory', 'dispatch', 'send']);
  assert.deepEqual(calls[1], { action: 'dispatch', companyId: 'test-company', driverId: 'test-driver' });
  assert.deepEqual(calls[2], { action: 'send', threadId: 'test-thread', companyId: 'test-company', text: preview });
  assert.equal(await send.isEnabled(), false);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + '/?wrongCompany');
  await page.getByRole('button', { name: 'Disposal lookup' }).click();
  await page.getByRole('searchbox').fill('Maston');
  await page.getByRole('button', { name: /Maston 1/ }).click();
  await page.getByRole('button', { name: 'Retry driver lookup' }).waitFor();
  assert.equal(await send.isEnabled(), false);
  assert.match(await page.getByLabel('Driver chat message').inputValue(), /Truck entrance GPS: unverified/);
  await page.goto(url + '/?readOnly');
  await page.getByRole('button', { name: 'Disposal lookup' }).click();
  await page.getByRole('searchbox').fill('Maston');
  await page.getByRole('button', { name: /Maston 1/ }).click();
  assert.equal(await send.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  assert.equal(await page.getByText('Gate and approvals', { exact: true }).count(), 0);
  await page.getByRole('searchbox').fill('WO Watford');
  await page.getByRole('button', { name: /WO Watford #1/ }).click();
  await page.getByText('Facility verified', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Driver chat message').inputValue().then(value => value.includes('Truck entrance: 47.793842, -103.213508')), true);
  assert.match(await page.getByLabel('Driver chat message').inputValue(), /Customer approval:\s*$/);

  await page.goto(url + '/?manage&readOnly');
  await page.getByRole('button', { name: 'Disposal lookup' }).click();
  await page.getByRole('searchbox').fill('Prairie');
  await page.getByRole('button', { name: /Prairie Disposal/ }).click();
  await page.getByText('Gate and approvals', { exact: true }).click();
  await page.getByLabel('Company drop-off entry').selectOption('gate-one');
  await page.getByText('Candidate · hold', { exact: true }).waitFor();
  await page.getByLabel('Truck entrance latitude').fill('48.2');
  await page.getByLabel('Truck entrance longitude').fill('-103.5');
  await page.getByLabel('Confirmation source').fill('Synthetic operator confirmation');
  await page.getByRole('checkbox', { name: 'Pumpable tank bottoms' }).check();
  const future = await page.evaluate(() => {
    const at = new Date();
    const local = at.getTime() - at.getTimezoneOffset() * 60000;
    return [(local-3600000),(local+3600000),(local+86400000)].map(ms => new Date(ms).toISOString().slice(0,16));
  });
  await page.getByLabel('Receiving from (local time)').fill(future[0]);
  await page.getByLabel('Receiving until (local time)').fill(future[1]);
  await page.getByLabel('Tank washout in this receiving window').selectOption('yes');
  await page.getByRole('checkbox', { name: 'I verified this is the truck entrance' }).check();
  await page.getByRole('checkbox', { name: 'Operator confirmed third-party tanker access' }).check();
  await page.getByRole('button', { name: 'Save gate verification' }).click();
  await page.getByText('Truck gate verification saved.').waitFor();
  await page.getByLabel('Open job').selectOption('job-one');
  await page.getByLabel('Material for approval').selectOption('tank_bottoms');
  await page.getByLabel('Standing rule', { exact: true }).selectOption('dispatch_permission');
  await page.getByLabel('Rule expires (local time)').fill(future[2]);
  await page.getByRole('button', { name: 'Save material rule' }).click();
  await page.getByText('Standing material rule saved.').waitFor();
  await page.getByRole('button', { name: 'Approve this job only' }).click();
  await page.getByText('Approved for this job only.').waitFor();
  const grant = await page.evaluate(() => window.calls.find(call => call.action === 'grant'));
  assert.match(grant.gateId, /prairie/);
  assert.equal(grant.jobId, 'job-one');
  assert.equal(grant.material, 'tank_bottoms');
  await page.getByRole('button', { name: 'Revoke one-job permission' }).click();
  await page.getByText('One-job permission revoked.').waitFor();
  console.log('PASS disposal lookup: overnight filter, candidate and GPS wording, explicit driver send, company and read-only guards, and job-specific approval rules. Chat was mocked.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(scratch, { recursive: true, force: true });
}
