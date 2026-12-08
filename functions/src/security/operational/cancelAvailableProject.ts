export function decideCancelAvailableProject(
  project: Record<string, unknown> | null,
  companyId: string,
  expectedRevision: number,
  hasDispatchHistory: boolean,
): { ok: true; revision: number } | { ok: false; reason: string } {
  if (!project || project.companyId !== companyId) return { ok: false, reason: 'project_not_found' };
  if (project.status !== 'active') return { ok: false, reason: 'project_not_available' };
  const revision = Number.isSafeInteger(project.revision) ? Number(project.revision) : 0;
  if (revision !== expectedRevision) return { ok: false, reason: 'project_changed' };
  if (hasDispatchHistory) return { ok: false, reason: 'project_has_dispatch_history' };
  return { ok: true, revision: revision + 1 };
}
