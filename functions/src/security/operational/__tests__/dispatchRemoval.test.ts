import { decideDispatchRemoval, statusAfterClosedLoad } from '../dispatchRemoval';

const base = { status: 'in_progress', revision: 0, expectedRevision: 0, operationId: 'remove-1', hasOpenInvoice: true };

test('active ticket is allowed to finish; untouched assignment cancels immediately', () => {
  expect(decideDispatchRemoval(base)).toEqual({ ok: true, result: 'after_current_load', nextRevision: 1 });
  expect(decideDispatchRemoval({ ...base, status: 'pending', hasOpenInvoice: false }))
    .toEqual({ ok: true, result: 'cancelled', nextRevision: 1 });
  expect(decideDispatchRemoval({ ...base, status: 'accepted', hasOpenInvoice: true }))
    .toEqual({ ok: true, result: 'after_current_load', nextRevision: 1 });
});

test('same X undoes before boundary, stale undo fails after boundary', () => {
  expect(decideDispatchRemoval({ ...base, removalState: 'after_current_load', revision: 1,
    expectedRevision: 1, operationId: 'undo-2' }))
    .toEqual({ ok: true, result: 'undone', nextRevision: 2 });
  expect(decideDispatchRemoval({ ...base, removalState: 'consumed', revision: 1,
    expectedRevision: 1, operationId: 'undo-2' }))
    .toEqual({ ok: false, reason: 'terminal_dispatch' });
  expect(decideDispatchRemoval({ ...base, removalState: 'after_current_load', revision: 1,
    expectedRevision: 0, operationId: 'undo-2' }))
    .toEqual({ ok: false, reason: 'stale_removal_revision' });
});

test('same operation retry is idempotent and does not increment revision', () => {
  expect(decideDispatchRemoval({ ...base, revision: 1, lastOperationId: 'remove-1' }))
    .toEqual({ ok: true, result: 'already_applied', nextRevision: 1 });
});

test('closed load consumes removal, but an earlier undo lets the normal cycle continue', () => {
  expect(statusAfterClosedLoad('pending', 'after_current_load'))
    .toEqual({ status: 'completed', consumeRemoval: true });
  expect(statusAfterClosedLoad('pending', 'none'))
    .toEqual({ status: 'pending', consumeRemoval: false });
  expect(statusAfterClosedLoad('completed', 'after_current_load'))
    .toEqual({ status: 'completed', consumeRemoval: false });
});
