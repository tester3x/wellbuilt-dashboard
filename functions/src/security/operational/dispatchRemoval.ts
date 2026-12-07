export function decideDispatchRemoval(input: {
  status: string;
  removalState?: string;
  revision: number;
  expectedRevision: number;
  operationId: string;
  lastOperationId?: string;
  hasOpenInvoice: boolean;
}): { ok: true; result: 'cancelled' | 'after_current_load' | 'undone' | 'already_applied'; nextRevision: number }
  | { ok: false; reason: string } {
  const { status, removalState, revision, expectedRevision, operationId, lastOperationId, hasOpenInvoice } = input;
  if (lastOperationId === operationId) return { ok: true, result: 'already_applied', nextRevision: revision };
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== revision) return { ok: false, reason: 'stale_removal_revision' };
  if (removalState === 'after_current_load') {
    if (status === 'completed' || status === 'cancelled') return { ok: false, reason: 'boundary_already_passed' };
    return { ok: true, result: 'undone', nextRevision: revision + 1 };
  }
  if (removalState === 'consumed' || ['completed', 'cancelled', 'declined', 'dismissed'].includes(status)) {
    return { ok: false, reason: 'terminal_dispatch' };
  }
  if (!['pending', 'pending_approval', 'accepted', 'in_progress', 'paused'].includes(status)) {
    return { ok: false, reason: 'invalid_dispatch_status' };
  }
  return { ok: true, result: hasOpenInvoice || ['accepted', 'in_progress', 'paused'].includes(status)
    ? 'after_current_load' : 'cancelled', nextRevision: revision + 1 };
}

/** The same dispatch document is read and written by close and undo in one
 * Firestore transaction, so whichever commits first decides the boundary. */
export function statusAfterClosedLoad(requestedStatus: string, removalState: unknown): {
  status: string; consumeRemoval: boolean;
} {
  const consumeRemoval = ['pending', 'completed'].includes(requestedStatus) && removalState === 'after_current_load';
  return { status: consumeRemoval ? 'completed' : requestedStatus, consumeRemoval };
}
