import { customerSeriesKey, pinnedQueuedProjectSeries, selectDispatchSeries } from '../numberSeriesSelection';
import { pickDriverCreateFields } from '../createDriverDispatch';

const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64);
test('job override beats customer and company defaults without changing old jobs', () => {
  const company = {managedTicketSeriesEnabled: true, ticketDefaultSeriesId: A,
    numberSeriesCustomerDefaults: {[customerSeriesKey(' Slawson  Exploration ')]: {ticket: B}}};
  expect(selectDispatchSeries({kind: 'ticket', company, operator: 'SLAWSON EXPLORATION'})).toBe(B);
  expect(selectDispatchSeries({kind: 'ticket', company, operator: 'SLAWSON EXPLORATION', jobOverride: C})).toBe(C);
  expect(selectDispatchSeries({kind: 'ticket', company, operator: 'Other'})).toBe(A);
});
test('white and gold defaults are independent and disabled modes refuse overrides', () => {
  const company = {managedTicketSeriesEnabled: true, managedInvoiceSeriesEnabled: true,
    ticketDefaultSeriesId: A, invoiceDefaultSeriesId: B};
  expect(selectDispatchSeries({kind: 'ticket', company})).toBe(A);
  expect(selectDispatchSeries({kind: 'invoice', company})).toBe(B);
  expect(selectDispatchSeries({kind: 'invoice', company: {}})).toBeNull();
  expect(() => selectDispatchSeries({kind: 'invoice', company: {}, jobOverride: C})).toThrow('series_not_enabled');
  expect(() => selectDispatchSeries({kind: 'ticket', company: {managedTicketSeriesEnabled: true}})).toThrow('series_default_missing');
});
test('driver-created dispatch accepts only exact immutable series IDs', () => {
  expect(pickDriverCreateFields({ticketSeriesId: A, invoiceSeriesId: B})).toEqual({ok: true, fields: {ticketSeriesId: A, invoiceSeriesId: B}});
  expect(pickDriverCreateFields({ticketSeriesId: 'TJ000001'})).toMatchObject({ok: false, reason: 'invalid_number_series'});
});
test('queued child inherits exact project series, never a changed default', () => {
  const company = { managedTicketSeriesEnabled: true, managedInvoiceSeriesEnabled: true,
    ticketDefaultSeriesId: C, invoiceDefaultSeriesId: C };
  expect(pinnedQueuedProjectSeries({ ticketSeriesId: A, invoiceSeriesId: B }, company))
    .toEqual({ ticketSeriesId: A, invoiceSeriesId: B });
  expect(() => pinnedQueuedProjectSeries({ ticketSeriesId: A }, company)).toThrow('invoiceSeriesId_not_pinned');
  expect(() => pinnedQueuedProjectSeries({ ticketSeriesId: A }, {})).toThrow('ticketSeriesId_not_enabled');
  expect(pinnedQueuedProjectSeries({}, {})).toEqual({});
});
