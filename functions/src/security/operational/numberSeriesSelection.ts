import { createHash } from 'crypto';

export type DispatchSeriesKind = 'ticket' | 'invoice';
export function customerSeriesKey(operator: string): string {
  const normalized = operator.trim().toUpperCase().replace(/\s+/g, ' ');
  return createHash('sha256').update(normalized).digest('hex');
}

export function selectDispatchSeries(input: {
  kind: DispatchSeriesKind;
  jobOverride?: unknown;
  operator?: string;
  company: Record<string, unknown>;
}): string | null {
  const enabled = input.kind === 'ticket' ? 'managedTicketSeriesEnabled' : 'managedInvoiceSeriesEnabled';
  if (input.company[enabled] !== true) {
    if (input.jobOverride != null) throw Error('series_not_enabled');
    return null;
  }
  const customerDefaults = input.company.numberSeriesCustomerDefaults;
  const customer = input.operator && customerDefaults && typeof customerDefaults === 'object'
    ? (customerDefaults as Record<string, Record<string, unknown>>)[customerSeriesKey(input.operator)]?.[input.kind]
    : null;
  const companyField = input.kind === 'ticket' ? 'ticketDefaultSeriesId' : 'invoiceDefaultSeriesId';
  const selected = input.jobOverride ?? customer ?? input.company[companyField];
  if (typeof selected !== 'string' || !/^[a-f0-9]{64}$/.test(selected)) throw Error('series_default_missing');
  return selected;
}

/** Queue promotion is a new birth from an existing project. It cannot silently
 * pick a changed company/customer default in place of the project's pinned ID. */
export function pinnedQueuedProjectSeries(project: Record<string, unknown>, company: Record<string, unknown>):
  { ticketSeriesId?: string; invoiceSeriesId?: string } {
  const result: { ticketSeriesId?: string; invoiceSeriesId?: string } = {};
  for (const [field, flag] of [
    ['ticketSeriesId', 'managedTicketSeriesEnabled'],
    ['invoiceSeriesId', 'managedInvoiceSeriesEnabled'],
  ] as const) {
    const pinned = project[field];
    if (company[flag] !== true) {
      if (pinned != null) throw Error(`${field}_not_enabled`);
      continue;
    }
    if (typeof pinned !== 'string' || !/^[a-f0-9]{64}$/.test(pinned)) {
      throw Error(`${field}_not_pinned`);
    }
    result[field] = pinned;
  }
  return result;
}
