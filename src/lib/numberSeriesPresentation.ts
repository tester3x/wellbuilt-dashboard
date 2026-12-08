import type { CustomerSeriesDefault, NumberSeriesRow } from './numberSeries';

export type SeriesKind = 'ticket' | 'invoice';
export const normalizedOperator = (value: string) => value.trim().toUpperCase().replace(/\s+/g, ' ');
export function normalizeSeriesSuffix(value: string): string | null {
  const suffix = value.trim().toUpperCase();
  return /^[A-Z]{0,8}$/.test(suffix) ? suffix : null;
}
export function seriesExample(row: Pick<NumberSeriesRow, 'prefix' | 'suffix' | 'start' | 'lastReservedEnd'>): string {
  const next = (row.lastReservedEnd ?? row.start - 1) + 1;
  return `${row.prefix}${String(next).padStart(6, '0')}${row.suffix || ''}`;
}
export function presentedSeries(input: {
  companyId: string; kind: SeriesKind; operator: string; overrideId?: string;
  companyDefaultId: string | null; customerDefaults: Record<string, CustomerSeriesDefault>;
  rows: NumberSeriesRow[];
}): {row: NumberSeriesRow | null; source: 'job' | 'customer' | 'company' | 'missing'; selectedId: string | null} {
  const customer = Object.values(input.customerDefaults).find(row =>
    normalizedOperator(row.operator) === normalizedOperator(input.operator));
  const customerId = customer?.[input.kind];
  const selectedId = input.overrideId || customerId || input.companyDefaultId;
  const source = input.overrideId ? 'job' : customerId ? 'customer' : input.companyDefaultId ? 'company' : 'missing';
  const row = input.rows.find(row => row.id === selectedId && row.companyId === input.companyId && row.kind === input.kind && row.active) || null;
  return {row, source, selectedId: selectedId || null};
}

/** Overrides belong only to the open builder action; quick/crew actions inherit. */
export function builderSeriesOverrides(input: {
  actionScope?: string; useBuilderSeries: boolean; ticketId: string; invoiceId: string;
}): {ticketSeriesId?: string; invoiceSeriesId?: string} {
  if (!input.useBuilderSeries || !['assign-modal', 'multi-assign-modal', 'project-load'].includes(input.actionScope || '')) return {};
  return {
    ...(input.ticketId ? {ticketSeriesId: input.ticketId} : {}),
    ...(input.invoiceId ? {invoiceSeriesId: input.invoiceId} : {}),
  };
}
