type Stage = 'assign_click' | 'call_start' | 'call_confirmed' | 'call_error';

export function traceChatDispatchTiming(dispatchId: unknown, stage: Stage, startedAt?: number): void {
  if (typeof dispatchId !== 'string' || !/^chat_[a-f0-9]{64}$/.test(dispatchId)) return;
  const key = 'wellbuilt.dispatch.assignmentTiming.v1';
  try {
    const at = Date.now();
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    const entries = Array.isArray(saved) ? saved.filter(row => row && row.at >= at - 86_400_000) : [];
    entries.push({ dispatchId, stage, at, ...(startedAt === undefined ? {} : { elapsedMs: Math.round(performance.now() - startedAt) }) });
    sessionStorage.setItem(key, JSON.stringify(entries.slice(-100)));
  } catch { /* Diagnostics must not alter assignment delivery. */ }
}
