import { prepareJobChangeDelivery } from '../jobChangeDelivery';

const id = 'a'.repeat(64);
const event = { companyId: 'company-a', projectId: 'project-a', revision: 3,
  changes: { requiredBarrels: { from: 2000, to: 1000 } }, remainingBbl: 400,
  recipientDriverIds: ['driver-1', 'driver-2', 'driver-1'], deliveryStatus: 'pending' };

test('accepted revision has stable per-conversation identity and all captured recipients', () => {
  const value = prepareJobChangeDelivery(id, event);
  expect(value.ok).toBe(true);
  if (!value.ok) return;
  expect(value.messageId).toBe(`job_update_${id}`);
  expect(value.event.recipientDriverIds).toEqual(['driver-1', 'driver-2']);
  expect(value.text).toContain('Target BBL: 1000 · 400 BBL remaining');
  expect(prepareJobChangeDelivery(id, event)).toEqual(value);
});

test('invalid identity or arbitrary changed field cannot produce a chat notice', () => {
  expect(prepareJobChangeDelivery('bad', event)).toEqual({ ok: false, reason: 'invalid_job_change_event' });
  expect(prepareJobChangeDelivery(id, { ...event, companyId: 'other/path' }).ok).toBe(false);
  expect(prepareJobChangeDelivery(id, { ...event, changes: { secret: { to: 'x' } } }).ok).toBe(false);
});
