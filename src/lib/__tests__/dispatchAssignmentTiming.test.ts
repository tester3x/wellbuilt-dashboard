import assert from 'node:assert/strict';
import { test } from 'node:test';
import { traceChatDispatchTiming } from '../dispatchAssignmentTiming';

test('browser timing keeps separate attempts without logging nonassignment input or request contents', () => {
  const payloads = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => payloads.get(key) ?? null,
    setItem: (key: string, value: string) => payloads.set(key, value),
  } });
  try {
    const first = 'chat_' + 'a'.repeat(64);
    const second = 'chat_' + 'b'.repeat(64);
    traceChatDispatchTiming('business-text', 'assign_click');
    traceChatDispatchTiming(first, 'assign_click');
    traceChatDispatchTiming(first, 'call_error', performance.now());
    traceChatDispatchTiming(first, 'call_confirmed', performance.now());
    traceChatDispatchTiming(second, 'call_start');
    const rows = JSON.parse([...payloads.values()][0]);
    assert.deepEqual(rows.map((row: { dispatchId: string; stage: string }) => [row.dispatchId, row.stage]), [
      [first, 'assign_click'], [first, 'call_error'], [first, 'call_confirmed'], [second, 'call_start'],
    ]);
    assert(rows.every((row: Record<string, unknown>) => Object.keys(row).every(key => ['dispatchId', 'stage', 'at', 'elapsedMs'].includes(key))));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});
