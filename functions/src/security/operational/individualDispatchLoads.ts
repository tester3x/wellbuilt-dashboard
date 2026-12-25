import { createHash } from 'node:crypto';
import { autoWellNameMatches } from './chatDispatchAssignment';
import { isIndependentDriverPlan, isIndependentImmediateDriverDispatch } from './createDriverDispatch';
// Match the deployed waiting-assignment guard without changing unrelated creation callables.
const isWaitingDispatch = (job:LoadRow) => (job.status === 'pending' || job.status === 'pending_approval')
  && !job.acceptedAt && !job.startedAt && !job.invoiceDocId;
import { hasPickupCustodyEvidence, isReleasedPrePickupPause } from './prePickupPause';

const active = new Set(['accepted', 'in_progress', 'paused']);
const pending = new Set(['pending', 'pending_approval']);
const terminal = new Set(['completed', 'cancelled', 'canceled', 'declined', 'dismissed']);
const text = (v: unknown): string => typeof v === 'string' ? v.trim() : '';
const validId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const hash = (parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export type LoadRow = Record<string, unknown> & {id: string};
export type LoadScope = {companyId: string; driverId: string};

function inScope(row: LoadRow, scope: LoadScope): boolean {
  return row.companyId === scope.companyId && row.driverId === scope.driverId && validId(row.id);
}

/** Dedicated display grouping, separate from execution IDs, split and haul families.
 * A legacy record with no group retains its own identity until explicitly extended. */
export function individualLoadGroupId(scope: LoadScope, anchorId: string): string {
  return 'lg_' + hash([scope.companyId, scope.driverId, anchorId]);
}

function groupKey(row: LoadRow): string {
  return validId(row.dispatchLoadGroupId) ? row.dispatchLoadGroupId : row.id;
}

/** Only current, uniquely identifiable work can resolve a contextual reference.
 * Named requests can target a unique pending or active group. */
export function resolveExtraLoadTarget(rows: LoadRow[], scope: LoadScope, target:
  {kind: 'current_job'} | {kind: 'named_well'; well: string}):
  {ok: true; anchor: LoadRow; groupId: string} | {ok: false; reason: string} {
  const candidates = rows.filter(row => inScope(row, scope) &&
    (target.kind === 'current_job'
      ? active.has(text(row.status))
      : (active.has(text(row.status)) || pending.has(text(row.status))) &&
        [row.wellName, row.ndicWellName].some(name => autoWellNameMatches(name, target.well))));
  const groups = new Set(candidates.map(groupKey));
  if (groups.size !== 1) return {ok: false, reason: groups.size ? 'ambiguous_job' : 'job_not_found'};
  // An explicitly current job must not resolve to two independently active loads.
  const current = candidates.filter(row => active.has(text(row.status)));
  if (current.length > 1) return {ok: false, reason: 'ambiguous_active_load'};
  const anchor = current[0] || candidates.slice().sort((a,b) => a.id.localeCompare(b.id))[0];
  if (anchor.splitGroupId || anchor.haulGroupId || anchor.projectId ||
      (anchor.dispatchLoadGroupId !== undefined && !validId(anchor.dispatchLoadGroupId))) {
    return {ok: false, reason: 'complex_family_needs_review'};
  }
  return {ok: true, anchor,
    groupId: text(anchor.dispatchLoadGroupId) || individualLoadGroupId(scope, anchor.id)};
}

/** Stable per-operation children. Retry recreates the same proposed IDs, never
 * allocates additional work. An executor must use an atomic create/receipt. */
export function planIndividualLoads(input: LoadScope & {
  operationId: string; groupId: string; count: number;
}): {id: string; dispatchLoadGroupId: string; loadCount: 1; loadsCompleted: 0}[] | null {
  if (![input.companyId,input.driverId,input.operationId,input.groupId].every(validId) ||
      !Number.isInteger(input.count) || input.count < 1 || input.count > 20) return null;
  return Array.from({length:input.count}, (_,i) => ({
    id:'load_' + hash([input.companyId,input.driverId,input.operationId,input.groupId,i+1]),
    dispatchLoadGroupId:input.groupId, loadCount:1 as const, loadsCompleted:0 as const,
  }));
}

/** Minus removes no started work and never collapses old aggregate records.
 * This only selects an eligible ID; the existing protected cancellation path
 * must recheck ownership, invoice/custody and lifecycle before committing. */
export function selectRemovableLoad(rows: LoadRow[], scope: LoadScope, groupId: string): string | null {
  const members = rows.filter(row => inScope(row,scope) &&
    row.dispatchLoadGroupId === groupId && !terminal.has(text(row.status)));
  return members.filter(isUntouchedLoad).sort((a,b) => b.id.localeCompare(a.id))[0]?.id || null;
}

export function isUntouchedLoad(row:LoadRow):boolean {
  return row.status === 'pending' &&
    (row.loadCount === undefined || row.loadCount === 1) &&
    (row.loadsCompleted === undefined || row.loadsCompleted === 0) &&
    !row.invoiceDocId && !row.invoiceNumber && !row.ticketNumber && !row.acceptedAt && !row.startedAt && !row.driverStage && !row.lastPullPacketId &&
    !row.splitGroupId && !row.haulGroupId && !row.projectId;
}

/** First load keeps the original request ID for existing callable clients.
 * Every additional load gets a unique, deterministic execution ID. */
export function planChatBirthLoads(scope: LoadScope, requestId: string, count: number) {
  if (!/^chat_[a-f0-9]{64}$/.test(requestId)) return null;
  const groupId = individualLoadGroupId(scope, requestId);
  const planned = planIndividualLoads({...scope, operationId:requestId, groupId, count});
  if (!planned) return null;
  return planned.map((row,i)=>({...row, id:i===0 ? requestId : row.id}));
}

/** Advance assignments may exist in DDJD while another load is running.
 * A grouped individual load must not start while another independent load
 * is active, and another job cannot start while such a load is active.
 * An ordinary driver self-start also uses this fence, including when two pending
 * creates reach acceptance in either order. */
export function groupedLoadStartConflict(rows: LoadRow[], scope: LoadScope, target: LoadRow): string | null {
  if (!inScope(target, scope)) return null; // caller separately enforces identity
  const governed = (row: LoadRow) => validId(row.dispatchLoadGroupId) || validId(row.chatDispatchRequestId)
    || (row.source === 'driver' && isIndependentDriverPlan(row.id, row));
  const selfStart = isIndependentImmediateDriverDispatch(target);
  return rows.find(row => {
    if (!inScope(row, scope) || row.id === target.id) return false;
    if (isReleasedPrePickupPause(row)) return false;
    if (active.has(text(row.status)) && (hasPickupCustodyEvidence(row) || isReleasedPrePickupPause(target))) return true;
    if (selfStart || isIndependentImmediateDriverDispatch(row)) {
      return active.has(text(row.status)) || (pending.has(text(row.status)) && !isWaitingDispatch(row));
    }
    return active.has(text(row.status)) && (governed(target) || governed(row));
  })?.id || null;
}
