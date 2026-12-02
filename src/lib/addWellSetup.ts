import type { NdicWell, NdicOperator } from './firestoreWells';

export const ALL_WELL_OPERATORS = '__search_all_operators__';

export function wellSetupOperatorGroups(configured: readonly string[], catalog: readonly NdicOperator[]) {
  const normalize = (name: string) => name.trim().toLowerCase();
  const all = new Map<string, string>();
  for (const row of catalog) if (row.name?.trim()) all.set(normalize(row.name), row.name.trim());
  const favorites = new Map<string, string>();
  for (const name of configured) if (typeof name === 'string' && name.trim()) {
    const key = normalize(name);
    favorites.set(key, all.get(key) || name.trim());
  }
  const sort = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b));
  return { configured: sort(favorites.values()), other: sort([...all].filter(([key]) => !favorites.has(key)).map(([, name]) => name)) };
}

export function operatorWellMatches(rows: readonly NdicWell[], text: string, state: string): NdicWell[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => (state === 'all' || row.state === state)
    && words.every(word => `${row.well_name} ${row.api_no}`.toLowerCase().includes(word)));
}

export function displayNameForSelection(well: NdicWell, current: string, customized: boolean): string {
  if (customized) return current;
  const cleaned = well.well_name.replace(/#/g, '').trim();
  const match = cleaned.match(/^([A-Za-z\s]+?)\s*(\d+)\s*-/);
  return match ? `${match[1].trim().toLowerCase().replace(/\b\w/g, c => c.toUpperCase())} ${match[2]}` : cleaned;
}

export function newWellTankSummary(tanks: string, capacity: string, height: string) {
  const count = Number(tanks), perTank = Number(capacity), feet = Number(height);
  if (!Number.isInteger(count) || count <= 0 || !Number.isFinite(perTank) || perTank <= 0 || !Number.isFinite(feet) || feet <= 0) return null;
  return { count, perTank, feet, totalCapacity: count * perTank, bblPerFoot: count * perTank / feet };
}
export function capacityFromDiameter(diameter: string, height: string): string {
  const d = Number(diameter), h = Number(height);
  return Number.isFinite(d) && d > 0 && Number.isFinite(h) && h > 0
    ? String(Math.round(Math.PI * (d / 2) ** 2 * h / 5.6146)) : '';
}
