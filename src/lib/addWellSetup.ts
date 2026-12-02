import type { NdicWell } from './firestoreWells';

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
