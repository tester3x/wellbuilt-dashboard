'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { AppHeader } from '@/components/AppHeader';
import { SubHeader } from '@/components/SubHeader';
import { getFirebaseDatabase, getFirestoreDb } from '@/lib/firebase';
import { ref, get, set, remove, onValue, query, orderByChild, equalTo } from 'firebase/database';
import { doc, getDoc } from 'firebase/firestore';
import {
  loadOperators,
  loadWellsForOperator,
  searchWellsByName,
  searchOperators,
  loadInactiveWellsForOperator,
  type NdicWell,
  type NdicOperator,
} from '@/lib/firestoreWells';
import { DriversTab } from '@/components/admin/DriversTab';
import { CompaniesTab } from '@/components/admin/CompaniesTab';
import { canViewGlobalWellPool } from '@/lib/tenantScope';
import { isPlatformAdmin, hasCapability } from '@/lib/auth';
import GpsRoutesTab from '@/components/admin/GpsRoutesTab';
import { HistoricalPullImportTab } from '@/components/admin/HistoricalPullImportTab';
import { EquipmentTab } from '@/components/admin/EquipmentTab';
import dynamic from 'next/dynamic';
import { useVerifiedAdmin } from '@/lib/useVerifiedAdmin';
import { VerifiedAdminGate } from '@/components/admin/VerifiedAdminGate';
import {
  applyAddWellSuccess,
  classifyAddWellError,
  decideAddWellClick,
  feetToDisplay,
  parseLevelToFeet,
  rebuildRoutesFromConfigs,
  type AddWellSubmitStatus,
} from '@/lib/addWellSubmit';
import {
  staffCreateWellConfig,
  staffUpdateWellConfig,
  staffDeleteWellConfig,
  staffRenameWellConfig,
} from '@/lib/staffWriteWellConfig';
import {
  applyUpdateWellSuccess,
  buildUpdateWellConfigPatch,
  classifyUpdateWellError,
  type EditWellSaveStatus,
} from '@/lib/updateWellConfig';

// vc51.9A7 — protected contract surfaces, lazy-loaded and visible only
// after the verified wellbuiltAdmin claim (server stays authoritative).
const PlansTab = dynamic(() => import('@/components/admin/PlansTab').then((m) => m.PlansTab), { ssr: false });
const AdminAuditTab = dynamic(() => import('@/components/admin/AdminAuditTab').then((m) => m.AdminAuditTab), { ssr: false });

interface WellConfig {
  routeType?: 'produced-water' | 'freshwater';
  suppliesWells?: string[];
  equalization?: 'single-tank' | 'verified-equalized' | 'unverified';
  route?: string;
  bottomLevel?: number;
  tanks?: number;
  pullBbls?: number;
  // Tank dimensions — derive bblPerFoot from these
  tankCapacity?: number;  // BBL per tank (default 400)
  tankHeight?: number;    // feet per tank (default 20)
  bblPerFoot?: number;    // calculated: (tankCapacity / tankHeight) * numTanks
  // App-compatible field names (duplicates for compatibility)
  allowedBottom?: number;
  numTanks?: number;
  // NDIC well linkage — used by WB Tickets for WB Mobile integration
  ndicName?: string;   // Full NDIC well name (e.g. "GABRIEL 1-36-25H")
  ndicApiNo?: string;  // NDIC API number (e.g. "33-053-06789-00-00")
  avgFlowRate?: string;
  // Water properties — used for smart dispatch (service work sourcing)
  waterWeight?: number;     // lbs/gal (default ~8.34 for fresh, 8.5-10+ for produced)
  h2sStatus?: 'none' | 'low' | 'high' | 'unknown';  // H2S presence at well
  // Route recording — GPS breadcrumb capture for wells with bad Google Maps directions
  routeRecording?: boolean;
  // Well pad grouping — wells on the same pad share routes with a primary well
  routeGroupWell?: string;
}

interface RouteWells {
  [route: string]: string[];
}

export default function AdminPage() {
  const { user, loading, userCompany, operatingCompanyId } = useAuth();
  const router = useRouter();

  // Capability gates (audit 2026-09-13) — the admin page is role-gated to
  // admin/it (see redirect + render guard below), but these destructive /
  // rename / write surfaces edit the GLOBAL well pool and must additionally
  // respect the manageWells / manageRoutes capabilities. Defense-in-depth:
  // the server callables / rules re-decide authority regardless.
  const canManageWells = hasCapability(user, 'manageWells', userCompany);
  const canManageRoutes = hasCapability(user, 'manageRoutes', userCompany);
  const [configs, setConfigs] = useState<Record<string, WellConfig>>({});
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [routes, setRoutes] = useState<string[]>([]);
  const [routeWells, setRouteWells] = useState<RouteWells>({});
  const [selectedRoute, setSelectedRoute] = useState<string>('');
  const [selectedWell, setSelectedWell] = useState<string>('');

  // New route/well forms
  const [newRouteName, setNewRouteName] = useState('');
  const [routeType, setRouteType] = useState<'produced-water' | 'freshwater'>('produced-water');
  const [stagedRouteTypes, setStagedRouteTypes] = useState<Record<string, 'produced-water' | 'freshwater'>>({});
  const [newMembers, setNewMembers] = useState('');
  const [editMembers, setEditMembers] = useState('');
  const [newEqualization, setNewEqualization] = useState<'single-tank' | 'verified-equalized' | 'unverified'>('single-tank');
  const [editEqualization, setEditEqualization] = useState<'single-tank' | 'verified-equalized' | 'unverified'>('single-tank');
  const typeForRoute = (route: string) => Object.values(configs).find(c => c.route === route)?.routeType || stagedRouteTypes[route] || 'produced-water';
  const freshConfig = (route:string,tanks:string,capacity:string,height:string,members:string,equalization:string,bottom:string) => ({
    routeType:'freshwater', route, ...(bottom.trim() ? {bottomLevel:parseLevelToFeet(bottom),allowedBottom:parseLevelToFeet(bottom)} : {}), tanks:Number(tanks), numTanks:Number(tanks), tankCapacity:Number(capacity),
    tankHeight:Number(height), bblPerFoot:Number(tanks)*Number(capacity)/Number(height), equalization,
    suppliesWells:members.split(',').map(n=>n.trim()).filter(Boolean),
  });
  const [newWellName, setNewWellName] = useState('');
  // Search inputs are decoupled from the well name so users can name the well
  // however they want for drivers (e.g. "Sparrow SOG") while finding the legal
  // record by typing the canonical name (e.g. "Sparrow 1-10H") in the search box.
  const [newWellSearchTerm, setNewWellSearchTerm] = useState('');
  const [newWellSearchState, setNewWellSearchState] = useState<'all' | 'ND' | 'MT'>('all');
  const [newWellRoute, setNewWellRoute] = useState('');
  const [newWellBottom, setNewWellBottom] = useState('3');
  const [newWellTanks, setNewWellTanks] = useState('1');
  const [newWellPullBbls, setNewWellPullBbls] = useState('140');
  const [newWellTankCapacity, setNewWellTankCapacity] = useState('400');
  const [newWellTankHeight, setNewWellTankHeight] = useState('20');
  const [newWellWaterWeight, setNewWellWaterWeight] = useState('');
  const [newWellH2s, setNewWellH2s] = useState<'none' | 'low' | 'high' | 'unknown'>('unknown');
  // Tank calculator (optional — for when there's no nameplate)
  const [showTankCalc, setShowTankCalc] = useState(false);
  const [calcDiameter, setCalcDiameter] = useState('');

  // Edit well form
  const [editWellRoute, setEditWellRoute] = useState('');
  const [editWellBottom, setEditWellBottom] = useState('');
  const [editWellTanks, setEditWellTanks] = useState('');
  const [editWellPullBbls, setEditWellPullBbls] = useState('');
  const [editWellTankCapacity, setEditWellTankCapacity] = useState('');
  const [editWellTankHeight, setEditWellTankHeight] = useState('');
  const [editWellWaterWeight, setEditWellWaterWeight] = useState('');
  const [editWellH2s, setEditWellH2s] = useState<'none' | 'low' | 'high' | 'unknown'>('unknown');
  const [showEditTankCalc, setShowEditTankCalc] = useState(false);
  const [editCalcDiameter, setEditCalcDiameter] = useState('');

  // Read-only route info for Edit Well panel
  const [wellRouteInfo, setWellRouteInfo] = useState<{ labels: string[]; count: number } | null>(null);
  const [wellPadGroup, setWellPadGroup] = useState<string[] | null>(null);

  // NDIC well picker — shared between Add and Edit forms
  const [ndicOperators, setNdicOperators] = useState<NdicOperator[]>([]);
  const [ndicOperatorSearch, setNdicOperatorSearch] = useState('');
  const [ndicOperatorResults, setNdicOperatorResults] = useState<NdicOperator[]>([]);
  const [ndicCheckedOperators, setNdicCheckedOperators] = useState<string[]>([]);
  const [ndicOperatorWells, setNdicOperatorWells] = useState<NdicWell[]>([]);
  const [ndicWellSearch, setNdicWellSearch] = useState('');
  const [ndicWellResults, setNdicWellResults] = useState<NdicWell[]>([]);
  const [ndicSelectedWell, setNdicSelectedWell] = useState<NdicWell | null>(null);
  const [ndicLoadingWells, setNdicLoadingWells] = useState(false);
  const [showNdicPicker, setShowNdicPicker] = useState(false);
  // Which form is using the NDIC picker: 'add' or 'edit'
  const [ndicPickerTarget, setNdicPickerTarget] = useState<'add' | 'edit'>('add');

  // Auto-link: pre-loaded operator wells for instant matching
  const [autoLinkWells, setAutoLinkWells] = useState<NdicWell[]>([]);
  const [autoLinkStatus, setAutoLinkStatus] = useState<'idle' | 'loading' | 'matched' | 'no_match'>('idle');

  // NDIC picker for edit form — stored NDIC link
  const [editNdicName, setEditNdicName] = useState('');
  const [editNdicApiNo, setEditNdicApiNo] = useState('');

  const [message, setMessage] = useState('');
  const [isAddingWell, setIsAddingWell] = useState(false);
  const [addWellStatus, setAddWellStatus] = useState<AddWellSubmitStatus>({ kind: 'idle' });
  const addWellInflightRef = useRef(false);
  const [isUpdatingWell, setIsUpdatingWell] = useState(false);
  const [editWellSaveStatus, setEditWellSaveStatus] = useState<EditWellSaveStatus>({ kind: 'idle' });
  const updateWellInflightRef = useRef(false);
  const addWellNdicRef = useRef<HTMLDivElement | null>(null);
  const addWellActionRef = useRef<HTMLDivElement | null>(null);
  type AdminTab = 'routes' | 'wells' | 'imports' | 'drivers' | 'companies' | 'gpsroutes' | 'equipment' | 'plans' | 'adminaudit';
  const [activeTab, setActiveTabState] = useState<AdminTab>('wells');
  const setActiveTab = (tab: AdminTab) => {
    setActiveTabState(tab);
    // Keep the active section in the URL so reload preserves it. Retain
    // unrelated query parameters, the current path and the fragment.
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.replaceState(window.history.state, '', url);
  };

  // vc51.9A7 — verified-admin session (display gate; server re-decides
  // authority on every protected call).
  const { session: adminSession, refreshAccess } = useVerifiedAdmin();

  // Read ?tab= from URL to deep-link into specific admin section (e.g. from pulsing Admin badge)
  useEffect(() => {
    const restoreTab = () => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    const validTabs = ['routes', 'wells', 'imports', 'drivers', 'companies', 'gpsroutes', 'equipment', 'plans', 'adminaudit'];
    if (tab && validTabs.includes(tab)) {
      setActiveTabState(tab as AdminTab);
    }
    };
    restoreTab();
    window.addEventListener('popstate', restoreTab);
    return () => window.removeEventListener('popstate', restoreTab);
  }, []);

  // Direct-route manipulation into the protected tabs is bounced until
  // the claim verifies — and the server denies regardless of display.
  useEffect(() => {
    if ((activeTab === 'plans' || activeTab === 'adminaudit') &&
        adminSession.status !== 'verified' && adminSession.status !== 'verifying') {
      setActiveTab('companies');
    }
  }, [activeTab, adminSession.status]);

  // ── Tenant containment (7/9): global well-config gate ────────────────────
  // The Wells / Route Groups / GPS Routes tabs edit the GLOBAL RTDB well pool
  // (well_config etc.), which has no tenancy dimension — it is Liquid Gold's
  // operational data. A scoped company owner/admin (e.g. Home Hauling) is a
  // TENANT admin only: those tabs are hidden and their content replaced with
  // a setup notice. Unscoped WB platform admins and liquid-gold keep full
  // access. Same rule as the well surfaces (lib/tenantScope.ts).
  const canManageGlobalWellConfig = canViewGlobalWellPool(user, operatingCompanyId);
  useEffect(() => {
    // Default tab is 'wells' and ?tab= can deep-link into a gated tab —
    // route scoped users to their Companies tab instead.
    if (user && !canManageGlobalWellConfig &&
        (activeTab === 'imports' || activeTab === 'wells' || activeTab === 'routes' || activeTab === 'gpsroutes')) {
      setActiveTab('companies');
    }
  }, [user, canManageGlobalWellConfig, activeTab]);

  // Search filters
  const [wellSearch, setWellSearch] = useState('');
  const [routeSearch, setRouteSearch] = useState('');

  // Firebase path key restrictions - these characters break database paths
  const FORBIDDEN_CHARS = /[.$#\[\]\/]/;
  const [badCharAttempts, setBadCharAttempts] = useState(0);

  // Filter out forbidden characters and beep after 3 attempts
  const filterForbiddenChars = (value: string, setter: (v: string) => void) => {
    const filtered = value.replace(FORBIDDEN_CHARS, '');
    if (filtered !== value) {
      // Bad character was typed
      const newAttempts = badCharAttempts + 1;
      setBadCharAttempts(newAttempts);
      if (newAttempts >= 3) {
        // Dramatic descending "nooooo" death sound
        try {
          const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
          const now = ctx.currentTime;

          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.type = 'sawtooth'; // Buzzy, dramatic tone
          // Start high, slide down dramatically
          osc.frequency.setValueAtTime(600, now);
          osc.frequency.exponentialRampToValueAtTime(100, now + 0.6);
          // Fade out
          gain.gain.setValueAtTime(0.15, now);
          gain.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
          osc.start(now);
          osc.stop(now + 0.6);
        } catch {
          // No audio available
        }
        setBadCharAttempts(0); // Reset counter after beep
      }
    }
    setter(filtered);
  };

  const validateName = (name: string): string | null => {
    if (!name.trim()) return 'Name cannot be empty';
    return null; // valid (forbidden chars already filtered out on input)
  };

  // Edit well name state
  const [editWellName, setEditWellName] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);

  // Edit route name state
  const [editRouteName, setEditRouteName] = useState('');
  const [isRenamingRoute, setIsRenamingRoute] = useState(false);

  // Delete confirmation modals
  const [showDeleteRouteModal, setShowDeleteRouteModal] = useState(false);
  const [deleteRouteAction, setDeleteRouteAction] = useState<'unassign' | 'delete' | null>(null);
  const [showDeleteWellModal, setShowDeleteWellModal] = useState(false);
  // Deterministic busy flags for the destructive deletes (prevent double-fire).
  const [isDeletingRoute, setIsDeletingRoute] = useState(false);
  const [isDeletingWell, setIsDeletingWell] = useState(false);

  // Redirect if not admin/IT
  useEffect(() => {
    if (!loading && (!user || (user.role !== 'admin' && user.role !== 'it'))) {
      router.push('/');
    }
  }, [user, loading, router]);

  const applyWellCatalog = (data: Record<string, WellConfig>) => {
    setConfigs(data);
    const rebuilt = rebuildRoutesFromConfigs(data);
    setRoutes(rebuilt.routes);
    setRouteWells(rebuilt.routeWells);
  };

  // Load configs via Admin catalog (parent RTDB well_config is default-deny).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { adminGetDashboardCatalog } = await import('@/lib/adminDashboardCatalog');
        const catalog = await adminGetDashboardCatalog();
        if (cancelled) return;
        const data = (catalog.wellConfig || {}) as Record<string, WellConfig>;
        setCatalogError(null);
        applyWellCatalog(data);
      } catch (err) {
        if (cancelled) return;
        const { catalogErrorCode } = await import('@/lib/adminDashboardCatalog');
        setCatalogError(catalogErrorCode(err));
        setConfigs({});
        setRoutes([]);
        setRouteWells({});
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setEditWellSaveStatus({ kind: 'idle' });
  }, [selectedWell]);

  // Load selected well config into edit form
  useEffect(() => {
    if (selectedWell && configs[selectedWell]) {
      const config = configs[selectedWell];
      setEditWellName(selectedWell); // Set the editable name
      setEditWellRoute(config.route || 'Unrouted');
      setEditMembers((config.suppliesWells || []).join(', '));
      setEditEqualization(config.equalization || 'single-tank');
      setEditWellBottom(String(config.bottomLevel ?? (config.routeType === 'freshwater' ? '' : 3)));
      setEditWellTanks(String(config.tanks || config.numTanks || 1));
      setEditWellPullBbls(String(config.pullBbls || 140));
      setEditWellTankCapacity(String(config.tankCapacity || 400));
      setEditWellTankHeight(String(config.tankHeight || 20));
      setEditWellWaterWeight(config.waterWeight ? String(config.waterWeight) : '');
      setEditWellH2s((config as any).h2sStatus || 'unknown');
      // Load NDIC linkage if present
      setEditNdicName(config.ndicName || '');
      setEditNdicApiNo(config.ndicApiNo || '');
    }
  }, [selectedWell, configs]);

  // Auto-link NDIC for Edit Well — if selected well has no ndicName, try to find a match
  useEffect(() => {
    if (!selectedWell || autoLinkWells.length === 0) return;
    const config = configs[selectedWell];
    if (config?.ndicName) return; // Already linked

    const matches = searchWellsByName(selectedWell, autoLinkWells, 10);
    if (matches.length === 1) {
      setEditNdicName(matches[0].well_name);
      setEditNdicApiNo(matches[0].api_no);
    } else if (matches.length > 1) {
      const exactish = matches.find(m =>
        m.well_name.toLowerCase().startsWith(selectedWell.toLowerCase() + ' ') ||
        m.well_name.toLowerCase().startsWith(selectedWell.toLowerCase() + '-')
      );
      if (exactish) {
        setEditNdicName(exactish.well_name);
        setEditNdicApiNo(exactish.api_no);
      }
    }
  }, [selectedWell, autoLinkWells, configs]);

  // Load route info + pad group for selected well (read-only display)
  useEffect(() => {
    if (!selectedWell) {
      setWellRouteInfo(null);
      setWellPadGroup(null);
      return;
    }

    // Pad group — find all wells sharing the same routeGroupWell
    const config = configs[selectedWell];
    if (config?.routeGroupWell) {
      const members = Object.entries(configs)
        .filter(([, cfg]) => cfg.routeGroupWell === config.routeGroupWell)
        .map(([name]) => name)
        .sort();
      setWellPadGroup(members);
    } else {
      setWellPadGroup(null);
    }

    // Approved routes from Firestore
    const slug = selectedWell.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 120);
    // Use the group's primary well slug if grouped
    const routeSlug = config?.routeGroupWell
      ? config.routeGroupWell.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 120)
      : slug;

    const fsDb = getFirestoreDb();
    getDoc(doc(fsDb, 'route_overrides', routeSlug)).then(snap => {
      if (snap.exists()) {
        const data = snap.data();
        if (data.approvedRoutes?.length > 0) {
          setWellRouteInfo({
            count: data.approvedRoutes.length,
            labels: data.approvedRoutes.map((r: any) => r.label || 'Unlabeled'),
          });
        } else if (data.active && data.waypoints) {
          setWellRouteInfo({ count: 1, labels: ['Legacy Route'] });
        } else {
          setWellRouteInfo(null);
        }
      } else {
        setWellRouteInfo(null);
      }
    }).catch(() => setWellRouteInfo(null));
  }, [selectedWell, configs]);

  // Load NDIC operators on mount (once), then pre-load all operator wells for auto-linking
  useEffect(() => {
    loadOperators().then(ops => {
      setNdicOperators(ops);
      // Pre-load wells from all operators for auto-link (cached after first load)
      Promise.all(ops.map(op => loadWellsForOperator(op.name).catch(() => [] as NdicWell[])))
        .then(results => {
          const all = results.flat();
          setAutoLinkWells(all);
          console.log(`[admin] Pre-loaded ${all.length} operator wells for auto-link`);
        });
    }).catch(err => {
      console.error('[admin] Failed to load NDIC operators:', err);
    });
  }, []);

  // Auto-link: when search term changes and we have operator wells, search for a match.
  // The search input is decoupled from the well name so the user can search by legal
  // name (e.g. "Sparrow 1-10H") without that becoming the saved/displayed well name.
  // State filter scopes the search so generic names (e.g. "Sparrow") don't get
  // trapped on the wrong state's match.
  useEffect(() => {
    const term = newWellSearchTerm.trim();
    if (term.length < 2 || autoLinkWells.length === 0) {
      if (!ndicSelectedWell) setAutoLinkStatus('idle');
      return;
    }
    if (ndicSelectedWell) return;

    const timer = setTimeout(() => {
      setAutoLinkStatus('loading');
      const pool = newWellSearchState === 'all'
        ? autoLinkWells
        : autoLinkWells.filter(w => w.state === newWellSearchState);
      const matches = searchWellsByName(term, pool, 10);

      const acceptMatch = (m: NdicWell) => {
        setNdicSelectedWell(m);
        setAutoLinkStatus('matched');
        // Suggest a driver-friendly display name only if the user hasn't typed one yet.
        // Functional setState reads the latest value without needing it in deps.
        setNewWellName(prev => prev.trim() === '' ? extractDisplayName(m.well_name) : prev);
      };

      if (matches.length === 1) {
        acceptMatch(matches[0]);
      } else if (matches.length > 1) {
        const exactish = matches.find(m =>
          m.well_name.toLowerCase().startsWith(term.toLowerCase() + ' ') ||
          m.well_name.toLowerCase().startsWith(term.toLowerCase() + '-')
        );
        if (exactish) {
          acceptMatch(exactish);
        } else {
          setAutoLinkStatus('no_match');
        }
      } else {
        setAutoLinkStatus('no_match');
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [newWellSearchTerm, newWellSearchState, autoLinkWells, ndicSelectedWell]);

  // When NDIC operator search changes, filter results
  useEffect(() => {
    if (ndicOperatorSearch.length >= 1) {
      setNdicOperatorResults(searchOperators(ndicOperatorSearch, ndicOperators));
    } else {
      setNdicOperatorResults([]);
    }
  }, [ndicOperatorSearch, ndicOperators]);

  // When checked operators change, load all their wells
  useEffect(() => {
    if (ndicCheckedOperators.length === 0) {
      setNdicOperatorWells([]);
      setNdicWellResults([]);
      return;
    }
    setNdicLoadingWells(true);
    Promise.all(ndicCheckedOperators.map(async op => {
      const [active, inactive] = await Promise.all([
        loadWellsForOperator(op),
        loadInactiveWellsForOperator(op),
      ]);
      return [...active, ...inactive];
    }))
      .then(results => {
        const merged = results.flat();
        // Deduplicate by API number (active takes priority over inactive)
        const seen = new Map<string, typeof merged[0]>();
        for (const well of merged) {
          if (!seen.has(well.api_no)) {
            seen.set(well.api_no, well);
          }
        }
        const deduped = Array.from(seen.values());
        deduped.sort((a, b) => a.well_name.localeCompare(b.well_name));
        setNdicOperatorWells(deduped);
        setNdicLoadingWells(false);
      })
      .catch(err => {
        console.error('[admin] Failed to load wells for operators:', err);
        setNdicLoadingWells(false);
      });
  }, [ndicCheckedOperators]);

  // When NDIC well search changes, filter results
  useEffect(() => {
    if (ndicWellSearch.length >= 2 && ndicOperatorWells.length > 0) {
      setNdicWellResults(searchWellsByName(ndicWellSearch, ndicOperatorWells, 50));
    } else if (ndicWellSearch.length < 2) {
      // Show all wells for scrolling when search is empty
      setNdicWellResults(ndicOperatorWells);
    }
  }, [ndicWellSearch, ndicOperatorWells]);

  // Extract short display name from NDIC well name
  // "GABRIEL 1-36-25H" → "Gabriel 1"
  const extractDisplayName = (ndicName: string): string => {
    const cleaned = ndicName.replace(/#/g, '').trim();
    const match = cleaned.match(/^([A-Za-z\s]+?)\s*(\d+)\s*-/);
    if (!match) return ndicName; // Return as-is if no NDIC pattern
    const baseName = match[1].trim();
    const number = match[2];
    const titleCase = baseName.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    return `${titleCase} ${number}`;
  };

  // Handle NDIC well selection — fills in the appropriate form
  const handleNdicWellSelect = (well: NdicWell) => {
    const displayName = extractDisplayName(well.well_name);

    if (ndicPickerTarget === 'add') {
      setNewWellName(displayName);
    } else {
      setEditWellName(displayName);
      setEditNdicName(well.well_name);
      setEditNdicApiNo(well.api_no);
    }

    setNdicSelectedWell(well);
    // Don't close picker yet — user can see the selection and confirm
  };

  // Open the NDIC picker for a specific form
  const openNdicPicker = (target: 'add' | 'edit') => {
    setNdicPickerTarget(target);
    setShowNdicPicker(true);
    setNdicOperatorSearch('');
    setNdicCheckedOperators([]);
    setNdicSelectedWell(null);
    setNdicWellResults([]);
    setNdicOperatorResults([]);
    // Pre-fill well search with the name being edited/added
    if (target === 'edit' && selectedWell) {
      setNdicWellSearch(selectedWell);
    } else if (target === 'add' && (newWellSearchTerm.trim() || newWellName.trim())) {
      // Prefer the search term (user typed a legal name to find the record).
      // Fall back to the well name only if no search term was entered.
      setNdicWellSearch(newWellSearchTerm.trim() || newWellName.trim());
    } else {
      setNdicWellSearch('');
    }
  };

  // Confirm NDIC selection and close picker
  const confirmNdicSelection = () => {
    if (!ndicSelectedWell) return;

    if (ndicPickerTarget === 'add') {
      // ndicName/ndicApiNo will be read from ndicSelectedWell in handleAddWell
    } else {
      setEditNdicName(ndicSelectedWell.well_name);
      setEditNdicApiNo(ndicSelectedWell.api_no);
    }

    setShowNdicPicker(false);
  };

  // Clear NDIC link
  const clearNdicLink = (target: 'add' | 'edit') => {
    if (target === 'add') {
      setNdicSelectedWell(null);
    } else {
      setEditNdicName('');
      setEditNdicApiNo('');
    }
  };

  // Load selected route name into edit field
  useEffect(() => {
    if (selectedRoute) {
      setEditRouteName(selectedRoute);
    }
  }, [selectedRoute]);

  const showMessage = (msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage(''), 3000);
  };

  // Add new route
  const handleAddRoute = async () => {
    const routeName = newRouteName.trim();
    const nameError = validateName(routeName);
    if (nameError) {
      showMessage(nameError);
      return;
    }
    if (routes.includes(routeName)) {
      showMessage('Route already exists');
      return;
    }
    // Routes are implicit — a route only persists once a well is assigned to it.
    // Stage it locally and tell the operator the truth (no fake "created").
    setStagedRouteTypes(prev=>({...prev,[routeName]:routeType}));
    setNewWellRoute(routeName);
    setRoutes([...routes, routeName].sort());
    setRouteWells({ ...routeWells, [routeName]: [] });
    setNewRouteName('');
    showMessage(`Route "${routeName}" staged — assign a well to it to save it.`);
  };

  // Delete route - show modal for choice
  const handleDeleteRoute = () => {
    if (!selectedRoute || selectedRoute === 'Unrouted') {
      showMessage('Select a route to delete');
      return;
    }
    setShowDeleteRouteModal(true);
  };

  // Execute the actual route deletion based on user choice
  const executeDeleteRouteWithAction = async (action: 'unassign' | 'delete') => {
    if (!selectedRoute) return;
    // Handler guard — capability required (server rules re-decide too).
    if (!canManageRoutes) {
      showMessage('You do not have permission to manage routes.');
      return;
    }
    // Deterministic busy guard — prevents double-fire of a destructive delete.
    if (isDeletingRoute) return;
    setIsDeletingRoute(true);

    try {
      const db = getFirebaseDatabase();
      const wellsInRoute = routeWells[selectedRoute] || [];

      if (action === 'unassign') {
        for (const wellName of wellsInRoute) {
          await set(ref(db, `well_config/${wellName}/route`), 'Unrouted');
        }
        showMessage(`Route "${selectedRoute}" deleted, ${wellsInRoute.length} wells moved to Unrouted`);
      } else if (action === 'delete') {
        for (const wellName of wellsInRoute) {
          await staffDeleteWellConfig({ wellName });
        }
        showMessage(`Route "${selectedRoute}" and ${wellsInRoute.length} wells permanently deleted`);
      }

      setShowDeleteRouteModal(false);
      setDeleteRouteAction(null);
      setSelectedRoute('');
    } catch (error) {
      // Destructive deletes had NO try/catch before — a failed delete failed
      // silently. Surface it so the operator knows nothing was removed.
      console.error('Error deleting route:', error);
      showMessage('Error deleting route. Nothing was removed — check console for details.');
    } finally {
      setIsDeletingRoute(false);
    }
  };

  // Rename route
  const handleRenameRoute = async () => {
    if (!selectedRoute || selectedRoute === 'Unrouted') {
      showMessage('Select a route to rename');
      return;
    }
    // Handler guard — capability required (server rules re-decide too).
    if (!canManageRoutes) {
      showMessage('You do not have permission to manage routes.');
      return;
    }

    const newName = editRouteName.trim();
    const nameError = validateName(newName);
    if (nameError) {
      showMessage(nameError);
      return;
    }

    if (newName === selectedRoute) {
      showMessage('Name unchanged');
      return;
    }

    if (routes.includes(newName)) {
      showMessage('A route with that name already exists');
      return;
    }

    setIsRenamingRoute(true);
    showMessage(`Renaming route to "${newName}"...`);

    try {
      const db = getFirebaseDatabase();
      const wellsInRoute = routeWells[selectedRoute] || [];

      // Per-child writes. A root multi-location update is evaluated at the
      // default-deny parent and cannot use well_config/$well/route grants.
      for (const wellName of wellsInRoute) {
        await set(ref(db, `well_config/${wellName}/route`), newName);
      }

      showMessage(`Route renamed from "${selectedRoute}" to "${newName}"`);
      setSelectedRoute(newName);
    } catch (error) {
      console.error('Error renaming route:', error);
      showMessage('Error renaming route. Check console for details.');
    } finally {
      setIsRenamingRoute(false);
    }
  };

  // Add new well — governed callable. Client RTDB well_config writes are denied.
  const handleAddWell = async () => {
    // Handler guard — capability required (server callable re-decides too).
    if (!canManageWells) {
      showMessage('You do not have permission to manage wells.');
      return;
    }
    if (typeForRoute(newWellRoute) === 'freshwater') {
      if (isAddingWell || addWellInflightRef.current) return;
      setIsAddingWell(true); addWellInflightRef.current=true;
      try {
        const result=await staffCreateWellConfig({wellName:newWellName.trim(), config:freshConfig(newWellRoute,newWellTanks,newWellTankCapacity,newWellTankHeight,newMembers,newEqualization,newWellBottom) as any});
        applyWellCatalog({...configs,[result.wellName]:result.config as WellConfig});
        showMessage('Freshwater tank group saved. Level and usage remain unknown until measured.');
      } catch(error) { showMessage(classifyAddWellError(error).message); }
      finally { setIsAddingWell(false); addWellInflightRef.current=false; }
      return;
    }
    const click = decideAddWellClick({
      form: {
        wellName: newWellName,
        route: newWellRoute,
        bottomInput: newWellBottom,
        tanks: newWellTanks,
        pullBbls: newWellPullBbls,
        tankCapacity: newWellTankCapacity,
        tankHeight: newWellTankHeight,
        waterWeight: newWellWaterWeight,
        h2sStatus: newWellH2s,
        linkedWell: ndicSelectedWell
          ? {
              well_name: ndicSelectedWell.well_name,
              api_no: ndicSelectedWell.api_no,
              operator: ndicSelectedWell.operator,
            }
          : null,
      },
      configs,
      inflight: isAddingWell || addWellInflightRef.current,
    });

    if (click.action === 'busy') {
      setAddWellStatus({ kind: 'error', reason: 'busy', message: click.message });
      addWellActionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    if (click.action === 'reject') {
      setAddWellStatus({ kind: 'error', reason: click.reason, message: click.message });
      showMessage(click.message);
      if (click.focus === 'ndic') {
        addWellNdicRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else {
        addWellActionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return;
    }

    addWellInflightRef.current = true;
    setIsAddingWell(true);
    setAddWellStatus({ kind: 'submitting', wellName: click.wellName });
    try {
      const result = await staffCreateWellConfig({
        wellName: click.wellName,
        config: click.config,
      });
      const written = { ...click.config, ...(result.config || {}) };
      const next = applyAddWellSuccess(configs, result.wellName, written);
      applyWellCatalog(next);
      setAddWellStatus({
        kind: 'success',
        wellName: result.wellName,
        idempotent: result.idempotent === true,
        apiNo: written.ndicApiNo,
      });
      showMessage(
        result.idempotent
          ? `Well "${result.wellName}" already exists (same API ${written.ndicApiNo})`
          : `Well "${result.wellName}" created (linked: ${written.ndicApiNo})`,
      );
      setNewWellName('');
      setNewWellSearchTerm('');
      setNewWellRoute('');
      setNdicSelectedWell(null);
      setAutoLinkStatus('idle');
      try {
        const { adminGetDashboardCatalog } = await import('@/lib/adminDashboardCatalog');
        const catalog = await adminGetDashboardCatalog();
        applyWellCatalog((catalog.wellConfig || {}) as Record<string, WellConfig>);
      } catch {
        /* local list already shows the created well */
      }
    } catch (err) {
      const classified = classifyAddWellError(err);
      setAddWellStatus({ kind: 'error', reason: classified.reason, message: classified.message });
      showMessage(classified.message);
      addWellActionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } finally {
      addWellInflightRef.current = false;
      setIsAddingWell(false);
    }
  };

  // Update well config (with optional rename)
  const handleUpdateWell = async () => {
    if (!selectedWell) {
      showMessage('Select a well first');
      return;
    }
    // Handler guard — covers the rename branch (direct RTDB well_config writes)
    // and the governed-save branch; capability required (server re-decides too).
    if (!canManageWells) {
      showMessage('You do not have permission to manage wells.');
      return;
    }

    if (configs[selectedWell]?.routeType === 'freshwater') {
      if (isUpdatingWell) return;
      setIsUpdatingWell(true);
      try {
        const result=await staffUpdateWellConfig({wellName:selectedWell, config:freshConfig(editWellRoute,editWellTanks,editWellTankCapacity,editWellTankHeight,editMembers,editEqualization,editWellBottom) as any});
        applyWellCatalog({...configs,[result.wellName]:result.config as WellConfig});
        showMessage('Freshwater tank group saved. Existing inventory and delivery history preserved.');
      } catch(error) { showMessage(classifyUpdateWellError(error).message); }
      finally { setIsUpdatingWell(false); }
      return;
    }
    const db = getFirebaseDatabase();
    const newName = editWellName.trim();
    const isNameChanged = newName !== selectedWell;

    // Validate new name
    const nameError = validateName(newName);
    if (nameError) {
      showMessage(nameError);
      return;
    }

    // Check if new name already exists (if renaming)
    if (isNameChanged && configs[newName]) {
      showMessage('A well with that name already exists');
      return;
    }

    const editTankCap = parseInt(editWellTankCapacity) || 400;
    const editTankHt = parseInt(editWellTankHeight) || 20;
    const editNumTanks = parseInt(editWellTanks) || 1;
    const editBblPerFoot = (editTankCap / editTankHt) * editNumTanks;

    const editParsedBottom = parseLevelToFeet(editWellBottom) || 3;
    const config: WellConfig = {
      route: editWellRoute || 'Unrouted',
      bottomLevel: editParsedBottom,
      tanks: editNumTanks,
      // Also write app-compatible field names
      allowedBottom: editParsedBottom,
      numTanks: editNumTanks,
      pullBbls: parseInt(editWellPullBbls) || 140,
      // Tank dimensions + derived bblPerFoot
      tankCapacity: editTankCap,
      tankHeight: editTankHt,
      bblPerFoot: editBblPerFoot,
      // NDIC linkage
      ...(editNdicName ? { ndicName: editNdicName } : {}),
      ...(editNdicApiNo ? { ndicApiNo: editNdicApiNo } : {}),
      // Water properties
      ...(editWellWaterWeight ? { waterWeight: parseFloat(editWellWaterWeight) } : {}),
      h2sStatus: editWellH2s,
    };

    if (isNameChanged) {
      // Rename the well - update all references
      setIsRenaming(true);
      showMessage(`Renaming well to "${newName}"... This may take a moment.`);

      try {
        const renamed = await staffRenameWellConfig({ wellName: selectedWell, newName });
        showMessage(`Well renamed from "${selectedWell}" to "${renamed.wellName}"`);
        setSelectedWell(renamed.wellName);
      } catch (error) {
        console.error('Error renaming well:', error);
        showMessage('Error renaming well. Check console for details.');
      } finally {
        setIsRenaming(false);
      }
    } else {
      if (updateWellInflightRef.current || isUpdatingWell) {
        setEditWellSaveStatus({ kind: 'error', reason: 'busy', message: 'Save already in progress.' });
        showMessage('Save already in progress.');
        return;
      }
      updateWellInflightRef.current = true;
      setIsUpdatingWell(true);
      setEditWellSaveStatus({ kind: 'submitting', wellName: selectedWell });
      try {
        const patch = buildUpdateWellConfigPatch({
          wellName: selectedWell,
          route: editWellRoute,
          bottomLevel: parseLevelToFeet(editWellBottom) || 3,
          tanks: editWellTanks,
          pullBbls: editWellPullBbls,
          tankCapacity: editWellTankCapacity,
          tankHeight: editWellTankHeight,
          waterWeight: editWellWaterWeight,
          h2sStatus: editWellH2s,
        });
        const result = await staffUpdateWellConfig({
          wellName: selectedWell,
          config: patch,
        });
        const written = { ...(configs[selectedWell] || {}), ...(result.config || {}) } as WellConfig;
        applyWellCatalog(applyUpdateWellSuccess(configs, result.wellName, written));
        setEditWellSaveStatus({
          kind: 'success',
          wellName: result.wellName,
          idempotent: result.idempotent === true,
        });
        showMessage(
          result.idempotent
            ? `Well "${result.wellName}" already had those values`
            : `Well "${result.wellName}" updated`,
        );
        try {
          const { adminGetDashboardCatalog } = await import('@/lib/adminDashboardCatalog');
          const catalog = await adminGetDashboardCatalog();
          applyWellCatalog((catalog.wellConfig || {}) as Record<string, WellConfig>);
        } catch {
          /* local list already shows the saved well */
        }
      } catch (err) {
        const classified = classifyUpdateWellError(err);
        setEditWellSaveStatus({ kind: 'error', reason: classified.reason, message: classified.message });
        showMessage(classified.message);
      } finally {
        updateWellInflightRef.current = false;
        setIsUpdatingWell(false);
      }
    }
  };

  // Delete well - show modal for choice
  const handleDeleteWell = () => {
    if (!selectedWell) {
      showMessage('Select a well first');
      return;
    }
    setShowDeleteWellModal(true);
  };

  // Execute the actual well deletion based on user choice
  const executeDeleteWellWithAction = async (action: 'unassign' | 'delete') => {
    if (!selectedWell) return;
    // Handler guard — capability required (server rules re-decide too).
    if (!canManageWells) {
      showMessage('You do not have permission to manage wells.');
      return;
    }
    // Deterministic busy guard — prevents double-fire of a destructive delete.
    if (isDeletingWell) return;
    setIsDeletingWell(true);

    try {
      const db = getFirebaseDatabase();

      if (action === 'unassign') {
        // Just move to Unassigned route, keep all data
        await set(ref(db, `well_config/${selectedWell}/route`), 'Unrouted');
        showMessage(`Well "${selectedWell}" moved to Unrouted`);
      } else if (action === 'delete') {
        const wellName = selectedWell;
        await staffDeleteWellConfig({ wellName });
        showMessage(`Well "${wellName}" and all history permanently deleted`);
      }

      setShowDeleteWellModal(false);
      setSelectedWell('');
    } catch (error) {
      // Destructive deletes had NO try/catch before — a failed delete failed
      // silently. Surface it so the operator knows nothing was removed.
      console.error('Error deleting well:', error);
      showMessage('Error deleting well. Nothing was removed — check console for details.');
    } finally {
      setIsDeletingWell(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen bg-gray-900 flex items-center justify-center">
      <div className="text-white">Loading...</div>
    </div>;
  }

  if (!user || (user.role !== 'admin' && user.role !== 'it')) {
    return null;
  }

  return (
    <div className="dashboard-viewport-shell admin-page bg-gray-900">
      <AppHeader />
      <SubHeader backHref="/settings/" title="Administration" />

      <main data-dashboard-scroll="primary" className="dashboard-viewport-main admin-page-main p-4 lg:p-6 flex flex-col">
        {message && (
          <div className="mb-4 p-3 bg-blue-900 text-blue-200 rounded">{message}</div>
        )}
        {catalogError && (
          <div className="mb-4 p-3 bg-red-900 text-red-200 rounded">
            Failed to load well catalog [{catalogError}]. This is a read failure, not an empty catalog.
          </div>
        )}

        {/* Tabs — global well-config tabs render only for users who may
            manage the global pool (tenant containment, see gate above). */}
        <div className="admin-workspace">
        <nav aria-label="Administration sections" className="admin-sections">
          {canManageGlobalWellConfig && (
            <>
              <button
                onClick={() => setActiveTab('wells')}
                className={`px-4 py-2 rounded ${activeTab === 'wells' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300'}`}
              >
                Wells
              </button>
              <button
                onClick={() => setActiveTab('routes')}
                className={`px-4 py-2 rounded ${activeTab === 'routes' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300'}`}
              >
                Route Groups
              </button>
              <button
                onClick={() => setActiveTab('gpsroutes')}
                className={`px-4 py-2 rounded ${activeTab === 'gpsroutes' ? 'bg-cyan-600 text-white' : 'bg-gray-700 text-gray-300'}`}
              >
                GPS Routes
              </button>
              {canManageWells && <button onClick={() => setActiveTab('imports')} className={`px-4 py-2 rounded ${activeTab === 'imports' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300'}`}>Import Pulls</button>}
              <div className="admin-section-divider" />
            </>
          )}
          <button
            onClick={() => setActiveTab('drivers')}
            className={`px-4 py-2 rounded ${activeTab === 'drivers' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300'}`}
          >
            Employees
          </button>
          <button
            onClick={() => setActiveTab('companies')}
            className={`px-4 py-2 rounded ${activeTab === 'companies' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300'}`}
          >
            Companies
          </button>
          <button
            onClick={() => setActiveTab('equipment')}
            className={`px-4 py-2 rounded ${activeTab === 'equipment' ? 'bg-emerald-600 text-white' : 'bg-gray-700 text-gray-300'}`}
          >
            Equipment
          </button>
          {/* vc51.9A7 — protected surfaces appear ONLY for the verified
              claim (viewAdmin/profile roles never unlock them); the
              server re-authorizes every call regardless. */}
          {adminSession.status === 'verified' && (
            <>
              <div className="admin-section-divider" />
              <button
                onClick={() => setActiveTab('plans')}
                className={`px-4 py-2 rounded ${activeTab === 'plans' ? 'bg-purple-600 text-white' : 'bg-gray-700 text-gray-300'}`}
              >
                Plans
              </button>
              <button
                onClick={() => setActiveTab('adminaudit')}
                className={`px-4 py-2 rounded ${activeTab === 'adminaudit' ? 'bg-purple-600 text-white' : 'bg-gray-700 text-gray-300'}`}
              >
                Admin Audit
              </button>
            </>
          )}
        </nav>
        <section className="admin-content" aria-label="Administration content">
        {/* Section Title */}
        <div className="admin-section-heading">
        <div><p className="admin-eyebrow">Workspace administration</p>
        <h2 className="text-xl font-bold text-white mb-3">
          {activeTab === 'imports' ? 'Historical Pull Import' : activeTab === 'wells' ? 'Well Configuration' :
           activeTab === 'routes' ? 'Route Groups' :
           activeTab === 'gpsroutes' ? 'GPS Route Recording' :
           activeTab === 'drivers' ? 'Employee Management' :
           activeTab === 'equipment' ? 'Equipment Documents' :
           activeTab === 'plans' ? 'Plan Catalog' :
           activeTab === 'adminaudit' ? 'Platform Admin Audit' :
           'Company Management'}
        </h2>
        <p className="admin-section-description">{activeTab === 'wells' ? 'Set up well identities, tank measurements and operating details in one place.' : activeTab === 'routes' ? 'Organize wells into routes and keep each group easy to manage.' : 'Manage the people, records and tools behind your operation.'}</p></div>
        {(activeTab === 'wells' || activeTab === 'routes') && canManageGlobalWellConfig && <span className="admin-access-badge">{(activeTab === 'wells' ? canManageWells : canManageRoutes) ? 'Editing enabled' : 'View only'}</span>}
        </div>
        {(activeTab === 'wells' || activeTab === 'routes') && canManageGlobalWellConfig && (
          <div className="admin-directory-summary" aria-label="Catalog overview">
            <div><span>Wells</span><strong>{Object.keys(configs).length}</strong></div>
            <div><span>Routes</span><strong>{routes.filter(route => route !== 'Unrouted').length}</strong></div>
            <div><span>Awaiting a route</span><strong>{Object.values(configs).filter(config => !config.route || config.route === 'Unrouted').length}</strong></div>
          </div>
        )}

        {/* Gated well-config fallback (tenant containment) — normally
            unreachable thanks to the redirect effect; covers direct ?tab=
            deep links in the same render before the effect fires. */}
        {!canManageGlobalWellConfig && (activeTab === 'imports' || activeTab === 'wells' || activeTab === 'routes' || activeTab === 'gpsroutes') && (
          <div className="bg-gray-800 border border-gray-700 rounded-lg py-16 px-6 text-center">
            <div className="text-white text-lg font-semibold mb-2">Well configuration is not available for this company yet</div>
            <p className="text-gray-400 text-sm max-w-md mx-auto">Contact WellBuilt to set up tenant-specific routes.</p>
          </div>
        )}

        {/* Routes Tab */}
        {activeTab === 'routes' && canManageGlobalWellConfig && (
          <div className="admin-record-workspace grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Route List */}
            <div className="admin-directory bg-gray-800 rounded-lg p-4">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-white">Routes</h2>
                <select aria-label="Route type" value={routeType} onChange={e=>setRouteType(e.target.value as typeof routeType)} className="bg-gray-700 text-white rounded px-2 py-1">
                  <option value="produced-water">Produced Water</option><option value="freshwater">Freshwater</option>
                </select>
                <input
                  type="text"
                  value={routeSearch}
                  onChange={(e) => setRouteSearch(e.target.value)}
                  placeholder="Search routes…" aria-label="Search routes"
                  className="w-1/3 px-3 py-1 bg-gray-700 text-white rounded text-sm"
                />
              </div>
              <div className="admin-record-list space-y-2">
                {!routes.some(route => typeForRoute(route) === routeType && route.toLowerCase().includes(routeSearch.toLowerCase())) && <p className="admin-empty-state">No routes match this search.</p>}
                {routes
                  .filter(route => typeForRoute(route) === routeType && route.toLowerCase().includes(routeSearch.toLowerCase()))
                  .map(route => (
                  <button type="button" aria-pressed={selectedRoute === route}
                    key={route}
                    onClick={() => { setSelectedRoute(route); setNewWellRoute(route); }}
                    className={`admin-record p-3 rounded cursor-pointer ${selectedRoute === route ? 'bg-blue-600' : 'bg-gray-700 hover:bg-gray-600'}`}
                  >
                    <div className="text-white font-medium">{route}</div>
                    <div className="text-gray-400 text-sm">{(routeWells[route] || []).length} wells</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Route Actions */}
            <div className="space-y-4">
              {/* Add Route */}
              <details className="admin-create-panel bg-gray-800 rounded-lg p-4" open={!selectedRoute}>
                <summary className="text-white font-medium cursor-pointer mb-3">Add New Route</summary>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newRouteName}
                    onChange={(e) => filterForbiddenChars(e.target.value, setNewRouteName)}
                    placeholder="Route name"
                    className="flex-1 px-3 py-2 bg-gray-700 text-white rounded"
                  />
                  <button
                    onClick={handleAddRoute}
                    className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded"
                  >
                    Add
                  </button>
                </div>
              </details>

              {/* Selected Route Info */}
              {selectedRoute && (
                <div className="bg-gray-800 rounded-lg p-4">
                  <div className="admin-editor-heading"><div><p className="admin-eyebrow">Selected route</p><h3 className="text-white font-medium mb-3">{selectedRoute}</h3></div><span className="admin-record-tag">{(routeWells[selectedRoute] || []).length} wells</span></div>

                  {/* Route Name (editable for non-Unassigned) */}
                  {selectedRoute !== 'Unrouted' ? (
                    <div className="mb-3">
                      <label className="text-gray-400 text-sm">Route Name</label>
                      <input
                        type="text"
                        value={editRouteName}
                        onChange={(e) => filterForbiddenChars(e.target.value, setEditRouteName)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                        disabled={isRenamingRoute}
                      />
                      {editRouteName !== selectedRoute && (
                        <p className="text-yellow-400 text-xs mt-1">
                          Will update {(routeWells[selectedRoute] || []).length} wells
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="mb-3">
                      <div className="text-gray-400 text-sm">Route Name</div>
                      <div className="text-white">Unrouted (cannot rename)</div>
                    </div>
                  )}

                  <div className="mb-3">
                    <div className="text-gray-400 text-sm mb-2">Wells in this route:</div>
                    <div className="text-white text-sm">
                      <div className="admin-route-members">{(routeWells[selectedRoute] || []).map(well => <span className="admin-record-tag" key={well}>{well}</span>)}{!(routeWells[selectedRoute] || []).length && <span className="admin-field-help">No wells assigned. Choose this route when adding or editing a well.</span>}</div>
                    </div>
                  </div>

                  {selectedRoute !== 'Unrouted' && canManageRoutes && (
                    <div className="flex gap-2">
                      <button
                        onClick={handleRenameRoute}
                        disabled={isRenamingRoute || isDeletingRoute || editRouteName === selectedRoute}
                        className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded disabled:opacity-50"
                      >
                        {isRenamingRoute ? 'Renaming...' : 'Save'}
                      </button>

                    </div>
                  )}
                  {selectedRoute !== 'Unrouted' && canManageRoutes && <details className="admin-danger-zone"><summary>Remove route</summary>
                    <p>Review the wells in this route before choosing how to remove it.</p>
                    <button type="button" onClick={handleDeleteRoute} disabled={isRenamingRoute || isDeletingRoute} className="px-4 py-2 text-red-300 border border-red-900 rounded disabled:opacity-50">Review route removal</button>
                  </details>}
                  {selectedRoute !== 'Unrouted' && !canManageRoutes && (
                    <p className="text-gray-500 text-xs">You do not have permission to manage routes.</p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Wells Tab */}
        {activeTab === 'wells' && canManageGlobalWellConfig && (
          <div className="admin-record-workspace grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Well List */}
            <div className="admin-directory bg-gray-800 rounded-lg p-4 flex flex-col">
              <div className="flex items-center justify-between mb-4 flex-shrink-0">
                <h2 className="text-lg font-semibold text-white">Wells</h2>
                <input
                  type="text"
                  value={wellSearch}
                  onChange={(e) => setWellSearch(e.target.value)}
                  placeholder="Search wells…" aria-label="Search wells"
                  className="w-1/3 px-3 py-1 bg-gray-700 text-white rounded text-sm"
                />
              </div>
              <div className="admin-record-list space-y-2">
                {!Object.keys(configs).some(well => well.toLowerCase().includes(wellSearch.toLowerCase())) && <p className="admin-empty-state">No wells match this search.</p>}
                {Object.keys(configs)
                  .filter(wellName => wellName.toLowerCase().includes(wellSearch.toLowerCase()))
                  .sort()
                  .map(wellName => (
                  <button type="button" aria-pressed={selectedWell === wellName}
                    key={wellName}
                    onClick={() => setSelectedWell(wellName)}
                    className={`admin-record p-3 rounded cursor-pointer ${selectedWell === wellName ? 'bg-blue-600' : 'bg-gray-700 hover:bg-gray-600'}`}
                  >
                    <div className="text-white font-medium">
                      {wellName}
                      {configs[wellName].routeRecording && (
                        <span className="ml-2 text-xs text-orange-400 font-bold">REC</span>
                      )}
                    </div>
                    <div className="text-gray-400 text-sm">Route: {configs[wellName].route || 'Unrouted'}</div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-400 mt-0.5">
                      <span>Tanks: {configs[wellName].tanks || configs[wellName].numTanks || 1}</span>
                      <span>Bottom: {feetToDisplay(configs[wellName].bottomLevel ?? 3)}</span>
                      <span>Pull: {configs[wellName].pullBbls || 140} BBL</span>
                      <span>{configs[wellName].bblPerFoot ? `${Number(configs[wellName].bblPerFoot).toLocaleString(undefined, { maximumFractionDigits: 1 })} BBL/ft` : `${(configs[wellName].tanks || configs[wellName].numTanks || 1) * 20} BBL/ft`}</span>
                      {configs[wellName].avgFlowRate && (
                        <span>AFR: {configs[wellName].avgFlowRate}</span>
                      )}
                    </div>
                    {configs[wellName].ndicApiNo && (
                      <div className="text-teal-400 text-xs">API: {configs[wellName].ndicApiNo}</div>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Well Actions — flows with the page scroller so Fold can reach Add Well */}
            <div className="space-y-4">
              {/* Add Well */}
              <details className="admin-create-panel bg-gray-800 rounded-lg p-4" open={!selectedWell}>
                <summary className="text-white font-medium cursor-pointer mb-3">Add New Well</summary>
                <div className="admin-well-form space-y-3">
                  <fieldset className="admin-form-section"><legend>01 · Identity &amp; route</legend>
                  <p className="admin-field-help">Link the official well, then choose the name drivers will see.</p>
                  {/* State + Database search row — finds the legal NDIC/MBOGC record */}
                  <div id="add-well-ndic" ref={addWellNdicRef} className="flex gap-2 scroll-mt-24">
                    <select
                      value={newWellSearchState}
                      onChange={(e) => setNewWellSearchState(e.target.value as 'all' | 'ND' | 'MT')}
                      className="px-2 py-2 bg-gray-700 text-white rounded text-sm"
                      title="Limit search to one state — typing a generic name like 'Sparrow' otherwise matches across states"
                    >
                      <option value="all">All states</option>
                      <option value="ND">North Dakota</option>
                      <option value="MT">Montana</option>
                    </select>
                    <input
                      type="text"
                      value={newWellSearchTerm}
                      onChange={(e) => setNewWellSearchTerm(e.target.value)}
                      placeholder="Search well database (e.g. Sparrow 1-10H)"
                      className="flex-1 px-3 py-2 bg-gray-700 text-white rounded"
                    />
                    <button
                      onClick={() => openNdicPicker('add')}
                      className="px-3 py-2 bg-teal-700 hover:bg-teal-600 text-white text-sm rounded whitespace-nowrap"
                      title="Open the operator + well picker to find a legal record manually"
                    >
                      Link Well
                    </button>
                  </div>
                  {/* Auto-link / linked status */}
                  {ndicSelectedWell ? (
                    <div className="bg-gray-900 rounded p-2 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-teal-400">{autoLinkStatus === 'matched' ? 'Auto-Linked' : 'Well Linked'}</span>
                        <button
                          onClick={() => { clearNdicLink('add'); setAutoLinkStatus('idle'); }}
                          className="text-red-400 hover:text-red-300 text-xs"
                        >
                          Unlink
                        </button>
                      </div>
                      <div className="text-gray-300 mt-1">{ndicSelectedWell.well_name}</div>
                      <div className="text-gray-500">API: {ndicSelectedWell.api_no} {ndicSelectedWell.state && `(${ndicSelectedWell.state})`}</div>
                    </div>
                  ) : autoLinkStatus === 'no_match' && newWellSearchTerm.trim().length >= 2 ? (
                    <div className="bg-red-900/30 border border-red-700/50 rounded p-2 text-xs text-red-300">
                      No auto-match found{newWellSearchState !== 'all' ? ` in ${newWellSearchState === 'ND' ? 'North Dakota' : 'Montana'}` : ''} — use <strong>Link Well</strong> to search manually
                    </div>
                  ) : autoLinkStatus === 'loading' ? (
                    <div className="text-gray-500 text-xs">Searching...</div>
                  ) : null}
                  {/* Driver-facing well name — what shows in the apps */}
                  <div>
                    <label className="text-gray-400 text-xs">Well Name (what drivers see in the app)</label>
                    <input
                      type="text"
                      value={newWellName}
                      onChange={(e) => filterForbiddenChars(e.target.value, setNewWellName)}
                      placeholder="e.g. Sparrow SOG"
                      className="w-full px-3 py-2 bg-gray-700 text-white rounded mt-1"
                    />
                    <p className="text-amber-400 text-xs mt-1">
                      This name becomes the permanent well identifier. Check it before creating the well.
                    </p>
                  </div>
                  <select
                    value={newWellRoute}
                    onChange={(e) => setNewWellRoute(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                  >
                    <option value="">Select Route</option>
                    {routes.filter(r=>typeForRoute(r) === routeType).map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                    {typeForRoute(newWellRoute) === 'freshwater' && <div className="space-y-2 mt-2">
                      <label className="block text-gray-400 text-sm">Supplies existing wells (comma separated)</label>
                      <input className="bg-gray-700 text-white p-2 rounded w-full" value={newMembers} onChange={e=>setNewMembers(e.target.value)} />
                      <label className="block text-gray-400 text-sm">Tank equalization</label>
                      <select className="bg-gray-700 text-white p-2 rounded" value={newEqualization} onChange={e=>setNewEqualization(e.target.value as typeof newEqualization)}>
                        <option value="single-tank">Single tank</option><option value="unverified">Unverified</option><option value="verified-equalized">Verified equalized</option>
                      </select>
                    </div>}
                  </fieldset>
                  <fieldset className="admin-form-section"><legend>02 · Tanks &amp; loading</legend>
                  <div className="admin-measurement-grid grid grid-cols-3 gap-2">
                    {<div>
                      <label className="text-gray-400 text-sm">Bottom / minimum (ft)</label>
                      <input
                        type="text"
                        value={newWellBottom}
                        onChange={(e) => setNewWellBottom(e.target.value)}
                        placeholder="3, 1 4, 1'4&quot;"
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      />
                      <div className="text-xs text-gray-500 mt-0.5">= {feetToDisplay(parseLevelToFeet(newWellBottom))}</div>
                    </div>}
                    <div>
                      <label className="text-gray-400 text-sm">Tanks</label>
                      <input
                        type="number"
                        value={newWellTanks}
                        onChange={(e) => setNewWellTanks(e.target.value)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      />
                    </div>
                    {typeForRoute(newWellRoute) !== 'freshwater' && <div>
                      <label className="text-gray-400 text-sm">Pull BBLs</label>
                      <input
                        type="number"
                        value={newWellPullBbls}
                        onChange={(e) => setNewWellPullBbls(e.target.value)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      />
                    </div>}
                  </div>
                  {/* Tank dimensions */}
                  <div className="grid grid-cols-2 gap-3 mt-2">
                    <div>
                      <label className="text-gray-400 text-sm">Tank Capacity (BBL)</label>
                      <input
                        type="number"
                        value={newWellTankCapacity}
                        onChange={(e) => setNewWellTankCapacity(e.target.value)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      />
                    </div>
                    <div>
                      <label className="text-gray-400 text-sm">Tank Height (ft)</label>
                      <input
                        type="number"
                        value={newWellTankHeight}
                        onChange={(e) => setNewWellTankHeight(e.target.value)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      />
                    </div>
                  </div>
                  <div className="text-xs text-gray-500 mt-1">
                    BBL/ft: {(((parseInt(newWellTankCapacity) || 400) / (parseInt(newWellTankHeight) || 20)) * (parseInt(newWellTanks) || 1)).toFixed(1)} per foot ({parseInt(newWellTanks) || 1} tank{(parseInt(newWellTanks) || 1) > 1 ? 's' : ''})
                  </div>
                  {/* Tank calculator — measure diameter when no nameplate */}
                  <button
                    type="button"
                    onClick={() => setShowTankCalc(!showTankCalc)}
                    className="text-xs text-amber-500 hover:text-amber-400 mt-1"
                  >
                    {showTankCalc ? '▾ Hide calculator' : '▸ No nameplate? Calculate from diameter'}
                  </button>
                  {showTankCalc && (
                    <div className="bg-gray-800 rounded p-3 mt-1 border border-gray-700">
                      <div className="flex gap-3 items-end">
                        <div className="flex-1">
                          <label className="text-gray-400 text-xs">Diameter (ft, e.g. 13.5)</label>
                          <input
                            type="number"
                            step="0.1"
                            value={calcDiameter}
                            onChange={(e) => {
                              setCalcDiameter(e.target.value);
                              const d = parseFloat(e.target.value);
                              const h = parseInt(newWellTankHeight) || 20;
                              if (d > 0 && h > 0) {
                                const r = d / 2;
                                const cubicFt = Math.PI * r * r * h;
                                const bbl = Math.round(cubicFt / 5.6146);
                                setNewWellTankCapacity(String(bbl));
                              }
                            }}
                            placeholder="e.g. 13.5"
                            className="w-full px-3 py-2 bg-gray-700 text-white rounded text-sm"
                          />
                        </div>
                        <div className="text-gray-400 text-xs pb-2">×</div>
                        <div className="flex-1">
                          <label className="text-gray-400 text-xs">Height (ft)</label>
                          <input
                            type="number"
                            value={newWellTankHeight}
                            onChange={(e) => {
                              setNewWellTankHeight(e.target.value);
                              const d = parseFloat(calcDiameter);
                              const h = parseInt(e.target.value) || 20;
                              if (d > 0 && h > 0) {
                                const r = d / 2;
                                const cubicFt = Math.PI * r * r * h;
                                const bbl = Math.round(cubicFt / 5.6146);
                                setNewWellTankCapacity(String(bbl));
                              }
                            }}
                            className="w-full px-3 py-2 bg-gray-700 text-white rounded text-sm"
                          />
                        </div>
                        <div className="text-amber-400 text-sm font-bold pb-2">
                          = {calcDiameter && parseFloat(calcDiameter) > 0
                            ? `${Math.round(Math.PI * Math.pow(parseFloat(calcDiameter) / 2, 2) * (parseInt(newWellTankHeight) || 20) / 5.6146)} BBL`
                            : '—'}
                        </div>
                      </div>
                    </div>
                  )}
                  </fieldset>
                  <fieldset className="admin-form-section"><legend>03 · Water &amp; safety</legend>
                  {/* Water properties */}
                  <div className="grid grid-cols-2 gap-3 mt-3">
                    <div>
                      <label className="text-gray-400 text-sm">Water Weight (lbs/gal)</label>
                      <input
                        type="number"
                        step="0.1"
                        value={newWellWaterWeight}
                        onChange={(e) => setNewWellWaterWeight(e.target.value)}
                        placeholder="e.g. 8.34"
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      />
                    </div>
                    <div>
                      <label className="text-gray-400 text-sm">H₂S Status</label>
                      <select
                        value={newWellH2s}
                        onChange={(e) => setNewWellH2s(e.target.value as any)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                      >
                        <option value="unknown">Unknown</option>
                        <option value="none">None</option>
                        <option value="low">Low</option>
                        <option value="high">High</option>
                      </select>
                    </div>
                  </div>
                  <div className="text-xs text-gray-600 mt-1">
                    Fresh water ≈ 8.34 lbs/gal · Produced water ≈ 8.5–10+ lbs/gal
                  </div>
                  </fieldset>
                  {(() => {
                    const isDuplicate = newWellName.trim().length > 0 && Object.keys(configs).some(k => k.toLowerCase() === newWellName.trim().toLowerCase());
                    const canSubmit = !!ndicSelectedWell && !isDuplicate && !isAddingWell && canManageWells;
                    const label = !canManageWells
                      ? 'No Permission'
                      : isAddingWell
                        ? 'Adding Well…'
                        : isDuplicate
                          ? 'Well Already Exists'
                          : ndicSelectedWell
                            ? 'Add Well'
                            : 'Link Well First';
                    return (
                      <div
                        id="add-well-action"
                        ref={addWellActionRef}
                        className="sticky bottom-0 z-10 -mx-4 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-gray-800 border-t border-gray-700 mt-2"
                      >
                        <button
                          type="button"
                          onClick={handleAddWell}
                          disabled={isAddingWell || !canManageWells}
                          data-add-well-click="decideAddWellClick"
                          data-add-well-adapter="staffCreateWellConfig"
                          data-add-well-callable="staffWriteWellConfig"
                          className={`w-full px-4 py-3 text-white rounded min-h-12 ${isDuplicate ? 'bg-red-800 hover:bg-red-700' : canSubmit ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-600 hover:bg-gray-500'}`}
                        >
                          {label}
                        </button>
                        {!canManageWells && (
                          <div className="mt-2 text-sm text-red-400">
                            You do not have permission to manage wells.
                          </div>
                        )}
                        {addWellStatus.kind === 'submitting' && (
                          <div className="mt-2 text-sm text-blue-300">
                            Creating “{addWellStatus.wellName}”…
                          </div>
                        )}
                        {addWellStatus.kind === 'success' && (
                          <div className="mt-2 text-sm text-green-400">
                            {addWellStatus.idempotent
                              ? `Already on file: ${addWellStatus.wellName} (API ${addWellStatus.apiNo})`
                              : `Added ${addWellStatus.wellName} (API ${addWellStatus.apiNo})`}
                          </div>
                        )}
                        {addWellStatus.kind === 'error' && (
                          <div className="mt-2 text-sm text-red-400">
                            {addWellStatus.message}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </details>

              {/* Edit Well */}
              {selectedWell && (
                <div className="bg-gray-800 rounded-lg p-4">
                  <div className="admin-editor-heading"><div><p className="admin-eyebrow">Selected well</p><h3 className="text-white font-medium mb-3">{selectedWell}</h3></div><span className="admin-record-tag">{configs[selectedWell]?.route || 'Unrouted'}</span></div>
                  <div className="admin-well-form space-y-3">
                    <fieldset className="admin-form-section"><legend>01 · Identity &amp; route</legend>
                    <div>
                      <label className="text-gray-400 text-sm">Well Name</label>
                      <input
                        type="text"
                        value={editWellName}
                        readOnly
                        className="w-full px-3 py-2 bg-gray-900 text-gray-400 rounded cursor-not-allowed"
                        title="Well name is permanent. To use a different name, delete and recreate the well."
                      />
                      <p className="text-gray-500 text-xs mt-1">
                        Well name is permanent. To use a different name, delete and recreate the well.
                      </p>
                    </div>
                    {/* NDIC Linkage */}
                    <div className="bg-gray-900 rounded p-2">
                      <div className="flex justify-between items-center mb-1">
                        <label className="text-gray-400 text-sm">Well Database Link</label>
                        <button
                          onClick={() => openNdicPicker('edit')}
                          className="px-2 py-1 bg-teal-700 hover:bg-teal-600 text-white text-xs rounded"
                          disabled={isRenaming}
                        >
                          {editNdicName ? 'Change' : 'Link Well'}
                        </button>
                      </div>
                      {editNdicName ? (
                        <div>
                          <div className="text-teal-400 text-xs">{editNdicName}</div>
                          <div className="text-gray-500 text-xs">API: {editNdicApiNo}</div>
                          <button
                            onClick={() => clearNdicLink('edit')}
                            className="text-red-400 hover:text-red-300 text-xs mt-1"
                          >
                            Unlink
                          </button>
                        </div>
                      ) : (
                        <div className="text-gray-600 text-xs">Not linked to well database</div>
                      )}
                    </div>
                    {/* GPS Routes info (read-only) */}
                    {(wellRouteInfo || wellPadGroup) && (
                      <div className="bg-gray-900 rounded p-2 space-y-1.5">
                        {wellRouteInfo && (
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs bg-green-800 text-green-300 px-2 py-0.5 rounded-full">
                                {wellRouteInfo.count} GPS Route{wellRouteInfo.count !== 1 ? 's' : ''}
                              </span>
                            </div>
                            <div className="text-gray-500 text-xs mt-1">
                              {wellRouteInfo.labels.join(', ')}
                            </div>
                          </div>
                        )}
                        {wellPadGroup && wellPadGroup.length > 1 && (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs bg-orange-900/50 text-orange-300 border border-orange-800 px-1.5 py-0.5 rounded">
                              Pad: {wellPadGroup.length} wells
                            </span>
                            <span className="text-gray-500 text-xs">{wellPadGroup.join(', ')}</span>
                          </div>
                        )}
                        {!wellRouteInfo && wellPadGroup && (
                          <div className="text-gray-600 text-xs">No approved routes yet</div>
                        )}
                      </div>
                    )}
                    <div>
                      <label className="text-gray-400 text-sm">Route</label>
                      <select
                        value={editWellRoute}
                        onChange={(e) => setEditWellRoute(e.target.value)}
                        className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                        disabled={isRenaming}
                      >
                        {routes.map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                      {configs[selectedWell]?.routeType === 'freshwater' && <div className="space-y-2 mt-2">
                        <label className="block text-gray-400 text-sm">Supplies existing wells (comma separated)</label>
                        <input className="bg-gray-700 text-white p-2 rounded w-full" value={editMembers} onChange={e=>setEditMembers(e.target.value)} />
                        <label className="block text-gray-400 text-sm">Tank equalization</label>
                        <select className="bg-gray-700 text-white p-2 rounded" value={editEqualization} onChange={e=>setEditEqualization(e.target.value as typeof editEqualization)}>
                          <option value="single-tank">Single tank</option><option value="unverified">Unverified</option><option value="verified-equalized">Verified equalized</option>
                        </select>
                      </div>}
                    </div>
                    </fieldset>
                    <fieldset className="admin-form-section"><legend>02 · Tanks &amp; loading</legend>
                    <div className="admin-measurement-grid grid grid-cols-3 gap-2">
                      {<div>
                        <label className="text-gray-400 text-sm">Bottom / minimum (ft)</label>
                        <input
                          type="text"
                          value={editWellBottom}
                          onChange={(e) => setEditWellBottom(e.target.value)}
                          placeholder="3, 1 4, 1'4&quot;"
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        />
                        <div className="text-xs text-gray-500 mt-0.5">= {feetToDisplay(parseLevelToFeet(editWellBottom))}</div>
                      </div>}
                      <div>
                        <label className="text-gray-400 text-sm">Tanks</label>
                        <input
                          type="number"
                          value={editWellTanks}
                          onChange={(e) => setEditWellTanks(e.target.value)}
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        />
                      </div>
                      {configs[selectedWell]?.routeType !== 'freshwater' && <div>
                        <label className="text-gray-400 text-sm">Pull BBLs</label>
                        <input
                          type="number"
                          value={editWellPullBbls}
                          onChange={(e) => setEditWellPullBbls(e.target.value)}
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        />
                      </div>}
                    </div>
                    {/* Tank dimensions */}
                    <div className="grid grid-cols-2 gap-3 mt-2">
                      <div>
                        <label className="text-gray-400 text-sm">Tank Capacity (BBL)</label>
                        <input
                          type="number"
                          value={editWellTankCapacity}
                          onChange={(e) => setEditWellTankCapacity(e.target.value)}
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        />
                      </div>
                      <div>
                        <label className="text-gray-400 text-sm">Tank Height (ft)</label>
                        <input
                          type="number"
                          value={editWellTankHeight}
                          onChange={(e) => setEditWellTankHeight(e.target.value)}
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        />
                      </div>
                    </div>
                    <div className="text-xs text-gray-500 mt-1">
                      BBL/ft: {(((parseInt(editWellTankCapacity) || 400) / (parseInt(editWellTankHeight) || 20)) * (parseInt(editWellTanks) || 1)).toFixed(1)} per foot
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowEditTankCalc(!showEditTankCalc)}
                      className="text-xs text-amber-500 hover:text-amber-400 mt-1"
                    >
                      {showEditTankCalc ? '▾ Hide calculator' : '▸ No nameplate? Calculate from diameter'}
                    </button>
                    {showEditTankCalc && (
                      <div className="bg-gray-800 rounded p-3 mt-1 border border-gray-700">
                        <div className="flex gap-3 items-end">
                          <div className="flex-1">
                            <label className="text-gray-400 text-xs">Diameter (ft, e.g. 13.5)</label>
                            <input
                              type="number"
                              step="0.1"
                              value={editCalcDiameter}
                              onChange={(e) => {
                                setEditCalcDiameter(e.target.value);
                                const d = parseFloat(e.target.value);
                                const h = parseInt(editWellTankHeight) || 20;
                                if (d > 0 && h > 0) {
                                  const r = d / 2;
                                  const cubicFt = Math.PI * r * r * h;
                                  const bbl = Math.round(cubicFt / 5.6146);
                                  setEditWellTankCapacity(String(bbl));
                                }
                              }}
                              placeholder="e.g. 13.5"
                              className="w-full px-3 py-2 bg-gray-700 text-white rounded text-sm"
                              disabled={isRenaming}
                            />
                          </div>
                          <div className="text-gray-400 text-xs pb-2">×</div>
                          <div className="flex-1">
                            <label className="text-gray-400 text-xs">Height (ft)</label>
                            <input
                              type="number"
                              value={editWellTankHeight}
                              onChange={(e) => {
                                setEditWellTankHeight(e.target.value);
                                const d = parseFloat(editCalcDiameter);
                                const h = parseInt(e.target.value) || 20;
                                if (d > 0 && h > 0) {
                                  const r = d / 2;
                                  const cubicFt = Math.PI * r * r * h;
                                  const bbl = Math.round(cubicFt / 5.6146);
                                  setEditWellTankCapacity(String(bbl));
                                }
                              }}
                              className="w-full px-3 py-2 bg-gray-700 text-white rounded text-sm"
                              disabled={isRenaming}
                            />
                          </div>
                          <div className="text-amber-400 text-sm font-bold pb-2">
                            = {editCalcDiameter && parseFloat(editCalcDiameter) > 0
                              ? `${Math.round(Math.PI * Math.pow(parseFloat(editCalcDiameter) / 2, 2) * (parseInt(editWellTankHeight) || 20) / 5.6146)} BBL`
                              : '—'}
                          </div>
                        </div>
                      </div>
                    )}
                    </fieldset>
                    <fieldset className="admin-form-section"><legend>03 · Water &amp; safety</legend>
                    {/* Water properties */}
                    <div className="grid grid-cols-2 gap-3 mt-3">
                      <div>
                        <label className="text-gray-400 text-sm">Water Weight (lbs/gal)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={editWellWaterWeight}
                          onChange={(e) => setEditWellWaterWeight(e.target.value)}
                          placeholder="e.g. 8.34"
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        />
                      </div>
                      <div>
                        <label className="text-gray-400 text-sm">H₂S Status</label>
                        <select
                          value={editWellH2s}
                          onChange={(e) => setEditWellH2s(e.target.value as any)}
                          className="w-full px-3 py-2 bg-gray-700 text-white rounded"
                          disabled={isRenaming}
                        >
                          <option value="unknown">Unknown</option>
                          <option value="none">None</option>
                          <option value="low">Low</option>
                          <option value="high">High</option>
                        </select>
                      </div>
                    </div>
                    <div className="text-xs text-gray-600 mt-1">
                      Fresh water ≈ 8.34 lbs/gal · Produced water ≈ 8.5–10+ lbs/gal
                    </div>
                    </fieldset>
                    {canManageWells ? (
                      <div className="admin-save-bar flex gap-2 mt-2">
                        <button
                          type="button"
                          onClick={handleUpdateWell}
                          disabled={isRenaming || isUpdatingWell || isDeletingWell}
                          data-edit-well-save="staffUpdateWellConfig"
                          data-edit-well-callable="staffWriteWellConfig"
                          className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded disabled:opacity-50"
                        >
                          {isRenaming ? 'Renaming...' : isUpdatingWell ? 'Saving…' : 'Save Changes'}
                        </button>

                      </div>
                    ) : (
                      <p className="text-gray-500 text-xs mt-2">You do not have permission to manage wells.</p>
                    )}
                    {editWellSaveStatus.kind === 'submitting' && (
                      <div className="mt-2 text-sm text-blue-300">Saving “{editWellSaveStatus.wellName}”…</div>
                    )}
                    {editWellSaveStatus.kind === 'success' && (
                      <div className="mt-2 text-sm text-green-400">
                        {editWellSaveStatus.idempotent
                          ? `Already exact: ${editWellSaveStatus.wellName}`
                          : `Saved ${editWellSaveStatus.wellName}`}
                      </div>
                    )}
                    {editWellSaveStatus.kind === 'error' && (
                      <div className="mt-2 text-sm text-red-400">{editWellSaveStatus.message}</div>
                    )}
                    {canManageWells && <details className="admin-danger-zone"><summary>Remove well</summary>
                      <p>Choose whether to remove this well from its route or delete it. You will review the options before anything changes.</p>
                      <button type="button" onClick={handleDeleteWell} disabled={isRenaming || isUpdatingWell || isDeletingWell} className="px-4 py-2 text-red-300 border border-red-900 rounded disabled:opacity-50">Review removal options</button>
                    </details>}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Delete Route Modal */}
        {showDeleteRouteModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-gray-800 rounded-lg p-6 max-w-md w-full mx-4">
              <h3 className="text-xl font-semibold text-white mb-4">Delete Route: {selectedRoute}</h3>
              <p className="text-gray-300 mb-2">
                This route has {(routeWells[selectedRoute] || []).length} wells. What would you like to do with them?
              </p>
              <div className="text-gray-400 text-sm mb-4">
                Wells: {(routeWells[selectedRoute] || []).join(', ') || 'None'}
              </div>

              <div className="space-y-3">
                <button
                  onClick={() => executeDeleteRouteWithAction('unassign')}
                  disabled={isDeletingRoute}
                  className="w-full px-4 py-3 bg-yellow-600 hover:bg-yellow-700 text-white rounded text-left disabled:opacity-50"
                >
                  <div className="font-medium">{isDeletingRoute ? 'Working…' : 'Move to Unrouted'}</div>
                  <div className="text-sm text-yellow-200">Keep wells and history, just remove from this route</div>
                </button>

                <button
                  onClick={() => executeDeleteRouteWithAction('delete')}
                  disabled={isDeletingRoute}
                  className="w-full px-4 py-3 bg-red-600 hover:bg-red-700 text-white rounded text-left disabled:opacity-50"
                >
                  <div className="font-medium">{isDeletingRoute ? 'Working…' : 'Permanently Delete Everything'}</div>
                  <div className="text-sm text-red-200">Delete wells, all pull history, and performance data forever</div>
                </button>

                <button
                  onClick={() => {
                    setShowDeleteRouteModal(false);
                    setDeleteRouteAction(null);
                  }}
                  disabled={isDeletingRoute}
                  className="w-full px-4 py-2 bg-gray-600 hover:bg-gray-500 text-white rounded disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Well Modal */}
        {showDeleteWellModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-gray-800 rounded-lg p-6 max-w-md w-full mx-4">
              <h3 className="text-xl font-semibold text-white mb-4">Delete Well: {selectedWell}</h3>
              <p className="text-gray-300 mb-4">
                What would you like to do with this well?
              </p>

              <div className="space-y-3">
                <button
                  onClick={() => executeDeleteWellWithAction('unassign')}
                  disabled={isDeletingWell}
                  className="w-full px-4 py-3 bg-yellow-600 hover:bg-yellow-700 text-white rounded text-left disabled:opacity-50"
                >
                  <div className="font-medium">{isDeletingWell ? 'Working…' : 'Move to Unrouted'}</div>
                  <div className="text-sm text-yellow-200">Keep well and all history, just remove from current route</div>
                </button>

                <button
                  onClick={() => executeDeleteWellWithAction('delete')}
                  disabled={isDeletingWell}
                  className="w-full px-4 py-3 bg-red-600 hover:bg-red-700 text-white rounded text-left disabled:opacity-50"
                >
                  <div className="font-medium">{isDeletingWell ? 'Working…' : 'Permanently Delete Everything'}</div>
                  <div className="text-sm text-red-200">Delete well config, all pull history, and performance data forever</div>
                </button>

                <button
                  onClick={() => setShowDeleteWellModal(false)}
                  disabled={isDeletingWell}
                  className="w-full px-4 py-2 bg-gray-600 hover:bg-gray-500 text-white rounded disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* NDIC Well Picker Modal */}
        {showNdicPicker && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-gray-800 rounded-lg p-6 max-w-lg w-full mx-4 max-h-[80vh] flex flex-col">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-semibold text-white">Link Well</h3>
                <button
                  onClick={() => setShowNdicPicker(false)}
                  className="text-gray-400 hover:text-white text-2xl leading-none"
                >
                  &times;
                </button>
              </div>
              <div className="bg-gray-700 rounded px-3 py-2 mb-3 text-sm">
                <span className="text-gray-400">Linking: </span>
                <span className="text-white font-medium">
                  {ndicPickerTarget === 'edit' ? (selectedWell || 'Unknown') : (newWellName.trim() || 'New Well')}
                </span>
              </div>

              {/* Step 1: Search operator */}
              <div className="mb-3">
                <label className="text-gray-400 text-sm">Operator (Company)</label>
                <input
                  type="text"
                  value={ndicOperatorSearch}
                  onChange={(e) => {
                    setNdicOperatorSearch(e.target.value);
                    setNdicSelectedWell(null);
                  }}
                  placeholder="Search operators (e.g., Slawson, Continental)"
                  className="w-full px-3 py-2 bg-gray-700 text-white rounded mt-1"
                  autoFocus
                />
                {ndicOperatorResults.length > 0 && (
                  <div className="bg-gray-900 rounded mt-1 max-h-48 overflow-y-auto">
                    {ndicOperatorResults.map(op => (
                      <div
                        key={op.name}
                        onClick={() => {
                          setNdicCheckedOperators(prev =>
                            prev.includes(op.name)
                              ? prev.filter(n => n !== op.name)
                              : [...prev, op.name]
                          );
                        }}
                        className={`px-3 py-2 hover:bg-gray-700 cursor-pointer text-white text-sm flex items-center gap-2 ${ndicCheckedOperators.includes(op.name) ? 'bg-gray-700' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={ndicCheckedOperators.includes(op.name)}
                          readOnly
                          className="accent-teal-500 pointer-events-none"
                        />
                        <span className="flex-1">
                          {op.name}
                          {op.state && (
                            <span className={`ml-2 text-xs px-1.5 py-0.5 rounded ${op.state === 'MT' ? 'bg-yellow-900 text-yellow-300' : 'bg-blue-900 text-blue-300'}`}>{op.state}</span>
                          )}
                          {op.well_count && (
                            <span className="text-gray-500 ml-2">({op.well_count} wells)</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {/* Checked operator pills */}
                {ndicCheckedOperators.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {ndicCheckedOperators.map(name => {
                      const matchingOps = ndicOperators.filter(o => o.name === name);
                      return (
                        <span
                          key={name}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-teal-900 text-teal-300 text-xs rounded"
                        >
                          {name}
                          {matchingOps.map(op => op.state && (
                            <span key={op.state} className={`text-xs px-1 rounded ${op.state === 'MT' ? 'bg-yellow-900 text-yellow-300' : 'bg-blue-900 text-blue-300'}`}>{op.state}</span>
                          ))}
                          <button
                            onClick={() => setNdicCheckedOperators(prev => prev.filter(n => n !== name))}
                            className="text-teal-500 hover:text-white ml-1"
                          >&times;</button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 2: Search well (after operator selected) */}
              {ndicCheckedOperators.length > 0 && (
                <div className="mb-3">
                  <label className="text-gray-400 text-sm">Well Name</label>
                  <input
                    type="text"
                    value={ndicWellSearch}
                    onChange={(e) => {
                      setNdicWellSearch(e.target.value);
                      setNdicSelectedWell(null);
                    }}
                    placeholder={ndicLoadingWells ? 'Loading wells...' : 'Search wells...'}
                    className="w-full px-3 py-2 bg-gray-700 text-white rounded mt-1"
                    disabled={ndicLoadingWells}
                  />
                </div>
              )}

              {/* Well results list */}
              {ndicCheckedOperators.length > 0 && ndicWellResults.length > 0 && (
                <div className="flex-1 overflow-y-auto bg-gray-900 rounded mb-3" style={{ maxHeight: '400px' }}>
                  {ndicWellResults.map(well => (
                    <div
                      key={well.api_no}
                      onClick={() => handleNdicWellSelect(well)}
                      className={`px-3 py-2 cursor-pointer border-b border-gray-800 ${
                        ndicSelectedWell?.api_no === well.api_no
                          ? 'bg-teal-900 border-teal-600'
                          : 'hover:bg-gray-700'
                      }`}
                    >
                      <div className="text-white text-sm">
                        {well.well_name}
                        {well.state && (
                          <span className={`ml-2 text-xs px-1.5 py-0.5 rounded ${well.state === 'MT' ? 'bg-yellow-900 text-yellow-300' : 'bg-blue-900 text-blue-300'}`}>{well.state}</span>
                        )}
                      </div>
                      <div className="text-gray-500 text-xs">
                        API: {well.api_no}
                        {well.county && ` | ${well.county} Co.`}
                        {well.field_name && ` | ${well.field_name}`}
                      </div>
                      {ndicSelectedWell?.api_no === well.api_no && (
                        <div className="text-teal-400 text-xs mt-1">
                          Display name: <strong>{extractDisplayName(well.well_name)}</strong>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {ndicCheckedOperators.length > 0 && !ndicLoadingWells && ndicOperatorWells.length > 0 && (
                <div className="text-gray-500 text-xs text-right mb-1">
                  {ndicWellSearch.length >= 2
                    ? `${ndicWellResults.length} of ${ndicOperatorWells.length} wells`
                    : `${ndicOperatorWells.length} wells`}
                </div>
              )}

              {ndicCheckedOperators.length > 0 && ndicWellResults.length === 0 && !ndicLoadingWells && (
                <div className="text-gray-500 text-sm text-center py-4">
                  {ndicWellSearch.length >= 2 ? 'No wells match your search' : 'Type to search wells or scroll the list'}
                </div>
              )}

              {ndicLoadingWells && (
                <div className="text-teal-400 text-sm text-center py-4">Loading wells...</div>
              )}

              {/* Selected well summary + confirm */}
              {ndicSelectedWell && (
                <div className="bg-teal-900 rounded p-3 mb-3">
                  <div className="text-teal-300 text-sm font-medium">Selected:</div>
                  <div className="text-white">{ndicSelectedWell.well_name}</div>
                  <div className="text-gray-300 text-sm">API: {ndicSelectedWell.api_no}</div>
                  <div className="text-gray-300 text-sm">
                    Display name: <strong>{extractDisplayName(ndicSelectedWell.well_name)}</strong>
                  </div>
                  {ndicSelectedWell.latitude && ndicSelectedWell.longitude && (
                    <div className="text-gray-400 text-xs mt-1">
                      GPS: {ndicSelectedWell.latitude}, {ndicSelectedWell.longitude}
                    </div>
                  )}
                </div>
              )}

              {/* Action buttons */}
              <div className="flex gap-2">
                <button
                  onClick={confirmNdicSelection}
                  disabled={!ndicSelectedWell}
                  className="flex-1 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  Confirm Link
                </button>
                <button
                  onClick={() => setShowNdicPicker(false)}
                  className="px-4 py-2 bg-gray-600 hover:bg-gray-500 text-white rounded"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* GPS Routes Tab */}
        {activeTab === 'imports' && canManageGlobalWellConfig && canManageWells && <HistoricalPullImportTab configs={configs} />}

        {activeTab === 'gpsroutes' && canManageGlobalWellConfig && (
          <GpsRoutesTab />
        )}

        {/* Drivers Tab */}
        {activeTab === 'drivers' && (
          <DriversTab
            scopeCompanyId={user?.companyId}
            isWbAdmin={isPlatformAdmin(user)}
          />
        )}

        {/* Companies Tab */}
        {activeTab === 'companies' && (
          <CompaniesTab
            scopeCompanyId={user?.companyId}
            isWbAdmin={isPlatformAdmin(user)}
          />
        )}

        {/* Equipment Tab */}
        {activeTab === 'equipment' && (
          <EquipmentTab
            scopeCompanyId={user?.companyId}
            isWbAdmin={isPlatformAdmin(user)}
          />
        )}

        {/* vc51.9A7 — protected contract surfaces (claim-gated display;
            callable-authorized server-side) */}
        {activeTab === 'plans' && (
          <VerifiedAdminGate session={adminSession} onRefresh={refreshAccess}>
            <PlansTab />
          </VerifiedAdminGate>
        )}
        {activeTab === 'adminaudit' && (
          <VerifiedAdminGate session={adminSession} onRefresh={refreshAccess}>
            <AdminAuditTab />
          </VerifiedAdminGate>
        )}
        </section>
        </div>
      </main>
    </div>
  );
}

