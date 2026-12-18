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
      <DispatchDisposalLookup companyId="test-company" canSend={!params.has('readOnly')} />
    );
  `);
  await new Promise((resolve, reject) => webpack({
    mode: 'development', context: repo, entry: path.join(scratch, 'entry.tsx'),
    output: { path: scratch, filename: 'bundle.js', hashFunction: 'sha256' },
    resolve: {
      extensions: ['.tsx', '.ts', '.js'], modules: [path.join(repo, 'node_modules')],
      alias: { '@/lib/staffChatClient': path.join(scratch, 'chat.cjs'), '@': path.join(repo, 'src') },
    },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: [path.join(scratch, 'loader.cjs')] }] },
  }, (error, stats) => error || stats.hasErrors()
    ? reject(error || new Error(stats.toString({ all: false, errors: true }))) : resolve()));
  server = http.createServer((req, res) => {
    const js = req.url === '/bundle.js';
    res.setHeader('Content-Type', js ? 'application/javascript' : 'text/html');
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
  assert.equal(await page.getByText('Candidate · hold', { exact: true }).isVisible(), true);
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
  console.log('PASS disposal lookup: overnight filter, candidate and GPS wording, explicit driver send, company and read-only guards, and job-specific approval rules. Chat was mocked.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(scratch, { recursive: true, force: true });
}
