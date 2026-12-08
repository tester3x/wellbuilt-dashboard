import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from './firebase';

// The WB-T callables are not deployed yet. Keep all browser writes dormant
// until their exact names, schema and permissions have been verified live.
export const MANAGED_SERIES_SERVICE_ENABLED = process.env.NEXT_PUBLIC_MANAGED_NUMBER_SERIES_ENABLED === 'true';
function requireManagedSeriesService(): void {
  if (!MANAGED_SERIES_SERVICE_ENABLED) throw Error('Managed numbering service is not available yet.');
}

export type NumberSeriesRow = {
  id: string;
  companyId: string;
  kind: 'ticket' | 'invoice';
  prefix: string;
  suffix?: string;
  active: boolean;
  start: number;
  lastReservedEnd: number | null;
};

export type CustomerSeriesDefault = {operator: string; ticket?: string; invoice?: string};
export type NumberSeriesList = {companyId: string; series: NumberSeriesRow[]; migrationReady: boolean; supportsSuffix?: boolean; ticketDefaultSeriesId: string | null; invoiceDefaultSeriesId: string | null; customerDefaults: Record<string, CustomerSeriesDefault>};
export async function listNumberSeries(): Promise<NumberSeriesList> {
  requireManagedSeriesService();
  const fn = httpsCallable<{}, NumberSeriesList>(getFirebaseFunctions(), 'listNumberSeries');
  return (await fn({})).data;
}

export async function setNumberSeriesCustomerDefault(kind: 'ticket' | 'invoice', operator: string, seriesId: string | null): Promise<void> {
  requireManagedSeriesService();
  const fn = httpsCallable(getFirebaseFunctions(), 'setNumberSeriesCustomerDefault');
  await fn({kind, operator, seriesId});
}

export async function setNumberSeriesDefault(kind: 'ticket' | 'invoice', seriesId: string): Promise<void> {
  requireManagedSeriesService();
  const fn = httpsCallable(getFirebaseFunctions(), 'setNumberSeriesDefault');
  await fn({kind, seriesId});
}

export async function manageNumberSeries(input: {
  action: 'add' | 'retire' | 'reactivate';
  kind: 'ticket' | 'invoice'; prefix: string; suffix?: string; start?: number;
}): Promise<NumberSeriesRow> {
  requireManagedSeriesService();
  const fn = httpsCallable<typeof input, NumberSeriesRow>(getFirebaseFunctions(), 'manageNumberSeries');
  return (await fn(input)).data;
}
