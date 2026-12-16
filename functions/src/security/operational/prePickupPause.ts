type DispatchState = Record<string, unknown>;

const pickupStages = new Set(['on_site_pickup', 'en_route_dropoff', 'on_site_dropoff']);

export function hasPickupCustodyEvidence(row: DispatchState): boolean {
  return row.pickupReached === true || pickupStages.has(String(row.driverStage))
    || Boolean(row.ticketNumber || row.lastPullPacketId) || Number(row.totalBBL) > 0;
}

export function isReleasedPrePickupPause(row: DispatchState): boolean {
  return row.prePickupHardPause === true && row.driverStage === 'paused'
    && ['accepted', 'in_progress'].includes(String(row.status)) && !hasPickupCustodyEvidence(row)
    && !row.removalState && !row.sourceInvoiceDocId && row.type !== 'transfer'
    && !row.splitGroupId && !row.haulGroupId && !row.serviceGroupId;
}

/** Only the server carries the release forward from a verified pickup-bound stage. */
export function projectPrePickupPause(previous: DispatchState, update: DispatchState): DispatchState {
  if (update.status === 'pending') return { prePickupHardPause: false, pickupReached: false };
  if (update.driverStage === undefined) {
    return update.status === undefined ? {} : { prePickupHardPause: false };
  }
  if (pickupStages.has(String(update.driverStage))) {
    return { pickupReached: true, prePickupHardPause: false };
  }
  const released = update.prePickupHardPause === true && update.driverStage === 'paused'
    && typeof update.stageUpdatedAt === 'number' && update.stageUpdatedAt > Number(previous.stageUpdatedAt || 0)
    && previous.driverStage === 'en_route_pickup' && !hasPickupCustodyEvidence(previous)
    && isReleasedPrePickupPause({ ...previous, ...update });
  return { prePickupHardPause: released };
}
