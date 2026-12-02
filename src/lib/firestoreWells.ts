// Firestore well data queries (ND + MT)
// Uses the same `wellbuilt-sync` Firestore that WB Tickets populates via scripts/importWellData.ts
// Collections: operators (ND ~103 + MT), wells (ND ~19K + MT ~13K), disposals (ND ~1K + MT)

import { freshWaterDepotSearchQuery } from './freshWater.ts';
import { getFirestoreDb, getFirebaseFunctions } from './firebase';
import { httpsCallable } from 'firebase/functions';
import { locationQueryMatches, rankLocationRows } from './builderWellSearch';
import {
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit,
} from 'firebase/firestore';

export interface NdicWell {
  kind?: 'WELL' | 'SWD' | 'LOC' | 'FWD';
  catalogId?: string;
  well_type?: string;
  usageCount?: number;
  well_name: string;
  operator: string;
  api_no: string;
  latitude?: number;
  longitude?: number;
  legal_desc?: string;
  county?: string;
  field_name?: string;
  search_name?: string;
  search_operator?: string;
  state?: string; // 'ND' | 'MT'
}

export interface NdicOperator {
  name: string;
  well_count?: number;
  search_name?: string;
  state?: string; // 'ND' | 'MT'
}

// ── In-memory cache ─────────────────────────────────────────────────────────

let operatorsCache: NdicOperator[] | null = null;
let wellsCacheByOperator: Record<string, NdicWell[]> = {};

// ── Operators ───────────────────────────────────────────────────────────────

export async function loadOperators(): Promise<NdicOperator[]> {
  if (operatorsCache) return operatorsCache;

  const db = getFirestoreDb();
  const q = query(collection(db, 'operators'), orderBy('name'));
  const snapshot = await getDocs(q);
  operatorsCache = snapshot.docs.map(d => d.data() as NdicOperator);
  console.log(`[firestoreWells] Loaded ${operatorsCache.length} operators`);
  return operatorsCache;
}

// ── Wells by operator ───────────────────────────────────────────────────────

export async function loadWellsForOperator(operatorName: string): Promise<NdicWell[]> {
  if (wellsCacheByOperator[operatorName]) {
    return wellsCacheByOperator[operatorName];
  }

  const db = getFirestoreDb();
  const snapshot = await getDocs(query(collection(db, 'wells'), where('operator', '==', operatorName), orderBy('well_name')));
  const wells = snapshot.docs.map(d => d.data() as NdicWell);
  wellsCacheByOperator[operatorName] = wells;
  console.log(`[firestoreWells] Loaded ${wells.length} wells for ${operatorName}`);
  return wells;
}

// ── Inactive wells fallback ────────────────────────────────────────────────

let inactiveWellsCacheByOperator: Record<string, NdicWell[]> = {};

export async function loadInactiveWellsForOperator(operatorName: string): Promise<NdicWell[]> {
  if (inactiveWellsCacheByOperator[operatorName]) {
    return inactiveWellsCacheByOperator[operatorName];
  }

  const db = getFirestoreDb();
  const q = query(
    collection(db, 'wells_inactive'),
    where('operator', '==', operatorName),
    orderBy('well_name'),
  );
  const snapshot = await getDocs(q);
  const wells = snapshot.docs.map(d => d.data() as NdicWell);
  inactiveWellsCacheByOperator[operatorName] = wells;
  console.log(`[firestoreWells] Loaded ${wells.length} inactive wells for ${operatorName}`);
  return wells;
}

/**
 * Find a well by exact name. Checks active wells first, falls back to inactive.
 * Used when a well_config entry references a name not in the active collection.
 */
export async function findWellByName(wellName: string, operatorWells?: NdicWell[]): Promise<NdicWell | null> {
  const lower = wellName.toLowerCase();

  // 1. Check provided operator wells
  if (operatorWells) {
    const match = operatorWells.find(w => (w.search_name || w.well_name.toLowerCase()) === lower);
    if (match) return match;
  }

  // 2. Query active wells collection
  const db = getFirestoreDb();
  const activeQuery = query(
    collection(db, 'wells'),
    where('search_name', '==', lower),
    limit(1),
  );
  const activeSnap = await getDocs(activeQuery);
  if (!activeSnap.empty) return activeSnap.docs[0].data() as NdicWell;

  // 3. Fallback: query inactive wells collection
  const inactiveQuery = query(
    collection(db, 'wells_inactive'),
    where('search_name', '==', lower),
    limit(1),
  );
  const inactiveSnap = await getDocs(inactiveQuery);
  if (!inactiveSnap.empty) {
    console.log(`[firestoreWells] Found "${wellName}" in inactive wells`);
    return inactiveSnap.docs[0].data() as NdicWell;
  }

  // 4. Fallback: search disposals (SWD facilities)
  const disposalQuery = query(
    collection(db, 'disposals'),
    where('search_name', '==', lower),
    limit(1),
  );
  const disposalSnap = await getDocs(disposalQuery);
  if (!disposalSnap.empty) {
    console.log(`[firestoreWells] Found "${wellName}" in disposals`);
    return disposalSnap.docs[0].data() as NdicWell;
  }

  return null;
}

// ── Search wells across all operators (by well name substring) ──────────────

/**
 * Search wells by name across all operators (ND + MT).
 * Uses the search_name field (lowercase) for matching.
 * Returns up to `maxResults` matches.
 */
export function searchWellsByName(
  searchText: string,
  operatorWells: NdicWell[],
  maxResults: number = 20,
): NdicWell[] {
  if (!searchText || searchText.length < 2) return [];

  const lower = searchText.toLowerCase().trim();
  const words = lower.split(/\s+/).filter(w => w.length > 0);

  // Multi-word matching: every word must appear in well_name or search_name
  const matches = operatorWells.filter(well => {
    const name = (well.search_name || well.well_name || '').toLowerCase();
    return words.every(w => name.includes(w));
  });

  return matches.slice(0, maxResults);
}

// ── Disposals (SWD facilities) ──────────────────────────────────────────────

let disposalsCache: NdicWell[] | null = null;

export async function loadDisposals(): Promise<NdicWell[]> {
  if (disposalsCache) return disposalsCache;

  const db = getFirestoreDb();
  const snapshot = await getDocs(query(collection(db, 'disposals'), orderBy('well_name')));
  disposalsCache = snapshot.docs.map(d => d.data() as NdicWell);
  console.log(`[firestoreWells] Loaded ${disposalsCache.length} disposals`);
  return disposalsCache;
}

export function searchDisposals(
  searchText: string,
  disposals: NdicWell[],
  maxResults: number = 15,
): NdicWell[] {
  if (!searchText || searchText.length < 2) return [];

  const lower = searchText.toLowerCase().trim();
  const words = lower.split(/\s+/).filter(w => w.length > 0);

  const matches = disposals.filter(disp => {
    const name = (disp.search_name || disp.well_name || '').toLowerCase();
    const op = (disp.search_operator || disp.operator || '').toLowerCase();
    const rowQuery = disp.kind === 'FWD' || disp.well_type === 'FWD' ? freshWaterDepotSearchQuery(lower) : lower;
    return locationQueryMatches(rowQuery, name) || locationQueryMatches(rowQuery, op);
  });

  return rankLocationRows(matches, lower, row => row.well_name, maxResults);
}

// ── Search operators ────────────────────────────────────────────────────────

export function searchOperators(
  searchText: string,
  operators: NdicOperator[],
  maxResults: number = 10,
): NdicOperator[] {
  if (!searchText || searchText.length < 1) return [];

  const lower = searchText.toLowerCase().trim();
  const words = lower.split(/\s+/).filter(w => w.length > 0);

  const matches = operators.filter(op => {
    const name = (op.search_name || op.name || '').toLowerCase();
    return words.every(w => name.includes(w));
  });

  return matches.slice(0, maxResults);
}

export interface CustomCatalogLocation {
  locationName: string;
  company: string;
  latitude?: number;
  longitude?: number;
}
export async function loadCustomCatalogLocations(): Promise<CustomCatalogLocation[]> {
  const res = await httpsCallable(getFirebaseFunctions(), 'getCustomLocations')({});
  return res.data as CustomCatalogLocation[];
}

// Admin well setup: bounded official-name prefix lookup, never an all-operator scan.
// Cache reference catalog results only; rejected requests remain retryable.
const officialSearches = new Map<string, Promise<NdicWell[]>>();
export function searchOfficialWells(text: string): Promise<NdicWell[]> {
  const term = text.trim().toLowerCase();
  if (term.length < 2) return Promise.resolve([]);
  const cached = officialSearches.get(term);
  if (cached) return cached;
  const pending = getDocs(query(collection(getFirestoreDb(), 'wells'),
    where('search_name', '>=', term), where('search_name', '<=', term + '\uf8ff'),
    orderBy('search_name'), limit(20)))
    .then(snapshot => snapshot.docs.map(doc => doc.data() as NdicWell));
  officialSearches.set(term, pending);
  pending.catch(() => { if (officialSearches.get(term) === pending) officialSearches.delete(term); });
  // Bound session memory without adding persistent/user-scoped catalog storage.
  if (officialSearches.size > 100) officialSearches.delete(officialSearches.keys().next().value!);
  return pending;
}

// Load only the deliberately selected operator; keystrokes filter this in memory.
const setupOperatorLoads = new Map<string, Promise<{ wells: NdicWell[]; inactiveUnavailable: boolean }>>();
export function loadWellSetupOperator(operator: string): Promise<{ wells: NdicWell[]; inactiveUnavailable: boolean }> {
  const name = operator.trim();
  if (!name) return Promise.resolve({ wells: [], inactiveUnavailable: false });
  const cached = setupOperatorLoads.get(name);
  if (cached) return cached;
  const pending = Promise.all([
    loadWellsForOperator(name),
    loadInactiveWellsForOperator(name).then(wells => ({ wells, failed: false }), () => ({ wells: [] as NdicWell[], failed: true })),
  ]).then(([active, inactive]) => {
    const unique = new Map<string, NdicWell>();
    for (const row of [...active, ...inactive.wells]) {
      // The selected operator is an explicit filter, including during cached reads.
      if (row.operator === name && !unique.has(row.api_no)) unique.set(row.api_no, row);
    }
    if (inactive.failed) setupOperatorLoads.delete(name);
    return { wells: [...unique.values()].sort((a, b) => a.well_name.localeCompare(b.well_name)), inactiveUnavailable: inactive.failed };
  });
  setupOperatorLoads.set(name, pending);
  pending.catch(() => { if (setupOperatorLoads.get(name) === pending) setupOperatorLoads.delete(name); });
  return pending;
}
