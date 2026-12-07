/** Local suggestions only. Parsing never writes a job or trusts a location
 * name that was not uniquely resolved in the current company catalog. */
export interface JobRequestCatalog { wells: string[]; disposals: string[]; operators: string[]; serviceTypes?: string[] }
export interface JobRequestSuggestion {
  name?: string; operator?: string; pickup?: string; disposal?: string; serviceType?: string; onsiteBy?: string;
  requiredBarrels?: number; plannedLoads?: number; requestedDrivers?: number; endDate?: string;
  review: string[]; unrecognized: string[];
}

/** Reparse and apply never overwrite a dispatcher correction. */
export function fillEmptyDraftField(current: string, suggestion: string | number | undefined): string {
  return current.trim() || suggestion == null ? current : String(suggestion);
}

function exactCatalogName(raw: string, names: string[]): string | null {
  const normalized = raw.trim().replace(/[.,;]+$/, '').toLocaleLowerCase();
  const matches = names.filter(name => name.trim().toLocaleLowerCase() === normalized);
  return matches.length === 1 ? matches[0] : null;
}

function oneNumber(lines: string[], pattern: RegExp, max: number, review: string[], label: string): number | undefined {
  const values = lines.flatMap(line => {
    const found = [...line.matchAll(pattern)].map(match => Number((match[1] || match[2]).replace(/,/g, '')));
    return found;
  });
  if (!values.length) return undefined;
  if (values.length > 1 && new Set(values).size !== 1) { review.push(`Conflicting ${label} values; enter it manually.`); return undefined; }
  if (!Number.isSafeInteger(values[0]) || values[0] < 1 || values[0] > max) { review.push(`Invalid ${label}; enter it manually.`); return undefined; }
  return values[0];
}

function isoDate(raw: string): string | null {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed)
    || /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (!match) return null;
  const [year, month, day] = trimmed.includes('/') ? [Number(match[3]), Number(match[1]), Number(match[2])]
    : [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null;
}

export function parseJobRequest(raw: string, catalog: JobRequestCatalog): JobRequestSuggestion {
  const result: JobRequestSuggestion = { review: [], unrecognized: [] };
  if (raw.length > 4000) { result.review.push('Message exceeds 4,000 characters; shorten it before parsing.'); return result; }
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const targetLines = lines.filter(line => !/\b(hauled|delivered|actual|completed)\b/i.test(line));
  result.requiredBarrels = oneNumber(targetLines, /(?:\b(?:need|required|target|request)\s*)?(\d[\d,]*)\s*(?:BBL|barrels)\b|^\s*(?:BBL|barrels|target)\s*:\s*(\d[\d,]*)\b/gim, 1_000_000, result.review, 'required barrels');
  result.plannedLoads = oneNumber(lines, /\b(\d+)\s*(?:estimated|planned|suggested)?\s*loads?\b|^\s*(?:estimated|planned)\s*loads?\s*:\s*(\d+)\b/gim, 10_000, result.review, 'estimated loads');
  result.requestedDrivers = oneNumber(lines, /\b(\d+)\s*(?:requested|needed)?\s*drivers?\b|^\s*(?:requested\s*)?drivers?\s*:\s*(\d+)\b/gim, 100, result.review, 'requested drivers');
  const labels: Array<[RegExp, 'name' | 'operator' | 'pickup' | 'disposal' | 'endDate' | 'serviceType' | 'onsiteBy']> = [
    [/^(?:job|project|work)\s*(?:name|title)?\s*:\s*(.+)$/i, 'name'],
    [/^(?:customer|operator|company)\s*:\s*(.+)$/i, 'operator'],
    [/^(?:pickup|well|site|location)\s*:\s*(.+)$/i, 'pickup'],
    [/^(?:drop-?off|disposal|swd|destination)\s*:\s*(.+)$/i, 'disposal'],
    [/^(?:service type|work type)\s*:\s*(.+)$/i, 'serviceType'],
    [/^(?:be onsite by|onsite by|arrival)\s*:\s*(.+)$/i, 'onsiteBy'],
    [/^(?:deadline|end date|due|by)\s*:\s*(.+)$/i, 'endDate'],
  ];
  for (const line of lines) {
    let matched = false;
    for (const [pattern, key] of labels) {
      const value = pattern.exec(line)?.[1]?.trim();
      if (!value) continue;
      matched = true;
      if (key === 'name') result.name = value.slice(0, 200);
      if (key === 'endDate') {
        const date = isoDate(value);
        if (date) result.endDate = date; else result.review.push(`Review deadline: ${value}`);
      }
      if (key === 'onsiteBy') {
        const normalized = value.replace(' ', 'T');
        const [date, time] = normalized.split('T');
        if (isoDate(date) === date && /^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) result.onsiteBy = normalized;
        else result.review.push(`Review onsite time: ${value}`);
      }
      if (key === 'operator' || key === 'pickup' || key === 'disposal' || key === 'serviceType') {
        const names = key === 'operator' ? catalog.operators : key === 'pickup' ? catalog.wells
          : key === 'disposal' ? catalog.disposals : catalog.serviceTypes || [];
        const exact = exactCatalogName(value, names);
        if (exact) result[key] = exact;
        else result.review.push(`Review ${key}: ${value} (no unique exact catalog match)`);
      }
      break;
    }
    if (!matched && !/\b\d[\d,]*\s*(?:BBL|barrels|loads?|drivers?)\b/i.test(line)) result.unrecognized.push(line);
  }
  if (!result.pickup) {
    const phrase = /\b(?:at|from)\s+(.+?)(?=\s+to\s+|\s+for\s+|,|$)/i.exec(raw)?.[1];
    if (phrase) {
      const match = exactCatalogName(phrase, catalog.wells);
      if (match) result.pickup = match; else result.review.push(`Review pickup: ${phrase.trim()} (no unique exact catalog match)`);
    }
  }
  if (!result.disposal) {
    const phrase = /\bto\s+(.+?)(?=\s+by\s+\d|,|$)/i.exec(raw)?.[1];
    if (phrase) {
      const match = exactCatalogName(phrase, catalog.disposals);
      if (match) result.disposal = match; else result.review.push(`Review disposal: ${phrase.trim()} (no unique exact catalog match)`);
    }
  }
  if (!result.endDate) {
    const rawDate = /\bby\s+(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4})\b/i.exec(raw)?.[1];
    if (rawDate) result.endDate = isoDate(rawDate) || undefined;
  }
  return result;
}
