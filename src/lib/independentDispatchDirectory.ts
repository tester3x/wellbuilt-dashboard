import { httpsCallable } from 'firebase/functions';
import { getFirebaseAuth, getFirebaseFunctions } from './firebase';
import type { IndependentSector } from './independentDispatchSectors';
import type { IndependentRouteGuide } from './independentRouteGuides';
import type { NdicOperator, NdicWell } from './firestoreWells';

export type IndependentCustomer = {
  id: string; name: string; phoneE164?: string; sectors: IndependentSector[]; jobNames: string[];
  alternateNames?: string[]; contacts?: IndependentCustomerContact[];
  wellCatalogOperators?: string[];
  workCategories?: IndependentCustomerCategory[];
  pickupLocations: string[]; deliveryLocations: string[]; active: true;
};
export type IndependentCustomerContact = { id: string; name: string; role: string; phoneE164: string };
export type IndependentCustomerCategory = {
  id: string; name: string; sector: IndependentSector; sourceChannels: string[]; assets: string[];
};
export type IndependentDirectory = {
  ok: true; companyId: string; sectors: IndependentSector[]; communicationChannels: ('sms' | 'whatsapp')[];
  dispatchPhoneE164: string;
  catalogOperators?: string[];
  routeGuides?: IndependentRouteGuide[];
  customers: IndependentCustomer[];
};
export async function independentDispatchDirectory(payload: Record<string, unknown>): Promise<IndependentDirectory> {
  const response = await httpsCallable<Record<string, unknown>, IndependentDirectory>(
    getFirebaseFunctions(), 'staffIndependentDispatchDirectory')(payload);
  return response.data;
}

type IndependentCatalog = { operators: NdicOperator[]; disposals: NdicWell[] };
const CATALOG_CACHE_VERSION = 1;
const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const catalogRequests = new Map<string, Promise<IndependentCatalog>>();

export async function independentDispatchCatalog(): Promise<IndependentCatalog> {
  // The catalog is reference data. Keep one copy per signed-in user on this device;
  // live jobs, customers, and assignments are still fetched from the server.
  const uid = getFirebaseAuth().currentUser?.uid;
  const key = uid ? `independent-dispatch-catalog:v${CATALOG_CACHE_VERSION}:${uid}` : '';
  if (key && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const cached = JSON.parse(raw) as { savedAt?: number; catalog?: IndependentCatalog };
        if (typeof cached.savedAt === 'number' && Date.now() - cached.savedAt >= 0
          && Date.now() - cached.savedAt < CATALOG_MAX_AGE_MS
          && Array.isArray(cached.catalog?.operators) && Array.isArray(cached.catalog?.disposals)) {
          return cached.catalog;
        }
      }
    } catch { /* Storage can be disabled or contain an older invalid entry. */ }
  }
  const requestKey = key || 'uncached';
  const pending = catalogRequests.get(requestKey);
  if (pending) return pending;
  const request = (async () => {
    const response = await httpsCallable<{ op: string }, IndependentCatalog>(
      getFirebaseFunctions(), 'staffIndependentDispatchDirectory')({ op: 'catalog' });
    const catalog = response.data;
    if (key && typeof window !== 'undefined') {
      try { window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), catalog })); }
      catch { /* Continue with the fetched catalog if storage is full or blocked. */ }
    }
    return catalog;
  })();
  catalogRequests.set(requestKey, request);
  try { return await request; }
  finally { catalogRequests.delete(requestKey); }
}

export async function independentOperatorWells(operator: string): Promise<NdicWell[]> {
  const response = await httpsCallable<{ op: string; operator: string }, { wells: NdicWell[] }>(
    getFirebaseFunctions(), 'staffIndependentDispatchDirectory')({ op: 'operatorWells', operator });
  return response.data.wells;
}
