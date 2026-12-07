import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crewChangeText, shouldAdvanceCrewPreview, validCrewChangeEvent } from '../crewChangeChat';

const eventId = createHash('sha256').update('company:dispatch-1:2').digest('hex');
const event = { eventId, companyId: 'company', dispatchId: 'dispatch-1', projectId: 'project-1',
  serviceGroupId: null, revision: 2, action: 'after_current_load', recipientDriverIds: ['driver-1', 'driver-2'],
  deliveryStatus: 'pending' };

test('crew notice has a stable scoped identity and distinct removal/undo language', () => {
  expect(validCrewChangeEvent(eventId, event)).toBe(true);
  expect(validCrewChangeEvent(eventId, { ...event, companyId: '../other' })).toBe(false);
  expect(validCrewChangeEvent(eventId, { ...event, recipientDriverIds: ['../other'] })).toBe(false);
  expect(crewChangeText('after_current_load', 'Alex Driver', 'dispatch-1')).toContain('finish the current load');
  expect(crewChangeText('undone', 'Alex Driver', 'dispatch-1')).toContain('undone');
  expect(crewChangeText('cancelled', 'Alex Driver', 'dispatch-1')).toContain('removed');
  expect(shouldAdvanceCrewPreview({ 'dispatch-1': 2 }, 'dispatch-1', 1)).toBe(false);
  expect(shouldAdvanceCrewPreview({ 'dispatch-1': 2 }, 'dispatch-1', 3)).toBe(true);
});

test('accepted removal writes outbox in the dispatch transaction and replay skips it', () => {
  const callable = readFileSync(join(__dirname, '../../staffSetDispatchRemovalCallable.ts'), 'utf8');
  const delivery = readFileSync(join(__dirname, '../../crewChangeChat.ts'), 'utf8');
  expect(callable.indexOf("decided.result === 'already_applied'")).toBeLessThan(callable.indexOf("tx.create(fs.collection('dispatch_crew_change_outbox')"));
  expect(callable).toMatch(/tx\.update\(ref, patch\)/);
  expect(delivery).toMatch(/doc\(`crew_change_\$\{eventId\}`\)/);
  expect(delivery).toMatch(/message\.exists/);
  expect(delivery).toMatch(/profile\.companyId !== event\.companyId/);
});
