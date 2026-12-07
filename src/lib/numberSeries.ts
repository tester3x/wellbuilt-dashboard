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

export async function listNumberSeries(): Promise<{series: NumberSeriesRow[]; migrationReady: boolean}> {
  const fn = httpsCallable<{}, {companyId: string; migrationReady: boolean; series: NumberSeriesRow[]}>(getFirebaseFunctions(), 'listNumberSeries');
  return (await fn({})).data;
}

export async function manageNumberSeries(input: {
  action: 'add' | 'retire' | 'reactivate';
  kind: 'ticket' | 'invoice'; prefix: string; start?: number;
}): Promise<NumberSeriesRow> {
  const fn = httpsCallable<typeof input, NumberSeriesRow>(getFirebaseFunctions(), 'manageNumberSeries');
  return (await fn(input)).data;
}
