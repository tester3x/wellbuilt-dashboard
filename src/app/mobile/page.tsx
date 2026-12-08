'use client';
import { FreshWaterRate } from '@/components/FreshWaterRate';
import { waterRouteFamilies, familyRouteKey, type WaterFamily } from '@/lib/waterRouteFamilies';
import { freshWaterMinimumForecast } from '@/lib/freshWaterMinimumForecast';
import { useDashboardViewState } from '@/lib/useDashboardViewState';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { hasCapability, isPlatformAdmin } from '@/lib/auth';
import { canViewGovernedWellPool } from '@/lib/tenantScope';
import { WellPoolEmptyState } from '@/components/WellPoolEmptyState';
import { WellResponse } from '@/lib/wells';
import { useGovernedWellPool } from '@/lib/useGovernedWellPool';
import { useSharedNow } from '@/lib/useSharedNow';
import { projectWellLevel } from '@/lib/wellLevelProjection';
import { DEFAULT_SUMMARY_SORT, sortMobileSummaryWells, type SummarySort as RouteSort, type SummarySortField as SortField } from '@/lib/mobileSummarySort';

// One shared wall-clock instant for the whole page (useSharedNow drives it). Leaf
// rows read it via context so the live level projection advances off ONE ticker,
// never a timer per row.
const NowContext = createContext<number>(0);
import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';
import { AddPullModal, type ApprovedDriver } from '@/components/AddPullModal';
import { fetchTickets, type Ticket } from '@/lib/tickets';
import { assignRouteColors } from '@/lib/routeColor';
import { loadDisposals, type NdicWell } from '@/lib/firestoreWells';
import { TicketDetailModal } from '@/components/TicketDetailModal';
import { matchWellInPool } from '@/lib/wellPoolCore';

type ViewMode = 'cards' | 'table';
export default function MobilePage() {
  const { user, loading, userCompany, operatingCompanyId } = useAuth();
  // +Add Pull records a load — gate on the dispatch-write capability (same as
  // the dispatch board's Add Pull). UI containment only; the submit path is a
  // recorded BLOCKER pending a governed staff pull-ingest callable.
  const canAddPull = hasCapability(user, 'createDispatch', userCompany);
  const router = useRouter();
  // Governed well pool — the SAME authorized source Dispatch uses (adminGetWellPool
  // + mergeWellPool). Never the forbidden packets/outgoing RTDB subscription.
  const { wells, routes: entitledRoutes, dataLoading, statusUnavailable, readError } = useGovernedWellPool();
  // Always surface an Unrouted bucket (matches prior behavior) so unrouted wells show.
  const routes = useMemo(
    () => (entitledRoutes.includes('Unrouted') ? entitledRoutes : [...entitledRoutes, 'Unrouted']),
    [entitledRoutes],
  );
  // ONE shared clock instant for every row's live level projection.
  const asOfMs = useSharedNow();
  const [expandedRoutes, setExpandedRoutes] = useState<Set<string>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('wellbuilt-expanded-routes');
        if (saved) return new Set((JSON.parse(saved) as string[]).map(key=>key.startsWith('["') ? key : familyRouteKey('produced-water',key)));
      } catch {}
    }
    return new Set();
  });
  const [viewMode, setViewMode] = useDashboardViewState<ViewMode>('view', 'table', ['table', 'cards']);
  const [wellSearch, setWellSearch] = useDashboardViewState<string>('search', '');

  // Independent sort state per route
  const [routeSorts, setRouteSorts] = useState<Record<string, RouteSort>>({});

  // Per-route pull BBLs override (visual planning only — doesn't save to config)
  const [routePullBbls, setRoutePullBbls] = useState<Record<string, number>>({});
  const routeSizeStorageKey = user?.uid && userCompany?.id
    ? `wb.mobile.routePullBbls.${user.uid}.${userCompany.id}` : null;
  useEffect(() => {
    if (!routeSizeStorageKey) { setRoutePullBbls({}); return; }
    try {
      const saved = JSON.parse(localStorage.getItem(routeSizeStorageKey) || '{}') as Record<string, unknown>;
      setRoutePullBbls(Object.fromEntries(Object.entries(saved).filter(([, value]) =>
        Number.isInteger(value) && (value as number) >= 50 && (value as number) <= 300)) as Record<string, number>);
    } catch { setRoutePullBbls({}); }
  }, [routeSizeStorageKey]);
  const setRoutePlanningSize = (routeKey: string, value: number) => {
    const next = { ...routePullBbls, [routeKey]: value };
    setRoutePullBbls(next);
    if (routeSizeStorageKey) try { localStorage.setItem(routeSizeStorageKey, JSON.stringify(next)); } catch { /* local preference unavailable */ }
  };

  // Unrouted pagination (limit how many show at once)
  const UNROUTED_PAGE_SIZE = 20;
  const [unroutedShowAll, setUnroutedShowAll] = useState(false);

  // Keep fetched tickets separate from route classification. The well pool arrives
  // after auth, so classifying against its initial empty array makes every ticket
  // appear briefly and then disappear when routes finish loading.
  const [fetchedTickets, setFetchedTickets] = useState<Ticket[]>([]);
  const [ticketScope, setTicketScope] = useState<string | null>(null);
  const [edgeCaseExpanded, setEdgeCaseExpanded] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [ticketLimit, setTicketLimit] = useState(500);
  const [hasMoreTickets, setHasMoreTickets] = useState(false);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [ticketLoadError, setTicketLoadError] = useState<string | null>(null);

  // Add Pull modal
  const [showAddPull, setShowAddPull] = useState(false);
  const [addPullDrivers, setAddPullDrivers] = useState<ApprovedDriver[]>([]);
  const [addPullDisposals, setAddPullDisposals] = useState<NdicWell[]>([]);
  const [producedWaterExpanded, setProducedWaterExpanded] = useState(true);
  const [freshWaterExpanded, setFreshWaterExpanded] = useState(true);
  const familyGroups = useMemo(()=>waterRouteFamilies(wells,wellSearch),[wells,wellSearch]);
  const freshWaterRoutes = familyGroups.freshwater.map(group=>group.route);
  // Redirect to login if not authenticated
  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  // Initialize per-route sort + pullBbls defaults as routes arrive from the governed
  // pool. Idempotent and additive — only fills entries for routes not seen yet, so it
  // never clobbers a user's sort/override on a 60s governed refresh.
  useEffect(() => {
    if (dataLoading) return;
    setRouteSorts(prev => {
      const updated = { ...prev };
      let changed = false;
      for (const route of routes) if (!updated[route]) { updated[route] = DEFAULT_SUMMARY_SORT; changed = true; }
      return changed ? updated : prev;
    });
    setRoutePullBbls(prev => {
      const updated = { ...prev };
      let changed = false;
      for (const route of routes) if (updated[familyRouteKey('produced-water', route)] == null) {
        const firstWell = wells.find(w => w.route === route && w.pullBbls);
        updated[familyRouteKey('produced-water', route)] = firstWell?.pullBbls || 140;
        changed = true;
      }
      return changed ? updated : prev;
    });
  }, [routes, wells, dataLoading, routeSizeStorageKey]);

  // Fetch the company's tickets independently of the changing well pool. Ignore
  // responses from an old auth/limit request so they cannot replace newer data.
  useEffect(() => {
    if (loading) return;
    if (!user) {
      setFetchedTickets([]);
      setTicketScope(null);
      setHasMoreTickets(false);
      setTicketsLoading(false);
      return;
    }
    const isPlatform = isPlatformAdmin(user);
    if (!user.companyId && !isPlatform) {
      setFetchedTickets([]);
      setTicketScope(null);
      setHasMoreTickets(false);
      setTicketsLoading(false);
      setTicketLoadError('Company access is unavailable. Tickets were not loaded.');
      return;
    }
    const queryCompanyId = user.companyId || undefined;
    const scope = queryCompanyId || '__platform__';
    let cancelled = false;
    setTicketLoadError(null);
    setTicketsLoading(true);
    fetchTickets(ticketLimit, queryCompanyId)
      .then((tickets) => {
        if (cancelled) return;
        setHasMoreTickets(tickets.length >= ticketLimit);
        setFetchedTickets(tickets);
        setTicketScope(scope);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('Unrouted/edge case tickets load failed:', err);
        setTicketLoadError('Tickets could not be loaded. Please try again.');
      })
      .finally(() => {
        if (!cancelled) setTicketsLoading(false);
      });
    return () => { cancelled = true; };
  }, [loading, user, ticketLimit]);

  // Only classify after the governed routes are ready. A pool read failure is
  // not an empty route list; showing all tickets then would be misleading.
  const currentTicketScope = user?.companyId || (isPlatformAdmin(user) ? '__platform__' : null);
  const visibleFetchedTickets = useMemo(
    () => ticketScope === currentTicketScope ? fetchedTickets : [],
    [ticketScope, currentTicketScope, fetchedTickets],
  );
  const visibleHasMoreTickets = ticketScope === currentTicketScope && hasMoreTickets;
  const ticketPoolReady = !dataLoading && !statusUnavailable;
  const edgeCaseTickets = useMemo(() => {
    if (!ticketPoolReady) return [];
    const routedWells = wells.filter(
      (w) => w.route && w.route.trim() && w.route.trim().toLowerCase() !== 'unrouted'
    );
    return visibleFetchedTickets.filter((ticket) =>
      Boolean(ticket.location?.trim()) && !matchWellInPool(routedWells, ticket.location)
    );
  }, [visibleFetchedTickets, ticketPoolReady, wells]);

  // Toggle route expansion and save to localStorage
  const toggleRoute = (route: string) => {
    setExpandedRoutes((prev) => {
      const next = new Set(prev);
      if (next.has(route)) {
        next.delete(route);
      } else {
        next.add(route);
      }
      // Save to localStorage
      localStorage.setItem('wellbuilt-expanded-routes', JSON.stringify(Array.from(next)));
      return next;
    });
  };

  // Expand all / Collapse all
  const expandAll = () => {
    const keys=Object.values(familyGroups).flatMap(groups=>groups.map(group=>group.key));
    setExpandedRoutes(new Set(keys));
    localStorage.setItem('wellbuilt-expanded-routes', JSON.stringify(keys));
  };
  const collapseAll = () => {
    setExpandedRoutes(new Set());
    localStorage.setItem('wellbuilt-expanded-routes', JSON.stringify([]));
  };

  // Handle sort for a specific route
  const handleRouteSort = (route: string, field: SortField) => {
    setRouteSorts(prev => {
      const current = prev[route] || DEFAULT_SUMMARY_SORT;
      if (current.field === field) {
        return { ...prev, [route]: { field, dir: current.dir === 'asc' ? 'desc' : 'asc' } };
      } else {
        return { ...prev, [route]: { field, dir: 'asc' } };
      }
    });
  };

  // Filter wells by search (routes auto-hide when they have no matching wells)
  const wellSearchTerm = wellSearch.trim().toLowerCase();
  const filteredRoutes = familyGroups['produced-water'].map(group=>group.route);

  // Compute unique colors for all routes (collision-free)
  const routeColorMap = useMemo(() => assignRouteColors(routes), [routes]);

  // Group wells by route with sorting + pullBbls override
  const getWellsForRoute = (route: string, paginate = true, family: WaterFamily = 'produced-water'): WellResponse[] => {
    let routeWells = (familyGroups[family].find(group=>group.route===route)?.wells || []);
    const overrideBbls = family === 'produced-water' ? routePullBbls[familyRouteKey(family,route)] : undefined;

    // Apply pullBbls override if set (recalculates Tank @ Level and Time Till Pull).
    // The recompute anchors on the LIVE projected level (shared projection), never
    // the stale stored currentLevel — so the planning tool reflects current recovery.
    const adjustedWells = overrideBbls
      ? routeWells.map(w => {
          const proj = projectWellLevel(w, asOfMs);
          const liveInches = proj.available && proj.estFeet != null ? proj.estFeet * 12 : -1;
          return recalcWellForPullBbls(w, overrideBbls, liveInches);
        })
      : routeWells;

    const sortState = routeSorts[familyRouteKey(family,route)] || DEFAULT_SUMMARY_SORT;
    const sorted = sortMobileSummaryWells(adjustedWells, sortState, asOfMs);

    // Paginate Unrouted group to prevent massive lists
    if (paginate && route === 'Unrouted' && !unroutedShowAll && sorted.length > UNROUTED_PAGE_SIZE) {
      return sorted.slice(0, UNROUTED_PAGE_SIZE);
    }

    return sorted;
  };

  // Total unrouted wells (for "show more" button)
  const totalUnroutedWells = getWellsForRoute('Unrouted',false).length;

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white text-xl">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  // Tenant containment (7/9): scoped non-Liquid-Gold companies must not see
  // the global well pool (it is Liquid Gold's operational data — see
  // lib/tenantScope.ts). Unscoped WB admins and liquid-gold keep the view.
  if (!canViewGovernedWellPool(user, operatingCompanyId)) {
    return (
      <div className="min-h-screen bg-gray-900">
        <AppHeader />
        <main className="max-w-7xl mx-auto px-4 py-8">
          <WellPoolEmptyState />
        </main>
      </div>
    );
  }

  return (
    <NowContext.Provider value={asOfMs}>
    <div className="min-h-screen bg-gray-900">
      <AppHeader />

      {/* Main Content */}
      <main className="px-4 py-8">
        {operatingCompanyId === 'wellbuilt-demo' && (
          <div className="mb-4 rounded border border-cyan-700/60 bg-cyan-950/30 px-4 py-2 text-sm text-cyan-100">
            Demo well recovery uses an accelerated clock that pauses at the next pull level. Flow Rate shows the real-world target; current levels and time to pull use demo time. Tank @ Level is the next variable trigger.
          </div>
        )}
        {/* Title and Controls */}
        <div data-well-status-toolbar className="flex flex-col gap-3 mb-6 xl:flex-row xl:flex-wrap xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <h2 className="w-full sm:w-auto shrink-0 whitespace-nowrap text-xl font-semibold text-white">
              Well Status
              <span className="text-gray-400 text-base font-normal ml-2">
                ({wells.length} wells)
              </span>
            </h2>
            <div className="relative flex-1 min-w-0 sm:flex-none">
              <input
                type="text"
                value={wellSearch}
                onChange={(e) => setWellSearch(e.target.value)}
                placeholder="Search wells..."
                className="px-3 py-1.5 pr-8 bg-gray-700 text-white text-sm rounded border border-gray-600 focus:border-teal-500 focus:outline-none w-full sm:w-64"
              />
              {wellSearch && (
                <button
                  onClick={() => setWellSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white text-sm"
                >&times;</button>
              )}
            </div>
            {canAddPull && (
            <button
              onClick={async () => {
                setShowAddPull(true);
                // Lazy-load drivers + disposals for Create Ticket feature
                if (addPullDrivers.length === 0) {
                  try {
                    const { adminGetDashboardCatalog, classifiedReadFailure } = await import('@/lib/adminDashboardCatalog');
                    const catalog = await adminGetDashboardCatalog();
                    {
                      const approved: ApprovedDriver[] = [];
                      Object.entries((catalog.approved || {}) as Record<string, any>).forEach(([hash, val]: [string, any]) => {
                        if (val.displayName && val.active !== false) {
                          approved.push({ key: hash, displayName: val.displayName, legalName: val.legalName || '', companyId: val.companyId, companyName: val.companyName });
                        } else {
                          const devKeys = Object.keys(val);
                          if (devKeys.length > 0) {
                            const first = val[devKeys[0]];
                            if (first?.displayName && first.active !== false) {
                              approved.push({ key: hash, displayName: first.displayName, legalName: first.legalName || '', companyId: first.companyId, companyName: first.companyName });
                            }
                          }
                        }
                      });
                      approved.sort((a, b) => a.displayName.localeCompare(b.displayName));
                      setAddPullDrivers(approved);
                    }
                  } catch (err) {
                    console.error((await import('@/lib/adminDashboardCatalog')).classifiedReadFailure('mobile drivers', err));
                  }
                }
                if (addPullDisposals.length === 0) {
                  loadDisposals().then(setAddPullDisposals).catch(() => {});
                }
              }}
              className="shrink-0 whitespace-nowrap px-3 py-1.5 text-sm font-medium rounded transition-colors flex items-center gap-1.5 bg-gray-800 text-green-400 hover:bg-gray-700 border border-gray-700"
            >
              <span className="text-sm">+</span> Add Pull
            </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3 sm:justify-end">
            {/* Performance link */}
            <Link
              href="/performance"
              className="shrink-0 whitespace-nowrap px-2 py-1 text-sm text-gray-400 hover:text-white transition-colors"
            >
              Performance
            </Link>

            {/* Expand/Collapse All */}
            <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
              <button
                onClick={expandAll}
                className="shrink-0 whitespace-nowrap px-2 py-1 text-sm text-gray-400 hover:text-white transition-colors"
              >
                Expand All
              </button>
              <span className="text-gray-600">|</span>
              <button
                onClick={collapseAll}
                className="shrink-0 whitespace-nowrap px-2 py-1 text-sm text-gray-400 hover:text-white transition-colors"
              >
                Collapse All
              </button>
            </div>

            {/* View Toggle */}
            <div className="flex shrink-0 bg-gray-700 rounded-lg p-1">
              <button
                onClick={() => setViewMode('table')}
                className={`px-3 py-1 text-sm rounded transition-colors ${
                  viewMode === 'table'
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                Table
              </button>
              <button
                onClick={() => setViewMode('cards')}
                className={`px-3 py-1 text-sm rounded transition-colors ${
                  viewMode === 'cards'
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                Cards
              </button>
            </div>
          </div>
        </div>

        <section className="rounded-lg border border-slate-700 bg-slate-900/40 overflow-hidden">
          <button onClick={() => setProducedWaterExpanded(value => !value)}
            className="w-full flex items-center justify-between px-4 py-3 bg-slate-800 text-left">
            <span className="text-lg font-semibold text-white">Produced Water Routes</span>
            <span className="text-slate-400">{producedWaterExpanded ? '▾' : '▸'}</span>
          </button>
          {producedWaterExpanded && <div className="p-3">{dataLoading ? (
          <div className="text-gray-400">Loading well data...</div>
        ) : statusUnavailable ? (
          <div className="rounded-lg border border-yellow-700/50 bg-yellow-900/20 px-4 py-3 text-yellow-300">
            {readError || 'Well live status is temporarily unavailable. This is a read failure, not an empty list.'}
          </div>
        ) : routes.length === 0 ? (
          <div className="text-gray-400">No well data available</div>
        ) : viewMode === 'cards' ? (
          /* Cards View - Grouped by Route */
          <div className="space-y-4">
            {filteredRoutes.filter(route => route === 'Unrouted' || getWellsForRoute(route, false).length > 0).map((route) => (
              <div key={route}>
                <RouteSection
                  route={route}
                  wells={getWellsForRoute(route)}
                  isExpanded={wellSearchTerm ? true : expandedRoutes.has(familyRouteKey('produced-water',route))}
                  onToggle={() => toggleRoute(familyRouteKey('produced-water',route))}
                  pullBbls={routePullBbls[familyRouteKey('produced-water',route)] || 140}
                  defaultPullBbls={getWellsForRoute(route,false)[0]?.pullBbls || 140}
                  onPullBblsChange={(val) => setRoutePlanningSize(familyRouteKey('produced-water',route), val)}
                  routeColor={routeColorMap.get(route) || '#888888'}
                />
                {route === 'Unrouted' && !unroutedShowAll && totalUnroutedWells > UNROUTED_PAGE_SIZE && expandedRoutes.has(familyRouteKey('produced-water',route)) && (
                  <button
                    onClick={() => setUnroutedShowAll(true)}
                    className="w-full mt-1 py-2 text-sm text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    Showing {UNROUTED_PAGE_SIZE} of {totalUnroutedWells} wells — Show all
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          /* Table View - Grouped by Route */
          <div className="space-y-4">
            {filteredRoutes.filter(route => route === 'Unrouted' || getWellsForRoute(route, false).length > 0).map((route) => (
              <div key={route}>
                <RouteTable
                  route={route}
                  wells={getWellsForRoute(route)}
                  isExpanded={wellSearchTerm ? true : expandedRoutes.has(familyRouteKey('produced-water',route))}
                  onToggle={() => toggleRoute(familyRouteKey('produced-water',route))}
                  sortState={routeSorts[familyRouteKey('produced-water',route)] || DEFAULT_SUMMARY_SORT}
                  onSort={(field) => handleRouteSort(familyRouteKey('produced-water',route), field)}
                  pullBbls={routePullBbls[familyRouteKey('produced-water',route)] || 140}
                  defaultPullBbls={getWellsForRoute(route,false)[0]?.pullBbls || 140}
                  onPullBblsChange={(val) => setRoutePlanningSize(familyRouteKey('produced-water',route), val)}
                  routeColor={routeColorMap.get(route) || '#888888'}
                />
                {route === 'Unrouted' && !unroutedShowAll && totalUnroutedWells > UNROUTED_PAGE_SIZE && expandedRoutes.has(familyRouteKey('produced-water',route)) && (
                  <button
                    onClick={() => setUnroutedShowAll(true)}
                    className="w-full mt-1 py-2 text-sm text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    Showing {UNROUTED_PAGE_SIZE} of {totalUnroutedWells} wells — Show all
                  </button>
                )}
              </div>
            ))}
          </div>
        )}</div>}
        </section>

        <section className="mt-5 rounded-lg border border-cyan-900 bg-slate-900/40 overflow-hidden">
          <button onClick={() => setFreshWaterExpanded(value => !value)}
            className="w-full flex items-center justify-between px-4 py-3 bg-cyan-950/40 text-left">
            <span className="text-lg font-semibold text-cyan-100">Freshwater Routes</span>
            <span className="text-cyan-400">{freshWaterExpanded ? '▾' : '▸'}</span>
          </button>
          {freshWaterExpanded && <div className="p-3 space-y-4">
            {freshWaterRoutes.map(route => {
              const props={route,wells:getWellsForRoute(route,false,'freshwater'),
                isExpanded:!!wellSearchTerm || expandedRoutes.has(familyRouteKey('freshwater',route)),
                onToggle:()=>toggleRoute(familyRouteKey('freshwater',route)),
                pullBbls:140,defaultPullBbls:140,onPullBblsChange:()=>{},routeColor:routeColorMap.get(route)||'#22d3ee'};
              return viewMode==='cards' ? <RouteSection key={familyRouteKey('freshwater',route)} {...props}/> :
                <RouteTable key={familyRouteKey('freshwater',route)} {...props}
                  sortState={routeSorts[familyRouteKey('freshwater',route)]||DEFAULT_SUMMARY_SORT}
                  onSort={field=>handleRouteSort(familyRouteKey('freshwater',route),field)}/>;
            })}
            {!freshWaterRoutes.length && <p className="text-gray-400 text-sm">No freshwater routes configured.</p>}
          </div>}
        </section>

        {/* Worked tickets are available below all well routes, collapsed by default. */}
        <section className="mt-6 bg-yellow-900/20 rounded-lg border border-yellow-700/50 overflow-hidden">
            <button
              onClick={() => setEdgeCaseExpanded(prev => !prev)}
              className="w-full px-4 py-3 bg-yellow-900/30 border-b border-yellow-700/50 hover:bg-yellow-900/40 transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="text-yellow-500 text-lg">
                  {edgeCaseExpanded ? '▼' : '▶'}
                </span>
                <h3 className="text-lg font-semibold text-yellow-400">
                  Tickets at Unrouted & Unconfigured Wells
                </h3>
                <span className="text-yellow-600 text-sm font-normal">
                  {(ticketsLoading && visibleFetchedTickets.length === 0) || !ticketPoolReady
                    ? 'Loading worked tickets...'
                    : `${edgeCaseTickets.length} ticket${edgeCaseTickets.length !== 1 ? 's' : ''} outside active routes${ticketsLoading ? ' (loading older tickets...)' : ''}`}
                </span>
              </div>
              <p className="text-yellow-700 text-xs mt-1 text-left pl-8">
                Water tickets performed at unrouted wells or unconfigured locations (including Slawson wells). Click any row to view ticket details.
              </p>
            </button>
            {edgeCaseExpanded && (
              <div className="overflow-x-auto">
                {statusUnavailable && (
                  <p className="px-4 py-3 text-yellow-300">Well routes are unavailable, so tickets cannot be classified yet.</p>
                )}
                {ticketLoadError && <p className="px-4 py-3 text-red-300">{ticketLoadError}</p>}
                {!statusUnavailable && !ticketPoolReady && (
                  <p className="px-4 py-3 text-yellow-300">Loading well routes before classifying tickets...</p>
                )}
                {ticketPoolReady && ticketsLoading && visibleFetchedTickets.length === 0 && (
                  <p className="px-4 py-3 text-yellow-300">Loading company tickets...</p>
                )}
                {ticketPoolReady && (!ticketsLoading || visibleFetchedTickets.length > 0) && !ticketLoadError && edgeCaseTickets.length === 0 && (
                  <p className="px-4 py-3 text-yellow-300">
                    No unrouted-work tickets found in the latest {visibleFetchedTickets.length} tickets.
                    {visibleHasMoreTickets ? ' Load older tickets to keep searching.' : ''}
                  </p>
                )}
                {edgeCaseTickets.length > 0 && (
                  <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-yellow-900/20 text-yellow-500 text-xs">
                      <th className="px-3 py-2 text-left">Ticket #</th>
                      <th className="px-3 py-2 text-left">Invoice #</th>
                      <th className="px-3 py-2 text-left">Company</th>
                      <th className="px-3 py-2 text-left">Location</th>
                      <th className="px-3 py-2 text-left">Drop-off</th>
                      <th className="px-3 py-2 text-left">Type</th>
                      <th className="px-3 py-2 text-right">BBL</th>
                      <th className="px-3 py-2 text-left">Driver</th>
                      <th className="px-3 py-2 text-left">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {edgeCaseTickets.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => setSelectedTicket(t)}
                        className="border-t border-yellow-900/30 hover:bg-yellow-900/20 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-2 text-yellow-300 font-mono underline decoration-yellow-600/40 hover:text-yellow-200">
                          {t.ticketNumber}
                        </td>
                        <td className="px-3 py-2 text-gray-400 font-mono">{t.invoiceNumber || '—'}</td>
                        <td className="px-3 py-2 text-gray-300">{t.company || '—'}</td>
                        <td className="px-3 py-2 text-gray-300">{t.location || '—'}</td>
                        <td className="px-3 py-2 text-gray-400">{t.hauledTo || '—'}</td>
                        <td className="px-3 py-2 text-gray-400">{t.type || '—'}</td>
                        <td className="px-3 py-2 text-right text-gray-300">{t.qty || '—'}</td>
                        <td className="px-3 py-2 text-gray-400">{t.driver || '—'}</td>
                        <td className="px-3 py-2 text-gray-500">{t.date || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  </table>
                )}
                {ticketPoolReady && visibleHasMoreTickets && (
                  <div className="p-3 bg-yellow-900/10 border-t border-yellow-900/30 flex items-center justify-between">
                    <button
                      type="button"
                      disabled={ticketsLoading}
                      onClick={() => setTicketLimit(prev => prev + 500)}
                      className="px-3 py-1.5 bg-yellow-800/40 hover:bg-yellow-800/60 text-yellow-200 text-xs rounded transition-colors disabled:opacity-50"
                    >
                      {ticketsLoading ? 'Loading...' : `Load more historical tickets (+500, currently ${ticketLimit})`}
                    </button>
                    <Link
                      href="/tickets"
                      className="text-xs text-yellow-400 hover:text-yellow-300 underline"
                    >
                      View full ticket archive →
                    </Link>
                  </div>
                )}
              </div>
            )}
        </section>

      </main>

      {showAddPull && (
        <AddPullModal
          wells={wells.filter(w=>w.routeType !== 'freshwater')}
          drivers={addPullDrivers}
          allDisposals={addPullDisposals}
          onClose={() => setShowAddPull(false)}
        />
      )}

      {selectedTicket && (
        <TicketDetailModal
          ticket={selectedTicket}
          onClose={() => setSelectedTicket(null)}
        />
      )}
    </div>
    </NowContext.Provider>
  );
}

// Helper functions for sorting
function parseLevelToInches(level: string): number {
  if (!level || level === '--' || level === 'DOWN') return -1;
  const match = level.match(/(\d+)'(\d+)"/);
  if (match) {
    return parseInt(match[1]) * 12 + parseInt(match[2]);
  }
  return -1;
}

// Recalculate Tank @ Level and Time Till Pull for a different pullBbls amount
// Visual-only planning tool — doesn't change saved config
function recalcWellForPullBbls(well: WellResponse, overridePullBbls: number, liveInches: number): WellResponse {
  if (well.isDown || well.currentLevel === 'DOWN' || well.currentLevel === '--') return well;

  const tanks = well.tanks || 1;
  const bottomLevelFeet = well.bottomLevel || 3;
  const bottomInches = bottomLevelFeet * 12;

  // Tank @ Level: use stored bblPerFoot if available, else legacy 20 BBL/ft per tank
  const bblPerFootPerTank = (well as any).bblPerFoot ? (well as any).bblPerFoot / tanks : 20;
  const bblsPerTank = overridePullBbls / tanks;
  const tankAtInches = ((bblsPerTank / bblPerFootPerTank) * 12) + bottomInches;
  const tankAtFeet = Math.floor(tankAtInches / 12);
  const tankAtRemainder = Math.round(tankAtInches - (tankAtFeet * 12));
  const tankAtLevel = `${tanks} @ ${tankAtFeet}'${tankAtRemainder}"`;

  // Recalculate timeTillPull from the LIVE projected level passed in (falls back to
  // the stored reading only when the projection is unavailable), NOT a re-parse of
  // the possibly-stale stored currentLevel.
  const currentInches = liveInches >= 0 ? liveInches : parseLevelToInches(well.currentLevel);
  let timeTillPull = well.timeTillPull;

  if (currentInches >= 0 && well.flowRate && well.flowRate !== '--') {
    const inchesNeeded = tankAtInches - currentInches;
    if (inchesNeeded <= 0) {
      timeTillPull = 'Ready';
    } else {
      const flowMatch = well.flowRate.match(/(\d+):(\d+):(\d+)/);
      if (flowMatch) {
        const flowHours = parseInt(flowMatch[1]);
        const flowMins = parseInt(flowMatch[2]);
        const flowSecs = parseInt(flowMatch[3]);
        const flowRateTotalMinutes = flowHours * 60 + flowMins + flowSecs / 60;
        const minutesPerInch = flowRateTotalMinutes / 12;
        const demoMultiplier = well.companyId === 'wellbuilt-demo' && well.demoClockMultiplier
          ? well.demoClockMultiplier : 1;
        const totalMinutes = inchesNeeded * minutesPerInch / demoMultiplier;
        const days = Math.floor(totalMinutes / 1440);
        const hours = Math.floor((totalMinutes % 1440) / 60);
        const mins = Math.floor(totalMinutes % 60);
        if (days > 0) {
          timeTillPull = `${days}d ${hours}h ${mins}m`;
        } else {
          timeTillPull = `${hours}h ${mins}m`;
        }
      }
    }
  }

  return {
    ...well,
    tankAtLevel,
    pullBbls: overridePullBbls,
    timeTillPull,
    etaToMax: timeTillPull || well.etaToMax,
  };
}

// Pull BBLs slider for route headers — dispatch planning tool
function PullBblsSlider({
  value,
  defaultValue,
  onChange,
}: {
  value: number;
  defaultValue: number;
  onChange: (value: number) => void;
}) {
  const isModified = value !== defaultValue;

  return (
    <div
      className="flex items-center gap-2 ml-auto"
      onClick={(e) => e.stopPropagation()}
    >
      <span className="text-gray-500 text-xs hidden sm:inline">50</span>
      <input
        type="range"
        min={50}
        max={300}
        step={10}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value))}
        className="w-20 sm:w-28 h-1.5 accent-blue-500 cursor-pointer"
      />
      <span className="text-gray-500 text-xs hidden sm:inline">300</span>
      <span className={`text-sm font-mono min-w-[60px] text-right ${isModified ? 'text-yellow-400' : 'text-gray-400'}`}>
        {value} BBL
      </span>
      {isModified && (
        <button
          onClick={(e) => { e.stopPropagation(); onChange(defaultValue); }}
          className="text-gray-500 hover:text-white text-xs px-1"
          title="Reset to default"
        >
          ✕
        </button>
      )}
    </div>
  );
}

function SortHeader({
  label,
  field,
  sortState,
  onSort,
}: {
  label: string;
  field: SortField;
  sortState: RouteSort;
  onSort: (field: SortField) => void;
}) {
  const isActive = sortState.field === field;

  return (
    <th
      className="px-4 py-2 text-left text-sm font-medium text-gray-300 cursor-pointer hover:text-white select-none"
      onClick={() => onSort(field)}
    >
      {label}
      <span className={`ml-1 ${isActive ? 'text-blue-400' : 'text-gray-600'}`}>
        {isActive ? (sortState.dir === 'asc' ? '▲' : '▼') : '▲'}
      </span>
    </th>
  );
}

function RouteTable({
  route,
  wells,
  isExpanded,
  onToggle,
  sortState,
  onSort,
  pullBbls,
  defaultPullBbls,
  onPullBblsChange,
  routeColor,
}: {
  route: string;
  wells: WellResponse[];
  isExpanded: boolean;
  onToggle: () => void;
  sortState: RouteSort;
  onSort: (field: SortField) => void;
  pullBbls: number;
  defaultPullBbls: number;
  onPullBblsChange: (value: number) => void;
  routeColor: string;
}) {
  const freshwater = wells[0]?.routeType === 'freshwater';
  const downCount = wells.filter((w) => w.isDown || w.currentLevel === 'DOWN').length;

  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden" style={{ borderLeftColor: routeColor, borderLeftWidth: 3 }}>
      {/* Route Header - Clickable to collapse */}
      <button
        onClick={onToggle}
        className="w-full px-4 py-3 bg-gray-750 border-b border-gray-700 hover:bg-gray-700 transition-colors"
      >
        <div className="flex items-center gap-3">
          <span className="text-gray-400 text-lg">
            {isExpanded ? '▼' : '▶'}
          </span>
          <h3 className="text-lg font-semibold" style={{ color: routeColor }}>{route}</h3>
          <span className="text-gray-400 text-sm">({wells.length} wells)</span>
          {downCount > 0 && (
            <span className="px-2 py-0.5 bg-red-600 text-white text-xs font-bold rounded">
              {downCount} DOWN
            </span>
          )}
          {isExpanded && !freshwater && (
            <PullBblsSlider
              value={pullBbls}
              defaultValue={defaultPullBbls}
              onChange={onPullBblsChange}
            />
          )}
        </div>
      </button>

      {/* Table - Collapsible */}
      {isExpanded && (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-700">
              <tr>
                <SortHeader label="Well" field="wellName" sortState={sortState} onSort={onSort} />
                <th className="px-4 py-2 text-left text-sm font-medium text-gray-400">Operator</th>
                <SortHeader label="Tank @ Level" field="tanks" sortState={sortState} onSort={onSort} />
                <SortHeader label={freshwater ? "Next Delivery" : "Next Pull"} field="nextPull" sortState={sortState} onSort={onSort} />
                <SortHeader label="Current Level (Est.)" field="level" sortState={sortState} onSort={onSort} />
                <SortHeader label={freshwater ? "Usage Rate" : "Flow Rate"} field="flowRate" sortState={sortState} onSort={onSort} />
                <SortHeader label={freshwater ? "Time Till Delivery" : "Time Till Pull"} field="timeTillPull" sortState={sortState} onSort={onSort} />
                <SortHeader label="Down" field="status" sortState={sortState} onSort={onSort} />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-700">
              {wells.map((well) => (
                <WellRow key={well.responseId || well.wellName} well={well} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function WellRow({ well }: { well: WellResponse }) {
  const isDown = well.isDown || well.currentLevel === 'DOWN';
  const asOfMs = useContext(NowContext);
  const proj = projectWellLevel(well, asOfMs);
  // Live current-level display: the shared WB-M projection at the shared clock.
  // Identical to /well, Dispatch queue and the modals for the same governed row.
  // Down wells FREEZE at their baseline (estimator handles it; the status column
  // flags DOWN separately). Genuinely unavailable → '--', never zero.
  const levelDisplay = proj.estDisplay;
  const minimumForecast = freshWaterMinimumForecast(well, proj.estFeet, asOfMs);

  // Format tank @ level — target height when ready to pull (from VBA formula)
  const formatTankLevel = () => {
    if (well.tankAtLevel) return well.tankAtLevel;
    if (isDown) return '--';
    const tanks = well.tanks || 1;
    return `${tanks} @ --`;
  };

  // Format next pull datetime
  const formatNextPull = () => {
    if (well.routeType === 'freshwater') return minimumForecast ? new Date(minimumForecast.at).toLocaleString('en-US',{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'}) : '--';
    if (!well.nextPullTime) return '--';
    try {
      const date = new Date(well.nextPullTime);
      if (isNaN(date.getTime())) return well.nextPullTime;
      return date.toLocaleString('en-US', {
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      });
    } catch {
      return well.nextPullTime || '--';
    }
  };

  return (
    <tr className={`hover:bg-gray-750 ${isDown ? 'bg-red-900/20' : ''}`}>
      <td className="px-4 py-3">
        <Link href={`/well?name=${encodeURIComponent(well.wellName)}`} className="text-blue-400 hover:text-blue-300 font-medium">
          {well.displayName || well.wellName}
        </Link>
      </td>
      <td className="px-4 py-3 text-xs leading-tight text-gray-300 min-w-36 max-w-72" title={well.operator || undefined}>
        {well.operator || '—'}
      </td>
      <td className="px-4 py-3 text-white font-mono">{formatTankLevel()}{well.routeType === 'freshwater' && <div className="text-xs text-gray-400">{well.tanks} × {well.bblPerFoot && well.tankHeight ? well.bblPerFoot / (well.tanks || 1) * well.tankHeight : '--'} BBL · {well.tankHeight} ft</div>}</td>
      <td className="px-4 py-3 text-white font-mono text-sm">{formatNextPull()}</td>
      <td className="px-4 py-3 text-white font-mono">{levelDisplay}{well.pipelineOperation?.mode === "running" && !isDown && <div className="text-xs text-cyan-300">Pipeline - assumed holding level</div>}</td>
      <td className="px-4 py-3 text-white font-mono">{well.routeType === 'freshwater' ? <FreshWaterRate well={well}/> : well.flowRate || '--'}</td>
      <td className="px-4 py-3 text-white font-mono">{well.routeType === 'freshwater' ? minimumForecast ? minimumForecast.hoursRemaining.toFixed(1)+'h' : '--' : well.timeTillPull || well.etaToMax || '--'}</td>
      <td className="px-4 py-3">
        {isDown ? (
          <span className="px-2 py-1 bg-red-600 text-white text-xs font-bold rounded">X</span>
        ) : (
          <span className="text-gray-500">--</span>
        )}
      </td>
    </tr>
  );
}

function RouteSection({
  route,
  wells,
  isExpanded,
  onToggle,
  pullBbls,
  defaultPullBbls,
  onPullBblsChange,
  routeColor,
}: {
  route: string;
  wells: WellResponse[];
  isExpanded: boolean;
  onToggle: () => void;
  pullBbls: number;
  defaultPullBbls: number;
  onPullBblsChange: (value: number) => void;
  routeColor: string;
}) {
  const downCount = wells.filter((w) => w.isDown || w.currentLevel === 'DOWN').length;

  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden" style={{ borderLeftColor: routeColor, borderLeftWidth: 3 }}>
      {/* Route Header - Clickable */}
      <button
        onClick={onToggle}
        className="w-full px-4 py-3 flex justify-between items-center bg-gray-750 hover:bg-gray-700 transition-colors"
      >
        <div className="flex items-center gap-3">
          <span className="text-gray-400 text-lg">
            {isExpanded ? '▼' : '▶'}
          </span>
          <h3 className="text-lg font-semibold" style={{ color: routeColor }}>{route}</h3>
          <span className="text-gray-400 text-sm">
            ({wells.length} wells)
          </span>
          {downCount > 0 && (
            <span className="px-2 py-0.5 bg-red-600 text-white text-xs font-bold rounded">
              {downCount} DOWN
            </span>
          )}
          {isExpanded && wells[0]?.routeType !== 'freshwater' && (
            <PullBblsSlider
              value={pullBbls}
              defaultValue={defaultPullBbls}
              onChange={onPullBblsChange}
            />
          )}
        </div>
      </button>

      {/* Wells Grid - Collapsible */}
      {isExpanded && (
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {wells.map((well) => (
            <WellCard key={well.responseId || well.wellName} well={well} />
          ))}
        </div>
      )}
    </div>
  );
}

function WellCard({ well }: { well: WellResponse }) {
  const isDown = well.isDown || well.currentLevel === 'DOWN';
  const tanks = well.tanks || 1;
  const asOfMs = useContext(NowContext);
  const proj = projectWellLevel(well, asOfMs);
  const levelDisplay = proj.estDisplay;

  // Format next pull datetime
  const formatNextPull = () => {
    if (!well.nextPullTime) return '--';
    try {
      const date = new Date(well.nextPullTime);
      if (isNaN(date.getTime())) return well.nextPullTime;
      return date.toLocaleString('en-US', {
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      });
    } catch {
      return well.nextPullTime || '--';
    }
  };

  return (
    <Link href={`/well?name=${encodeURIComponent(well.wellName)}`}>
      <div
        className={`p-4 rounded-lg border transition-all hover:scale-102 hover:shadow-lg cursor-pointer h-full ${
          isDown
            ? 'bg-red-900/30 border-red-700'
            : 'bg-gray-700 border-gray-600 hover:border-gray-500'
        }`}
      >
        <div className="flex justify-between items-start mb-3">
          <h3 className="text-lg font-semibold text-white">{well.displayName || well.wellName}</h3>
          {isDown && (
            <span className="px-2 py-1 bg-red-600 text-white text-xs font-bold rounded">
              DOWN
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <p className="text-gray-400">Tank @ Level</p>
            <p className={`text-lg font-mono ${isDown ? 'text-red-300/50' : 'text-white'}`}>
              {isDown ? '--' : (well.tankAtLevel || `${tanks} @ --`)}
            </p>
          </div>
          <div>
            <p className="text-gray-400">Time Till Pull</p>
            <p className={`text-lg font-mono ${isDown ? 'text-red-300' : 'text-white'}`}>
              {isDown ? 'Down' : (well.timeTillPull || well.etaToMax || '--')}
            </p>
          </div>
        </div>

        <div className="mt-3 pt-3 border-t border-gray-600 space-y-1">
          <div className="flex justify-between text-sm">
            <span className="text-gray-400">Current Level (Est.)</span>
            <span className={`font-mono ${isDown ? 'text-red-300/50' : 'text-white'}`}>
              {levelDisplay}
            </span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-gray-400">Next Pull</span>
            <span className={`font-mono text-xs ${isDown ? 'text-red-300/50' : 'text-white'}`}>
              {isDown ? '--' : formatNextPull()}
            </span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-gray-400">{well.routeType === 'freshwater' ? 'Consumption Rate' : 'Flow Rate'}</span>
            <span className={`font-mono ${isDown ? 'text-red-300/50' : 'text-white'}`}>
              {well.routeType === 'freshwater' ? <FreshWaterRate well={well}/> : isDown ? '--' : (well.flowRate || '--')}
            </span>
          </div>
        </div>
      </div>
    </Link>
  );
}
