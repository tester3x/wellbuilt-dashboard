import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync('src/app/dispatch/page.tsx', 'utf8');
const start = source.indexOf('  async function submitPWDispatch(');
const end = source.indexOf('  const builderChatWell', start);
assert.ok(start >= 0 && end > start);
const { outputText } = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
});

function fixture() {
  const well = { wellName: 'Fixture well' };
  const driver = { key: 'fixture-driver', displayName: 'Fixture driver' };
  const calls = {};
  const setters = Object.fromEntries([
    'Assigning', 'PwDispatchError', 'Dispatches', 'Message', 'TicketSeriesOverride',
    'InvoiceSeriesOverride', 'AssignWellSearch', 'BoardMode', 'WorkspaceTab',
    'RightPanelTab', 'ExpandedBuilder', 'AssignTarget', 'AssignDriverHash', 'AssignNotes',
    'AssignLoadCount', 'AssignDisposal', 'AssignDisposalWell', 'DisposalSearch', 'DisposalResults',
  ].map(name => [`set${name}`, value => { calls[name] = value; }]));
  let resolve;
  let reject;
  const confirmation = new Promise((yes, no) => { resolve = yes; reject = no; });
  const context = {
    ...setters, Error, assignTarget: well, assignDriverHash: driver.key, assignLoadCount: 1,
    builderChatRequest: null, drivers: [driver], wells: [well], allOperatorWells: [],
    builderOperator: '', assignNotes: 'Fixture notes', assignDisposalWell: null, assignDisposal: '',
    Timestamp: { now: () => ({ toMillis: () => 123 }) }, user: { role: 'dispatcher' },
    assertCanPredispatch() {}, getPriority: () => ({ sortOrder: 0 }),
    assignmentIdentityForDriver: () => ({ driverId: driver.key }), operatorForBuilderWell: () => '',
    dispatchLevelSnapshot: () => ({}), dispatchDropoffFields: () => ({}),
    staffCreateDispatch: () => confirmation, trackJobTypeUsage() {}, finalizeAction() {},
  };
  const submit = vm.runInNewContext(`${outputText}\nsubmitPWDispatch`, context);
  return { submit, resolve, reject, calls };
}

const sent = fixture();
const pending = sent.submit();
assert.equal(sent.calls.Assigning, true);
assert.equal(sent.calls.BoardMode, undefined);
assert.equal(sent.calls.AssignTarget, undefined);
sent.resolve({ dispatchId: 'verified-dispatch' });
await pending;
assert.equal(sent.calls.Dispatches([])[0].id, 'verified-dispatch');
assert.equal(sent.calls.Dispatches([{ id: 'verified-dispatch' }]).length, 1);
assert.equal(sent.calls.AssignTarget, null);
assert.equal(sent.calls.AssignDriverHash, '');
assert.equal(sent.calls.BoardMode, 'overview');
assert.equal(sent.calls.RightPanelTab, 'jobs');
assert.match(sent.calls.Message, /Fixture well.*Fixture driver/);
assert.equal(sent.calls.Assigning, false);

const denied = fixture();
const rejection = denied.submit();
denied.reject(new Error('driver_commitment_conflict'));
await rejection;
assert.match(denied.calls.PwDispatchError, /conflicting assignment/);
assert.equal(denied.calls.BoardMode, undefined);
assert.equal(denied.calls.AssignTarget, undefined);
assert.equal(denied.calls.Dispatches, undefined);
assert.equal(denied.calls.Assigning, false);
assert.match(source, /pwDispatchError && selectedWells\.size === 0 && \(\s*<p role="alert"/);
console.log('PASS: Production Water waits for confirmation, closes and shows the confirmed job, or keeps the draft with an inline rejection.');
