import {createHash} from 'crypto';

/** Device-neutral WBP contract. Server code supplies tenant and verified well mapping. */
export interface WbpTicketCapture {
  schemaVersion: 1;
  provider: 'patchcmd';
  ticketId: string;
  ticketNumber: string;
  loadId: string;
  capturedAtUTC: string;
  stage: 'pre_pickup' | 'pickup' | 'dropoff' | 'completed';
  haulingCompany: string;
  wellName: string;
  topLevelFeet: number | null;
  bottomLevelFeet: number | null;
  barrelsPulled: number | null;
  actualPickupTimeUTC: string | null;
  startedAtUTC: string | null;
  completedAtUTC: string | null;
  notes: string;
  driverName: string;
  destinationName?: string | null;
  destinationId?: string | null;
  destinationApiNumber?: string | null;
  wellApiNumber?: string | null;
  ticketType?: string;
  customer?: string;
  truck?: string;
  trailer?: string;
}

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function text(v: unknown, name: string, max = 200): string {
  if (typeof v !== 'string' || v.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) throw Error('invalid_' + name);
  return v.trim();
}
function instant(v: unknown, name: string): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v) || !Number.isFinite(Date.parse(v))) throw Error('invalid_' + name);
  const normalized = new Date(v).toISOString();
  if (normalized.slice(0, 19) !== v.slice(0, 19)) throw Error('invalid_' + name);
  return normalized;
}
function numberOrNull(v: unknown, name: string): number | null {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw Error('invalid_' + name);
  return v;
}
export function validateWbpCapture(input: unknown): WbpTicketCapture {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('invalid_capture');
  const v = input as Record<string, unknown>;
  if (v.schemaVersion !== 1 || v.provider !== 'patchcmd') throw Error('unsupported_capture');
  const ticketId = text(v.ticketId, 'ticketId');
  if (!uuid.test(ticketId)) throw Error('invalid_ticketId');
  const loadId = text(v.loadId, 'loadId');
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(loadId)) throw Error('invalid_loadId');
  const stage = v.stage;
  if (!['pre_pickup', 'pickup', 'dropoff', 'completed'].includes(String(stage))) throw Error('invalid_stage');
  const optionalTime = (key: string) => v[key] === null ? null : instant(v[key], key);
  return {schemaVersion: 1, provider: 'patchcmd', ticketId: ticketId.toLowerCase(), loadId,
    ticketNumber: text(v.ticketNumber, 'ticketNumber'), stage: stage as WbpTicketCapture['stage'],
    capturedAtUTC: instant(v.capturedAtUTC, 'capturedAtUTC'),
    haulingCompany: text(v.haulingCompany, 'haulingCompany'), wellName: text(v.wellName, 'wellName'),
    topLevelFeet: numberOrNull(v.topLevelFeet, 'topLevelFeet'), bottomLevelFeet: numberOrNull(v.bottomLevelFeet, 'bottomLevelFeet'),
    barrelsPulled: numberOrNull(v.barrelsPulled, 'barrelsPulled'), actualPickupTimeUTC: optionalTime('actualPickupTimeUTC'),
    startedAtUTC: optionalTime('startedAtUTC'), completedAtUTC: optionalTime('completedAtUTC'),
    notes: text(v.notes, 'notes', 8000), driverName: text(v.driverName, 'driverName'),
    destinationName: v.destinationName == null ? null : text(v.destinationName, 'destinationName'),
    destinationId: v.destinationId == null ? null : text(v.destinationId, 'destinationId'),
    destinationApiNumber: v.destinationApiNumber == null ? null : text(v.destinationApiNumber, 'destinationApiNumber', 80),
    wellApiNumber: v.wellApiNumber == null ? null : text(v.wellApiNumber, 'wellApiNumber', 80),
    ticketType: v.ticketType == null ? '' : text(v.ticketType, 'ticketType'),
    customer: v.customer == null ? '' : text(v.customer, 'customer'),
    truck: v.truck == null ? '' : text(v.truck, 'truck'), trailer: v.trailer == null ? '' : text(v.trailer, 'trailer')};
}

export function wbpLoadIdentity(companyId: string, capture: WbpTicketCapture): string {
  return 'wbp_' + sha([companyId, capture.provider, capture.ticketId, capture.loadId]);
}
export function wbpCaptureRevision(capture: WbpTicketCapture): string {
  return sha({...capture, capturedAtUTC: null});
}

export interface WbpPrincipal { companyId: string; deviceId: string; enabled: boolean }
export interface WbpWellMapping { companyId: string; sourceWellName: string; wellName: string; verified: boolean }
export interface WbpLoadRecord {
  identity: string;
  revision: string;
  pullRevision: string;
  capture: WbpTicketCapture;
  packetId?: string;
}

/** Pure admission plan, deliberately not an exported Cloud Function or a live writer. */
export function planWbpCapture(input: unknown, principal: WbpPrincipal,
  mapping: WbpWellMapping | null, prior: WbpLoadRecord | null,
  crossSourcePacketIds: string[] = [], deliveryEnabled = false) {
  if (!principal.enabled || !/^[a-zA-Z0-9_-]{1,100}$/.test(principal.companyId) || !principal.deviceId) throw Error('unauthorized_device');
  const capture = validateWbpCapture(input);
  const identity = wbpLoadIdentity(principal.companyId, capture);
  // Receipt time and stage progression are not new physical pulls.
  const revision = wbpCaptureRevision(capture);
  const pullRevision = sha([capture.wellName, capture.topLevelFeet, capture.barrelsPulled, capture.actualPickupTimeUTC]);
  if (prior && prior.identity !== identity) throw Error('prior_identity_mismatch');
  const record: WbpLoadRecord = {identity, revision, pullRevision, capture,
    ...(prior?.packetId ? {packetId: prior.packetId} : {})};
  if (prior?.revision === revision) return {status: 'duplicate' as const, record: prior, issues: []};
  const issues: string[] = [];
  if (capture.loadId === 'ticket-summary') issues.push('physical_pull_segment_not_verified');
  if (!mapping?.verified || mapping.companyId !== principal.companyId || mapping.sourceWellName !== capture.wellName || !mapping.wellName) issues.push('verified_well_mapping_required');
  if (capture.stage === 'pre_pickup') issues.push('pickup_not_recorded');
  if (capture.topLevelFeet === null) issues.push('top_level_missing');
  if (capture.barrelsPulled === null || capture.barrelsPulled <= 0) issues.push('actual_barrels_missing');
  if (capture.actualPickupTimeUTC === null) issues.push('actual_pickup_time_missing');
  if (crossSourcePacketIds.length) issues.push('possible_existing_pull');
  if (prior?.packetId) {
    // Notes/completion may update the archive. Changed measurements require the edit path.
    return {status: prior.pullRevision === pullRevision ? 'archive_only' as const : 'correction_review' as const,
      record, issues, existingPacketId: prior.packetId};
  }
  if (issues.length) return {status: 'review' as const, record, issues};
  if (!deliveryEnabled) return {status: 'shadow' as const, record, issues};
  const packet = {packetId: identity, idempotencyKey: identity, requestType: 'pull',
    companyId: principal.companyId, wellName: mapping!.wellName, tankLevelFeet: capture.topLevelFeet,
    bblsTaken: capture.barrelsPulled, dateTimeUTC: capture.actualPickupTimeUTC,
    source: 'wbp', wellDownIsAuthoritative: false,
    ...(capture.destinationName ? {destinationName: capture.destinationName} : {}),
    ...(capture.destinationId ? {destinationId: capture.destinationId} : {}),
    ...(capture.destinationApiNumber ? {destinationApiNumber: capture.destinationApiNumber} : {}),
    ...(capture.wellApiNumber ? {wellApiNumber: capture.wellApiNumber} : {}),
    wbpProvenance: {provider: capture.provider, ticketId: capture.ticketId, ticketNumber: capture.ticketNumber,
      loadId: capture.loadId, deviceId: principal.deviceId, revision, reportedBottomFeet: capture.bottomLevelFeet,
      haulingCompany: capture.haulingCompany, capturedAtUTC: capture.capturedAtUTC}};
  return {status: 'ready' as const, record: {...record, packetId: identity}, issues,
    destination: 'packets/incoming/' + identity, packet};
}
