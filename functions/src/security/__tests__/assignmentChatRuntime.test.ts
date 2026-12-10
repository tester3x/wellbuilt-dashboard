jest.mock('firebase-admin', () => ({
  firestore: Object.assign(jest.fn(), {
    Timestamp: { now: () => ({ toMillis: () => 2000 }) },
    FieldValue: { serverTimestamp: () => 'SERVER_TIME' },
  }),
  database: jest.fn(),
}));
jest.mock('../dispatchConversations', () => ({
  CONVERSATIONS: 'dispatch_conversations',
  ensureConversation: jest.fn(async () => 'thread-1'),
  validConversation: jest.fn(() => true),
}));

import * as admin from 'firebase-admin';
import { deliverAssignmentChat } from '../assignmentChat';
import { assignmentMessageId } from '../operational/assignmentChat';

type Row = Record<string, any>;
const id = 'dispatch-1';
const eventPath = `dispatch_assignment_outbox/${id}`;
const jobPath = `dispatches/${id}`;
const threadPath = 'dispatch_conversations/thread-1';
const messagePath = `${threadPath}/messages/${assignmentMessageId(id)}`;

function fixture() {
  const rows = new Map<string, Row>([
    [eventPath, { dispatchId: id, companyId: 'company-a', driverId: 'driver-a', status: 'pending' }],
    [jobPath, { companyId: 'company-a', driverId: 'driver-a', wellName: 'Gunslinger', jobType: 'pw',
      builderOwnership: { kind: 'staff', actorId: 'staff-a' } }],
    [threadPath, { companyId: 'company-a', driverId: 'driver-a' }],
  ]);
  const writes: string[] = [];
  const ref = (path: string): any => ({ path, get: async () => snap(path),
    collection: (name: string) => ({ doc: (key: string) => ref(`${path}/${name}/${key}`) }) });
  const snap = (path: string) => ({ exists: rows.has(path), data: () => rows.get(path),
    get: (key: string) => rows.get(path)?.[key] });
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
  (admin.database as unknown as jest.Mock).mockReturnValue({ ref: (_path: string) => ({ once: async () => ({ val: () =>
    ({ companyId: 'company-a', active: true, legalName: 'Driver A' }) }) }) });
  return { rows, writes };
}

beforeEach(() => jest.clearAllMocks());

test('successful staff birth creates one correlated chat message; retry does not duplicate it', async () => {
  const { rows, writes } = fixture();
  expect(await deliverAssignmentChat(id)).toBe('delivered');
  expect(rows.get(messagePath)?.text).toBe('New Production water job: Gunslinger');
  expect(rows.get(threadPath)?.lastMessage.text).toBe(rows.get(messagePath)?.text);
  expect(rows.get(messagePath)?.systemData).toMatchObject({ companyId: 'company-a', driverId: 'driver-a', dispatchId: id });
  expect(rows.get(eventPath)?.status).toBe('delivered');
  expect(await deliverAssignmentChat(id)).toBe('delivered');
  expect(writes.filter(path => path === messagePath)).toHaveLength(1);
});

test('existing correlated message heals a pending outbox without posting twice', async () => {
  const { rows, writes } = fixture();
  rows.set(messagePath, { systemData: { companyId: 'company-a', dispatchId: id } });
  expect(await deliverAssignmentChat(id)).toBe('delivered');
  expect(rows.get(eventPath)?.status).toBe('delivered');
  expect(writes).not.toContain(messagePath);
});

test('cross-company recipient and driver-built job refuse delivery', async () => {
  const { rows, writes } = fixture();
  rows.set(jobPath, { ...rows.get(jobPath), companyId: 'company-b' });
  await expect(deliverAssignmentChat(id)).rejects.toThrow('assignment_chat_scope_or_state_changed');
  rows.set(jobPath, { ...rows.get(jobPath), companyId: 'company-a', builderOwnership: { kind: 'driver' } });
  await expect(deliverAssignmentChat(id)).rejects.toThrow('assignment_chat_scope_or_state_changed');
  expect(writes).toEqual([]);
});

test('missing or foreign driver profile cannot create a chat message', async () => {
  const { writes } = fixture();
  (admin.database as unknown as jest.Mock).mockReturnValue({ ref: () => ({ once: async () => ({ val: () => null }) }) });
  await expect(deliverAssignmentChat(id)).rejects.toThrow('assignment_chat_recipient_scope_changed');
  (admin.database as unknown as jest.Mock).mockReturnValue({ ref: () => ({ once: async () => ({ val: () =>
    ({ companyId: 'company-b', active: true }) }) }) });
  await expect(deliverAssignmentChat(id)).rejects.toThrow('assignment_chat_recipient_scope_changed');
  expect(writes).toEqual([]);
});
