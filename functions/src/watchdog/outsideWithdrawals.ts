import {createHash} from 'crypto';

export const OUTSIDE_WITHDRAWAL_WELLS = ['ICEMAN FED CTB', 'MAVERICK FED CTB'];
export interface OutsideWithdrawalPolicy {
  enabled: boolean; enabledAt: string;
  // Frozen before activation. Inference never feeds back into this rate.
  rateMinutesPerFoot: number; rateSource: string;
  bankBblPerFoot: number; calibrationVerified: boolean;
}

function observation(p: any): boolean {
  const proof = p?.watchdogProvenance;
  return p && !p.deleted && (p.requestType || 'pull') === 'pull' &&
    p.source === 'whatsapp_watchdog' && proof?.principalId === 'laptop-watchdog-v2' &&
    !proof.timeEstimate && !p.noLevel && !p.pipelineRunning && !p.flowIntervalBarrier &&
    p.wellDown !== true && p.wellDown !== 'true' &&
    Number.isFinite(p.tankLevelFeet) && p.tankLevelFeet > 0 &&
    ((proof.barrelSource === 'written' && Number.isFinite(p.bblsTaken) && p.bblsTaken > 0 && p.bblsTaken <= 1000) ||
      (proof.observationKind === 'top_only' && p.bblsTaken === 0));
}

/** Top-to-top inventory balance. The first endpoint's stated withdrawal belongs
 * inside the interval; the last endpoint's does not. Never invent a load count,
 * driver, ticket, or exact withdrawal time. Pure function; no production writes.
 */
export function inferOutsideWithdrawal(history: Record<string, any>, packetId: string,
  policy: OutsideWithdrawalPolicy, replay = false): any | null {
  const current = history[packetId];
  if (!policy.enabled || !OUTSIDE_WITHDRAWAL_WELLS.includes(current?.wellName) || !observation(current)) return null;
  const end = Date.parse(current.dateTimeUTC), cutoff = Date.parse(policy.enabledAt);
  const bank = policy.bankBblPerFoot, rate = policy.rateMinutesPerFoot;
  if (![end, cutoff, bank, rate].every(Number.isFinite) || bank <= 0 || rate <= 0 ||
    typeof policy.rateSource !== 'string' || !policy.rateSource || (!replay && end < cutoff)) return null;
  const rows = Object.entries(history).filter(([id, p]) => id !== packetId && p?.wellName === current.wellName &&
    !/^(history_|edit_|delete_)/.test(id) && !p.deleted && (p.requestType || 'pull') === 'pull' &&
    Date.parse(p.dateTimeUTC) <= end).sort((a, b) => Date.parse(b[1].dateTimeUTC) - Date.parse(a[1].dateTimeUTC));
  const previous = rows[0];
  // A missing/uncertain intervening observation is a barrier, not permission to
  // skip back and double count. Simultaneous reports have ambiguous ordering.
  if (!previous || !observation(previous[1]) || rows.some(([, p]) => Date.parse(p.dateTimeUTC) === end)) return null;
  const [previousId, prior] = previous, start = Date.parse(prior.dateTimeUTC);
  if (rows.filter(([, p]) => Date.parse(p.dateTimeUTC) === start).length !== 1) return null;
  const minutes = (end - start) / 60000;
  if (minutes < 15 || minutes > 24 * 60) return null;
  const inventoryDrop = (prior.tankLevelFeet - current.tankLevelFeet) * bank;
  const expectedProduction = minutes / rate * bank;
  const postedWithdrawals = prior.bblsTaken;
  const estimated = inventoryDrop + expectedProduction - postedWithdrawals;
  // Broad, explicit model envelope, NOT a statistical confidence interval.
  const uncertainty = bank * 0.25 + expectedProduction * 0.5 +
    Math.abs(inventoryDrop) * (policy.calibrationVerified ? 0.1 : 0.5);
  const low = Math.max(0, estimated - uncertainty), high = Math.max(0, estimated + uncertainty);
  if (estimated < 50 || low < 25) return null;
  const identity = createHash('sha256').update(JSON.stringify([current.wellName, previousId, packetId, 'outside-v1'])).digest('hex');
  return {identity, version: 1, kind: 'estimated_outside_hauler_withdrawal', status: 'estimated_unverified',
    wellName: current.wellName, visibilityCompanyId: current.companyId || null,
    intervalStart: prior.dateTimeUTC, intervalEnd: current.dateTimeUTC,
    startPacketId: previousId, endPacketId: packetId,
    estimatedBarrels: Math.round(estimated), lowBarrels: Math.floor(low), highBarrels: Math.ceil(high),
    postedWithdrawalsBarrels: postedWithdrawals, expectedProductionBarrels: expectedProduction,
    inventoryDropBarrels: inventoryDrop, rateMinutesPerFoot: rate, rateSource: policy.rateSource,
    bankBblPerFoot: bank, calibrationVerified: policy.calibrationVerified,
    uncertaintyModel: '3-inch gauge allowance; 50% production allowance; 10% verified or 50% unverified inventory-drop allowance',
    driverId: null, haulerCompanyId: null, ticketId: null, withdrawalTime: null,
    trainsFlowRate: false, createsLoad: false,
    caveat: 'Estimated unexplained inventory loss, not proof of a haul. Tank calibration, production changes and measurement timing can explain it. No load count or LG attribution.'};
}
