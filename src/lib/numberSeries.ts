import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from './firebase';

export type NumberSeriesRow = {
  id: string;
  companyId: string;
  kind: 'ticket' | 'invoice';
  prefix: string;
  active: boolean;
  start: number;
  lastReservedEnd: number | null;
};

export type CustomerSeriesDefault = {operator: string; ticket?: string; invoice?: string};
export async function listNumberSeries(): Promise<{series: NumberSeriesRow[]; migrationReady: boolean; ticketDefaultSeriesId: string | null; invoiceDefaultSeriesId: string | null; customerDefaults: Record<string, CustomerSeriesDefault>}> {
  const fn = httpsCallable<{}, {companyId: string; migrationReady: boolean; ticketDefaultSeriesId: string | null; invoiceDefaultSeriesId: string | null; customerDefaults: Record<string, CustomerSeriesDefault>; series: NumberSeriesRow[]}>(getFirebaseFunctions(), 'listNumberSeries');
  return (await fn({})).data;
}

export async function setNumberSeriesCustomerDefault(kind: 'ticket' | 'invoice', operator: string, seriesId: string | null): Promise<void> {
  const fn = httpsCallable(getFirebaseFunctions(), 'setNumberSeriesCustomerDefault');
  await fn({kind, operator, seriesId});
}

export async function setNumberSeriesDefault(kind: 'ticket' | 'invoice', seriesId: string): Promise<void> {
  const fn = httpsCallable(getFirebaseFunctions(), 'setNumberSeriesDefault');
  await fn({kind, seriesId});
}

export async function manageNumberSeries(input: {
  action: 'add' | 'retire' | 'reactivate';
  kind: 'ticket' | 'invoice'; prefix: string; start?: number;
}): Promise<NumberSeriesRow> {
  const fn = httpsCallable<typeof input, NumberSeriesRow>(getFirebaseFunctions(), 'manageNumberSeries');
  return (await fn(input)).data;
}
