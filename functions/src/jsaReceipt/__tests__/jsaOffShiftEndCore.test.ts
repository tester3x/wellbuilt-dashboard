import { canonicalJsaMode, parseJobCloseEndIntent, sameCloseIntent } from '../jsaOffShiftEndCore';

const period = 'a'.repeat(48);
const valid = {
  version: 1, intentId: 'close:invoice-1', companyId: 'company-1', driverId: 'driver-1',
  invoiceId: 'invoice-1', dispatchId: 'dispatch-1', ticketIds: ['ticket-1'],
  jsa: { mode: 'per_shift', periodId: period, endPeriodId: period,
    endIntent: 'requested', obligation: 'required' },
};

test('accepts exact bound close and legacy JSA policy aliases', () => {
  expect(parseJobCloseEndIntent(valid)).not.toBeNull();
  expect(parseJobCloseEndIntent({ ...valid, dispatchId: null })).not.toBeNull();
  expect(canonicalJsaMode('per_load')).toBe('per_job');
  expect(canonicalJsaMode('per_location')).toBe('per_job');
  expect(canonicalJsaMode(undefined)).toBeNull();
});

test.each([
  { intentId: 'close:another' }, { companyId: '' }, { driverId: '' },
  { dispatchId: '' }, { ticketIds: [] }, { ticketIds: ['ticket-1', 'ticket-1'] },
  { jsa: { ...valid.jsa, endPeriodId: 'b'.repeat(48) } },
  { jsa: { ...valid.jsa, endIntent: 'none' } },
  { jsa: { ...valid.jsa, obligation: 'review' } },
  { jsa: { ...valid.jsa, mode: 'off' } },
])('rejects unbound or ambiguous end intent %#', change => {
  expect(parseJobCloseEndIntent({ ...valid, ...change })).toBeNull();
});

test('retry cannot switch ticket, period, mode or job under one intent id', () => {
  expect(sameCloseIntent({ ...valid, ticketIds: ['ticket-1'] }, parseJobCloseEndIntent(valid)!)).toBe(true);
  expect(sameCloseIntent({ ...valid, ticketIds: ['ticket-2'] }, parseJobCloseEndIntent(valid)!)).toBe(false);
  expect(sameCloseIntent({ ...valid, jsa: { ...valid.jsa, periodId: 'b'.repeat(48), endPeriodId: 'b'.repeat(48) } }, parseJobCloseEndIntent(valid)!)).toBe(false);
  expect(sameCloseIntent({ ...valid, jsa: { ...valid.jsa, mode: 'per_job' } }, parseJobCloseEndIntent(valid)!)).toBe(false);
  expect(sameCloseIntent({ ...valid, invoiceId: 'invoice-2', intentId: 'close:invoice-2' }, parseJobCloseEndIntent(valid)!)).toBe(false);
});
