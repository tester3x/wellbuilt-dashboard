import { createHash } from 'node:crypto';

jest.mock('firebase-admin', () => ({
  firestore: Object.assign(jest.fn(), {
    Timestamp: { now: () => ({ toMillis: () => 2000 }) },
    FieldValue: { serverTimestamp: () => 'SERVER_TIME' },
  }),
  database: jest.fn(),
}));
jest.mock('../dispatchConversations', () => ({
  CONVERSATIONS: 'dispatch_conversations',
  ensureConversation: jest.fn(async (_company: string, driver: string) => `thread-${driver}`),
  validConversation: jest.fn(() => true),
}));

import * as admin from 'firebase-admin';
import { deliverCrewChangeChat } from '../crewChangeChat';

type Row = Record<string, any>;
const eventId = createHash('sha256').update('company-a:dispatch-1:1').digest('hex');
const eventPath = `dispatch_crew_change_outbox/${eventId}`;
const jobPath = 'dispatches/dispatch-1';
const messages = ['driver-a', 'driver-b'].map(driver =>
  `dispatch_conversations/thread-${driver}/messages/crew_change_${eventId}`);

function fixture() {
  const rows = new Map<string, Row>([
    [eventPath, { eventId, companyId: 'company-a', dispatchId: 'dispatch-1', projectId: 'project-1',
      serviceGroupId: null, revision: 1, action: 'after_current_load',
      recipientDriverIds: ['driver-a', 'driver-b'], deliveryStatus: 'pending', createdAt: { toMillis: () => 1000 } }],
    [jobPath, { companyId: 'company-a', projectId: 'project-1', driverId: 'driver-a', driverName: 'Alex' }],
    ...['driver-a', 'driver-b'].map(driver => [
      `dispatch_conversations/thread-${driver}`, { companyId: 'company-a', driverId: driver },
    ] as [string, Row]),
  ]);
  const writes: string[] = [];
  const snap = (path: string) => ({ exists: rows.has(path), data: () => rows.get(path), get: (key: string) => rows.get(path)?.[key] });
  const ref = (path: string): any => ({ path, get: async () => snap(path),
    collection: (name: string) => ({ doc: (key: string) => ref(`${path}/${name}/${key}`) }) });
  const db: any = { collection: (name: string) => ({ doc: (key: string) => ref(`${name}/${key}`) }),
    runTransaction: async (fn: any) => {
      const pending: Array<() => void> = [];
      const result = await fn({ get: async (r: any) => snap(r.path),
        create: (r: any, data: Row) => pending.push(() => { if (rows.has(r.path)) throw new Error('duplicate'); rows.set(r.path, data); writes.push(r.path); }),
        update: (r: any, data: Row) => pending.push(() => { rows.set(r.path, { ...rows.get(r.path), ...data }); writes.push(r.path); }),
      });
      pending.forEach(write => write());
      return result;
    },
  };
  (admin.firestore as unknown as jest.Mock).mockReturnValue(db);
  (admin.database as unknown as jest.Mock).mockReturnValue({ ref: (path: string) => ({ once: async () => ({ val: () =>
    ({ companyId: 'company-a', legalName: path.endsWith('driver-a') ? 'Alex' : 'Blair' }) }) }) });
  return { rows, writes };
}

beforeEach(() => jest.clearAllMocks());

test('one accepted crew change reaches affected and remaining drivers once despite retry', async () => {
  const { rows, writes } = fixture();
  expect(await deliverCrewChangeChat(eventId)).toBe('delivered');
  expect(rows.get(eventPath)?.deliveryStatus).toBe('delivered');
  for (const path of messages) expect(rows.get(path)?.systemData).toMatchObject({ eventId, dispatchId: 'dispatch-1', action: 'after_current_load' });
  expect(await deliverCrewChangeChat(eventId)).toBe('delivered');
  for (const path of messages) expect(writes.filter(write => write === path)).toHaveLength(1);
});

test('partial delivery heals without duplicate chat, foreign project or recipient fails closed', async () => {
  const { rows, writes } = fixture();
  rows.set(messages[0], { systemData: { eventId } });
  expect(await deliverCrewChangeChat(eventId)).toBe('delivered');
  expect(writes).not.toContain(messages[0]);
  const bad = fixture();
  bad.rows.set(jobPath, { ...bad.rows.get(jobPath), projectId: 'other' });
  await expect(deliverCrewChangeChat(eventId)).rejects.toThrow('crew_change_job_scope_changed');
  expect(bad.writes).toEqual([]);
});
