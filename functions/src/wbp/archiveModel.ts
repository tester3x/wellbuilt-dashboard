import {validateWbpCapture, wbpLoadIdentity, wbpCaptureRevision, WbpTicketCapture} from './ticketCapture';

export type TimeBasis = 'actualPickupTimeUTC' | 'startedAtUTC' | 'completedAtUTC' | 'firstRecordedAtUTC';
export const TIME_BASES: TimeBasis[] = ['actualPickupTimeUTC', 'startedAtUTC', 'completedAtUTC', 'firstRecordedAtUTC'];
export interface ArchiveRow {
  companyId: string;
  identity: string;
  firstRecordedAtUTC: string;
  lastRecordedAtUTC: string;
  revision: string;
  capture: WbpTicketCapture;
  actualPickupTimeUTC: string | null;
  startedAtUTC: string | null;
  completedAtUTC: string | null;
  fieldRevisions: Record<string, string>;
}
const rank = {pre_pickup: 0, pickup: 1, dropoff: 2, completed: 3};
const known = (v: unknown) => v !== null && v !== undefined && v !== '';
export type ArchivePlan = {status: 'ignored_pre_enrollment'} |
  {status: 'duplicate' | 'recorded' | 'updated'; row: ArchiveRow; capture: WbpTicketCapture; revision: string};
export function planArchiveCapture(input: unknown, companyId: string, enrolledAtUTC: string,
  receivedAtUTC: string, prior: ArchiveRow | null, forwardBasis: 'event' | 'capture' = 'event'): ArchivePlan {
  const capture = validateWbpCapture(input);
  const enrollment = Date.parse(enrolledAtUTC), received = Date.parse(receivedAtUTC);
  if (!Number.isFinite(enrollment) || !Number.isFinite(received) || enrollment > received) throw Error('invalid_enrollment');
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(companyId)) throw Error('invalid_company');
  if (Date.parse(capture.capturedAtUTC) > received + 5 * 60_000) throw Error('capture_clock_in_future');
  const event = capture.actualPickupTimeUTC || capture.startedAtUTC || capture.completedAtUTC;
  // Forward-only registration: printing an old ticket after onboarding is not backfill.
  if (forwardBasis === 'event' && event && Date.parse(event) < enrollment || Date.parse(capture.capturedAtUTC) < enrollment - 5 * 60_000)
    return {status: 'ignored_pre_enrollment' as const};
  const identity = wbpLoadIdentity(companyId, capture), revision = wbpCaptureRevision(capture);
  if (prior && (prior.companyId !== companyId || prior.identity !== identity)) throw Error('archive_identity_mismatch');
  if (prior?.revision === revision) return {status: 'duplicate' as const, row: prior, capture, revision};
  const newer = !prior || rank[capture.stage] > rank[prior.capture.stage] ||
    rank[capture.stage] === rank[prior.capture.stage] && capture.capturedAtUTC >= prior.capture.capturedAtUTC;
  const effective = {...prior?.capture} as Record<string, unknown>;
  const fieldRevisions = {...prior?.fieldRevisions};
  for (const [field, value] of Object.entries(capture)) {
    if (!prior || known(value) && (newer || !known(effective[field]))) {
      effective[field] = value; fieldRevisions[field] = revision;
    }
  }
  const merged = effective as unknown as WbpTicketCapture;
  const row: ArchiveRow = {companyId, identity, revision,
    firstRecordedAtUTC: prior?.firstRecordedAtUTC || receivedAtUTC, lastRecordedAtUTC: receivedAtUTC,
    capture: merged, actualPickupTimeUTC: merged.actualPickupTimeUTC, startedAtUTC: merged.startedAtUTC,
    completedAtUTC: merged.completedAtUTC, fieldRevisions};
  return {status: prior ? 'updated' as const : 'recorded' as const, row, capture, revision};
}

export interface ArchiveFilter {
  startUTC: string; endUTC: string; timeZone: string; timeBasis: TimeBasis;
  well: string; destination: string; search: string;
}
export function validateArchiveFilter(input: unknown): ArchiveFilter {
  if (!input || typeof input !== 'object') throw Error('invalid_filter');
  const v = input as Record<string, unknown>;
  const start = Date.parse(String(v.startUTC)), end = Date.parse(String(v.endUTC));
  for (const key of ['startUTC','endUTC']) {
    const value = v[key];
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,19) !== value.slice(0,19)) throw Error('invalid_time_window');
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 366 * 86400_000 ||
    !/Z$/.test(String(v.startUTC)) || !/Z$/.test(String(v.endUTC))) throw Error('invalid_time_window');
  if (!TIME_BASES.includes(v.timeBasis as TimeBasis)) throw Error('invalid_time_basis');
  const timeZone = String(v.timeZone || '');
  try { new Intl.DateTimeFormat('en-US', {timeZone}).format(new Date(start)); } catch { throw Error('invalid_timezone'); }
  const term = (key: string) => {
    if (typeof v[key] !== 'string' || (v[key] as string).length > 200) throw Error('invalid_' + key);
    return (v[key] as string).trim();
  };
  return {startUTC: new Date(start).toISOString(), endUTC: new Date(end).toISOString(), timeZone,
    timeBasis: v.timeBasis as TimeBasis, well: term('well'), destination: term('destination'), search: term('search')};
}
export const searchKey = (v: string) => v.normalize('NFKC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
export function matchesArchiveTerms(row: ArchiveRow, filter: ArchiveFilter): boolean {
  const c = row.capture;
  const locationMatch = (term: string, name: string, api: string | null | undefined) => {
    const key = term.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    return !term || searchKey(name).includes(searchKey(term)) || !!key && !!api && api.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().includes(key);
  };
  return locationMatch(filter.well, c.wellName, c.wellApiNumber) &&
    locationMatch(filter.destination, c.destinationName || '', c.destinationApiNumber) &&
    (!filter.search || searchKey([c.ticketNumber, c.ticketId, c.driverName, c.haulingCompany, c.customer || '', c.truck || '', c.trailer || ''].join(' ')).includes(searchKey(filter.search)));
}
export function summarizeArchive(rows: ArchiveRow[]) {
  const unique = [...new Map(rows.map(row => [row.identity, row])).values()];
  const loads = unique.filter(row => row.capture.stage !== 'pre_pickup');
  const missingBarrels = loads.filter(row => row.capture.barrelsPulled === null).length;
  const knownBarrels = loads.reduce((sum, row) => sum + (row.capture.barrelsPulled ?? 0), 0);
  return {records: unique.length, loads: loads.length, prePickupRecords: unique.length - loads.length,
    knownBarrels, missingBarrels, totalBarrels: missingBarrels ? null : knownBarrels,
    coverage: 'Loads recorded through WBP' as const};
}
