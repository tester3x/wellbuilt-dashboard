import { assignmentMessageId, assignmentText, validAssignmentOutbox } from '../assignmentChat';

const id = 'dispatch-1';
const event = { dispatchId: id, companyId: 'company-a', driverId: 'driver-a', status: 'pending' };
const job = { companyId: 'company-a', driverId: 'driver-a', status: 'pending',
  builderOwnership: { kind: 'staff', actorId: 'staff-a' }, wellName: 'Gunslinger', jobType: 'service' };

test('one canonical dispatch ID yields one message identity across a multi-driver project and retry', () => {
  expect(assignmentMessageId(id)).toBe(assignmentMessageId(id));
  expect(assignmentMessageId('dispatch-2')).not.toBe(assignmentMessageId(id));
  expect(validAssignmentOutbox(id, event, job)).toBe(true);
  expect(validAssignmentOutbox('dispatch-2', { ...event, dispatchId: 'dispatch-2', driverId: 'driver-b' },
    { ...job, driverId: 'driver-b' })).toBe(true);
  expect(assignmentText(job, id)).toContain('Service work job: Gunslinger · Dispatch dispatch-1');
});

test('no cross-company, mismatched driver, or driver-built birth is eligible', () => {
  expect(validAssignmentOutbox(id, { ...event, companyId: 'company-b' }, job)).toBe(false);
  expect(validAssignmentOutbox(id, { ...event, driverId: 'driver-b' }, job)).toBe(false);
  expect(validAssignmentOutbox(id, event, { ...job, builderOwnership: { kind: 'driver' } })).toBe(false);
  expect(validAssignmentOutbox(id, event, { ...job, builderOwnership: undefined })).toBe(false);
  expect(validAssignmentOutbox(id, { ...event, status: 'delivered' }, job)).toBe(false);
});

test('text is bounded to one job and does not render client-supplied identity', () => {
  const text = assignmentText({ ...job, wellName: 'W'.repeat(500), driverName: 'secret' }, id);
  expect(text.length).toBeLessThan(200);
  expect(text).not.toContain('secret');
  expect(text).toContain('Dispatch dispatch-1');
});
