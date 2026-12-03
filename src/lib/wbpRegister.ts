import type {ArchiveRow, ArchiveFilter, TimeBasis} from '../../functions/src/wbp/archiveModel';
import type {LoadExportRow} from './loadExports';
export type {ArchiveRow, ArchiveFilter, TimeBasis};

/** Resolve a wall-clock time in the selected IANA zone; refuse ambiguous DST guesses. */
export function localRegisterTimeUTC(local: string, timeZone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) throw Error('Enter both date and time.');
  const parts = match.slice(1).map(Number), [y, m, d, h, minute] = parts;
  const target = Date.UTC(y, m - 1, d, h, minute);
  const formatter = new Intl.DateTimeFormat('en-CA', {timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
  const clock = (at: number) => {
    const p = Object.fromEntries(formatter.formatToParts(new Date(at)).map(part => [part.type, part.value]));
    return [Number(p.year), Number(p.month), Number(p.day), Number(p.hour), Number(p.minute)];
  };
  const offsets = new Set<number>();
  for (const delta of [-48, -24, 0, 24, 48]) {
    const at = target + delta * 3600_000, p = clock(at);
    offsets.add(Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4]) - at);
  }
  const candidates = [...offsets].map(offset => target - offset).filter(at => clock(at).every((v, i) => v === parts[i]));
  if (!candidates.length) throw Error('That clock time does not exist in this time zone. Check the date and daylight-saving time.');
  if (candidates.length > 1) throw Error('That clock time occurs twice during daylight-saving time. Select UTC and enter the exact UTC time.');
  return new Date(candidates[0]).toISOString();
}

export function registerTotals(rows: ArchiveRow[]) {
  const unique = [...new Map(rows.map(row => [row.identity, row])).values()];
  const loads = unique.filter(row => row.capture.stage !== 'pre_pickup');
  const missingBarrels = loads.filter(row => row.capture.barrelsPulled === null).length;
  const knownBarrels = loads.reduce((sum, row) => sum + (row.capture.barrelsPulled ?? 0), 0);
  return {loads: loads.length, knownBarrels, missingBarrels, prePickup: unique.length - loads.length};
}

export function registerExportRows(rows: ArchiveRow[], companyId: string, basis: TimeBasis): LoadExportRow[] {
  if (!companyId || rows.some(row => row.companyId !== companyId)) throw Error('Company scope mismatch.');
  return rows.map(row => {
    const c = row.capture;
    return ['WBP', row.identity, c.ticketNumber, row.companyId, c.customer || '', row[basis], c.stage,
      c.wellName, c.destinationName || null, c.ticketType || '', c.driverName, c.truck || '', c.trailer || '',
      c.barrelsPulled, null, c.topLevelFeet, c.bottomLevelFeet, c.startedAtUTC, c.completedAtUTC, null, c.notes,
      c.wellApiNumber || null, c.destinationApiNumber || null, c.destinationId || null];
  });
}

export async function searchRegister(companyId: string, filter: ArchiveFilter, carrierKey?: string): Promise<ArchiveRow[]> {
  const [{httpsCallable}, {getFirebaseFunctions}] = await Promise.all([import('firebase/functions'), import('./firebase')]);
  const call = httpsCallable(getFirebaseFunctions(), 'wbpSearchTickets');
  const rows = new Map<string, ArchiveRow>();
  type Cursor = {time: string; identity: string} | null;
  let cursor: Cursor = null, scanned = 0;
  do {
    const response = (await call({companyId, filter, cursor, ...(carrierKey ? {carrierKey} : {})})).data as {rows: ArchiveRow[]; nextCursor: Cursor; scanned: number};
    scanned += response.scanned;
    for (const row of response.rows) {
      if (row.companyId !== companyId) throw Error('Company scope mismatch.');
      rows.set(row.identity, row);
    }
    cursor = response.nextCursor;
    if (scanned > 10000 && cursor) throw Error('More than 10,000 records in this time window. Narrow the dates before exporting.');
  } while (cursor);
  return [...rows.values()];
}
