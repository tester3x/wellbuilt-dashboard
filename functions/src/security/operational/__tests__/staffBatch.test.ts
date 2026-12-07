import { validStaffBatchUse } from '../staffBatch';

const input = { companyId: 'company', actorUid: 'staff', driverId: 'driver', wellName: 'Well A', dispatchId: 'd1', nowMs: 100 };
const batch = { companyId: 'company', actorUid: 'staff', driverId: 'driver', wellNames: ['Well A', 'Well B'],
  dispatchByWell: {}, expiresAtMs: 200 };

test('only a server-recorded, bounded manifest can group staff jobs', () => {
  expect(validStaffBatchUse(batch, input)).toBe(true);
  expect(validStaffBatchUse(null, input)).toBe(false);
  expect(validStaffBatchUse({ ...batch, companyId: 'other' }, input)).toBe(false);
  expect(validStaffBatchUse({ ...batch, actorUid: 'other' }, input)).toBe(false);
  expect(validStaffBatchUse({ ...batch, driverId: 'other' }, input)).toBe(false);
  expect(validStaffBatchUse(batch, { ...input, wellName: 'Well C' })).toBe(false);
  expect(validStaffBatchUse(batch, { ...input, nowMs: 201 })).toBe(false);
});

test('one well binds to one dispatch and exact retry is allowed', () => {
  expect(validStaffBatchUse({ ...batch, dispatchByWell: { 'Well A': 'd1' } }, input)).toBe(true);
  expect(validStaffBatchUse({ ...batch, dispatchByWell: { 'Well A': 'd2' } }, input)).toBe(false);
});
