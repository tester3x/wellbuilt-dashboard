export type JobCloseEndIntent = {
  version: 1; intentId: string; companyId: string; driverId: string;
  invoiceId: string; dispatchId: string | null; ticketIds: string[];
  jsa: { mode: 'per_shift' | 'per_job'; periodId: string; endPeriodId: string;
    endIntent: 'requested'; obligation: 'required' };
};

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);
const period = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);

export function parseJobCloseEndIntent(raw: unknown): JobCloseEndIntent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const jsa = value.jsa as Record<string, unknown> | undefined;
  if (value.version !== 1 || !id(value.invoiceId) || !(value.dispatchId === null || id(value.dispatchId))
      || value.intentId !== `close:${value.invoiceId}` || !id(value.companyId) || !id(value.driverId)
      || !Array.isArray(value.ticketIds) || !value.ticketIds.length || value.ticketIds.length > 100
      || value.ticketIds.some(ticketId => !id(ticketId))
      || new Set(value.ticketIds).size !== value.ticketIds.length
      || !jsa || !['per_shift', 'per_job'].includes(String(jsa.mode))
      || !period(jsa.periodId) || jsa.endPeriodId !== jsa.periodId
      || jsa.endIntent !== 'requested' || jsa.obligation !== 'required') return null;
  return value as unknown as JobCloseEndIntent;
}

export function canonicalJsaMode(raw: unknown): 'off' | 'per_shift' | 'per_job' | null {
  if (raw === 'per_load' || raw === 'per_location') return 'per_job';
  return raw === 'off' || raw === 'per_shift' || raw === 'per_job' ? raw : null;
}

export function sameCloseIntent(a: unknown, b: JobCloseEndIntent): boolean {
  const parsed = parseJobCloseEndIntent(a);
  return !!parsed && parsed.intentId === b.intentId && parsed.companyId === b.companyId
    && parsed.driverId === b.driverId && parsed.invoiceId === b.invoiceId
    && parsed.dispatchId === b.dispatchId && parsed.jsa.periodId === b.jsa.periodId
    && parsed.jsa.mode === b.jsa.mode
    && JSON.stringify([...parsed.ticketIds].sort()) === JSON.stringify([...b.ticketIds].sort());
}
