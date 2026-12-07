/** Pure validation for a governed parent-job revision. The caller supplies only
 * changed fields; the server derives the diff and haul total. */
export const PROJECT_EDIT_FIELDS = [
  'name', 'notes', 'operatorName', 'projectedEndDate', 'requiredBarrels', 'plannedLoads', 'requestedDrivers',
] as const;

export type ProjectEditField = typeof PROJECT_EDIT_FIELDS[number];
export type ProjectEditPatch = Partial<Record<ProjectEditField, string | number | null>>;

export function completedProjectBarrels(rows: Array<Record<string, unknown>>): number {
  return rows.reduce((sum, invoice) => {
    if (!['closed', 'submitted', 'approved', 'paid'].includes(String(invoice.status || ''))) return sum;
    const value = typeof invoice.totalBBL === 'number' && Number.isFinite(invoice.totalBBL)
      ? invoice.totalBBL : invoice.totalBarrels;
    const bbl = typeof value === 'number' ? value : 0;
    return sum + (Number.isFinite(bbl) && bbl > 0 ? bbl : 0);
  }, 0);
}

export function decideProjectRevision(input: {
  project: Record<string, unknown> | null;
  companyId: string;
  expectedRevision: number;
  patch: Record<string, unknown>;
  hauledBbl: number;
}): { ok: true; revision: number; changes: Record<string, { from: unknown; to: unknown }>; remainingBbl: number | null }
  | { ok: false; reason: string } {
  const { project, companyId, expectedRevision, patch, hauledBbl } = input;
  if (!project) return { ok: false, reason: 'project_not_found' };
  if (project.companyId !== companyId) return { ok: false, reason: 'wrong_company' };
  const revision = Number.isSafeInteger(project.revision) && Number(project.revision) >= 0 ? Number(project.revision) : 0;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== revision) return { ok: false, reason: 'stale_revision' };
  const keys = Object.keys(patch);
  if (!keys.length || keys.some(key => !(PROJECT_EDIT_FIELDS as readonly string[]).includes(key))) return { ok: false, reason: 'invalid_patch' };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'requiredBarrels' && (!Number.isFinite(value) || Number(value) <= 0 || Number(value) > 1_000_000)) return { ok: false, reason: 'invalid_required_barrels' };
    if (key === 'plannedLoads' && (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 10_000)) return { ok: false, reason: 'invalid_planned_loads' };
    if (key === 'requestedDrivers' && (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 100)) return { ok: false, reason: 'invalid_requested_drivers' };
    if (key !== 'requiredBarrels' && key !== 'plannedLoads' && key !== 'requestedDrivers'
      && value !== null && (typeof value !== 'string' || value.length > 2000 || (key === 'name' && !value.trim()))) return { ok: false, reason: 'invalid_text' };
  }
  const target = patch.requiredBarrels === undefined ? project.requiredBarrels : patch.requiredBarrels;
  const targetNumber = typeof target === 'number' && Number.isFinite(target) ? target : null;
  if (targetNumber !== null && targetNumber < hauledBbl) return { ok: false, reason: 'target_below_completed_barrels' };
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (project[key] !== value) changes[key] = { from: project[key] ?? null, to: value };
  }
  return { ok: true, revision: revision + (Object.keys(changes).length ? 1 : 0), changes,
    remainingBbl: targetNumber === null ? null : Math.max(0, targetNumber - hauledBbl) };
}
