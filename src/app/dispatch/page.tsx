'use client';
import { canChooseHotWater, freshWaterFields } from '@/lib/freshWater';
import { FreshWaterRate } from '@/components/FreshWaterRate';
import {DispatchBoardDrivers} from '@/components/DispatchBoardDrivers';
import { ScopedDispatchInbox } from '@/components/DispatchInbox';
import { DispatchMakeoverBoard } from '@/components/DispatchMakeoverBoard';
import { fillEmptyDraftField, parseJobRequest } from '@/lib/dispatchJobRequestParser';
import { activeDispatchDropoff, actualCompletedInvoiceBarrels, dispatchMatchesBoardFocus, hasActiveDriverCommitment, projectActiveBoardDispatches, projectBarrelProgress, resolveBoardChatWell, type BoardCrewMember, type BoardJob, type ProductionCancellation } from '@/lib/dispatchMakeover';
import { availableWellFacts, chatWellReadingIssue } from '@/lib/dispatchAvailableWell';
import { DispatchChatRequestForm } from '@/components/DispatchChatRequestForm';
import { AvailableDropoffEditor } from '@/components/AvailableDropoffEditor';

import { useEffect, useState, useMemo, useCallback, useRef, Suspense, type ReactNode } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useSessionDeepLinkState } from '@/lib/useSessionDeepLinkState';
import { pruneExpandedGroups } from '@/lib/expandedGroupsRestoreCore';
import { isActiveDispatchCard, isCancelledDispatchCard } from '@/lib/dispatchActiveVisibility';
import { isDriverBuiltDispatch, reassignmentBlockedReason, reassignmentFailureMessage } from '@/lib/dispatchReassignmentNotice';
import { operationalDriverName } from '@/lib/operationalDriverName';
import { preferredDropoff } from '@/lib/preferredDropoff';
import { WaterOrderBuilder } from '@/components/WaterOrderBuilder';
import { DispatchDriverPicker, type PlannedShift } from '@/components/DispatchDriverPicker';
import { plannedDriverShift, preDispatchBlocked } from '@/lib/driverWeeklySchedule';
import { DriverArrivalRecommendations } from '@/components/DriverArrivalRecommendations';
import { staffWriteDriverRoster } from '@/lib/staffWriteDriverRoster';
import { shiftDotForDriver, type ShiftResolveResult } from '@/lib/shiftDotCore';
import { resolveCompanyDriverShifts } from '@/lib/resolveCompanyDriverShifts';
import { comparePhysicalJobs, recommendedNextJobId, type PhysicalJobRankInput } from '@/lib/physicalJobOrder';
import { orderSplitTicketChains } from '@/lib/splitTicketDisplayOrder';
import { dispatchTimestampToDate } from '@/lib/dispatchTimestampToDate';
import { SegmentedOnsiteByInput } from '@/components/SegmentedOnsiteByInput';
import { buildWellQueueRankIndex, rankJob } from '@/lib/activeJobsRank';
import { jobTypeAcronym, jobTypeCode } from '@/lib/jobTypeAcronym';
import { CatalogSearchResult, LocationSearchResult } from '@/components/LocationSearchResult';
import { WellSearchStatusProvider, useSearchWellStatus } from '@/components/WellSearchStatus';
import { buildSearchWellStatus, rankWellSearchRows } from '@/lib/wellSearchPresentation';
import { BuilderAutocomplete } from '@/components/BuilderAutocomplete';
import { combinedLocationResults, dropoffSourcesForBuilderOperator, operatorForBuilderWell, wellsForBuilderOperator } from '@/lib/builderWellSearch';
import { heavyWaterWellResults } from '@/lib/heavyWaterWellSearch';
import { WellResponse, mergeWellPool, matchWellInPool } from '@/lib/wells';
import { getPriority, getWellPrediction, formatTTP, matchesView, wellBucket, classifyWell, compareQueueRows, inchesToLevel, formatAge, verifyReasonText, type QueueView } from '@/lib/dispatchPriority';
import { pwLifecycle, PW_ACTIVE_STATUSES, isStaleCompletedReentry } from '@/lib/dispatchAssignmentGroups';
import { useSharedNow } from '@/lib/useSharedNow';
import { projectWellLevel } from '@/lib/wellLevelProjection';
import { dispatchLevelSnapshot } from '@/lib/dispatchLevelSnapshot';
import { wellDetailHref } from '@/lib/wellDetailLink';
import { resolveDispatchDriver, dispatchDriverDisplayName, dispatchDriverGroupKey } from '@/lib/dispatchDriverIdentity';
import { dispatchReviewDriverName } from '@/lib/dispatchDriverIdentity';
import { groupDispatchRows, remainingDispatchLoads } from '@/lib/dispatchJobStacks';
import { assignmentIdentityForDriver, canonicalIdFromApprovedRow, dispatchCreateTargetForAssignment, driverRealName } from '@/lib/dispatchWriterIdentity';
import { projectDispatchDriverRoster } from '@/lib/dispatchRosterProjection';
// Z Fold recovery — layout helpers only (collapsed queue / stacked layout).
// Live status is read via the governed adminGetWellPool callable (see effect
// below); the direct-client RTDB status path is claim-gated and not attempted.
import {
  isStackedDispatchLayout,
  wellQueueSearchActive,
  wellQueueUsesSearchHits,
} from '@/lib/dispatchWellQueueLive';
import { adminGetDashboardCatalog, adminGetDemoDriverRoster, adminGetWellPool, classifiedReadFailure } from '@/lib/adminDashboardCatalog';
import { canViewGovernedWellPool, docBelongsToTenant, viewedCompanyId as resolveViewedCompanyId } from '@/lib/tenantScope';
import { AppHeader } from '@/components/AppHeader';
import { ChatAssignmentModeControl } from '@/components/ChatAssignmentModeControl';
import { LoadTransferPanel } from '@/components/LoadTransferPanel';
import { ExternalAssignmentDeliveryPanel } from '@/components/ExternalAssignmentDeliveryPanel';
import { getExternalDeliveryAccess } from '@/lib/externalAssignmentDelivery';
import { hasIndependentDispatchPackage, hasOnlyIndependentDispatchPackage } from '@/lib/independentDispatchPackage';
import { DetachablePane } from '@/components/DetachablePane';
import { driverAvailability, finishSamples, type Availability } from '@/lib/dispatchAvailability';
import { useDriverRoutes } from '@/components/DriverRecurringRoutes';
import { getFirestoreDb, getFirebaseFunctions } from '@/lib/firebase';
import { httpsCallable } from 'firebase/functions';
import { AddPullModal } from '@/components/AddPullModal';
import { collection, limit, addDoc, getDocs, getDoc, getDocFromServer, setDoc, query, where, orderBy, Timestamp, doc, updateDoc, onSnapshot, deleteDoc } from 'firebase/firestore';
import { loadDisposals, searchDisposals, type NdicWell, loadOperators, searchOperators, type NdicOperator, loadWellsForOperator } from '@/lib/firestoreWells';
import { loadCompanyById, updateCompanyFields } from '@/lib/companySettings';
import { listNumberSeries, MANAGED_SERIES_SERVICE_ENABLED, type CustomerSeriesDefault, type NumberSeriesRow } from '@/lib/numberSeries';
import { builderSeriesOverrides, presentedSeries, seriesExample } from '@/lib/numberSeriesPresentation';
import { trackJobTypeUsage } from '@/lib/jobTypeUsage';
import { dismissDispatch as _dismissDispatch } from '@/lib/dismissDispatch';
import { dispatchRemovalRequiresCancellation } from '@/lib/dismissDispatchCore';
import {
  changeDispatchLoads,
  staffCancelDispatch as _staffCancelDispatch,
  staffCreateDispatch as _staffCreateDispatch,
  staffUpdateDispatch as _staffUpdateDispatch,
  cancelRetainedCreation,
  DispatchCreationCoordinator,
  ExecuteUnitOptions,
  mintDispatchId,
  getDispatchCallableInvoker,
  createServiceWorkWorkflow,
  executeServiceWorkWorkflow,
  cancelServiceWorkWorkflow,
  canonicalJobTypeIdForServiceType,
  evaluateSplitBblPlan,
  type ServiceWorkWorkflowState,
  type SplitLoadPlanInput,
  createProjectWorkflow,
  executeCreateProjectWorkflow,
  cancelCreateProjectWorkflow,
  type CreateProjectWorkflowState,
  type FirestoreProjectWriter,
  type ProjectDataInput,
  issueStaffDispatchBatch,
} from '@/lib/staffWriteDispatch';
import { hasCapability, isPlatformAdmin } from '@/lib/auth';
import {
  filterTicketsForCompany,
  invoiceBelongsToCompany,
  planInvoiceLookup,
  planTicketFetch,
  scopeCompanyId,
} from '@/lib/ticketCompanyLookup';

// ─── Types ───────────────────────────────────────────────────────────────────

interface ApprovedDriver {
  key: string;           // drivers/approved record key (canonical UUID OR legacy passcodeHash)
  driverId?: string;     // immutable canonical driver id (preferred join key)
  legacyAliases?: string[]; // governed legacy hashes/ids bound to this driver
  displayName: string;
  legalName?: string;    // Real name from registration (e.g. "Michael Burger")
  loginAlias?: string;   // Login/username (drivers/approved `name`) — NEVER displayed; used only to guard displayName against login leakage
  active?: boolean;
  companyId?: string;
  companyName?: string;
  assignedRoutes?: string[];
  phone?: string;        // From profile subpath (WB S settings)
  onShift?: boolean;     // Live shift status from driver_shifts
  shiftPlan?: Record<string, PlannedShift>;
  usualShift?: 'day' | 'night';
  weeklyDaysOff?: number[];
}

interface DispatchJob {
  dispatchLoadGroupId?: string;
  ticketSeriesId?: string;
  invoiceSeriesId?: string;
  reassignedTo?: string;
  id?: string;
  driverId?: string;
  // Tenant stamp (7/9): present on WB-T-era dispatch docs; legacy docs may
  // lack it (treated as liquid-gold's by docBelongsToTenant).
  companyId?: string;
  driverHash: string;
  driverName: string;
  driverFirstName?: string;  // First name from legalName (privacy — don't expose logins)
  wellName: string;
  ndicWellName?: string;  // Full NDIC name (e.g. "GABRIEL 1-36-25H")
  operator?: string;
  route?: string;
  jobType: 'pw' | 'service';
  jobTypeId?: string;
  serviceType?: string;
  packageId?: string;  // Job package ID (e.g. 'water-hauling', 'aggregate')
  packetRevision?: number;
  status: 'pending' | 'pending_approval' | 'accepted' | 'in_progress' | 'paused' | 'completed' | 'cancelled' | 'declined' | 'dismissed';
  notes?: string;
  priority: number;
  assignedAt: any;  // Firestore Timestamp
  assignedBy: string;
  completedAt?: any;
  // Decline fields — written by WB T when driver declines
  declinedAt?: any;
  declineReason?: string;
  declinedBy?: string;
  estimatedPullTime?: string;
  currentLevel?: string;
  flowRate?: string;
  disposal?: string;  // Pre-assigned SWD disposal location
  disposalLat?: number;
  disposalLng?: number;
  disposalApiNo?: string;
  disposalLegalDesc?: string;
  disposalCounty?: string;
  loadCount?: number;  // Number of loads for this well (default 1)
  loadsCompleted?: number;  // How many loads finished so far
  serviceGroupId?: string;  // Links multi-driver service work dispatches
  requestedDrivers?: number; // Advisory staffing target; not a cap
  staffBatchId?: string;  // One intentional multi-well assignment action
  assignedDrivers?: string[];  // Crew list for multi-driver service work (denormalized)
  // Load transfer fields
  type?: 'dispatch' | 'transfer';
  transferFromDriver?: string;
  transferFromDriverHash?: string;
  sourceInvoiceDocId?: string;
  sourceInvoiceNumber?: string;
  intendedDriverHash?: string;
  intendedDriverName?: string;
  // Why the driver requested transfer — written by sender's TransferModal
  // (one of the standardized reasons or trimmed Other text). Surfaced on
  // pending-approval transfer cards so the dispatcher knows why the load
  // is moving before they reassign.
  transferReason?: string;
  // Driver stage — written by WB T at each state transition
  driverStage?: 'en_route_pickup' | 'on_site_pickup' | 'en_route_dropoff' | 'on_site_dropoff' | 'paused' | 'completed';
  driverDest?: string;  // Where driver is heading (well name or SWD name)
  stageUpdatedAt?: any;
  // Driver GPS — written by WB T updateDriverStage() for Dashboard ETA
  driverLat?: number;
  driverLng?: number;
  driverGpsAt?: string;
  // Service work fields
  disposalName?: string;  // LEGACY — old SW docs used this. New ones write `disposal`
  onsiteBy?: string;  // Scheduled Service Work arrival time
  // Live job info — written by WB T as driver progresses
  invoiceNumber?: string;  // Invoice # for this dispatch (i+t mode)
  ticketNumber?: string;  // Ticket # for this dispatch (s_t mode)
  hauledTo?: string;  // Current drop-off destination (driver may change mid-job)
  totalBBL?: number;  // Total BBLs hauled (written on job complete)
  // Driver-initiated job tracking (liveDispatchSync)
  source?: 'driver';  // Present when driver started the job (not dispatched)
  builderOwnership?: { kind?: string };
  invoiceDocId?: string;  // Firestore invoice doc ID
  removalRevision?: number;
  removalState?: string;
  // Project link
  projectId?: string;  // Links this dispatch to a project
  // Split ticket fields
  splitGroupId?: string;  // Links split ticket jobs (A→B→C chain)
  splitSequence?: number;  // 1=first job, 2=second, etc.
  splitTotal?: number;     // Total legs in the chain — maintained by dashboard
                           // creation + dashboard:addSplitLeg CF when a field-
                           // added leg increments the chain.
  bbls?: number;           // Per-leg planned BBLs (optional). Used as the
                           // pre-fill for the driver's form on accept.
  // Heavy water flag
  isHeavyWater?: boolean;  // 10+ lb heavy water — separate billing rate
}

// ─── Project Types ────────────────────────────────────────────────────────

interface ProjectUpdate {
  text: string;
  author: string;
  shift: 'day' | 'night';
  timestamp: string;           // ISO
}

interface Project {
  id?: string;
  revision?: number;
  name: string;
  wellNames: string[];
  operatorName: string;
  companyId?: string;
  createdBy: string;
  createdAt: any;
  startDate: string;           // ISO date
  projectedEndDate?: string;   // ISO date
  actualEndDate?: string;
  status: 'active' | 'paused' | 'completed' | 'cancelled';
  cancelReason?: string;
  jobType?: 'service' | 'pw';  // Default: 'service' (99% of projects are SW)
  serviceType?: string;        // e.g. 'Flowback', 'Rig Move', 'Mud Move'
  notes?: string;              // Job description (editable)
  requiredBarrels?: number;    // Authoritative target; never inferred from load count
  plannedLoads?: number;       // Scheduling estimate only
  requestedDrivers?: number;  // Staffing target, never an assignment cap
  ticketSeriesId?: string;
  invoiceSeriesId?: string;
  updates?: ProjectUpdate[];   // Shift handoff log
  dayDriverHashes?: string[];  // Day shift drivers
  nightDriverHashes?: string[];// Night shift drivers
  dayDriverIds?: string[];     // Canonical IDs for secure driver project access
  nightDriverIds?: string[];
  driverSchedule: { [isoDate: string]: string[] }; // date -> driverHashes (legacy)
  driverDisposals?: { [driverHash: string]: { name: string; lat?: number; lng?: number } }; // Per-driver SWD assignment
}

interface ProjectInvoice {
  id: string;
  invoiceNumber?: string;
  driverName?: string;
  wellName?: string;
  totalBarrels?: number;
  createdAt: any;
  status?: string;
  ticketCount?: number;
}

interface ProjectLoadDraft {
  driverHash: string;
  pickup: string;
  dropoff: string;
  loadCount: number;
  splitTicket: boolean;
  pickupBbls: string;
  deliveryBbls: string;
}


/** Read a navigable-state param from the CURRENT url on first client render, so a
 *  reload restores the exact location instead of the default. SSR-safe (null on server). */
function readInitialParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get(key);
  return v && v.length ? v : null;
}

function formatDispatchTime(ts: any): string {
  if (!ts) return '--';
  try {
    const date = ts.toDate ? ts.toDate() : new Date(ts);
    return date.toLocaleString('en-US', {
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '--';
  }
}

function timeAgo(ts: any): string {
  if (!ts) return '';
  try {
    const date = ts.toDate ? ts.toDate() : (ts.seconds ? new Date(ts.seconds * 1000) : new Date(ts));
    if (isNaN(date.getTime())) return '';
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 0) return 'just now';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    const days = Math.floor(hrs / 24);
    return `${days}d`;
  } catch {
    return '';
  }
}

/** Per-row assignment presentation for the Well Queue. */
type RowAssignment =
  | { state: 'assigned_not_started' | 'assigned_started'; driver: string; job: DispatchJob; status: string }
  | null;

// ─── Main Component ──────────────────────────────────────────────────────────

function DispatchPageInner() {
  const { user, loading, userCompany, operatingCompanyId } = useAuth();
  // WB owners have no company on their login. Their header selection still
  // scopes what Dispatch displays; an empty selection is the explicit all view.
  const viewedCompanyId = resolveViewedCompanyId(user?.companyId, operatingCompanyId, isPlatformAdmin(user));
  const [independentJobPackage, setIndependentJobPackage] = useState<{ companyId: string; active: boolean; onlyIndependent: boolean; failed?: boolean } | null>(null);
  const [independentDispatchAccess, setIndependentDispatchAccess] = useState<{ companyId: string; enabled: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!viewedCompanyId) {
      setIndependentDispatchAccess(null);
      return () => { cancelled = true; };
    }
    // The backend determines the trusted tenant and whether this is an
    // Independent Dispatch customer or an approved outside-contractor company.
    setIndependentDispatchAccess(null);
    if (!user || !hasCapability(user, 'createDispatch') || !hasCapability(user, 'manageDrivers')) {
      return () => { cancelled = true; };
    }
    void getExternalDeliveryAccess().then(access => {
      if (!cancelled) setIndependentDispatchAccess({
        companyId: viewedCompanyId,
        enabled: access.companyId === viewedCompanyId && access.enabled,
      });
    }).catch(() => {
      if (!cancelled) setIndependentDispatchAccess({ companyId: viewedCompanyId, enabled: false });
    });
    return () => { cancelled = true; };
  }, [viewedCompanyId, user]);
  const router = useRouter();
  const dispatchPathname = usePathname();
  const independentOnly = Boolean(user?.companyId && independentJobPackage?.companyId === user.companyId && independentJobPackage.onlyIndependent);
  useEffect(() => {
    if (independentOnly) router.replace('/dispatch/independent');
  }, [independentOnly, router]);

  // Capability gate for ALL dispatch mutations. The Dispatch tab is visible to
  // any role with `viewDispatch` (e.g. `viewer`), but only `createDispatch`
  // roles may write. Rather than gate dozens of scattered buttons, every
  // mutation is funneled through these guarded wrappers: a view-only user gets
  // a clear message and the callable is never invoked. The server enforces the
  // same rule; this removes the misleading always-failing buttons in the UI.
  const canCreateDispatch = hasCapability(user, 'createDispatch');
  const DISPATCH_VIEW_ONLY_MSG =
    'You have view-only dispatch access — ask an admin for dispatch permissions to make changes.';
  const ensureCanCreateDispatch = () => {
    if (!canCreateDispatch) throw new Error(DISPATCH_VIEW_ONLY_MSG);
  };
  // Early-return guard (with a visible message) for the direct-Firestore project
  // handlers, which don't go through the dispatch callable wrappers above. Keeps
  // Projects/driver-disposal writes behind the same createDispatch capability.
  const guardCreateDispatch = () => {
    if (!canCreateDispatch) {
      setMessage(DISPATCH_VIEW_ONLY_MSG);
      setTimeout(() => setMessage(''), 5000);
      return false;
    }
    return true;
  };

  // Session-owned creation coordinator (per-session/tab isolation, UID + companyId scoped)
  const sessionTenantId = user?.companyId || userCompany?.id || undefined;
  const sessionUserId = user?.uid || undefined;
  const coordinatorRef = useRef<DispatchCreationCoordinator | null>(null);
  const sessionKey = `${sessionUserId || 'anon'}::${sessionTenantId || 'nocompany'}`;

  if (!coordinatorRef.current || coordinatorRef.current.sessionKey !== sessionKey) {
    if (coordinatorRef.current) {
      coordinatorRef.current.resetAuthenticatedSession(sessionTenantId, sessionUserId);
    }
    coordinatorRef.current = new DispatchCreationCoordinator({
      tenantId: sessionTenantId,
      userId: sessionUserId,
    });
  }
  const coordinator = coordinatorRef.current;

  useEffect(() => {
    return () => {
      coordinatorRef.current?.clearAll();
    };
  }, []);

  const cancelScopedCreation = (actionScopeOrId?: string) => {
    cancelRetainedCreation(actionScopeOrId, coordinator);
  };
  const beginAction = (scope: string, actionId?: string) => {
    return coordinator.beginAction({
      actionId,
      actionScope: scope,
      tenantId: sessionTenantId,
      userId: sessionUserId,
    });
  };
  const finalizeAction = (actionId: string) => {
    coordinator.finalizeAction(actionId);
  };

  const staffCreateDispatch = (record: Record<string, unknown>, options?: ExecuteUnitOptions, useBuilderSeries = true) => {
    ensureCanCreateDispatch();
    // For platform admins, resolve the target from the selected roster driver.
    // The callable independently validates company, driver, well and packet.
    const target = dispatchCreateTargetForAssignment(isPlatformAdmin(user), record, drivers);
    const selectedSeries = builderSeriesOverrides({actionScope: options?.actionScope, useBuilderSeries,
      ticketId: ticketSeriesOverride, invoiceId: invoiceSeriesOverride});
    return _staffCreateDispatch({ ...record, ...selectedSeries, ...target }, {
      ...options,
      coordinator,
      tenantId: sessionTenantId,
      userId: sessionUserId,
    });
  };
  const staffUpdateDispatch = (dispatchId: string, record: Record<string, unknown>) => {
    ensureCanCreateDispatch();
    return _staffUpdateDispatch(dispatchId, record);
  };
  const staffCancelDispatch = (dispatchId: string) => {
    ensureCanCreateDispatch();
    return _staffCancelDispatch(dispatchId);
  };
  const toggleBoardCrew = async (member: BoardCrewMember) => {
    ensureCanCreateDispatch();
    if (user?.role === 'demo_viewer' || !member.removable) throw new Error(member.reason || 'This crew assignment cannot be changed here.');
    const current = dispatches.find(job => job.id === member.dispatchId);
    if (!current || !isActiveDispatchCard(current) || current.companyId !== viewedCompanyId)
      throw new Error('This assignment changed. Refresh the board before changing its crew.');
    const revision = Number.isSafeInteger(current.removalRevision) ? current.removalRevision! : 0;
    const productionIntent = current.jobType === 'pw' ? member.productionCancellation : undefined;
    if (revision !== member.removalRevision || (current.jobType === 'pw' && !productionIntent))
      throw new Error('Assignment state changed. Refresh before retrying.');
    const retained = crewRemovalAttempts.current.get(member.dispatchId);
    const attempt = retained?.revision === revision && retained.productionIntent === productionIntent
      ? retained : { revision, operationId: crypto.randomUUID(), productionIntent };
    crewRemovalAttempts.current.set(member.dispatchId, attempt);
    try {
      const call = httpsCallable<{ dispatchId: string; expectedRevision: number; operationId: string; productionIntent?: ProductionCancellation },
        { result: 'cancelled' | 'after_current_load' | 'undone' | 'already_applied'; revision: number }>(getFirebaseFunctions(), 'staffSetDispatchRemoval');
      const result = (await call({ dispatchId: member.dispatchId, expectedRevision: revision, operationId: attempt.operationId,
        ...(productionIntent ? { productionIntent } : {}) })).data;
      crewRemovalAttempts.current.delete(member.dispatchId);
      setMessage(result.result === 'cancelled' ? 'Untouched crew assignment cancelled.'
        : result.result === 'after_current_load' ? productionIntent
          ? 'The current load stays assigned. Subsequent loads will be cancelled when it closes.'
          : 'Driver will finish the current load, then leave this job.'
          : result.result === 'undone' ? 'Crew removal undone.' : 'Crew change already saved.');
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Crew change failed.';
      if (/stale_removal_revision|boundary_already_passed|terminal_dispatch|removal_family_contract_required|production_load_state_changed/.test(text)) {
        crewRemovalAttempts.current.delete(member.dispatchId);
        throw new Error('Crew or ticket state changed. Refresh the board and review this job.');
      }
      throw error;
    }
  };
  const dismissDispatch = (dispatchId: string, reason?: string) => {
    ensureCanCreateDispatch();
    return _dismissDispatch(dispatchId, reason);
  };

  // Data state
  const [wells, setWells] = useState<WellResponse[]>([]);
  const [dispatchPlanningLoadBbls, setDispatchPlanningLoadBbls] = useState(140);
  const [routes, setRoutes] = useState<string[]>([]);
  // WB‑M vc58 parity: ONE shared client clock (useSharedNow). Every surface
  // (badge / Current Level (Est.) column / view filters / TTP / counts / sort / the
  // Assign & Reassign modals) recomputes the estimate at this single `asOfMs` so they
  // always agree. Foreground/resume recomputes immediately. Client-only recompute — it
  // never writes changing levels back to Firebase.
  const asOfMs = useSharedNow();
  // Checkpoint 3: detachable panes. Dock preference is a per-viewer convenience
  // persisted to localStorage (never customer data). Start docked on the server
  // render, then restore the saved preference on the client (avoids SSR mismatch).
  const [queueDetached, setQueueDetached] = useState(false);
  const [jobsDetached, setJobsDetached] = useState(false);
  useEffect(() => {
    try {
      const desktopPopout = window.matchMedia('(min-width: 1280px) and (min-height: 900px)').matches;
      setQueueDetached(desktopPopout && localStorage.getItem('wb.dispatch.queueDetached') === '1');
      setJobsDetached(desktopPopout && localStorage.getItem('wb.dispatch.jobsDetached') === '1');
    } catch { /* storage unavailable — stay docked */ }
  }, []);
  const dockQueue = useCallback((v: boolean) => {
    setQueueDetached(v);
    try { localStorage.setItem('wb.dispatch.queueDetached', v ? '1' : '0'); } catch { /* ignore */ }
  }, []);
  const dockJobs = useCallback((v: boolean) => {
    setJobsDetached(v);
    try { localStorage.setItem('wb.dispatch.jobsDetached', v ? '1' : '0'); } catch { /* ignore */ }
  }, []);
  const [allDrivers, setDrivers] = useState<ApprovedDriver[]>([]);
  const [allDispatches, setDispatches] = useState<DispatchJob[]>([]);
  const drivers = useMemo(() => allDrivers.filter(d => docBelongsToTenant(d.companyId, viewedCompanyId)), [allDrivers, viewedCompanyId]);
  const dispatches = useMemo(() => allDispatches.filter(d => docBelongsToTenant(d.companyId, viewedCompanyId)), [allDispatches, viewedCompanyId]);
  // True once the Active Jobs dispatch subscription has delivered its first real
  // dataset. Distinguishes "no jobs yet loaded" (initial []) from "loaded, zero
  // jobs" so expanded-group restore never prunes against a still-loading empty set.
  const [dispatchesLoaded, setDispatchesLoaded] = useState(false);
  const [dataLoading, setDataLoading] = useState(true);
  const [driversLoading, setDriversLoading] = useState(true);
  // Governed shift-dot state (green/red/gray) via the staff batched resolve callable.
  const [shiftResults, setShiftResults] = useState<Map<string, ShiftResolveResult>>(new Map());
  const [shiftResolvedCompany, setShiftResolvedCompany] = useState<string | null>(null);
  const [shiftLoading, setShiftLoading] = useState(true);
  const [shiftError, setShiftError] = useState(false);
  const [readErrors, setReadErrors] = useState<{ drivers?: string; wells?: string; operatorCatalog?: string; dispatches?: string }>({});
  // True when the authoritative live-status read failed for the whole queue.
  // A failed read is a QUEUE-LEVEL UNAVAILABLE state — never 80 individual
  // Needs-Data classifications.
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  // Cold-start guard: do not show counts (which would falsely read 0 / all
  // Needs-Data) until authentication resolved, the first well load completed,
  // and the authoritative status source is available.
  const queueReady = !loading && !dataLoading && !statusUnavailable && wells.length > 0;

  // UI state — initialized from the URL so a browser reload restores the exact
  // authorized location (Well Queue tab/filter/search), never the default view.
  const [search, setSearch] = useState(() => readInitialParam('q') ?? '');
  const [routeFilter, setRouteFilter] = useState<string>(() => readInitialParam('route') ?? 'all');
  // Primary actionable-queue view (default: wells that need pulling now).
  const [queueView, setQueueView] = useState<QueueView>(() => {
    const v = readInitialParam('view');
    return (v === 'needs-pull' || v === 'next-24h' || v === 'all' || v === 'needs-data') ? v : 'needs-pull';
  });
  // Z Fold recovery — collapsed-queue + stacked-layout UI state.
  const [wellQueueExpanded, setWellQueueExpanded] = useState(true);
  const [stackedLayout, setStackedLayout] = useState(isStackedDispatchLayout);
  const [message, setMessage] = useState('');
  const [pwDispatchError, setPwDispatchError] = useState('');
  const [demoWellReadiness, setDemoWellReadiness] = useState<Record<string, boolean>>({});

  // Assign modal state (single-well PW)
  // showAssignModal removed — PW card is always visible, assignTarget fills it
  const [assignTarget, setAssignTarget] = useState<WellResponse | null>(null);
  const [assignWellSearch, setAssignWellSearch] = useState('');
  const [assignDriverHash, setAssignDriverHash] = useState('');
  const [assignNotes, setAssignNotes] = useState('');
  const [assignDisposal, setAssignDisposal] = useState('');
  const [assignDisposalWell, setAssignDisposalWell] = useState<NdicWell | null>(null);
  const [assignLoadCount, setAssignLoadCount] = useState(1);
  const [builderChatRequest, setBuilderChatRequest] = useState<{ companyId: string; request: BoardJob } | null>(null);
  const [disposalSearch, setDisposalSearch] = useState('');
  const [disposalResults, setDisposalResults] = useState<NdicWell[]>([]);
  const [allFreshWaterDepots, setAllFreshWaterDepots] = useState<NdicWell[]>([]);
  const [allDisposals, setAllDisposals] = useState<NdicWell[]>([]);
  const [customCatalogLocations, setCustomCatalogLocations] = useState<Array<{ locationName: string; company: string; usageCount?: number; latitude?: number; longitude?: number }>>([]);
  const [allOperatorWells, setAllOperatorWells] = useState<NdicWell[]>([]);
  const [assignedBuilderOperators, setAssignedBuilderOperators] = useState<string[]>([]);
  const [builderOperator, setBuilderOperator] = useState('');
  const [managedSeries, setManagedSeries] = useState<NumberSeriesRow[]>([]);
  const [seriesDefaults, setSeriesDefaults] = useState<{ticket: string | null; invoice: string | null}>({ticket: null, invoice: null});
  const [seriesCustomerDefaults, setSeriesCustomerDefaults] = useState<Record<string, CustomerSeriesDefault>>({});
  const [ticketSeriesOverride, setTicketSeriesOverride] = useState('');
  const [invoiceSeriesOverride, setInvoiceSeriesOverride] = useState('');
  useEffect(() => {
    let mounted = true;
    setManagedSeries([]); setSeriesDefaults({ticket: null, invoice: null}); setSeriesCustomerDefaults({});
    setTicketSeriesOverride(''); setInvoiceSeriesOverride('');
    if (!MANAGED_SERIES_SERVICE_ENABLED || !viewedCompanyId || isPlatformAdmin(user)) return () => { mounted = false; };
    void listNumberSeries().then(result => {
      if (!mounted || result.companyId !== viewedCompanyId || !result.migrationReady) return;
      setManagedSeries(result.series.filter(row => row.active && row.companyId === viewedCompanyId));
      setSeriesDefaults({ticket: result.ticketDefaultSeriesId, invoice: result.invoiceDefaultSeriesId});
      setSeriesCustomerDefaults(result.customerDefaults || {});
    })
      .catch(() => { if (mounted) setManagedSeries([]); });
    return () => { mounted = false; };
  }, [viewedCompanyId, user]);
  const builderOperatorOptions = Array.from(new Set([
    ...assignedBuilderOperators,
    ...allOperatorWells.map(w => w.operator || ''),
  ].map(name => name.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const [assigning, setAssigning] = useState(false);

  // Multi-select dispatch state
  const [selectedWells, setSelectedWells] = useState<Map<string, number>>(new Map()); // wellName → load count
  const [bulkDriverHash, setBulkDriverHash] = useState('');
  const [bulkNotes, setBulkNotes] = useState('');
  const [bulkDisposal, setBulkDisposal] = useState('');
  const [bulkDisposalWell, setBulkDisposalWell] = useState<NdicWell | null>(null);
  const [bulkDisposalSearch, setBulkDisposalSearch] = useState('');
  const [bulkDisposalResults, setBulkDisposalResults] = useState<NdicWell[]>([]);
  const [bulkDispatching, setBulkDispatching] = useState(false);
  const autoDropoffScope = useRef('');
  useEffect(() => {
    if (!viewedCompanyId || !dispatchesLoaded || readErrors.dispatches || !allDisposals.length) return;
    const pickups = selectedWells.size ? [...selectedWells.keys()].sort() : assignTarget ? [assignTarget.wellName] : [];
    const scope = JSON.stringify([viewedCompanyId, pickups, builderOperator]);
    if (autoDropoffScope.current === scope) return;
    // Wait for a real pickup selection. An explicit clear/change stays manual
    // for this selection; later snapshots must not put an unwanted default back.
    if (!pickups.length) { autoDropoffScope.current = ''; return; }
    autoDropoffScope.current = scope;
    if (assignDisposalWell || assignDisposal || disposalSearch) return;
    const preferred = preferredDropoff({companyId:viewedCompanyId,wellNames:pickups,operator:assignTarget?.operator||builderOperator,catalog:allDisposals,jobs:dispatches});
    if (preferred) {setAssignDisposal(preferred.well_name);setAssignDisposalWell(preferred);setDisposalSearch('');setDisposalResults([]);}
  }, [viewedCompanyId, dispatchesLoaded, readErrors.dispatches, allDisposals, dispatches, selectedWells, assignTarget, builderOperator, assignDisposalWell, assignDisposal, disposalSearch]);


  // Service work form state
  const [swWellName, setSwWellName] = useState('');
  const [swDropoff, setSwDropoff] = useState('');
  const [swSplitABbls, setSwSplitABbls] = useState('');
  const [swSplitBBbls, setSwSplitBBbls] = useState('');
  const [swSplitBNotes, setSwSplitBNotes] = useState('');
  const [swHotWater, setSwHotWater] = useState(false);
  const [swPickupChoice, setSwPickupChoice] = useState<{ value: string; kind?: string; catalogId?: string } | null>(null);
  const [swServiceType, setSwServiceType] = useState('');
  const swCanChooseHotWater = canChooseHotWater(swServiceType, swWellName, swPickupChoice
    ? { name: swPickupChoice.value, kind: swPickupChoice.kind } : null);
  useEffect(() => { setSwHotWater(false); }, [swServiceType, swWellName, swPickupChoice?.catalogId]);
  useEffect(() => { if (swPickupChoice && swPickupChoice.value !== swWellName) setSwPickupChoice(null); }, [swWellName, swPickupChoice]);
  const [swDemoBbls, setSwDemoBbls] = useState('60');
  const [swOnsiteBy, setSwOnsiteBy] = useState('');
  const [swOnsiteByDraft, setSwOnsiteByDraft] = useState(false);
  const [swOnsiteByInputKey, setSwOnsiteByInputKey] = useState(0);
  const [swKeyboardDateInput, setSwKeyboardDateInput] = useState(false);
  const [swNotes, setSwNotes] = useState('');
  const [swRequestedDrivers, setSwRequestedDrivers] = useState('');
  const [pastedSwJobRequest, setPastedSwJobRequest] = useState('');
  const [swDriverHashes, setSwDriverHashes] = useState<Set<string>>(new Set());
  const [swSubmitting, setSwSubmitting] = useState(false);
  const [swWorkflow, setSwWorkflow] = useState<ServiceWorkWorkflowState>(() => createServiceWorkWorkflow());
  const [swSplitTicket, setSwSplitTicket] = useState(false);
  const [swHeavyWater, setSwHeavyWater] = useState(false);
  // Pre-dispatch extra split legs (C/D/E…). Companion to swSplitTicket:
  // when the dispatcher needs more than the implicit 2-leg chain, they
  // click "+ Add Split Job" and fill an editable card. Each entry
  // becomes one additional dispatch doc on submit, sharing the same
  // splitGroupId with monotonic splitSequence (3, 4, 5…) and splitTotal
  // updated everywhere atomically. NOT Multi-Haul. Cleared when
  // swSplitTicket toggles off or after a successful submit.
  type ExtraSplitLeg = { id: string; disposal: string; bbls: string; notes: string };
  const [swExtraSplitLegs, setSwExtraSplitLegs] = useState<ExtraSplitLeg[]>([]);
  const [swSplitLoadCount, setSwSplitLoadCount] = useState(1);
  const [swSplitLoadPlans, setSwSplitLoadPlans] = useState<SplitLoadPlanInput[]>([]);
  const [swError, setSwError] = useState<string | null>(null);
  const [customJobTypesList, setCustomJobTypesList] = useState<any[]>([]);

  useEffect(() => {
    // Mobile datetime-local pickers do not offer keyboard entry. Use one
    // keyboard-editable field on touch devices while retaining the picker icon.
    setSwKeyboardDateInput(navigator.maxTouchPoints > 0 || window.matchMedia('(any-pointer: coarse)').matches);
  }, []);

  // Add Pull modal state (shared component handles its own form state)
  const [showAddPullModal, setShowAddPullModal] = useState(false);

  // Builder tab state — persists across page visits
  const [builderTab, setBuilderTab] = useState<'pw' | 'sw' | 'water' | 'projects'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('dispatch_builder_tab');
      if (saved === 'pw' || saved === 'sw' || saved === 'water' || saved === 'projects') return saved;
    }
    return 'pw';
  });
  const handleBuilderTabChange = useCallback((tab: 'pw' | 'sw' | 'water' | 'projects') => {
    setBuilderTab(tab);
    localStorage.setItem('dispatch_builder_tab', tab);
  }, []);
  const [workspaceTab, setWorkspaceTab] = useState<'build' | 'queue' | 'jobs'>(() => {
    const tab = readInitialParam('tab');
    return tab === 'jobs' || tab === 'completed' || tab === 'cancelled' || tab === 'projects' ? 'jobs'
      : tab === 'queue' ? 'queue' : 'build';
  });
  const [boardMode, setBoardMode] = useState<'overview' | 'detail' | 'builder'>(() => readInitialParam('tab') ? 'detail' : 'overview');
  const [boardFocus, setBoardFocus] = useState<string | null>(null);
  const [chatDetailsError, setChatDetailsError] = useState('');
  const [chatJobTypes, setChatJobTypes] = useState<Record<string, string>>({});
  const [availableDropoffs, setAvailableDropoffs] = useState<Record<string, NdicWell | null>>({});
  const [boardCompleted, setBoardCompleted] = useState(false);
  const [expandedBuilder,setExpandedBuilder]=useState(false);
  const [showBoardExceptions,setShowBoardExceptions]=useState(false);
  const [demoTourTarget, setDemoTourTarget] = useState<string | null>(null);
  const [demoTourPointer, setDemoTourPointer] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const demoTourRun = useRef(0);
  const demoTourRunning = useRef(false);
  useEffect(() => () => { demoTourRun.current += 1; }, []);
  useEffect(() => {
    if (!demoTourTarget) { setDemoTourPointer(null); return; }
    const target = document.querySelector(`[data-demo-builder-target="${demoTourTarget}"]`);
    if (target) {
      const rect = target.getBoundingClientRect();
      if (rect.top < 90 || rect.bottom > window.innerHeight - 70) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    const update = () => {
      const element = document.querySelector(`[data-demo-builder-target="${demoTourTarget}"]`);
      if (!element) return;
      const rect = element.getBoundingClientRect();
      setDemoTourPointer({
        x: rect.left, y: rect.top, width: rect.width, height: rect.height,
      });
    };
    const frame = window.requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [demoTourTarget]);
  // Edit dispatch modal state (shared for PW + SW)
  const [editSwJob, setEditSwJob] = useState<DispatchJob | null>(null);
  const [editSwNotes, setEditSwNotes] = useState('');
  const [editSwRequestedDrivers, setEditSwRequestedDrivers] = useState('');
  const [editSwWellName, setEditSwWellName] = useState('');
  const [editSwAddDriverHashes, setEditSwAddDriverHashes] = useState<Set<string>>(new Set());
  const [editSwSaving, setEditSwSaving] = useState(false);
  // PW-specific fields on edit modal
  const [editPwDisposal, setEditPwDisposal] = useState('');
  const [editPwDisposalResults, setEditPwDisposalResults] = useState<NdicWell[]>([]);
  const [editPwShowDisposalDropdown, setEditPwShowDisposalDropdown] = useState(false);
  const [editPwSplitLoads, setEditPwSplitLoads] = useState(1);
  const [editPwSplitDriver, setEditPwSplitDriver] = useState('');
  // SW-specific edit fields
  const [editSwDisposal, setEditSwDisposal] = useState('');
  const [editSwDisposalResults, setEditSwDisposalResults] = useState<NdicWell[]>([]);
  const [editSwShowDisposalDropdown, setEditSwShowDisposalDropdown] = useState(false);
  const [editSwOnsiteBy, setEditSwOnsiteBy] = useState('');

  // Reassign declined job state
  const [reassignJob, setReassignJob] = useState<DispatchJob | null>(null);
  const [reassignDriverHash, setReassignDriverHash] = useState('');
  const [reassigning, setReassigning] = useState(false);
  const [reassignError, setReassignError] = useState('');
  const [reassignLoads, setReassignLoads] = useState(0); // 0 = all loads
  // 'declined' = classic reassign of a declined/cancelled job (new dispatch);
  // 'in_place' = reassign an assigned-but-not-started dispatch by UPDATING the
  // SAME dispatch identity (never mint a duplicate dispatch/invoice/job).
  const [reassignMode, setReassignMode] = useState<'declined' | 'in_place'>('declined');

  // Right panel tab
  const searchParams = useSearchParams();
  const [rightPanelTab, setRightPanelTab] = useState<'jobs' | 'completed' | 'cancelled' | 'projects'>(() => {
    const tab = readInitialParam('tab');
    return tab === 'completed' || tab === 'cancelled' || tab === 'projects' ? tab : 'jobs';
  });
  const [highlightJobId, setHighlightJobId] = useState<string | null>(null);

  // Handle URL params from notification deep links (e.g., ?tab=completed&highlight=abc123)
  useEffect(() => {
    const tab = searchParams.get('tab');
    const highlight = searchParams.get('highlight');
    if (tab) setBoardMode('detail');
    if (tab === 'jobs' || tab === 'completed' || tab === 'cancelled' || tab === 'projects') setWorkspaceTab('jobs');
    else if (tab === 'queue') setWorkspaceTab('queue');
    if (tab === 'completed') {
      setRightPanelTab('completed');
      if (highlight) setHighlightJobId(highlight);
    } else if (tab === 'cancelled') {
      setRightPanelTab('cancelled');
    } else if (tab === 'projects') {
      setRightPanelTab('projects');
    }
  }, [searchParams]);

  // Projects state
  const [allProjects, setProjects] = useState<Project[]>([]);
  const projects = useMemo(() => allProjects.filter(p => docBelongsToTenant(p.companyId, viewedCompanyId)), [allProjects, viewedCompanyId]);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  useEffect(() => { setSelectedProject(null); }, [viewedCompanyId]);
  const detailProjectId = boardFocus
    ? boardFocus.startsWith('project:') ? boardFocus.slice(8) : undefined
    : selectedProject?.id;
  const [projectInvoices, setProjectInvoices] = useState<ProjectInvoice[]>([]);
  const [projectInvoiceState, setProjectInvoiceState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [projectDispatchState, setProjectDispatchState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [boardProjectHauls, setBoardProjectHauls] = useState<Record<string, { hauled: number; complete: boolean }>>({});
  const crewRemovalAttempts = useRef(new Map<string, { revision: number; operationId: string; productionIntent?: ProductionCancellation }>());
  const crewAddAttempts = useRef(new Map<string, string>());
  const boardProjectIdsKey = JSON.stringify(projects.filter(project => project.status === 'active' && project.id).map(project => project.id).sort());
  const [projectDispatches, setProjectDispatches] = useState<DispatchJob[]>([]);
  const [newProjectName, setNewProjectName] = useState('');
  const [editingProject, setEditingProject] = useState<{ id: string; revision: number } | null>(null);
  const projectEditAttempt = useRef<{ key: string; operationId: string } | null>(null);
  const [newProjectWells, setNewProjectWells] = useState<string[]>([]);
  const [newProjectOperator, setNewProjectOperator] = useState('');
  const [allOperators, setAllOperators] = useState<NdicOperator[]>([]);
  const [operatorSuggestions, setOperatorSuggestions] = useState<NdicOperator[]>([]);
  const [newProjectNotes, setNewProjectNotes] = useState('');
  const [newProjectBarrels, setNewProjectBarrels] = useState('');
  const [newProjectPlannedLoads, setNewProjectPlannedLoads] = useState('');
  const [newProjectRequestedDrivers, setNewProjectRequestedDrivers] = useState('');
  const [pastedJobRequest, setPastedJobRequest] = useState('');
  const [newProjectEndDate, setNewProjectEndDate] = useState('');
  const [newProjectDriverHashes, setNewProjectDriverHashes] = useState<Set<string>>(new Set());
  const [builderShiftDate, setBuilderShiftDate] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  const [newProjectDriverDisposals, setNewProjectDriverDisposals] = useState<{ [hash: string]: { name: string; lat?: number; lng?: number } }>({});
  const [newProjectJobType, setNewProjectJobType] = useState<'service' | 'pw'>('service');
  const [newProjectServiceType, setNewProjectServiceType] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectWorkflow, setProjectWorkflow] = useState<CreateProjectWorkflowState>(() => createProjectWorkflow());
  const [projectWellSearch, setProjectWellSearch] = useState('');
  const requestSuggestions = useMemo(() => parseJobRequest(pastedJobRequest, {
    wells: allOperatorWells.map(row => row.well_name),
    disposals: allDisposals.map(row => row.well_name),
    operators: allOperators.map(row => row.name),
  }), [pastedJobRequest, allOperatorWells, allDisposals, allOperators]);
  function applySwJobRequestSuggestions() {
    if (!pastedSwJobRequest.trim() || pastedSwJobRequest.length > 4000) return;
    if (swRequestSuggestions.pickup && !swSplitTicket) setSwWellName(previous => fillEmptyDraftField(previous, swRequestSuggestions.pickup));
    if (swRequestSuggestions.disposal) setSwDropoff(previous => fillEmptyDraftField(previous, swRequestSuggestions.disposal));
    if (swRequestSuggestions.operator) setBuilderOperator(previous => fillEmptyDraftField(previous, swRequestSuggestions.operator));
    if (swRequestSuggestions.serviceType) setSwServiceType(previous => fillEmptyDraftField(previous, swRequestSuggestions.serviceType));
    if (swRequestSuggestions.onsiteBy) setSwOnsiteBy(previous => fillEmptyDraftField(previous, swRequestSuggestions.onsiteBy));
    if (swRequestSuggestions.requestedDrivers != null) setSwRequestedDrivers(previous => fillEmptyDraftField(previous, swRequestSuggestions.requestedDrivers));
    setMessage('Service Work suggestions applied to empty fields. Review pickup, drop-off, crew and load details before dispatching.');
  }

  function applyJobRequestSuggestions() {
    if (!pastedJobRequest.trim() || pastedJobRequest.length > 4000 || editingProject) return;
    if (requestSuggestions.name) setNewProjectName(previous => fillEmptyDraftField(previous, requestSuggestions.name));
    if (requestSuggestions.operator) setNewProjectOperator(previous => fillEmptyDraftField(previous, requestSuggestions.operator));
    if (requestSuggestions.pickup && newProjectWells.length === 0) setNewProjectWells([requestSuggestions.pickup]);
    if (requestSuggestions.requiredBarrels != null) setNewProjectBarrels(previous => fillEmptyDraftField(previous, requestSuggestions.requiredBarrels));
    if (requestSuggestions.plannedLoads != null) setNewProjectPlannedLoads(previous => fillEmptyDraftField(previous, requestSuggestions.plannedLoads));
    if (requestSuggestions.requestedDrivers != null) setNewProjectRequestedDrivers(previous => fillEmptyDraftField(previous, requestSuggestions.requestedDrivers));
    if (requestSuggestions.endDate) setNewProjectEndDate(previous => fillEmptyDraftField(previous, requestSuggestions.endDate));
    setMessage('Suggestions applied only to empty fields. Review all job details before creating.');
  }

  function openProjectEditor(project: Project) {
    if (!project.id || !guardCreateDispatch()) return;
    projectEditAttempt.current = null;
    setEditingProject({ id: project.id, revision: project.revision || 0 });
    setNewProjectName(project.name || '');
    setNewProjectOperator(project.operatorName || '');
    setNewProjectNotes(project.notes || '');
    setNewProjectBarrels(project.requiredBarrels == null ? '' : String(project.requiredBarrels));
    setNewProjectPlannedLoads(project.plannedLoads == null ? '' : String(project.plannedLoads));
    setNewProjectRequestedDrivers(project.requestedDrivers == null ? '' : String(project.requestedDrivers));
    setNewProjectEndDate(project.projectedEndDate || '');
    setNewProjectWells(project.wellNames || []);
    setNewProjectServiceType(project.serviceType || '');
    setNewProjectJobType(project.jobType || 'service');
    setTicketSeriesOverride(project.ticketSeriesId || '');
    setInvoiceSeriesOverride(project.invoiceSeriesId || '');
    setBoardMode('detail'); setWorkspaceTab('build'); handleBuilderTabChange('projects');
  }

  async function saveProjectEdit() {
    if (!editingProject || creatingProject || !guardCreateDispatch()) return;
    const project = projects.find(row => row.id === editingProject.id);
    if (!project || (project.revision || 0) !== editingProject.revision) {
      setMessage('Error: This job changed. Reopen Edit job to review the latest version.'); return;
    }
    const requiredBarrels = newProjectBarrels.trim() ? Number(newProjectBarrels) : null;
    const plannedLoads = newProjectPlannedLoads.trim() ? Number(newProjectPlannedLoads) : null;
    const requestedDrivers = newProjectRequestedDrivers.trim() ? Number(newProjectRequestedDrivers) : null;
    if (requiredBarrels !== null && (!Number.isFinite(requiredBarrels) || requiredBarrels <= 0 || requiredBarrels > 1000000)) {
      setMessage('Error: Enter a valid required barrel target.'); return;
    }
    if (plannedLoads !== null && (!Number.isInteger(plannedLoads) || plannedLoads < 1 || plannedLoads > 10000)) {
      setMessage('Error: Enter a valid estimated load count.'); return;
    }
    if (requestedDrivers !== null && (!Number.isSafeInteger(requestedDrivers) || requestedDrivers < 1 || requestedDrivers > 100)) {
      setMessage('Error: Enter a requested driver count from 1 to 100.'); return;
    }
    if ((!newProjectBarrels.trim() && project.requiredBarrels != null)
      || (!newProjectPlannedLoads.trim() && project.plannedLoads != null)
      || (!newProjectRequestedDrivers.trim() && project.requestedDrivers != null)) {
      setMessage('Error: Keep existing barrel and load values or enter replacements; clearing them is not supported.'); return;
    }
    // The governed callable accepts only these parent fields. Existing crew,
    // locations and service-type controls remain read-only during Edit mode.
    const patch: Record<string, string | number | null> = {
      name: newProjectName.trim(), operatorName: newProjectOperator.trim(),
      notes: newProjectNotes.trim() || null, projectedEndDate: newProjectEndDate || null,
    };
    if (requiredBarrels !== null) patch.requiredBarrels = requiredBarrels;
    if (plannedLoads !== null) patch.plannedLoads = plannedLoads;
    if (requestedDrivers !== null) patch.requestedDrivers = requestedDrivers;
    const attemptKey = JSON.stringify([editingProject.id, editingProject.revision, patch]);
    if (projectEditAttempt.current?.key !== attemptKey) {
      projectEditAttempt.current = { key: attemptKey, operationId: crypto.randomUUID() };
    }
    setCreatingProject(true);
    try {
      const result = await httpsCallable(getFirebaseFunctions(), 'staffReviseProject')({
        projectId: editingProject.id, expectedRevision: editingProject.revision,
        operationId: projectEditAttempt.current.operationId, patch,
      });
      const saved = result.data as { result?: string; remainingBbl?: number | null };
      setEditingProject(null);
      setMessage(saved.result === 'unchanged' ? 'No job changes to save.' : `Job updated. ${saved.remainingBbl ?? 'Unknown'} BBL remaining; assigned drivers will be notified.`);
      setWorkspaceTab('jobs'); setRightPanelTab('projects');
      setSelectedProject(project);
    } catch (error) {
      const code = (error as { message?: string }).message || '';
      setMessage(code.includes('stale_revision') ? 'Error: This job changed. Reopen Edit job to review the latest version.'
        : code.includes('target_below_completed_barrels') ? 'Error: Target cannot be below completed hauled BBL.'
        : `Error: Job edit was not saved. ${code}`);
    } finally { setCreatingProject(false); }
  }

  // Dynamic service types from job packages (falls back to hardcoded)
  const FALLBACK_SERVICE_TYPES = ['Hot Shot', 'Equipment Delivery', 'Tank Cleanout', 'Flowback', 'Frac Water', 'Fresh Water Tank Refill', 'Rig Move', 'Other'];
  const [dynamicServiceTypes, setDynamicServiceTypes] = useState<string[]>(FALLBACK_SERVICE_TYPES);
  const swRequestSuggestions = useMemo(() => parseJobRequest(pastedSwJobRequest, {
    wells: allOperatorWells.map(row => row.well_name),
    disposals: allDisposals.map(row => row.well_name),
    operators: allOperators.map(row => row.name),
    serviceTypes: dynamicServiceTypes,
  }), [pastedSwJobRequest, allOperatorWells, allDisposals, allOperators, dynamicServiceTypes]);
  // Map job type label → packageId (for stamping dispatch docs)
  const [jobTypeToPackageId, setJobTypeToPackageId] = useState<Record<string, string>>({});

  // Auth redirect — gated on auth resolution (no premature default redirect).
  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  // Governed shift dots: batch-resolve loaded drivers' canonical shift state via
  // staffResolveCompanyDriverShifts (server reads the client-denied authority). Refresh
  // on load, when the driver set changes, and every 60s so shift start/end reflects
  // without a logout. Error/absence → gray (never a false red).
  const driverCanonicalIds = useMemo(
    () => drivers.map(d => d.driverId || (typeof d.key === 'string' && d.key.includes('-') ? d.key : '')).filter(Boolean),
    [drivers],
  );
  useEffect(() => {
    if (!user || driversLoading) return;
    if (driverCanonicalIds.length === 0) { setShiftLoading(false); return; }
    let cancelled = false;
    const run = async () => {
      const r = await resolveCompanyDriverShifts(driverCanonicalIds);
      if (cancelled) return;
      setShiftResults(r.resultsByDriverId);
      setShiftResolvedCompany(r.companyId);
      setShiftError(r.error);
      setShiftLoading(false);
    };
    run();
    const timer = setInterval(run, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user, driversLoading, driverCanonicalIds,viewedCompanyId]);

  const driverShiftDot = useCallback((d: { driverId?: string; key?: string; companyId?: string }) => shiftDotForDriver({
    canonicalDriverId: d.driverId || (typeof d.key === 'string' && d.key.includes('-') ? d.key : ''),
    companyId: d.companyId,
    resultsByDriverId: shiftResults,
    resolvedCompanyId: shiftResolvedCompany,
    loading: shiftLoading,
    error: shiftError,
  }), [shiftResults, shiftResolvedCompany, shiftLoading, shiftError]);
  const preDispatchEligibleDrivers = useMemo(() => drivers.filter(driver =>
    !preDispatchBlocked(driver, builderShiftDate, driverShiftDot(driver).title)),
  [drivers, builderShiftDate, driverShiftDot]);

  const assertCanPredispatch = (driver: ApprovedDriver, date = builderShiftDate) => {
    if (preDispatchBlocked(driver, date, driverShiftDot(driver).title)) {
      throw new Error(`${driver.legalName || driver.displayName} has a regular or planned day off on ${date}. Wait for the driver to clock on shift.`);
    }
  };

  async function updateDriverShiftPlan(driver: ApprovedDriver, date: string, shift: PlannedShift) {
    if (user?.role === 'demo_viewer') throw new Error('Demo viewers cannot edit shifts');
    await staffWriteDriverRoster({ op: 'setShiftPlan', approvedKey: driver.key,
      driverId: driver.driverId || null, shiftDate: date, shift });
    setDrivers(previous => previous.map(row => row.key === driver.key && row.companyId === driver.companyId
      ? { ...row, shiftPlan: { ...row.shiftPlan, [date]: shift } } : row));
  }

  // Persist navigable Well Queue state (view / route / search) into the URL WITHOUT
  // navigating, so a reload restores it. Only applied once auth is resolved and the
  // user is present, so it never rewrites the URL during the pre-auth/login redirect.
  useEffect(() => {
    if (loading || !user || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const setOrDel = (k: string, val: string, dflt: string) => {
      if (val && val !== dflt) params.set(k, val); else params.delete(k);
    };
    setOrDel('view', queueView, 'needs-pull');
    setOrDel('route', routeFilter, 'all');
    setOrDel('q', search.trim(), '');
    setOrDel('tab', workspaceTab === 'jobs' ? rightPanelTab : workspaceTab === 'queue' ? 'queue' : 'build', 'build');
    const qs = params.toString();
    window.history.replaceState(window.history.state, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [queueView, routeFilter, search, workspaceTab, rightPanelTab, loading, user]);

  // Z Fold recovery — track stacked (Fold/narrow/short) vs desktop-split layout.
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px) and (min-height: 900px)');
    const apply = () => setStackedLayout(!mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  // Android's keyboard can cover a newly focused split field without shrinking
  // the CSS viewport. Give the page scroller room below the keyboard, then move
  // the focused SW input into the visual viewport as the keyboard animates.
  useEffect(() => {
    if (builderTab !== 'sw') return;
    const main = document.querySelector<HTMLElement>('[data-dispatch-scroll="primary"]');
    if (!main) return;
    const viewport = window.visualViewport;
    const timers = new Set<number>();
    const adjust = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active?.matches('input, textarea, select') || !active.closest('[data-sw-builder]')) {
        main.style.removeProperty('--dispatch-keyboard-inset');
        return;
      }
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const overlap = Math.max(0, Math.ceil(main.getBoundingClientRect().bottom - visibleBottom));
      main.style.setProperty('--dispatch-keyboard-inset', `${overlap}px`);
      requestAnimationFrame(() => {
        if (document.activeElement !== active) return;
        const rect = active.getBoundingClientRect();
        if (rect.bottom > visibleBottom - 20) main.scrollTop += rect.bottom - visibleBottom + 20;
      });
    };
    const schedule = () => {
      adjust();
      const timer = window.setTimeout(() => { timers.delete(timer); adjust(); }, 250);
      timers.add(timer);
    };
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      timers.forEach(timer => window.clearTimeout(timer));
      main.style.removeProperty('--dispatch-keyboard-inset');
    };
  }, [builderTab]);

  // Load the governed well pool. Liquid Gold retains its legacy global pool;
  // the demo tenant receives only its own explicitly stamped demo wells.
  useEffect(() => {
    // Wait for Firebase Auth persistence + token/claims to restore before ANY
    // read — a cold hard-reload must not read against an unready token.
    if (loading) return;
    if (!user) { setDataLoading(false); return; }
    // Other scoped companies remain outside the legacy global pool.
    if (!canViewGovernedWellPool(user, operatingCompanyId)) {
      setWells([]);
      setRoutes([]);
      setStatusUnavailable(false);
      setDataLoading(false);
      return;
    }
    let cancelled = false;
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshTimer: ReturnType<typeof setInterval> | null = null;
    let inFlight = false;
    let lastStartedAt = 0;

    // Source selection: dashboard email/password users are NEVER authorized for
    // the direct-client RTDB packets/outgoing path (it requires driver/staff/
    // wellbuiltAdmin CLAIMS they do not hold), so we do NOT attempt it and
    // produce zero expected permission-denied requests. The GOVERNED
    // adminGetWellPool callable is the authorized live-status source.
    const load = async (retry = false) => {
      if (cancelled || inFlight || (!retry && lastStartedAt && Date.now() - lastStartedAt < 60_000)) return;
      inFlight = true;
      lastStartedAt = Date.now();
      try {
        const pool = await adminGetWellPool(viewedCompanyId);
        if (cancelled) return;
        if (pool.canViewWellPool === false) {
          // Server confirms no entitlement to the global pool for this caller.
          setWells([]); setRoutes([]); setStatusUnavailable(false);
          setReadErrors(prev => ({ ...prev, wells: undefined })); setDataLoading(false);
          return;
        }
        const wellsData = mergeWellPool((pool.wellConfig || {}) as Record<string, unknown>, (pool.wellStatus || {}) as Record<string, unknown>);
        const routeList = [...new Set(wellsData.map(w => w.route).filter((r): r is string => !!r))];
        setWells(wellsData);
        setRoutes(routeList.filter(r => r !== 'Unrouted'));
        setStatusUnavailable(false);
        setReadErrors(prev => ({ ...prev, wells: undefined }));
        setDataLoading(false);
        attempts = 0;
      } catch (err) {
        if (cancelled) return;
        attempts += 1;
        // Bounded retry ONLY because the governed callable CAN become authorized
        // once a cold-start token finishes restoring — not a permanent denial.
        if (attempts < 2) { retryTimer = setTimeout(() => { void load(true); }, 1500); return; }
        // Genuine governed-source failure → honest QUEUE-LEVEL UNAVAILABLE.
        setStatusUnavailable(true);
        setWells([]); setRoutes([]);
        setReadErrors(prev => ({ ...prev, wells: classifiedReadFailure('well live status', err) }));
        setDataLoading(false);
      } finally {
        inFlight = false;
      }
    };

    void load();
    // Estimates advance on the local 30s clock. Fetch the governed source less
    // often, never poll a hidden tab, and catch up when a tab returns to view.
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', onVisible);
    refreshTimer = setInterval(() => { if (!document.hidden) void load(); }, 120_000);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (refreshTimer) clearInterval(refreshTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, loading, operatingCompanyId]);

  // Catalog callables must wait for the authenticated user.
  useEffect(() => {
    if (!user || loading) return;
    loadDriversData();

    loadOperators().then(setAllOperators).catch(console.error);
  }, [user, loading, viewedCompanyId]);

  const catalogRouteWells = useMemo(() => !operatingCompanyId || operatingCompanyId === 'liquid-gold' ? wells : wells.filter(w => w.companyId === operatingCompanyId), [wells, operatingCompanyId]);
  const searchWellStatus = useMemo(() => buildSearchWellStatus(catalogRouteWells, asOfMs), [catalogRouteWells, asOfMs]);
  const swWellOptions = useMemo(() => {
    const scopedWells = wellsForBuilderOperator(catalogRouteWells, allOperatorWells, builderOperator);
    const scopedOperatorWells = builderOperator
      ? allOperatorWells.filter(w => w.operator?.toLowerCase() === builderOperator.toLowerCase())
      : allOperatorWells;
    const sources = {
      wellStatus: searchWellStatus,
      wells: scopedWells,
      operatorWells: scopedOperatorWells,
      depotMatches: searchDisposals(swWellName.trim().toLowerCase(), allFreshWaterDepots),
      disposalMatches: builderOperator ? [] : searchDisposals(swWellName.trim().toLowerCase(), allDisposals),
      customLocations: builderOperator ? customCatalogLocations.filter(c => c.company.toLowerCase() === builderOperator.toLowerCase()) : customCatalogLocations,
    };
    if (!swHeavyWater) return combinedLocationResults(swWellName, sources);
    const ranked = heavyWaterWellResults(swWellName, scopedWells.map(w => {
      const estimate = classifyWell(w, asOfMs);
      return { ...w, estimatedFeet: estimate.estFeet, estimatedLevel: estimate.estDisplay };
    }), scopedOperatorWells);
    // Unmonitored operator wells and custom locations are still searchable. They
    // have no measured weight/level, so place them after the configured wells.
    const fallback = swWellName.trim().length >= 2 ? combinedLocationResults(swWellName, sources) : [];
    const seen = new Set(ranked.map(item => item.value.toLowerCase()));
    return [...ranked, ...fallback.filter(item => {
      const key = item.value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(item => item.kind === 'WELL' ? { ...item, showWaterDetails: true } : item)];
  }, [catalogRouteWells, allOperatorWells, builderOperator, allFreshWaterDepots, allDisposals, customCatalogLocations, swWellName, swHeavyWater, asOfMs, searchWellStatus]);
  function swDestinationOptions(query: string) {
    const sources = dropoffSourcesForBuilderOperator({
      wellStatus: searchWellStatus,
      wells: catalogRouteWells,
      operatorWells: allOperatorWells,
      disposalMatches: searchDisposals(query.trim().toLowerCase(), allDisposals),
      depotMatches: searchDisposals(query.trim().toLowerCase(), allFreshWaterDepots),
      customLocations: customCatalogLocations,
    }, builderOperator);
    if (!swHeavyWater) return combinedLocationResults(query, sources);
    const ranked = heavyWaterWellResults(query, wellsForBuilderOperator(catalogRouteWells, allOperatorWells, builderOperator).map(w => {
      const estimate = classifyWell(w, asOfMs);
      return { ...w, estimatedFeet: estimate.estFeet, estimatedLevel: estimate.estDisplay };
    }), sources.operatorWells);
    const fallback = combinedLocationResults(query, sources);
    const seen = new Set(ranked.map(item => item.value.toLowerCase()));
    return [...ranked, ...fallback.filter(item => {
      const key = item.value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(item => item.kind === 'WELL' ? { ...item, showWaterDetails: true } : item)];
  }
  const locationCatalog = useMemo(() => {
    const rows: NdicWell[] = [
      ...allOperatorWells.map(w => ({ ...w, kind: 'WELL' as const })),
      ...allDisposals.map(w => ({ ...w, kind: 'SWD' as const })),
      ...allFreshWaterDepots.map(w => ({ ...w, kind: 'FWD' as const })),
      ...customCatalogLocations.map(c => ({ well_name: c.locationName, operator: c.company, usageCount: c.usageCount, api_no: '', latitude: c.latitude, longitude: c.longitude, kind: 'LOC' as const })),
      ...catalogRouteWells.map(w => ({ well_name: w.ndicName || w.wellName, operator: w.route || '', api_no: w.ndicApiNo || '', kind: 'WELL' as const })),
    ];
    const seen = new Set<string>();
    return rows.filter(w => { const k = w.well_name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  }, [allOperatorWells, allFreshWaterDepots, allDisposals, customCatalogLocations, catalogRouteWells]);
  const locationResults = (q: string) => rankWellSearchRows(
    searchDisposals(q, locationCatalog, locationCatalog.length), q, row => row.well_name,
    searchWellStatus, 15, row => row.kind === 'WELL',
  );
  const isDemoCompany = viewedCompanyId === 'wellbuilt-demo';

  useEffect(() => {
    if (!isDemoCompany || user?.role !== 'demo_viewer') return;
    let cancelled = false;
    const refresh = async () => {
      const entries = await Promise.all([1, 2, 3].map(async number => {
        const name = `Demo Well ${number}`;
        try {
          const result = await httpsCallable(getFirebaseFunctions(), 'demoWellPullPlan')({ wellName: name });
          return [name, (result.data as { ready?: boolean }).ready === true] as const;
        } catch { return [name, false] as const; }
      }));
      if (!cancelled) setDemoWellReadiness(Object.fromEntries(entries));
    };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 60_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [isDemoCompany, user]);

  // Load dynamic service types from job packages
  // WB admins resolve the operating company from the server-authorized catalog
  // Hauler admin: loads only their company's active packages
  useEffect(() => {
    setIndependentJobPackage(null);
    if (!user) return;
    let cancelled = false;
    setAllOperatorWells([]);
    setAllDisposals([]);
    setAllFreshWaterDepots([]);
    setCustomCatalogLocations([]);
    setDispatchPlanningLoadBbls(140);
    const loadPackageJobTypes = async () => {
      try {
        // Driver ordering is never authority for the operating company.
        const companyId = operatingCompanyId || (await adminGetDashboardCatalog()).companyId;
        if (cancelled) return;
        if (!companyId) {
          setReadErrors(prev => ({ ...prev, operatorCatalog: 'Select a company in the header to load its wells and locations.' }));
          return;
        }
        let activeFilter: string[] | null = null;
        let companyConfig: any = null;

        if (companyId) {
          companyConfig = await loadCompanyById(companyId);
          if (cancelled) return;
          const configuredPlanningSize = companyConfig?.dispatchPlanningLoadBbls;
          setDispatchPlanningLoadBbls(Number.isInteger(configuredPlanningSize) && configuredPlanningSize >= 50 && configuredPlanningSize <= 300
            ? configuredPlanningSize : 140);
          setIndependentJobPackage({ companyId,
            active: hasIndependentDispatchPackage(companyConfig?.activePackages),
            onlyIndependent: hasOnlyIndependentDispatchPackage(companyConfig?.activePackages),
            failed: !companyConfig,
          });
          setAssignedBuilderOperators(companyConfig?.assignedOperators || []);
          activeFilter = companyConfig?.activePackages || [];

          // The full operator catalog is separate from WB-M monitored route wells.
          // Replace it on scope changes; never retain another company's catalog.
          const response = await httpsCallable(getFirebaseFunctions(), 'getDispatchLocationCatalog')({ companyId });
          if (cancelled) return;
          const catalog = response.data as { wells: NdicWell[]; disposals: NdicWell[]; freshWaterDepots?: NdicWell[]; customLocations: Array<{ locationName: string; company: string; usageCount?: number; latitude?: number; longitude?: number }> };
          setAllOperatorWells(catalog.wells);
          setAllDisposals(catalog.disposals);
          setAllFreshWaterDepots(catalog.freshWaterDepots || []);
          setCustomCatalogLocations(catalog.customLocations);
          setReadErrors(prev => ({ ...prev, operatorCatalog: undefined }));
        }

        // The public viewer can inspect the demo builder, but cannot read the
        // global package collection. Its governed types come from the demo
        // company record; avoid a forbidden cross-tenant collection scan.
        if (user?.role === 'demo_viewer') {
          const customTypes = Array.isArray(companyConfig?.customJobTypes) ? companyConfig.customJobTypes : [];
          setCustomJobTypesList(customTypes);
          setDynamicServiceTypes([...new Set([
            ...FALLBACK_SERVICE_TYPES,
            ...customTypes.filter((type: any) => type?.baseJobTypeId === 'service-work' && type?.payBasis === 'hourly')
              .map((type: any) => type.label).filter((label: unknown): label is string => typeof label === 'string'),
          ])]);
          return;
        }

        const firestore = getFirestoreDb();
        const snap = await getDocs(collection(firestore, 'job_packages'));
        const allJobTypes: string[] = [];
        const pkgMap: Record<string, string> = {};
        snap.forEach(d => {
          // WB admin sees all packages; hauler admin sees only active ones
          if (activeFilter && !activeFilter.includes(d.id)) return;
          const pkg = d.data();
          if (pkg.jobTypes && Array.isArray(pkg.jobTypes)) {
            for (const jt of pkg.jobTypes) {
              const label = typeof jt === 'string' ? jt : jt.label || jt.id || String(jt);
              if (!allJobTypes.includes(label)) {
                allJobTypes.push(label);
                pkgMap[label] = d.id;
              }
            }
          }
        });

        // Also load custom job types from company config
        const collectedCustomTypes: any[] = [];
        const mergeCustomTypes = (rawTypes: any[]) => {
          for (const ct of rawTypes) {
            collectedCustomTypes.push(ct);
            // Support both old string format and new { label, packages } format
            const label = typeof ct === 'string' ? ct : ct?.label;
            // This builder is hourly SW. Other governed types belong in their own builder.
            if (typeof ct !== 'string' && (ct?.baseJobTypeId !== 'service-work' || ct?.payBasis !== 'hourly')) continue;
            if (label && !allJobTypes.includes(label)) {
              allJobTypes.push(label);
              pkgMap[label] = 'custom';
            }
          }
        };

        if (companyId) {
          mergeCustomTypes(companyConfig?.customJobTypes || []);
        } else {
          // WB admin — load custom types from ALL companies
          const allCompaniesSnap = await getDocs(collection(firestore, 'companies'));
          allCompaniesSnap.forEach(compDoc => {
            const compData = compDoc.data();
            if (compData.customJobTypes && Array.isArray(compData.customJobTypes)) {
              mergeCustomTypes(compData.customJobTypes);
            }
          });
        }
        if (cancelled) return;
        setCustomJobTypesList(collectedCustomTypes);

        if (allJobTypes.length > 0) {
          // Always include "Other" as escape hatch
          if (!allJobTypes.includes('Other')) allJobTypes.push('Other');
          setDynamicServiceTypes(allJobTypes.filter(label => {
            const custom = collectedCustomTypes.find(ct => typeof ct !== 'string' && ct?.label?.toLowerCase() === label.toLowerCase());
            return !custom || (custom.baseJobTypeId === 'service-work' && custom.payBasis === 'hourly');
          }));
          setJobTypeToPackageId(pkgMap);
        }
      } catch (err) {
        if (cancelled) return;
        const scopedCompanyId = user.companyId;
        if (scopedCompanyId) setIndependentJobPackage(previous => previous?.companyId === scopedCompanyId
          ? previous : { companyId: scopedCompanyId, active: false, onlyIndependent: false, failed: true });
        setReadErrors(prev => ({ ...prev, operatorCatalog: classifiedReadFailure('company operator catalog', err) }));
        console.error('Failed to load job package types:', err);
        // Keep fallback on error
      }
    };
    loadPackageJobTypes();
    return () => { cancelled = true; };
  }, [user, operatingCompanyId]);

  // Subscribe to active + completed dispatches in real-time.
  // Company staff query their own tenant at Firestore. A client-side filter
  // cannot authorize a cross-company query under the deployed rules.
  useEffect(() => {
    if (!user) return;
    const firestore = getFirestoreDb();
    const companyScoped = !!user.companyId;
    const q = companyScoped
      ? query(collection(firestore, 'dispatches'), where('companyId', '==', user.companyId))
      : query(
          collection(firestore, 'dispatches'),
          where('status', 'in', ['pending', 'pending_approval', 'accepted', 'in_progress', 'paused', 'declined', 'cancelled', 'completed', 'dismissed']),
          orderBy('assignedAt', 'desc')
        );
    const unsub = onSnapshot(q, (snap) => {
      const jobs: DispatchJob[] = [];
      snap.forEach((d) => {
        jobs.push({ id: d.id, ...d.data() } as DispatchJob);
      });
      const scopedJobs = jobs.filter(j => docBelongsToTenant(j.companyId, user.companyId));
      if (companyScoped) scopedJobs.sort((a, b) => Date.parse(String(b.assignedAt || '')) - Date.parse(String(a.assignedAt || '')));
      setDispatches(scopedJobs);
      setDispatchesLoaded(true);
      setReadErrors(prev => ({ ...prev, dispatches: undefined }));
    }, (err) => {
      console.error('Dispatch listener error:', err);
      setReadErrors(prev => ({ ...prev, dispatches: classifiedReadFailure('dispatch jobs', err) }));
      loadDispatchesData();
    });
    return () => unsub();
  }, [user]);

  // Subscribe to projects in real-time (scoped to company for hauler admins)
  useEffect(() => {
    if (!user) return;
    const firestore = getFirestoreDb();
    const constraints: any[] = [
      where('status', 'in', ['active', 'paused', 'cancelled']),
      orderBy('createdAt', 'desc'),
    ];
    // Hauler admin: only their company's projects. WB admin: all.
    if (user.companyId) {
      constraints.unshift(where('companyId', '==', user.companyId));
    }
    const q = query(collection(firestore, 'projects'), ...constraints);
    const unsub = onSnapshot(q, (snap) => {
      const items: Project[] = [];
      snap.forEach((d) => {
        items.push({ id: d.id, ...d.data() } as Project);
      });
      setProjects(items);
      // Sync selectedProject with latest data from Firestore
      setSelectedProject(prev => {
        if (!prev?.id) return prev;
        const updated = items.find(p => p.id === prev.id);
        return updated || null;
      });
    }, (err) => {
      console.error('Projects listener error:', err);
    });
    return () => unsub();
  }, [user]);

  // Load project dispatches + invoices when a project is selected
  useEffect(() => {
    setBoardProjectHauls({});
    if (!viewedCompanyId) return;
    const ids = JSON.parse(boardProjectIdsKey) as string[];
    const firestore = getFirestoreDb();
    const unsubs = ids.map(projectId => onSnapshot(query(collection(firestore, 'invoices'), where('projectId', '==', projectId)), snap => {
      const hauled = snap.docs.filter(row => docBelongsToTenant(row.data().companyId, viewedCompanyId))
        .reduce((sum, row) => sum + actualCompletedInvoiceBarrels(row.data()), 0);
      setBoardProjectHauls(prev => ({ ...prev, [projectId]: { hauled, complete: true } }));
    }, () => setBoardProjectHauls(prev => ({ ...prev, [projectId]: { hauled: 0, complete: false } }))));
    return () => unsubs.forEach(unsub => unsub());
  }, [boardProjectIdsKey, viewedCompanyId]);

  // Load project dispatches + invoices when a project is selected
  useEffect(() => {
    if (!detailProjectId) {
      setProjectDispatches([]);
      setProjectInvoices([]);
      setProjectInvoiceState('idle');
      setProjectDispatchState('idle');
      return;
    }
    setProjectInvoiceState('loading');
    setProjectDispatchState('loading');
    const firestore = getFirestoreDb();

    // Subscribe to dispatches for this project
    const dq = query(
      collection(firestore, 'dispatches'),
      where('projectId', '==', detailProjectId)
    );
    const unsubDispatches = onSnapshot(dq, (snap) => {
      const jobs: DispatchJob[] = [];
      snap.forEach((d) => {
        if (docBelongsToTenant(d.data().companyId, viewedCompanyId)) jobs.push({ id: d.id, ...d.data() } as DispatchJob);
      });
      // Sort: active first, then by date
      jobs.sort((a, b) => {
        const aActive = ['in_progress', 'accepted', 'pending'].includes(a.status) ? 0 : 1;
        const bActive = ['in_progress', 'accepted', 'pending'].includes(b.status) ? 0 : 1;
        if (aActive !== bActive) return aActive - bActive;
        const aTime = a.assignedAt?.toMillis?.() || 0;
        const bTime = b.assignedAt?.toMillis?.() || 0;
        return bTime - aTime;
      });
      setProjectDispatches(jobs);
      setProjectDispatchState('ready');
    }, () => { setProjectDispatches([]); setProjectDispatchState('error'); });

    // Subscribe to invoices for this project
    const iq = query(
      collection(firestore, 'invoices'),
      where('projectId', '==', detailProjectId),
      orderBy('createdAt', 'desc')
    );
    const unsubInvoices = onSnapshot(iq, (snap) => {
      const inv: ProjectInvoice[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (!docBelongsToTenant(data.companyId, viewedCompanyId)) return;
        inv.push({
          id: d.id,
          invoiceNumber: data.invoiceNumber,
          driverName: data.driverName || data.driver,
          wellName: data.wellName,
          // WB-T closes an invoice with actual ticket-derived totalBBL.
          // Open drafts are not completed hauled barrels.
          totalBarrels: actualCompletedInvoiceBarrels(data),
          createdAt: data.createdAt,
          status: data.status,
          ticketCount: data.tickets?.length || data.ticketCount || 0,
        });
      });
      setProjectInvoices(inv);
      setProjectInvoiceState('ready');
    }, () => {
      setProjectInvoices([]);
      setProjectInvoiceState('error');
    });

    return () => {
      unsubDispatches();
      unsubInvoices();
    };
  }, [detailProjectId, viewedCompanyId]);

  async function loadDriversData() {
    setDriversLoading(true);
    try {
      if (user?.uid === 'wellbuilt-demo-shared-viewer' && user.companyId === 'wellbuilt-demo') {
        const demo = await adminGetDemoDriverRoster();
        setDrivers(projectDispatchDriverRoster(demo, 'wellbuilt-demo'));
        setReadErrors(prev => ({ ...prev, drivers: undefined }));
        return;
      }
      const catalog = await adminGetDashboardCatalog();
      // Canonical dispatch roster projection: unifies approved rows with modern
      // canonical profiles (profiles-only drivers) under company containment.
      const scoped = projectDispatchDriverRoster(catalog, user?.companyId);
      if (viewedCompanyId === 'wellbuilt-demo' && user?.companyId !== 'wellbuilt-demo') {
        const demo = await adminGetDemoDriverRoster();
        scoped.push(...projectDispatchDriverRoster(demo, 'wellbuilt-demo'));
      }
      setDrivers(scoped);
      setReadErrors(prev => ({ ...prev, drivers: undefined }));

      // Shift status dot: intentionally NOT fetched here anymore.
      //
      // ROOT CAUSE of the "every driver red" defect: the prior code read
      // driver_shifts/{d.key}_{today} (the drivers/approved ROSTER KEY + TODAY's
      // local date) and set onShift = (last event !== 'logout'). Wrong on two axes:
      //   1. it keys by the roster key, not the canonical driverId;
      //   2. it inspects only TODAY's day document, so an open shift whose ORIGIN
      //      day is earlier (e.g. Mike ZFold7 Burger's open period 2026-09-13,
      //      viewed on 2026-09-15) is never found — the dot fell to red for everyone.
      // The authoritative state lives in the server-owned, client-DENIED
      // `driver_shift_authority/{canonicalDriverId}` record (decideResolve), which a
      // browser cannot read. Correct truth therefore requires a governed staff-/
      // company-scoped resolve callable (see report: staffResolveCompanyDriverShifts).
      // Until that callable is deployed the selector shows a gray "Shift status
      // unavailable" dot (shiftDotCore) rather than a FALSE red. Do NOT reintroduce a
      // shadow driver_shifts read or derive the dot from HOS/presence/GPS/dispatch.
    } catch (err) {
      console.error('Failed to load drivers:', err);
      setDrivers([]);
      setReadErrors(prev => ({ ...prev, drivers: classifiedReadFailure('drivers', err) }));
    } finally {
      setDriversLoading(false);
    }
  }

  async function loadDispatchesData() {
    try {
      const firestore = getFirestoreDb();
      const q = user?.companyId
        ? query(collection(firestore, 'dispatches'), where('companyId', '==', user.companyId))
        : query(
            collection(firestore, 'dispatches'),
            where('status', 'in', ['pending', 'pending_approval', 'accepted', 'in_progress', 'paused', 'declined', 'cancelled']),
            orderBy('assignedAt', 'desc')
          );
      const snap = await getDocs(q);
      const jobs: DispatchJob[] = [];
      snap.forEach((d) => {
        jobs.push({ id: d.id, ...d.data() } as DispatchJob);
      });
      // Tenant containment (7/9) — same filter as the live subscription.
      const scopedJobs = jobs.filter(j => docBelongsToTenant(j.companyId, user?.companyId));
      if (user?.companyId) scopedJobs.sort((a, b) => Date.parse(String(b.assignedAt || '')) - Date.parse(String(a.assignedAt || '')));
      setDispatches(scopedJobs);
    } catch (err) {
      console.error('Failed to load dispatches:', err);
      setReadErrors(prev => ({ ...prev, dispatches: classifiedReadFailure('dispatch jobs', err) }));
    }
  }

  // ─── PW Queue (sorted by priority) ──────────────────────────────────────────

  // Latest ACTIVE pw dispatch per well. Only pending/accepted/in_progress/paused
  // count as an assignment; declined/cancelled/dismissed/completed do NOT, so the
  // well is free to re-enter Needs Pull the instant the classifier still needs it.
  // Uses canonical well matching (matchWellInPool) so phone-created dispatches with
  // NDIC names (e.g. Gabriel 3-36-25H) link properly to the queue's well records.
  const pwAssignmentByWell = useMemo(() => {
    const m = new Map<string, { job: DispatchJob; status: string; driver: string; assignedMs: number }>();
    for (const d of dispatches) {
      if ((d.jobType && d.jobType !== 'pw') || !(PW_ACTIVE_STATUSES as readonly string[]).includes(d.status)) continue;
      const assignedMs = (d.assignedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;

      // Canonical well matching (matches by wellName, ndicName, or normalized name)
      const matched = matchWellInPool(wells, d.wellName) || (d.ndicWellName ? matchWellInPool(wells, d.ndicWellName) : undefined);
      const canonicalName = matched?.wellName || d.wellName;

      // Real driver name via the canonical resolver (never the login/stamped name).
      // Central identity policy for human-facing OPERATIONAL screens: prefer displayName,
      // fall back to legalName — but never the login (operationalDriverName guards the
      // case where a profile's displayName IS the login, e.g. "Mikezfold").
      const rd = resolveDispatchDriver(d, drivers || []);
      const driverLabel = rd ? operationalDriverName(rd) : (d.driverFirstName || d.driverName || 'Assigned');
      const entry = { job: d, status: d.status, driver: driverLabel, assignedMs };

      const prev = m.get(canonicalName);
      if (!prev || assignedMs >= prev.assignedMs) {
        m.set(canonicalName, entry);
        m.set(d.wellName, entry);
        if (d.ndicWellName) m.set(d.ndicWellName, entry);
        if (matched?.ndicName) m.set(matched.ndicName, entry);
      }
    }
    return m;
  }, [dispatches, drivers, wells]);

  // Most recent COMPLETED pw dispatch per well — used only to suppress a stale
  // pre-pull re-entry into Needs Pull until the fresh post-pull level lands.
  const pwCompletedByWell = useMemo(() => {
    const m = new Map<string, { assignedMs: number; completedMs: number }>();
    for (const d of dispatches) {
      if ((d.jobType && d.jobType !== 'pw') || d.status !== 'completed') continue;
      const assignedMs = (d.assignedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      const completedMs = (d.completedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? assignedMs;

      const matched = matchWellInPool(wells, d.wellName) || (d.ndicWellName ? matchWellInPool(wells, d.ndicWellName) : undefined);
      const canonicalName = matched?.wellName || d.wellName;
      const entry = { assignedMs, completedMs };

      const prev = m.get(canonicalName);
      if (!prev || completedMs >= prev.completedMs) {
        m.set(canonicalName, entry);
        m.set(d.wellName, entry);
        if (d.ndicWellName) m.set(d.ndicWellName, entry);
        if (matched?.ndicName) m.set(matched.ndicName, entry);
      }
    }
    return m;
  }, [dispatches, wells]);

  // Parse a well's level-basis time (the reading the estimate is anchored to).
  const wellBasisMs = (w: WellResponse): number | null => {
    const t = w.lastPullDateTimeUTC || w.timestampUTC;
    const ms = t ? Date.parse(t) : NaN;
    return isNaN(ms) ? null : ms;
  };
  // Hold a just-completed, NOT-actively-assigned well out of Needs Pull while its
  // level basis is still stale (pre-pull) — prevents the completed→reappear flash.
  const suppressCompletedReentry = (w: WellResponse): boolean => {
    if (pwAssignmentByWell.has(w.wellName) || (w.ndicName && pwAssignmentByWell.has(w.ndicName))) return false; // active assignment takes precedence
    const c = pwCompletedByWell.get(w.wellName) || (w.ndicName ? pwCompletedByWell.get(w.ndicName) : undefined);
    if (!c) return false;
    return isStaleCompletedReentry({ basisMs: wellBasisMs(w), completedAssignedMs: c.assignedMs });
  };

  // Route-scoped well collection: all tab counts and queue views derive from this
  // collection when a route filter is active; 'all' yields the full company catalog.
  const routeWells = useMemo(() => {
    if (!routeFilter || routeFilter === 'all') return catalogRouteWells;
    return catalogRouteWells.filter(w => w.route === routeFilter);
  }, [catalogRouteWells, routeFilter]);

  const pwQueue = useMemo(() => {
    // Include DOWN wells here so they remain visible in the ALL view (and search),
    // badged DOWN. The needs-pull branch (state === 'pull-now') and matchesView keep
    // DOWN out of every automatic prediction bucket. Status is never faked.
    const live = routeWells;
    const applyText = (list: WellResponse[]) => {
      let f = list;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        f = f.filter(w => (w.wellName || '').toLowerCase().includes(q) || (w.route || '').toLowerCase().includes(q) || (w.ndicName || '').toLowerCase().includes(q));
      }
      return f;
    };
    const asgn = (w: WellResponse) => pwAssignmentByWell.get(w.wellName) || (w.ndicName ? pwAssignmentByWell.get(w.ndicName) : undefined);
    const started = (w: WellResponse) => pwLifecycle(asgn(w)?.status) === 'started';
    const notStarted = (w: WellResponse) => pwLifecycle(asgn(w)?.status) === 'not_started';

    const candidates = live.filter(w => {
      if (queueView === 'needs-pull') {
        // Needs Pull: physically pull-now, started wells excluded, stale completed re-entry held
        return !started(w) && classifyWell(w, asOfMs).state === 'pull-now' && !suppressCompletedReentry(w);
      }
      return matchesView(w, queueView, asOfMs);
    });

    const filtered = applyText(candidates);

    return filtered
      .map(w => {
        const a = asgn(w);
        // Physical urgency is independent of assignment state (never pass { assigned: true }).
        const priority = classifyWell(w, asOfMs);
        const assignment: RowAssignment = a ? {
          state: notStarted(w) ? 'assigned_not_started' : 'assigned_started',
          driver: a.driver,
          job: a.job,
          status: a.status,
        } : null;
        return { well: w, priority, assignment };
      })
      .sort(compareQueueRows);
  }, [routeWells, dispatches, search, queueView, asOfMs, pwAssignmentByWell, pwCompletedByWell]);

  // Needs Pull physical-demand split: total = both groups; also the actionable
  // (unassigned) vs already-assigned counts so the primary number never implies
  // every listed well still needs a driver. Scoped to the active route filter.
  const needsPullSplit = useMemo(() => {
    const asgn = (w: WellResponse) => pwAssignmentByWell.get(w.wellName) || (w.ndicName ? pwAssignmentByWell.get(w.ndicName) : undefined);
    let unassigned = 0, assigned = 0;
    for (const w of routeWells) {
      if (w.isDown || w.currentLevel === 'DOWN') continue;
      const a = asgn(w);
      if (a && pwLifecycle(a.status) === 'started') continue;          // started → Active Jobs
      if (classifyWell(w, asOfMs).state !== 'pull-now') continue;         // physical demand only
      if (suppressCompletedReentry(w)) continue;                        // stale post-completion → hold
      if (a && pwLifecycle(a.status) === 'not_started') assigned++; else unassigned++;
    }
    return { total: unassigned + assigned, unassigned, assigned };
  }, [routeWells, asOfMs, pwAssignmentByWell, pwCompletedByWell]);

  // Counts per primary view, scoped to the selected route ('all' = company-wide totals).
  // Needs Pull = physical demand (both groups, started excluded); other views scoped identically.
  const viewCounts = useMemo(() => {
    // ALL counts every route well INCLUDING DOWN (they appear in the ALL view).
    // Next 24h includes wells due now as well as those approaching within 24h.
    // The view filter keeps DOWN wells out of that predictive count.
    return {
      'needs-pull': needsPullSplit.total,
      'next-24h': routeWells.filter(w => matchesView(w, 'next-24h', asOfMs)).length,
      'needs-data': routeWells.filter(w => wellBucket(w, asOfMs) === 'needs-data').length,
      'all': routeWells.length,
    } as Record<QueueView, number>;
  }, [routeWells, asOfMs, needsPullSplit]);

  // Z Fold recovery — when the queue is collapsed (stacked + not expanded), a
  // search still surfaces matching wells so the list is reachable on the Fold.
  const searchHits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return routeWells
      .filter(w => {
        const isDown = w.isDown || w.currentLevel === 'DOWN';
        // DOWN wells surface in search (badged DOWN) so a dispatcher can deliberately
        // find and dispatch one; the empty-data guard must not hide them.
        if (!isDown && w.currentLevel === '--' && !w.nextPullTimeUTC) return false;
        if (!(w.wellName.toLowerCase().includes(q) || (w.route || '').toLowerCase().includes(q))) return false;
        return true;
      })
      .map(w => {
        const a = pwAssignmentByWell.get(w.wellName);
        // Assigned-but-not-started → dimmed Reassign presentation (physical badge);
        // otherwise the existing classify(assigned) behavior.
        if (a && pwLifecycle(a.status) === 'not_started') {
          return { well: w, priority: classifyWell(w, asOfMs), assignment: { state: 'assigned_not_started' as const, driver: a.driver, job: a.job, status: a.status } };
        }
        return { well: w, priority: classifyWell(w, asOfMs, { assigned: !!a }), assignment: null as RowAssignment };
      })
      .sort((a, b) => {
        if (a.priority.sortOrder !== b.priority.sortOrder) return a.priority.sortOrder - b.priority.sortOrder;
        const aR = a.priority.predictedReadyAtMs ?? Number.POSITIVE_INFINITY;
        const bR = b.priority.predictedReadyAtMs ?? Number.POSITIVE_INFINITY;
        return aR - bR;
      });
  }, [routeWells, search, asOfMs, pwAssignmentByWell]);

  const showingSearchHits = wellQueueUsesSearchHits(stackedLayout, wellQueueExpanded, search);
  const queueRows = showingSearchHits ? searchHits : pwQueue;
  const searchActive = wellQueueSearchActive(search);

  const [pausedWellState, setPausedWellState] = useState<{ companyId: string; wells: Set<string> } | null>(null);
  const [pausedWellRefresh, setPausedWellRefresh] = useState(0);
  const pausedWellCompany = user && viewedCompanyId && (user.companyId === viewedCompanyId || isPlatformAdmin(user))
    && hasCapability(user, 'viewDispatch', userCompany) ? viewedCompanyId : '';
  const recurring = useDriverRoutes(isDemoCompany ? '' : pausedWellCompany, user?.uid || '',
    drivers.map(driver => assignmentIdentityForDriver(driver).driverId));
  const recurringFor = (driver: (typeof drivers)[number]) => recurring?.routes[assignmentIdentityForDriver(driver).driverId || ''];
  useEffect(() => {
    if (!pausedWellCompany || boardMode !== 'overview') return;
    let live = true;
    let inFlight = false;
    const load = async () => {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const { data } = await httpsCallable(getFirebaseFunctions(), 'staffAvailableWork')({
          action: 'listPausedWells', companyId: pausedWellCompany,
        });
        const result = data as { companyId: string; wells: string[] };
        if (live && result.companyId === pausedWellCompany && Array.isArray(result.wells)) {
          setPausedWellState({ companyId: pausedWellCompany, wells: new Set(result.wells) });
        }
      } catch {
        // Keep the last verified list for this company and retry on refresh.
      } finally {
        inFlight = false;
      }
    };
    void load();
    const timer = window.setInterval(load, 30_000);
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', load);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [pausedWellCompany, pausedWellRefresh, boardMode, user]);
  const pausedWellKeys = pausedWellState?.companyId === pausedWellCompany ? pausedWellState.wells : undefined;
  const pausedWellJobs = useMemo(() => [...(pausedWellKeys || [])].map(wellName => {
    const well = catalogRouteWells.find(row => row.wellName === wellName);
    return { wellName, name: well?.ndicName || wellName, route: well?.route };
  }).sort((a, b) => a.name.localeCompare(b.name)), [catalogRouteWells, pausedWellKeys]);

  async function setSuggestionPaused(wellName: string, paused: boolean) {
    ensureCanCreateDispatch();
    if (!pausedWellCompany || (paused && !routeWells.some(well => well.wellName === wellName))) {
      throw new Error('This well suggestion is no longer available.');
    }
    const { data } = await httpsCallable(getFirebaseFunctions(), 'staffAvailableWork')({
      action: paused ? 'pauseWell' : 'resumeWell', companyId: pausedWellCompany, wellKey: wellName,
    });
    const result = data as { ok?: boolean; companyId?: string; paused?: boolean };
    if (!result.ok || result.companyId !== pausedWellCompany || result.paused !== paused) {
      throw new Error('The pause change was not confirmed.');
    }
    setPausedWellState(previous => {
      const wells = new Set(previous?.companyId === pausedWellCompany ? previous.wells : []);
      if (paused) wells.add(wellName);
      else wells.delete(wellName);
      return { companyId: pausedWellCompany, wells };
    });
    setPausedWellRefresh(value => value + 1);
  }
  const [chatRequestRefresh, setChatRequestRefresh] = useState(0);
  const [chatRequestState, setChatRequestState] = useState<{ companyId: string; jobs: BoardJob[]; error?: string } | null>(null);
  // The server still requires trusted staff authority in the selected company.
  const chatRequestCompany = user && viewedCompanyId && (user.companyId === viewedCompanyId || isPlatformAdmin(user))
    && hasCapability(user, 'viewChat', userCompany) && hasCapability(user, 'viewDispatch', userCompany) ? viewedCompanyId : '';
  useEffect(() => {
    let current = true;
    if (!chatRequestCompany) return () => { current = false; };
    let inFlight = false;
    const refreshRequests = () => {
      if (!current || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      void httpsCallable(getFirebaseFunctions(), 'staffChat')({ action: 'dispatchRequests', companyId: chatRequestCompany }).then(result => {
        if (!current) return;
        const data = result.data as { companyId?: string; rows?: any[]; atLimit?: boolean };
        if (data.companyId !== chatRequestCompany || !Array.isArray(data.rows)) throw new Error('Request scope unavailable');
        const jobs: BoardJob[] = data.rows.map(row => ({
          id: 'chat:' + row.id, title: row.requestedWell, chatRequestedWell: row.requestedWell, kind: row.requestedType === 'Service Work' ? 'service' : 'production',
          subtitle: 'Requested by ' + row.requestedByName + ' · ' + (row.requestedBbls != null ? `${row.requestedBbls} BBL requested` : row.requestedLoadCount == null ? (row.quantityIntent === 'shift_fit' ? 'Fit remaining shift' : 'Quantity needs review') : row.requestedLoadCount + (row.requestedLoadCount === 1 ? ' load' : ' loads')) + ' · ' + (row.requestedServiceType || row.requestedType || 'Job type needs review'),
          chatRequesterId: row.requestedByDriverId, chatRequesterName: row.requestedByName,
          chatRequestedType: row.requestedType, chatRequestedLoads: row.requestedLoadCount,
          chatRequestedServiceType: row.requestedServiceType ?? undefined, chatRequestedBbls: row.requestedBbls ?? undefined,
          chatRequestedAt: row.createdAtMs, chatReviewReason: row.autoReviewReason,
          assignable: false, priority: -100,
        }));
        setChatRequestState({ companyId: chatRequestCompany, jobs, error: data.atLimit ? 'Request list reached its limit; additional requests may exist.' : undefined });
      }).catch(() => { if (current) setChatRequestState({ companyId: chatRequestCompany, jobs: [], error: 'Driver requests unavailable. Refresh to retry.' }); })
        .finally(() => { inFlight = false; });
    };
    refreshRequests();
    const timer = window.setInterval(refreshRequests, 30_000);
    window.addEventListener('focus', refreshRequests);
    document.addEventListener('visibilitychange', refreshRequests);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshRequests);
      document.removeEventListener('visibilitychange', refreshRequests);
    };
  }, [chatRequestCompany, chatRequestRefresh, user]);
  const chatRequestJobs = useMemo(() => {
    if (!chatRequestState || chatRequestState.companyId !== chatRequestCompany) return [];
    return chatRequestState.jobs.map(job => {
      const well = resolveBoardChatWell(job.chatRequestedWell || '', catalogRouteWells);
      if (!well) return job;
      const chatWellDown = well.isDown || well.currentLevel === 'DOWN';
      const showWellFacts = (job.chatRequestedType == null || job.chatRequestedType === 'Production Water') && well.routeType !== 'freshwater';
      return {
        ...job, title: well.ndicName || well.wellName, chatWellKey: well.wellName, chatWellDown,
        wellFacts: showWellFacts ? availableWellFacts(well, asOfMs, dispatchPlanningLoadBbls) : undefined,
        subtitle: showWellFacts ? job.subtitle : [job.subtitle, well.route, chatWellDown ? 'Marked down' : ''].filter(Boolean).join(' · '),
      };
    });
  }, [chatRequestState, chatRequestCompany, catalogRouteWells, asOfMs, dispatchPlanningLoadBbls]);
  const makeoverAvailable = useMemo<BoardJob[]>(() => [
    ...chatRequestJobs,
    ...projects.filter(project => project.status === 'active' && project.id
      && !dispatches.some(job => job.projectId === project.id))
      .map(project => ({ id: `project:${project.id}`, title: project.name, kind: 'project' as const,
        subtitle: `${project.serviceType || (project.jobType === 'pw' ? 'Production water' : 'Service work')} · ${project.operatorName || 'Operator not recorded'}`,
        operator: project.operatorName, serviceType: project.serviceType,
        pickup: project.wellNames?.join(', ') || undefined,
        requiredBarrels: project.requiredBarrels, estimatedLoads: project.plannedLoads,
        requestedDrivers: project.requestedDrivers, priority: 0, assignable: false })),
    ...routeWells.filter(well => {
      if (pausedWellKeys?.has(well.wellName)) return false;
      if (well.routeType === 'freshwater') return classifyWell(well, asOfMs).state === 'pull-now'
        && !pwAssignmentByWell.has(well.wellName)
        && !(well.ndicName && pwAssignmentByWell.has(well.ndicName))
        && !suppressCompletedReentry(well);
      if (well.isDown || well.currentLevel === 'DOWN' || well.pipelineOperation?.mode === 'running') return false;
      const facts = availableWellFacts(well, asOfMs, dispatchPlanningLoadBbls);
      return facts.pullableBarrels != null && facts.pullableBarrels > 0
        && !pwAssignmentByWell.has(well.wellName)
        && !(well.ndicName && pwAssignmentByWell.has(well.ndicName))
        && !suppressCompletedReentry(well);
    })
      .map(well => ({ id: `well:${well.wellName}`, title: well.ndicName || well.wellName,
      kind: well.routeType === 'freshwater' ? 'service' as const : 'production' as const, subtitle: `${well.route || 'No route'} · ${formatTTP(well, asOfMs)}`,
      wellFacts: well.routeType === 'freshwater' ? undefined : availableWellFacts(well, asOfMs, dispatchPlanningLoadBbls),
      priority: classifyWell(well, asOfMs, { loadBbls: dispatchPlanningLoadBbls }).sortOrder })),
  ], [routeWells, asOfMs, dispatchPlanningLoadBbls, pwAssignmentByWell, pwCompletedByWell, projects, dispatches, chatRequestJobs, pausedWellKeys]);
  const [verifiedDispatchInvoices, setVerifiedDispatchInvoices] = useState<Record<string, { invoiceDocId: string; group?: string; dropoff?: string }>>({});
  const makeoverHaulLinks = JSON.stringify(dispatches.filter(job => job.id && job.invoiceDocId && job.companyId)
    .map(job => [job.id!, job.invoiceDocId!, job.companyId!, job.driverId || '']).sort((a, b) => a[0].localeCompare(b[0])));
  useEffect(() => {
    setVerifiedDispatchInvoices({});
    let mounted = true;
    const unsubs = (JSON.parse(makeoverHaulLinks) as string[][]).map(([dispatchId, invoiceDocId, companyId, driverId]) =>
      onSnapshot(doc(getFirestoreDb(), 'invoices', invoiceDocId), snap => {
        const invoice = snap.data();
        const verified = !!driverId && invoice?.companyId === companyId && invoice?.dispatchId === dispatchId
          && invoice?.driverId === driverId && invoice?.status === 'open';
        const group = verified && typeof invoice?.haulGroupId === 'string' ? invoice.haulGroupId : undefined;
        const dropoff = verified && typeof invoice?.hauledTo === 'string' ? invoice.hauledTo.trim() || undefined : undefined;
        if (mounted) setVerifiedDispatchInvoices(prev => {
          const current = prev[dispatchId];
          return current?.invoiceDocId === invoiceDocId && current.group === group && current.dropoff === dropoff
            ? prev : { ...prev, [dispatchId]: { invoiceDocId, group, dropoff } };
        });
      }, () => { if (mounted) setVerifiedDispatchInvoices(prev => ({ ...prev, [dispatchId]: { invoiceDocId } })); }));
    return () => { mounted = false; unsubs.forEach(unsub => unsub()); };
  }, [makeoverHaulLinks]);
  // Read recent company history only when a PW haul needs an estimate.
  // Retain timing samples in this page only. Clock ticks never re-query invoices.
  const historyScope = JSON.stringify([user?.uid, pausedWellCompany]);
  const [finishHistory, setFinishHistory] = useState<{scope:string; samples:ReturnType<typeof finishSamples>}>();
  const needsHistory = !!pausedWellCompany && !isDemoCompany && dispatchesLoaded && !readErrors.dispatches &&
    dispatches.some(row => row.companyId === pausedWellCompany && row.jobType === 'pw'
      && (row.status === 'accepted' || row.status === 'in_progress') && !!row.driverStage);
  useEffect(() => {
    if (!needsHistory || finishHistory?.scope === historyScope) return;
    let disposed = false;
    const history = query(collection(getFirestoreDb(), 'invoices'), where('companyId','==',pausedWellCompany),
      where('createdAt','>=',Timestamp.fromMillis(Date.now()-14*86400000)), orderBy('createdAt','desc'), limit(120));
    getDocs(history).then(snap => {
      if (disposed) return;
      const samples = finishSamples(snap.docs.map(d=>({...d.data(),id:d.id})),pausedWellCompany);
      setFinishHistory({scope:historyScope,samples});
    }).catch(()=>{ if (!disposed) setFinishHistory({scope:historyScope,samples:[]}); });
    return ()=>{ disposed=true; };
  }, [historyScope, pausedWellCompany, needsHistory, finishHistory?.scope]);

  const rosterWork = useMemo(() => {
    const work = new Map<string,DispatchJob[]>();
    for (const row of dispatches) {
      if (!isActiveDispatchCard(row)) continue;
      const owner = resolveDispatchDriver(row, drivers);
      if (!owner) continue;
      const rows = work.get(owner.key) || [];
      rows.push(row);
      work.set(owner.key, rows);
    }
    return work;
  },[dispatches,drivers]);

  function availabilityFor(driver: (typeof drivers)[number], jobs: DispatchJob[]): Availability {
    const rows = jobs.map(row=>{
      const link = row.id ? verifiedDispatchInvoices[row.id] : undefined;
      return link && link.invoiceDocId===row.invoiceDocId
        ? {...row, verifiedHaulGroupId:link.group, hauledTo:link.dropoff || row.hauledTo} : row;
    });
    const state = driverAvailability(rows,recurringFor(driver) || [],
      finishHistory?.scope===historyScope ? finishHistory.samples : [], pausedWellCompany,asOfMs);
    if (state.serviceHold) return state;
    if (!dispatchesLoaded || readErrors.dispatches || recurring?.error ||
        (pausedWellCompany && !isDemoCompany && !recurring && assignmentIdentityForDriver(driver).driverId)) {
      return {queueCount:state.queueCount, availabilityNote:'Availability unknown', incomplete:true};
    }
    if (driverShiftDot(driver).title !== 'On shift') return {queueCount:state.queueCount};
    return state;
  }

  const makeoverActive = useMemo<BoardJob[]>(() => {
    const current = projectActiveBoardDispatches(dispatches.map(job => {
      const invoice = job.id ? verifiedDispatchInvoices[job.id] : undefined;
      return invoice && invoice.invoiceDocId === job.invoiceDocId
        ? { ...job, verifiedHaulGroupId: invoice.group, invoiceDropoff: invoice.dropoff } : job;
    }), projects, drivers, boardProjectHauls, recurring?.routes);
    const represented = new Set(current.map(job => job.groupId || job.id));
    const uncovered = projects.filter(project => project.status === 'active' && project.id
      && !represented.has(`project:${project.id}`) && dispatches.some(job => job.projectId === project.id))
      .map(project => {
        const haul = boardProjectHauls[project.id!];
        const progress = haul?.complete ? projectBarrelProgress(project.requiredBarrels, [haul.hauled]) : null;
        return { id: `project:${project.id}`, title: project.name, kind: 'project' as const,
          subtitle: `${project.operatorName} · no current crew`, status: 'Needs assignment',
          crewMembers: [], loads: 0, assignable: false, requiredBarrels: project.requiredBarrels,
          estimatedLoads: project.plannedLoads, requestedDrivers: project.requestedDrivers, hauledBarrels: progress?.hauled,
          remainingBarrels: progress?.remaining ?? undefined, needsDriver: (progress?.remaining ?? 0) > 0,
          coverageUnknown: !!project.requiredBarrels && !haul?.complete };
      });
    return [...current, ...uncovered];
  }, [dispatches, projects, drivers, boardProjectHauls, verifiedDispatchInvoices, recurring?.routes]);


  // ─── Assign PW Job ─────────────────────────────────────────────────────────

  function chatAssignmentTarget(request: BoardJob, confirmProduction = false) {
    const well = resolveBoardChatWell(request.chatRequestedWell || '', catalogRouteWells);
    const matchingDrivers = drivers.filter(d => assignmentIdentityForDriver(d).driverId === request.chatRequesterId);
    const count = request.chatRequestedLoads;
    if (!request.chatRequesterId || (request.chatRequestedType !== 'Production Water' && !(confirmProduction && request.chatRequestedType == null)) ||
      typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 20 || !well || matchingDrivers.length !== 1) return null;
    return { well, driver: matchingDrivers[0], count };
  }

  function chatWellAvailability(well: WellResponse) {
    const markedDown = well.isDown || well.currentLevel === 'DOWN';
    const facts = availableWellFacts(well, Date.now(), dispatchPlanningLoadBbls);
    let blockedReason: string | undefined;
    if (well.routeType === 'freshwater') blockedReason = 'This source is freshwater. Review the requested well and job type.';
    else if (well.pipelineOperation?.mode === 'running') blockedReason = 'The pipeline is running at this well.';
    else if (pwAssignmentByWell.has(well.wellName) || (well.ndicName && pwAssignmentByWell.has(well.ndicName))) {
      blockedReason = 'This well already has an active Production Water assignment.';
    } else if (suppressCompletedReentry(well)) blockedReason = 'Waiting for a new well reading after the last assignment.';
    return { markedDown, blockedReason, facts };
  }

  function getRequestAssignment(request: BoardJob) {
    const target = chatAssignmentTarget(request);
    if (!target || !chatRequestCompany || user?.role === 'demo_viewer' ||
      statusUnavailable || readErrors.wells || dataLoading) return null;
    const { well, driver } = target;
    const { markedDown, blockedReason, facts } = chatWellAvailability(well);
    const needsReview = blockedReason || (markedDown ? 'Well marked down. Dispatch must confirm in Review.' : undefined)
      || (pausedWellKeys?.has(well.wellName) ? 'This well’s automatic suggestion is paused.' : undefined)
      || (preDispatchBlocked(driver, builderShiftDate, driverShiftDot(driver).title) ? 'The requesting driver is scheduled off.' : undefined)
      || chatWellReadingIssue(facts);
    return {
      driverName: operationalDriverName(driver),
      maxLoads: needsReview ? 0 : 20,
      reviewReason: needsReview,
    };
  }

  function availableDropoffKey(jobId: string) {
    return JSON.stringify([viewedCompanyId, jobId]);
  }

  function availableDropoff(jobId: string) {
    return availableDropoffs[availableDropoffKey(jobId)];
  }

  function clearAvailableDropoff(jobId: string) {
    const key = availableDropoffKey(jobId);
    setAvailableDropoffs(previous => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  function renderAvailableDropoff(job: BoardJob) {
    if (!canCreateDispatch || user?.role === 'demo_viewer' ||
      (!job.id.startsWith('well:') && !(job.id.startsWith('chat:') && job.chatWellKey))) return null;
    const key = availableDropoffKey(job.id);
    const choice = availableDropoffs[key];
    const selectedType = chatJobTypes[job.id];
    const useServiceDestinations = job.kind === 'service' || (!!selectedType && selectedType !== 'pw');
    return <AvailableDropoffEditor key={key} value={choice === undefined ? job.dropoff : choice?.well_name}
      findOptions={query => useServiceDestinations ? locationResults(query)
        : searchDisposals(query, allDisposals).map(row => ({ ...row, kind: 'SWD' }))}
      onChange={location => setAvailableDropoffs(previous => ({ ...previous, [key]: location }))} />;
  }

  async function assignChatRequest(request: BoardJob, loads: number, confirmProduction = false) {
    ensureCanCreateDispatch();
    const target = chatAssignmentTarget(request, confirmProduction);
    if (!target || !chatRequestCompany) throw new Error('This request needs review.');
    await submitPWDispatch({
      well: target.well, driverKey: target.driver.key, loads,
      chat: { companyId: chatRequestCompany, request },
      reviewed: confirmProduction,
      dropoff: availableDropoff(request.id),
    });
  }

  async function assignChatServiceRequest(request: BoardJob, serviceType: string) {
    ensureCanCreateDispatch();
    if (!chatRequestCompany || user?.role === 'demo_viewer' || assigning) return;
    const latest = chatRequestJobs.find(job => job.id === request.id);
    const well = resolveBoardChatWell(request.chatRequestedWell || '', catalogRouteWells);
    const driver = drivers.find(row => request.chatRequesterId && assignmentIdentityForDriver(row).driverId === request.chatRequesterId);
    const barrels = latest?.chatRequestedBbls;
    if (!latest || (latest.chatRequestedType != null && latest.chatRequestedType !== 'Service Work') ||
      latest.chatRequestedLoads !== 1 || !well || !driver || statusUnavailable || readErrors.wells || dataLoading ||
      (latest.chatRequestedServiceType ? serviceType !== latest.chatRequestedServiceType : !dynamicServiceTypes.includes(serviceType))) {
      throw new Error('The request needs a verified well, driver and Service Work type.');
    }
    assertCanPredispatch(driver);
    if ((well.isDown || well.currentLevel === 'DOWN') && !window.confirm('This well is marked down. Dispatch this Service Work job anyway?')) return;
    setAssigning(true);
    try {
      const dispatchId = request.id.slice(5);
      const job: Omit<DispatchJob, 'id'> = {
        ...assignmentIdentityForDriver(driver),
        companyId: chatRequestCompany,
        wellName: well.wellName, ndicWellName: well.ndicName || '', route: well.route || '',
        operator: operatorForBuilderWell(well.wellName, allOperatorWells, well.ndicName) || well.operator || '',
        jobType: 'service', serviceType,
        jobTypeId: canonicalJobTypeIdForServiceType(serviceType, customJobTypesList),
        packageId: jobTypeToPackageId[serviceType] || 'water-hauling',
        ...(barrels != null ? { bbls: barrels } : {}),
        ...dispatchDropoffFields(availableDropoff(request.id)),
        status: 'pending', priority: 5, assignedAt: Timestamp.now(),
        assignedBy: user?.email || 'dashboard',
      };
      const created = await staffCreateDispatch({ ...job, dispatchId }, {
        actionId: dispatchId, actionScope: 'chat-service-review', unitId: dispatchId,
      }, false);
      setDispatches(previous => previous.some(row => row.id === created.dispatchId)
        ? previous : [{ ...job, id: created.dispatchId }, ...previous]);
      finalizeAction(dispatchId);
      clearAvailableDropoff(request.id);
      setChatRequestRefresh(value => value + 1);
      setBoardFocus(null);
      setMessage(`Dispatched ${serviceType} at ${well.ndicName || well.wellName} to ${operationalDriverName(driver)}.`);
    } finally {
      setAssigning(false);
    }
  }

  function renderChatRequestForm(request: BoardJob) {
    const count = request.chatRequestedLoads;
    if (!request.chatWellKey || !request.chatRequesterId || !count ||
      (request.chatRequestedType != null && request.chatRequestedType !== 'Service Work') || user?.role === 'demo_viewer') return null;
    const serviceTypes = dynamicServiceTypes.filter(type =>
      !['pw', 'fresh-water', 'fresh-water-tank-refill', 'flowback-water'].includes(canonicalJobTypeIdForServiceType(type)));
    return <DispatchChatRequestForm key={request.id} request={request} serviceTypes={serviceTypes}
      selection={chatJobTypes[request.id] || ''}
      onSelectionChange={selection => {
        setChatJobTypes(previous => ({ ...previous, [request.id]: selection }));
        if (selection === 'pw') {
          const key = availableDropoffKey(request.id);
          setAvailableDropoffs(previous => previous[key] && previous[key]?.kind !== 'SWD'
            ? { ...previous, [key]: null } : previous);
        }
      }}
      disabled={!canCreateDispatch || assigning || statusUnavailable || !!readErrors.wells || dataLoading}
      onProduction={() => assignChatRequest(request, count, true)}
      onService={serviceType => assignChatServiceRequest(request, serviceType)} />;
  }

  async function planChatRequest(request: BoardJob, requestedCount?: number) {
    ensureCanCreateDispatch();
    if (!chatRequestCompany || user?.role === 'demo_viewer' || statusUnavailable || readErrors.wells || dataLoading) throw new Error('Current dispatch data unavailable');
    const target = chatAssignmentTarget(request);
    if (!target) throw new Error('Request needs dispatcher review');
    const { well, driver, count } = target;
    openAssignModal(well);
    const dropoff = availableDropoff(request.id);
    if (dropoff) {
      setAssignDisposal(dropoff.well_name);
      setAssignDisposalWell(dropoff);
    }
    setTicketSeriesOverride('');
    setInvoiceSeriesOverride('');
    setBuilderChatRequest({ companyId: chatRequestCompany, request });
    setAssignDriverHash(driver.key);
    setAssignLoadCount(requestedCount ?? count);
    setBoardMode('builder');
    setBoardFocus(null);
  }

  function openAssignModal(well: WellResponse) {
    setBuilderChatRequest(null);
    setSelectedWells(new Map()); // Exit multi-well mode
    setAssignTarget(well);
    setBuilderOperator(operatorForBuilderWell(well.wellName, allOperatorWells, well.ndicName));
    setAssignDriverHash('');
    setAssignNotes('');
    setAssignLoadCount(1);
    setAssignDisposal('');
    setAssignDisposalWell(null);
    setDisposalSearch('');
    setDisposalResults([]);
    handleBuilderTabChange('pw');
    setWorkspaceTab('build');
  }

  function cancelPWDispatch() {
    setPwDispatchError('');
    setBuilderChatRequest(null);
    setTicketSeriesOverride(''); setInvoiceSeriesOverride('');
    cancelScopedCreation('assign-modal');
    cancelScopedCreation('multi-assign-modal');
    setSelectedWells(new Map());
    setAssignTarget(null);
    setAssignDriverHash('');
    setAssignNotes('');
    setAssignLoadCount(1);
    setAssignDisposal('');
    setAssignDisposalWell(null);
    setAssignWellSearch('');
    setDisposalSearch('');
    setDisposalResults([]);
  }

  function stopDemoDispatchTour() {
    demoTourRun.current += 1;
    demoTourRunning.current = false;
    setDemoTourTarget(null);
    cancelPWDispatch();
  }

  async function runDemoDispatchTour() {
    if (!isDemoCompany || user?.role !== 'demo_viewer' || demoTourRunning.current) return;
    demoTourRunning.current = true;
    const run = ++demoTourRun.current;
    // The walkthrough must use the registered demo identity, not a visible name
    // or a roster snapshot that may still be loading when the viewer clicks.
    const pause = async (ms: number) => {
      await new Promise(resolve => window.setTimeout(resolve, ms));
      if (run !== demoTourRun.current) throw new Error('Walkthrough stopped');
    };
    try {
      cancelPWDispatch();
      setBuilderOperator('');
      handleBuilderTabChange('pw');
      setWorkspaceTab('build');
      await pause(650);

      setDemoTourTarget('operator');
      await pause(2200);
      setBuilderOperator('Demo Operator');
      setDemoTourTarget('well');
      await pause(1500);
      const readyWells = (await Promise.all([1, 2, 3].map(async number => {
        const name = `Demo Well ${number}`;
        try {
          const result = await httpsCallable(getFirebaseFunctions(), 'demoWellPullPlan')({ wellName: name });
          return (result.data as { ready?: boolean }).ready ? name : null;
        } catch { return null; }
      }))).filter((name): name is string => name !== null);
      if (run !== demoTourRun.current) throw new Error('Walkthrough stopped');
      if (!readyWells.length) throw new Error('All three demo wells are recovering. Try again shortly.');
      const tourWellName = readyWells[Math.floor(Date.now() / 60_000) % readyWells.length];
      for (const letter of tourWellName) {
        setAssignWellSearch(previous => previous + letter);
        await pause(320);
      }
      await pause(3000); // Give viewers time to read the real search dropdown.
      // The page catalog may still be loading on a fresh public-demo visit.
      // Fetch the same governed company catalog for this run when needed.
      let tourWells = allOperatorWells;
      let tourDisposals = allDisposals.map(row => ({ ...row, kind: 'SWD' as const }));
      if (!tourWells.some(row => row.well_name === tourWellName)
        || !tourDisposals.some(row => row.well_name === 'Demo SWD 1')) {
        const response = await httpsCallable(getFirebaseFunctions(), 'getDispatchLocationCatalog')({ companyId: 'wellbuilt-demo' });
        if (run !== demoTourRun.current) throw new Error('Walkthrough stopped');
        const catalog = response.data as { wells: NdicWell[]; disposals: NdicWell[] };
        tourWells = catalog.wells;
        tourDisposals = catalog.disposals.map(row => ({ ...row, kind: 'SWD' as const }));
        setAllOperatorWells(tourWells);
        setAllDisposals(tourDisposals);
      }
      const selectedWell = tourWells.find(row => row.well_name === tourWellName);
      if (!selectedWell) throw new Error(`${tourWellName} is unavailable`);
      setAssignTarget(wells.find(row => (row.ndicName || row.wellName) === selectedWell.well_name) || {
        wellName: selectedWell.well_name, ndicName: selectedWell.well_name,
        ndicApiNo: selectedWell.api_no, currentLevel: '', etaToMax: '', flowRate: '', timestamp: '',
      });
      setAssignWellSearch('');

      setDemoTourTarget('driver');
      await pause(2200);
      const tourDrivers = projectDispatchDriverRoster(await adminGetDemoDriverRoster(), 'wellbuilt-demo');
      if (run !== demoTourRun.current) throw new Error('Walkthrough stopped');
      const selectedDriver = tourDrivers.find(row =>
        (row.driverId || row.key) === '2f6e6f75-b468-4239-9831-71faeb623acb');
      if (!selectedDriver) throw new Error('Antig demo driver is unavailable in the approved demo roster');
      setDrivers(tourDrivers);
      setAssignDriverHash(selectedDriver.key);
      setDemoTourTarget('disposal');
      await pause(1700);
      let search = '';
      for (const letter of 'Demo SWD 1') {
        search += letter;
        setDisposalSearch(search);
        setDisposalResults(search.length >= 2 ? searchDisposals(search, tourDisposals).filter(row => row.kind === 'SWD') : []);
        await pause(320);
      }
      await pause(3000);
      const selectedDisposal = tourDisposals.find(row => row.well_name === 'Demo SWD 1');
      if (!selectedDisposal) throw new Error('Demo SWD 1 is unavailable');
      setAssignDisposalWell(selectedDisposal);
      setAssignDisposal(selectedDisposal.well_name);
      setDisposalSearch('');
      setDisposalResults([]);

      setDemoTourTarget('notes');
      await pause(2200);
      setAssignNotes('Demo production water load');
      setDemoTourTarget('dispatch');
      await pause(3000);
      // No backend job exists until this exact stage. Leaving the page or
      // stopping the walkthrough before now abandons only the local preview.
      // Start observing the phone before dispatch: the demo driver can open
      // DDJD and accept the job before the callable response reaches us.
      window.dispatchEvent(new Event('wellbuilt:demo-phone-tour'));
      await httpsCallable(getFirebaseFunctions(), 'dispatchDemoViewerJob')({
        wellName: selectedWell.well_name,
        disposal: selectedDisposal.well_name,
        driverId: selectedDriver.driverId || selectedDriver.key,
        loadCount: 1,
        notes: 'Demo production water load',
      });
      if (run !== demoTourRun.current) throw new Error('Walkthrough stopped');
      setMessage(`Dispatched ${tourWellName} to AntigDemoDriver. Watch the phone: the driver opens DDJD, taps Accept, then sees Job Review.`);
      cancelPWDispatch();
      setDemoTourTarget(null);
      setWorkspaceTab('jobs');
    } catch (error) {
      if (run === demoTourRun.current && error instanceof Error && error.message !== 'Walkthrough stopped') {
        setMessage(`Error: ${error.message}`);
      }
    } finally {
      if (run === demoTourRun.current) {
        demoTourRunning.current = false;
        setDemoTourTarget(null);
      }
    }
  }

  function dispatchDropoffFields(row?: NdicWell | null, name = row?.well_name) {
    if (!name) return {};
    return {
      disposal: name,
      ...(row?.latitude != null ? { disposalLat: row.latitude } : {}),
      ...(row?.longitude != null ? { disposalLng: row.longitude } : {}),
      ...(row?.api_no ? { disposalApiNo: row.api_no } : {}),
      ...(row?.legal_desc ? { disposalLegalDesc: row.legal_desc } : {}),
      ...(row?.county ? { disposalCounty: row.county } : {}),
    };
  }

  async function submitPWDispatch(quick?: {
    well: WellResponse; driverKey: string; loads: number;
    chat?: NonNullable<typeof builderChatRequest>; reviewed?: boolean; dropoff?: NdicWell | null;
  }) {
    const target = quick?.well || assignTarget;
    const driverKey = quick?.driverKey || assignDriverHash;
    const loadCount = quick?.loads ?? assignLoadCount;
    if (!target || !driverKey) return;
    const fromChat = quick ? quick.chat : builderChatRequest;
    if (quick && (pwAssignmentByWell.has(target.wellName) || (target.ndicName && pwAssignmentByWell.has(target.ndicName))))
      throw new Error('This well is already assigned. Refresh the board before assigning again.');
    if (!quick) setPwDispatchError('');
    setAssigning(true);
    try {
      const driver = drivers.find(d => d.key === driverKey);
      if (!driver) throw new Error('Driver not found');
      assertCanPredispatch(driver);
      if (fromChat) {
        const request = fromChat.request;
        const latest = chatRequestJobs.find(job => job.id === request.id);
        const well = resolveBoardChatWell(request.chatRequestedWell || '', catalogRouteWells);
        if (!latest || fromChat.companyId !== chatRequestCompany || statusUnavailable || readErrors.wells || dataLoading
          || !well || well.wellName !== target.wellName
          || assignmentIdentityForDriver(driver).driverId !== request.chatRequesterId) {
          throw new Error('The request changed or is no longer available. Reopen it from Available Work.');
        }
        if (!Number.isInteger(loadCount) || loadCount < 1 || loadCount > 20) {
          throw new Error('Enter a load count from 1 to 20.');
        }
        const { markedDown, blockedReason, facts } = chatWellAvailability(well);
        const availabilityIssue = blockedReason || (!markedDown && chatWellReadingIssue(facts));
        if (availabilityIssue) throw new Error(availabilityIssue);
        if (quick && !quick.reviewed && (markedDown || pausedWellKeys?.has(well.wellName))) {
          throw new Error('This well needs review. Open the request before assigning.');
        }
        if (markedDown && !window.confirm(
          `${well.ndicName || well.wellName} is marked DOWN. Send this Production Water job to ${request.chatRequesterName || 'the requesting driver'} for ${loadCount} load${loadCount === 1 ? '' : 's'}? The well will stay marked DOWN.`
        )) return;
      }

      const assignedAt = Timestamp.now();
      const liveWell = wells.find(w => w.wellName === target.wellName);
      const priority = getPriority(liveWell || target);

      // Extract first name from legalName for privacy-safe display
      const driverFirstName = driver.legalName ? driver.legalName.split(' ')[0] : driver.displayName;

      // Resolve full NDIC/MBOGC legal name — check operator wells if ndicName not on well_config
      const resolvedNdicName = target.ndicName
        || allOperatorWells.find(w => w.well_name.toLowerCase().includes(target.wellName.toLowerCase()))?.well_name
        || '';

      const job: Omit<DispatchJob, 'id'> = {
        // Canonical driver identity contract (driverId + canonical driverHash + real name).
        ...assignmentIdentityForDriver(driver),
        driverFirstName,
        wellName: target.wellName,
        ndicWellName: resolvedNdicName,
        ...((operatorForBuilderWell(target.wellName, allOperatorWells, resolvedNdicName) || (!quick && builderOperator))
          ? { operator: operatorForBuilderWell(target.wellName, allOperatorWells, resolvedNdicName) || builderOperator } : {}),
        route: target.route || '',
        jobType: 'pw',
        jobTypeId: 'pw',
        packageId: 'water-hauling',
        packetRevision: 4,
        status: 'pending',
        notes: quick ? '' : assignNotes || '',
        priority: priority.sortOrder,
        assignedAt,
        assignedBy: user?.email || 'dashboard',
        estimatedPullTime: liveWell?.nextPullTimeUTC || '',
        ...dispatchLevelSnapshot(liveWell, assignedAt.toMillis()),
        ...(loadCount > 1 ? { loadCount } : {}),
        ...(quick ? dispatchDropoffFields(quick.dropoff) : dispatchDropoffFields(assignDisposalWell, assignDisposal)),
      };

      const chatRequestId = fromChat?.request.id.slice(5);
      const actionId = chatRequestId || `assign_${target.wellName}_${driver.key}`;
      if (user?.role === 'demo_viewer') {
        const demoDriverId = driver.driverId || driver.key;
        await httpsCallable(getFirebaseFunctions(), 'dispatchDemoViewerJob')({
          wellName: target.wellName,
          disposal: quick ? '' : assignDisposal,
          driverId: demoDriverId,
          loadCount: 1,
          notes: quick ? '' : assignNotes,
        });
      } else {
        const created = await staffCreateDispatch({ ...job, ...(chatRequestId ? { dispatchId: chatRequestId } : {}) }, {
          actionId,
          actionScope: 'assign-modal',
          unitId: `${target.wellName}::${driver.key}`,
        }, !quick);
        // The callable has confirmed a durable dispatch ID. Reflect that exact
        // commitment immediately; the live subscription will reconcile it.
        setDispatches(previous => previous.some(row => row.id === created.dispatchId)
          ? previous : [{ ...job, id: created.dispatchId } as DispatchJob, ...previous]);
      }
      // Track PW usage for R&D pipeline (non-blocking)
      const compId = user?.companyId || driver.companyId || 'unknown';
      trackJobTypeUsage('Production Water', compId, 'water-hauling');

      setMessage(`Dispatched ${(fromChat && resolvedNdicName) || target.wellName} to ${driver.legalName || driver.displayName}`);
      if (quick || fromChat) clearAvailableDropoff(fromChat?.request.id || `well:${target.wellName}`);
      if (fromChat) {
        setBuilderChatRequest(null);
        setChatRequestRefresh(value => value + 1);
      }
      if (!quick) {
        setTicketSeriesOverride('');
        setInvoiceSeriesOverride('');
        setAssignWellSearch('');
        setBoardMode('overview');
        setWorkspaceTab('jobs');
        setRightPanelTab('jobs');
        setExpandedBuilder(false);
      }
      setAssignTarget(null);
      setAssignDriverHash('');
      setAssignNotes('');
      setAssignLoadCount(1);
      setAssignDisposal('');
      setAssignDisposalWell(null);
      setDisposalSearch('');
      setDisposalResults([]);
      finalizeAction(actionId);
      if (quick) setTimeout(() => setMessage(''), 4000);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Unknown error';
      if (quick) {
        setMessage(`Error: ${detail}`);
        setTimeout(() => setMessage(''), 5000);
        throw err;
      }
      setPwDispatchError(detail === 'driver_commitment_conflict'
        ? 'Dispatch was blocked because this driver already has a conflicting assignment.'
        : `Dispatch was not confirmed. ${detail}`);
    } finally {
      setAssigning(false);
    }
  }

  const builderChatWell = builderChatRequest
    ? resolveBoardChatWell(builderChatRequest.request.chatRequestedWell || '', catalogRouteWells)
    : undefined;
  const builderChatAvailability = builderChatWell ? chatWellAvailability(builderChatWell) : undefined;
  const builderChatIssue = builderChatAvailability && (builderChatAvailability.blockedReason ||
    (!builderChatAvailability.markedDown && chatWellReadingIssue(builderChatAvailability.facts)));

  // ─── Submit Service Work Job ───────────────────────────────────────────────

  async function submitServiceWork() {
    if (!swWellName.trim() || !swServiceType.trim() || swDriverHashes.size === 0) return;
    const requestedDrivers = swRequestedDrivers.trim() ? Number(swRequestedDrivers) : undefined;
    if (requestedDrivers !== undefined && (!Number.isSafeInteger(requestedDrivers) || requestedDrivers < 1 || requestedDrivers > 100)) {
      setSwError('Enter a requested driver count from 1 to 100, or leave it blank. This is a target, not a cap.'); return;
    }
    if (swServiceType === 'Fresh Water Tank Refill' && swSplitTicket) {
      setSwError('Fresh water tank refills are single-load jobs. Turn off Split Ticket.');
      return;
    }
    if (swOnsiteByDraft && !swOnsiteBy) {
      setSwError('Enter a valid Be onsite by date and time, or clear the field.');
      return;
    }
    const linkedOperator = operatorForBuilderWell(swWellName, allOperatorWells);
    if (builderOperator && linkedOperator && linkedOperator.toLowerCase() !== builderOperator.toLowerCase()) {
      setSwError(`This well belongs to ${linkedOperator}. Choose that operator or another well.`);
      return;
    }
    if (swSplitTicket && !swDropoff.trim()) {
      setSwError('Choose the Split B location before dispatching linked jobs.');
      return;
    }
    if (swSplitTicket && swExtraSplitLegs.some(leg => !leg.disposal.trim())) {
      setSwError('Choose a destination for every split before dispatching linked jobs.');
      return;
    }
    if (swSplitTicket && swBblPlan.error) {
      setSwError('Enter non-negative numbers for BBLs, or leave the fields blank.');
      return;
    }
    if (swSplitRepeatError) { setSwError(swSplitRepeatError); return; }
    if (swSplitTicket && swSplitLoadPlans.some(plan => {
      const planOperator = operatorForBuilderWell(plan.wellName, allOperatorWells);
      return !!builderOperator && !!planOperator && planOperator.toLowerCase() !== builderOperator.toLowerCase();
    })) {
      setSwError('A copied pickup belongs to a different operator. Use a separate dispatch for that pickup.');
      return;
    }
    setSwSubmitting(true);
    setSwError(null);
    try {
      const firestore = getFirestoreDb();
      const selectedDrivers = drivers.filter(d => swDriverHashes.has(d.key));
      if (selectedDrivers.length === 0) throw new Error('No drivers found');
      selectedDrivers.forEach(driver => assertCanPredispatch(driver));
      if (user?.role === 'demo_viewer') {
        const bbls = Number(swDemoBbls);
        if (!/^Demo Service Well [12]$/.test(swWellName.trim())
          || !/^Demo Well [1-3]$/.test(swDropoff.trim())
          || swServiceType !== 'Hot Oiler'
          || selectedDrivers.length !== 1
          || (selectedDrivers[0].driverId || selectedDrivers[0].key) !== '2f6e6f75-b468-4239-9831-71faeb623acb'
          || swSplitTicket || !Number.isInteger(bbls) || bbls < 5 || bbls > 120 || bbls % 5 !== 0) {
          throw new Error('Choose a demo service well, a different demo well for drop-off, Antig, Hot Oiler, and 5–120 BBL in steps of 5.');
        }
        await httpsCallable(getFirebaseFunctions(), 'dispatchDemoViewerJob')({
          jobType: 'service', serviceType: 'Hot Oiler', bbls,
          wellName: swWellName.trim(), disposal: swDropoff.trim(),
          driverId: selectedDrivers[0].driverId || selectedDrivers[0].key,
          loadCount: 1, notes: swNotes.trim(),
        });
        setMessage(`Hot Oiler service job dispatched to Antig: ${bbls} BBL from ${swWellName.trim()} to ${swDropoff.trim()}.`);
        setSwWellName(''); setSwDropoff(''); setSwServiceType(''); setSwHotWater(false); setSwNotes('');
        setSwRequestedDrivers(''); setPastedSwJobRequest('');
        setSwDriverHashes(new Set());
        setWorkspaceTab('jobs');
        return;
      }

      // Look up NDIC name from wells list or operator wells
      const trimmedTarget = swWellName.trim();
      const trimmedTargetLower = trimmedTarget.toLowerCase();
      const matchedWell = wells.find(w =>
        (w.wellName && w.wellName.toLowerCase() === trimmedTargetLower) ||
        (w.ndicName && w.ndicName.toLowerCase() === trimmedTargetLower)
      );
      const matchedOperatorWell = !matchedWell
        ? allOperatorWells.find(w =>
            (w.well_name && w.well_name.toLowerCase() === trimmedTargetLower) ||
            (w.well_name && w.well_name.toLowerCase().includes(trimmedTargetLower))
          )
        : undefined;

      const swResolvedWellName = matchedWell?.wellName || matchedOperatorWell?.well_name || trimmedTarget;
      const swNdicName = matchedWell?.ndicName || matchedOperatorWell?.well_name || '';

      const trimmedServiceType = swServiceType.trim();
      const mappedPkgId = jobTypeToPackageId[trimmedServiceType];
      const swPackageId = (mappedPkgId && mappedPkgId !== 'custom') ? mappedPkgId : 'water-hauling';

      await executeServiceWorkWorkflow({
        workflow: swWorkflow,
        coordinator,
        invoke: getDispatchCallableInvoker(),
        selectedDrivers,
        wellName: swResolvedWellName,
        ndicWellName: swNdicName,
        operator: linkedOperator || builderOperator,
        serviceType: trimmedServiceType,
        requestedDrivers,
        ...freshWaterFields(trimmedServiceType, swCanChooseHotWater && swHotWater ? 'hot' : 'cold'),
        packageId: swPackageId,
        customJobTypes: customJobTypesList,
        dropoff: swDropoff.trim() || undefined,
        splitABbls: swSplitABbls,
        splitBBbls: swSplitBBbls,
        splitBNotes: swSplitBNotes,
        splitLoadCount: swSplitLoadCount,
        splitLoadPlans: swSplitLoadPlans,
        onsiteBy: swOnsiteBy || undefined,
        notes: swNotes || undefined,
        isSplitTicket: swSplitTicket,
        isHeavyWater: swHeavyWater,
        extraSplitLegs: swExtraSplitLegs,
        assignedBy: user?.email || 'dashboard',
        userEmail: user?.email || undefined,
        tenantId: sessionTenantId,
        userId: sessionUserId,
        onUiComplete: async () => {
          // Track job type usage for R&D pipeline (non-blocking)
          const compId = user?.companyId || selectedDrivers[0]?.companyId || 'unknown';
          trackJobTypeUsage(trimmedServiceType, compId, jobTypeToPackageId[trimmedServiceType] || 'custom');

          // Auto-create group chat thread for multi-driver SW jobs
          if (selectedDrivers.length > 1 && swWorkflow.serviceGroupId) {
            try {
              const myPid = user?.uid ? `user:${user.uid}` : '';
              const participants = [myPid, ...selectedDrivers.map(d => `driver:${d.key}`)].filter(Boolean);
              const participantNames: Record<string, string> = {};
              if (myPid) participantNames[myPid] = user?.displayName || 'Dispatch';
              selectedDrivers.forEach(d => {
                participantNames[`driver:${d.key}`] = d.legalName || d.displayName;
              });
              const threadTitle = `${trimmedServiceType} — ${swResolvedWellName}`;
              const crewNames = selectedDrivers.map(d => (d.legalName || d.displayName).split(' ')[0]).join(', ');
              const sysText = `Crew conversation opened: ${trimmedServiceType} at ${swResolvedWellName}\nCrew: ${crewNames}${swNotes ? `\nNotes: ${swNotes}` : ''}${swDropoff.trim() ? `\nDrop-off: ${swDropoff.trim()}` : ''}`;
              const threadRef = await addDoc(collection(firestore, 'chat_threads'), {
                type: 'service_group',
                serviceGroupId: swWorkflow.serviceGroupId,
                companyId: user?.companyId || '',
                title: threadTitle,
                participants,
                participantNames,
                status: 'active',
                createdAt: Timestamp.now(),
                updatedAt: Timestamp.now(),
                lastRead: {},
                lastMessage: { text: sysText, senderId: 'system', senderName: 'System', timestamp: Timestamp.now(), type: 'system' },
              });
              await addDoc(collection(firestore, 'chat_threads', threadRef.id, 'messages'), {
                text: sysText, senderId: 'system', senderName: 'System', timestamp: Timestamp.now(), type: 'system',
                systemType: 'service_group_created',
              });
            } catch (chatErr) {
              console.warn('[Dispatch] Auto-create SW chat failed (non-blocking):', chatErr);
            }
          }

          const names = selectedDrivers.map(d => d.legalName || d.displayName).join(', ');
          setTicketSeriesOverride(''); setInvoiceSeriesOverride('');
          setMessage(`Service work dispatched to ${names}`);
          setSwError(null);
          setSwWellName('');
          setSwDropoff('');
          setSwSplitABbls('');
          setSwSplitBBbls('');
          setSwSplitBNotes('');
          setSwServiceType(''); setSwHotWater(false);
          setSwOnsiteBy('');
          setSwOnsiteByDraft(false);
          setSwOnsiteByInputKey(key => key + 1);
          setSwNotes('');
          setSwRequestedDrivers(''); setPastedSwJobRequest('');
          setSwDriverHashes(new Set());
          setSwSplitTicket(false);
          setSwHeavyWater(false);
          setSwExtraSplitLegs([]);
          setSwSplitLoadCount(1);
          setSwSplitLoadPlans([]);
          setTimeout(() => setMessage(''), 4000);

          // Mint new workflow identity for the next deliberate service job
          setSwWorkflow(createServiceWorkWorkflow());
        },
      });
    } catch (err: any) {
      const rawMsg = err?.message || 'Failed to dispatch service work';
      const errMsg = rawMsg.includes('split_dropoff_required')
        ? 'Choose the Split B location before dispatching linked jobs.'
        : rawMsg.includes('split_bbls_invalid')
        ? 'Enter a non-negative number for split job BBLs, or leave the field blank.'
        : rawMsg.includes('sent_dispatch_material_changed')
        ? 'A linked job was already sent. Review that job before starting a different split dispatch.'
        : rawMsg;
      setSwError(errMsg);
      setMessage(`Error: ${errMsg}`);
      setTimeout(() => setMessage(''), 5000);
    } finally {
      setSwSubmitting(false);
    }
  }

  function cancelServiceWork() {
    cancelServiceWorkWorkflow(swWorkflow, coordinator);
    setSwError(null);
    setSwWellName('');
    setSwDropoff('');
    setSwSplitABbls('');
    setSwSplitBBbls('');
    setSwSplitBNotes('');
    setSwServiceType(''); setSwHotWater(false);
    setSwOnsiteBy('');
    setSwOnsiteByDraft(false);
    setSwOnsiteByInputKey(key => key + 1);
    setSwNotes('');
    setSwDriverHashes(new Set());
    setSwSplitTicket(false);
    setSwHeavyWater(false);
    setSwExtraSplitLegs([]);
    setSwSplitLoadCount(1);
    setSwSplitLoadPlans([]);
    setSwWorkflow(createServiceWorkWorkflow());
  }

  // ─── Cancel Dispatch ───────────────────────────────────────────────────────

  async function dismissDeclinedDispatch(jobId: string, reason?: string) {
    try {
      await dismissDispatch(jobId, reason);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Dismiss failed';
      setMessage(`Dismiss failed: ${msg.replace(/^FirebaseError:\s*/i, '')}`);
      setTimeout(() => setMessage(''), 5000);
      throw err;
    }
  }

  async function cancelDispatch(jobId: string) {
    try {
      await staffCancelDispatch(jobId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Cancel failed';
      setMessage(`Failed to cancel dispatch [${msg.replace(/^FirebaseError:\s*/i, '')}]`);
      setTimeout(() => setMessage(''), 5000);
    }
  }

  // ─── Project CRUD ───────────────────────────────────────────────────────

  async function createProject() {
    if (!guardCreateDispatch()) return;
    if (!newProjectName.trim()) return;
    const requiredBarrels = newProjectBarrels.trim() ? Number(newProjectBarrels) : null;
    const plannedLoads = newProjectPlannedLoads.trim() ? Number(newProjectPlannedLoads) : null;
    const requestedDrivers = newProjectRequestedDrivers.trim() ? Number(newProjectRequestedDrivers) : null;
    if (requiredBarrels !== null && (!Number.isFinite(requiredBarrels) || requiredBarrels <= 0 || requiredBarrels > 1000000)) {
      setMessage('Enter a required barrel amount greater than zero.'); return;
    }
    if (plannedLoads !== null && (!Number.isInteger(plannedLoads) || plannedLoads < 1 || plannedLoads > 10000)) {
      setMessage('Enter a whole-number planned load estimate, or leave it blank.'); return;
    }
    if (requestedDrivers !== null && (!Number.isSafeInteger(requestedDrivers) || requestedDrivers < 1 || requestedDrivers > 100)) {
      setMessage('Enter a requested driver count from 1 to 100, or leave it blank.'); return;
    }
    try { Array.from(newProjectDriverHashes).forEach(hash => {
      const driver = drivers.find(row => row.key === hash);
      if (driver) assertCanPredispatch(driver);
    }); } catch (error) { setMessage(error instanceof Error ? error.message : 'Driver is off today'); return; }
    if (Array.from(newProjectDriverHashes).some(hash => {
      const driver = drivers.find(driver => driver.key === hash);
      const shift = driver ? plannedDriverShift(driver, builderShiftDate) : null;
      return shift !== 'day' && shift !== 'night';
    })) {
      setMessage('Set each selected project driver to D or N for the shift date first.');
      return;
    }
    setCreatingProject(true);
    try {
      const firestore = getFirestoreDb();
      const today = builderShiftDate;
      // Build initial driver schedule for today
      const schedule: Record<string, string[]> = {};
      if (newProjectDriverHashes.size > 0) {
        schedule[today] = Array.from(newProjectDriverHashes);
      }
      // Build day/night driver arrays from shift assignments
      const dayHashes: string[] = [];
      const nightHashes: string[] = [];
      for (const hash of newProjectDriverHashes) {
        const driver = drivers.find(driver => driver.key === hash);
        const shift = driver ? plannedDriverShift(driver, builderShiftDate) : null;
        if (shift === 'day') dayHashes.push(hash);
        else nightHashes.push(hash);
      }
      const canonicalIds = (hashes: string[]) => hashes.map(hash => {
        const driver = drivers.find(d => d.key === hash);
        return driver?.driverId || hash;
      });

      // Firestore rejects `undefined` field values — every optional field
      // either uses `|| null` (string-typed optionals) or the spread-omit
      // pattern (array-typed optionals + objects). Replaces the prior
      // `|| undefined` form which threw "Unsupported field value: undefined"
      // at addDoc when any optional input was empty.
      const projectData: ProjectDataInput = {
        name: newProjectName.trim(),
        wellNames: newProjectWells,
        operatorName: newProjectOperator.trim(),
        companyId: sessionTenantId || '',
        createdBy: user?.email || '',
        createdAt: Timestamp.now(),
        startDate: today,
        projectedEndDate: newProjectEndDate || null,
        status: 'active',
        jobType: newProjectJobType,
        serviceType: newProjectServiceType || null,
        notes: newProjectNotes.trim() || null,
        ...(requiredBarrels !== null ? { requiredBarrels } : {}),
        ...(plannedLoads !== null ? { plannedLoads } : {}),
        ...(requestedDrivers !== null ? { requestedDrivers } : {}),
        ...(MANAGED_SERIES_SERVICE_ENABLED && managedSeries.length ? (() => {
          const ticket = presentedSeries({ companyId: viewedCompanyId || '', kind: 'ticket', operator: newProjectOperator,
            overrideId: ticketSeriesOverride, companyDefaultId: seriesDefaults.ticket,
            customerDefaults: seriesCustomerDefaults, rows: managedSeries });
          const invoice = presentedSeries({ companyId: viewedCompanyId || '', kind: 'invoice', operator: newProjectOperator,
            overrideId: invoiceSeriesOverride, companyDefaultId: seriesDefaults.invoice,
            customerDefaults: seriesCustomerDefaults, rows: managedSeries });
          if ((ticket.selectedId && !ticket.row) || (invoice.selectedId && !invoice.row))
            throw new Error('Selected number series is no longer available. Refresh and review the job.');
          return { ...(ticket.row ? { ticketSeriesId: ticket.row.id } : {}),
            ...(invoice.row ? { invoiceSeriesId: invoice.row.id } : {}) };
        })() : {}),
        driverSchedule: schedule,
        ...(dayHashes.length > 0 ? { dayDriverHashes: dayHashes } : {}),
        ...(nightHashes.length > 0 ? { nightDriverHashes: nightHashes } : {}),
        ...(dayHashes.length > 0 ? { dayDriverIds: canonicalIds(dayHashes) } : {}),
        ...(nightHashes.length > 0 ? { nightDriverIds: canonicalIds(nightHashes) } : {}),
        ...(Object.keys(newProjectDriverDisposals).length > 0 ? { driverDisposals: newProjectDriverDisposals } : {}),
      };

      const projectWriter: FirestoreProjectWriter = {
        getDoc: async (pId: string) => {
          const snap = await getDoc(doc(firestore, 'projects', pId));
          return {
            exists: snap.exists(),
            data: () => snap.data(),
          };
        },
        setDoc: async (pId: string, data: Record<string, unknown>) => {
          await setDoc(doc(firestore, 'projects', pId), data);
        },
      };

      await executeCreateProjectWorkflow({
        workflow: projectWorkflow,
        coordinator,
        invoke: getDispatchCallableInvoker(),
        projectWriter,
        projectData,
        autoDispatchInitial: false,
        wells,
        drivers,
        assignedBy: user?.email || '',
        tenantId: sessionTenantId,
        userId: sessionUserId,
        onUiComplete: async (pId) => {
          // Auto-create project chat thread with all assigned drivers
          if (newProjectDriverHashes.size > 0) {
            try {
              const allDriverHashes = Array.from(newProjectDriverHashes);
              const myPid = user?.uid ? `user:${user.uid}` : '';
              const participants = [myPid, ...allDriverHashes.map(h => `driver:${h}`)].filter(Boolean);
              const participantNames: Record<string, string> = {};
              if (myPid) participantNames[myPid] = user?.displayName || 'Dispatch';
              allDriverHashes.forEach(h => {
                const d = drivers.find(dr => dr.key === h);
                if (d) participantNames[`driver:${h}`] = d.displayName;
              });
              const threadTitle = newProjectName.trim() || `Project - ${newProjectWells[0] || 'Unnamed'}`;
              const crewNames = allDriverHashes.map(h => { const d = drivers.find(dr => dr.key === h); return d ? (d.legalName || d.displayName).split(' ')[0] : h; }).join(', ');
              const sysText = `Project "${threadTitle}" created\nCrew: ${crewNames}\nSites: ${newProjectWells.length ? newProjectWells.join(', ') : 'Chosen per load'}${newProjectNotes ? `\nNotes: ${newProjectNotes}` : ''}`;
              const threadRef = await addDoc(collection(firestore, 'chat_threads'), {
                type: 'project',
                projectId: pId,
                companyId: sessionTenantId || '',
                title: threadTitle,
                participants,
                participantNames,
                status: 'active',
                createdAt: Timestamp.now(),
                updatedAt: Timestamp.now(),
                lastRead: {},
                lastMessage: { text: sysText, senderId: 'system', senderName: 'System', timestamp: Timestamp.now(), type: 'system' },
              });
              await addDoc(collection(firestore, 'chat_threads', threadRef.id, 'messages'), {
                text: sysText, senderId: 'system', senderName: 'System', timestamp: Timestamp.now(), type: 'system',
              });
            } catch (chatErr) {
              console.warn('[Dispatch] Auto-create project chat failed (non-blocking):', chatErr);
            }
          }

          // Reset form
          setNewProjectName('');
          setNewProjectWells([]);
          setNewProjectOperator('');
          setNewProjectNotes('');
          setNewProjectBarrels('');
          setNewProjectPlannedLoads('');
          setNewProjectRequestedDrivers('');
          setPastedJobRequest('');
          setNewProjectEndDate('');
          setNewProjectDriverHashes(new Set());
          setNewProjectDriverDisposals({});
          setNewProjectJobType('service');
          setNewProjectServiceType('');
          setProjectWellSearch('');
          setMessage('Project created');
          setTimeout(() => setMessage(''), 3000);

          // Mint new project workflow identity for the next deliberate project
          setProjectWorkflow(createProjectWorkflow());
        },
      });
    } catch (err: any) {
      setMessage(`Error creating project: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    } finally {
      setCreatingProject(false);
    }
  }

  function cancelProject() {
    setEditingProject(null);
    cancelCreateProjectWorkflow(projectWorkflow, coordinator);
    setNewProjectName('');
    setNewProjectWells([]);
    setNewProjectOperator('');
    setNewProjectNotes('');
    setNewProjectBarrels('');
    setNewProjectPlannedLoads('');
    setNewProjectRequestedDrivers('');
    setPastedJobRequest('');
    setNewProjectEndDate('');
    setNewProjectDriverHashes(new Set());
    setNewProjectDriverDisposals({});
    setNewProjectJobType('service');
    setNewProjectServiceType('');
    setTicketSeriesOverride(''); setInvoiceSeriesOverride('');
    setProjectWellSearch('');
    setProjectWorkflow(createProjectWorkflow());
  }

  async function updateProjectStatus(projectId: string, status: 'active' | 'paused' | 'completed') {
    if (!guardCreateDispatch()) return;
    if (status === 'completed') {
      const project = projects.find(row => row.id === projectId);
      const progress = projectBarrelProgress(project?.requiredBarrels, projectInvoices.map(invoice => invoice.totalBarrels || 0));
      if (progress.remaining !== null && progress.remaining > 0 && !window.confirm(
        `${progress.remaining.toLocaleString()} required BBL are not yet recorded. Complete this project anyway?`,
      )) return;
    }
    try {
      const firestore = getFirestoreDb();
      const updates: Record<string, any> = { status };
      if (status === 'completed') updates.actualEndDate = new Date().toISOString().slice(0, 10);
      await updateDoc(doc(firestore, 'projects', projectId), updates);
      if (status === 'completed') {
        setSelectedProject(null);
      }
      setMessage(`Project ${status === 'completed' ? 'completed' : status === 'paused' ? 'paused' : 'resumed'}`);
      setTimeout(() => setMessage(''), 3000);
    } catch (err: any) {
      setMessage(`Error: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    }
  }

  async function addDriverToProjectToday(projectId: string, driverHash: string) {
    if (!guardCreateDispatch()) return;
    const today = new Date().toISOString().slice(0, 10);
    const project = projects.find(p => p.id === projectId);
    if (!project) return;
    try {
      const firestore = getFirestoreDb();
      const currentSchedule = project.driverSchedule || {};
      const todayDrivers = currentSchedule[today] || [];
      if (todayDrivers.includes(driverHash)) return;
      await updateDoc(doc(firestore, 'projects', projectId), {
        [`driverSchedule.${today}`]: [...todayDrivers, driverHash],
      });

      // Joining a project changes its roster. A load is issued separately with
      // its own pickup and drop-off from the project's Activity tab.
      const driver = drivers.find(d => d.key === driverHash);
      if (driver) {
        // Auto-add driver to existing project chat thread
        try {
          const firestore2 = getFirestoreDb();
          const threadSnap = await getDocs(query(
            collection(firestore2, 'chat_threads'),
            where('projectId', '==', projectId),
            where('type', '==', 'project'),
          ));
          if (!threadSnap.empty) {
            const threadDoc = threadSnap.docs[0];
            const threadData = threadDoc.data();
            const driverPid = `driver:${driverHash}`;
            if (!threadData.participants?.includes(driverPid)) {
              const driverFirstName = driver.legalName ? driver.legalName.split(' ')[0] : driver.displayName;
              await updateDoc(doc(firestore2, 'chat_threads', threadDoc.id), {
                participants: [...(threadData.participants || []), driverPid],
                [`participantNames.${driverPid}`]: driver.legalName || driver.displayName,
                updatedAt: Timestamp.now(),
              });
              const joinText = `${driverFirstName} joined the project`;
              await addDoc(collection(firestore2, 'chat_threads', threadDoc.id, 'messages'), {
                text: joinText, senderId: 'system', senderName: 'System', timestamp: Timestamp.now(), type: 'system',
                systemType: 'driver_joined',
              });
              await updateDoc(doc(firestore2, 'chat_threads', threadDoc.id), {
                lastMessage: { text: joinText, senderId: 'system', senderName: 'System', timestamp: Timestamp.now(), type: 'system' },
              });
            }
          }
        } catch (chatErr) {
          console.warn('[Dispatch] Auto-add driver to project chat failed (non-blocking):', chatErr);
        }
      }
    } catch (err: any) {
      setMessage(`Error: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    }
  }

  async function dispatchProjectLoad(project: Project, draft: ProjectLoadDraft, workflow: ServiceWorkWorkflowState) {
    if (!guardCreateDispatch() || !project.id || project.status !== 'active') throw new Error('Project is not active');
    const driver = drivers.find(d => d.key === draft.driverHash);
    if (!driver) throw new Error('Choose a project driver');
    assertCanPredispatch(driver);
    const pickup = draft.pickup.trim();
    const dropoff = draft.dropoff.trim();
    if (!pickup) throw new Error('Choose a pickup for this load');
    if (!Number.isInteger(draft.loadCount) || draft.loadCount < 1 || draft.loadCount > 20) throw new Error('Enter 1–20 loads');
    if (draft.splitTicket && !dropoff) throw new Error('Split tickets need a drop-off');
    const well = wells.find(w => w.wellName.toLowerCase() === pickup.toLowerCase() || w.ndicName?.toLowerCase() === pickup.toLowerCase());
    if (draft.splitTicket) {
      await executeServiceWorkWorkflow({
        workflow, coordinator, invoke: getDispatchCallableInvoker(),
        selectedDrivers: [driver], wellName: well?.wellName || pickup,
        ndicWellName: well?.ndicName || pickup,
        operator: project.operatorName, serviceType: project.serviceType || 'Service Work',
        packageId: jobTypeToPackageId[project.serviceType || ''] || 'water-hauling',
        projectId: project.id, dropoff, splitABbls: draft.pickupBbls,
        ticketSeriesId: project.ticketSeriesId, invoiceSeriesId: project.invoiceSeriesId,
        splitBBbls: draft.deliveryBbls, splitLoadCount: draft.loadCount,
        isSplitTicket: true, assignedBy: user?.email || 'dashboard',
        tenantId: sessionTenantId, userId: sessionUserId,
      });
    } else {
      const isPw = project.jobType === 'pw';
      const actionId = workflow.actionId;
      await staffCreateDispatch({
        ...assignmentIdentityForDriver(driver),
        driverFirstName: driver.legalName?.split(' ')[0] || driver.displayName,
        wellName: well?.wellName || pickup,
        ndicWellName: well?.ndicName || pickup,
        operator: project.operatorName,
        route: well?.route || '',
        jobType: isPw ? 'pw' : 'service',
        jobTypeId: isPw ? 'pw' : canonicalJobTypeIdForServiceType(project.serviceType),
        ...(isPw ? {} : { serviceType: project.serviceType || 'Service Work' }),
        packageId: 'water-hauling', packetRevision: 4,
        status: 'pending', priority: 500,
        assignedAt: Timestamp.now(), assignedBy: user?.email || 'dashboard',
        projectId: project.id,
        ...(project.ticketSeriesId ? { ticketSeriesId: project.ticketSeriesId } : {}),
        ...(project.invoiceSeriesId ? { invoiceSeriesId: project.invoiceSeriesId } : {}),
        notes: project.notes || '',
        ...(dropoff ? { disposal: dropoff } : {}),
        ...(draft.loadCount > 1 ? { loadCount: draft.loadCount } : {}),
      }, {
        actionId, actionScope: 'project-load', unitId: `${project.id}::${driver.key}::load`,
      });
      finalizeAction(actionId);
    }
    setMessage(`Dispatched ${draft.loadCount} project load${draft.loadCount === 1 ? '' : 's'} to ${driver.legalName || driver.displayName}`);
    setTimeout(() => setMessage(''), 4000);
  }

  // ─── Reassign Declined Job ────────────────────────────────────────────────

  // Reassign an assigned-but-not-started well from the Needs Pull queue. Updates
  // the existing dispatch in place (no duplicate). Accepted → explicit confirm.
  function openReassignInPlace(job: DispatchJob) {
    if (job.status === 'accepted') {
      const ok = window.confirm(
        `${job.ndicWellName || job.wellName} is already accepted by ${job.driverFirstName || job.driverName || 'the driver'}.\n\n` +
        `Reassign it to a different driver?`,
      );
      if (!ok) return;
    }
    setReassignMode('in_place');
    setReassignError('');
    setReassignJob(job);
    setReassignDriverHash('');
    setReassignLoads(0);
  }

  function openReassignModal(job: DispatchJob) {
    setReassignError('');
    setReassignMode('declined');
    setReassignJob(job);
    setReassignDriverHash('');
    setReassignLoads(0); // default: all remaining loads
  }

  async function submitReassign() {
    if (!reassignJob || !reassignDriverHash) return;
    setReassigning(true);
    setReassignError('');
    try {
      const driver = drivers.find(d => d.key === reassignDriverHash);
      if (!driver) throw new Error('Driver not found');

      const firestore = getFirestoreDb();
      // A driver may have started the job after this modal opened. Confirm the
      // live server state before creating a replacement or changing ownership.
      const latest = reassignJob.id ? await getDocFromServer(doc(firestore, 'dispatches', reassignJob.id)) : null;
      const currentJob = latest?.exists() ? { ...latest.data(), id: latest.id } as DispatchJob : null;
      const assignedDriver = currentJob ? resolveDispatchDriver(currentJob, drivers) : null;
      const blocked = reassignmentBlockedReason(currentJob && {
        ...currentJob,
        driverName: assignedDriver ? operationalDriverName(assignedDriver) : currentJob.driverName,
      });
      if (blocked) {
        if (currentJob) setReassignJob(currentJob);
        setReassignError(blocked);
        return;
      }
      const driverFirstName = driver.legalName ? driver.legalName.split(' ')[0] : driver.displayName;

      // ── In-place reassign (assigned-but-not-started): update the SAME dispatch
      // identity with the new driver — never mint a duplicate dispatch/invoice/job. ──
      if (reassignMode === 'in_place') {
        if (reassignJob.id) {
          await staffUpdateDispatch(reassignJob.id, {
            // Reassign moves the SAME dispatch to the destination driver's canonical identity.
            ...assignmentIdentityForDriver(driver),
            driverFirstName,
            assignedAt: Timestamp.now(),
            assignedBy: user?.email || 'dashboard',
            status: 'pending', // hand the same job to the new driver
          });
        }
        setMessage(`Reassigned ${reassignJob.ndicWellName || reassignJob.wellName} to ${driverFirstName}`);
        setReassignJob(null);
        setReassignDriverHash('');
        setReassignMode('declined');
        setReassigning(false);
        return;
      }

      // Create a new dispatch with the same job details but new driver
      const newJob: Record<string, any> = {
        ...(reassignJob.ticketSeriesId ? { ticketSeriesId: reassignJob.ticketSeriesId } : {}),
        ...(reassignJob.invoiceSeriesId ? { invoiceSeriesId: reassignJob.invoiceSeriesId } : {}),
        // Canonical driver identity contract (driverId + canonical driverHash + real name).
        ...assignmentIdentityForDriver(driver),
        driverFirstName,
        wellName: reassignJob.wellName,
        ndicWellName: reassignJob.ndicWellName || '',
        route: reassignJob.route || '',
        jobType: reassignJob.jobType,
        jobTypeId: reassignJob.jobTypeId || (reassignJob.jobType === 'pw' ? 'pw' : (reassignJob.serviceType ? canonicalJobTypeIdForServiceType(reassignJob.serviceType) : 'service-work')),
        packageId: reassignJob.packageId || 'water-hauling',
        packetRevision: reassignJob.packetRevision || 4,
        status: 'pending',
        notes: reassignJob.notes || '',
        priority: reassignJob.priority,
        assignedAt: Timestamp.now(),
        assignedBy: user?.email || 'dashboard',
        ...(reassignJob.projectId ? { projectId: reassignJob.projectId } : {}),
        estimatedPullTime: reassignJob.estimatedPullTime || '',
        currentLevel: reassignJob.currentLevel || '',
        flowRate: reassignJob.flowRate || '',
      };

      // Carry over disposal info
      if (reassignJob.disposal) newJob.disposal = reassignJob.disposal;
      if (reassignJob.disposalLat) newJob.disposalLat = reassignJob.disposalLat;
      if (reassignJob.disposalLng) newJob.disposalLng = reassignJob.disposalLng;
      if (reassignJob.disposalApiNo) newJob.disposalApiNo = reassignJob.disposalApiNo;
      if (reassignJob.disposalCounty) newJob.disposalCounty = reassignJob.disposalCounty;
      // Handle load counts for multi-load jobs
      const remainingLoads = (reassignJob.loadCount || 1) - (reassignJob.loadsCompleted || 0);
      const loadsToReassign = reassignLoads > 0 ? Math.min(reassignLoads, remainingLoads) : remainingLoads;
      const loadsKept = remainingLoads - loadsToReassign;

      if (loadsToReassign > 1) newJob.loadCount = loadsToReassign;
      // Carry over service work fields
      if (reassignJob.serviceType) newJob.serviceType = reassignJob.serviceType;
      if (reassignJob.serviceGroupId) newJob.serviceGroupId = reassignJob.serviceGroupId;
      if (reassignJob.assignedDrivers) newJob.assignedDrivers = reassignJob.assignedDrivers;
      if (reassignJob.disposalLegalDesc) newJob.disposalLegalDesc = reassignJob.disposalLegalDesc;

      const actionId = `reassign_${reassignJob.id || reassignJob.wellName}_${driver.key}`;
      await staffCreateDispatch(newJob, {
        actionId,
        actionScope: 'reassign-modal',
        unitId: `${reassignJob.id || reassignJob.wellName}::${driver.key}`,
      });
      // Update the original job
      if (reassignJob.id) {
        if (loadsKept > 0) {
          // Partial reassign — reduce load count on original, keep it active
          await staffUpdateDispatch(reassignJob.id, {
            loadCount: (reassignJob.loadsCompleted || 0) + loadsKept,
          });
        } else {
          // Full reassign — cancel the original
          await staffCancelDispatch(reassignJob.id);
          await staffUpdateDispatch(reassignJob.id, {
            reassignedTo: driver.displayName,
          });
        }
      }

      const loadLabel = loadsToReassign > 1 ? ` (${loadsToReassign} loads)` : '';
      setMessage(`Reassigned ${reassignJob.ndicWellName || reassignJob.wellName}${loadLabel} to ${driverFirstName}`);
      setReassignJob(null);
      setReassignDriverHash('');
      finalizeAction(actionId);
      setTimeout(() => setMessage(''), 4000);
    } catch (err: unknown) {
      // Keep the failure in the open modal until dispatch acts on it. The page
      // banner is behind this overlay and used to disappear after five seconds.
      setReassignError(reassignmentFailureMessage(err));
    } finally {
      setReassigning(false);
    }
  }

  async function assignTransfer(jobId: string, driverHash: string, driverName: string) {
    try {
      const firestore = getFirestoreDb();
      const driver = drivers.find(d => d.key === driverHash);
      const driverFirstName = driver?.legalName ? driver.legalName.split(' ')[0] : driverName;
      await staffUpdateDispatch(jobId, {
        // Canonical driver identity when the driver resolves; compat fallback otherwise.
        ...(driver ? assignmentIdentityForDriver(driver) : { driverHash, driverName }),
        driverFirstName,
        status: 'pending', // Approve: move from pending_approval → pending so driver sees it
      });
      setMessage(`Transfer approved → assigned to ${driverFirstName}`);
      setTimeout(() => setMessage(''), 3000);
    } catch (err: any) {
      setMessage(`Error: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    }
  }

  // ─── Multi-Select Helpers ──────────────────────────────────────────────────

  function toggleWellSelection(wellName: string) {
    if (user?.role === 'demo_viewer') return;
    // Entering multi-well mode clears single-well assignment
    setAssignTarget(null);
    handleBuilderTabChange('pw');
    const next = new Map(selectedWells);
    if (next.has(wellName)) next.delete(wellName);
    else next.set(wellName, 1);
    setSelectedWells(next);
    syncQueueSelectionOperator(next);
  }

  function syncQueueSelectionOperator(chosen: Map<string, number>) {
    if (chosen.size === 0) return;
    const operators = Array.from(chosen.keys(), name => {
      const well = wells.find(w => w.wellName === name);
      return operatorForBuilderWell(name, allOperatorWells, well?.ndicName);
    });
    const first = operators[0];
    // A mixed or unresolved selection remains "All operators"; each job still
    // receives its own well's operator when bulk dispatch is submitted.
    setBuilderOperator(first && operators.every(name => name.toLowerCase() === first.toLowerCase()) ? first : '');
  }

  function setWellLoadCount(wellName: string, count: number) {
    setSelectedWells(prev => {
      const next = new Map(prev);
      next.set(wellName, Math.max(1, count));
      return next;
    });
  }

  function toggleSelectAll() {
    if (user?.role === 'demo_viewer') return;
    setAssignTarget(null); // Clear single-well mode
    handleBuilderTabChange('pw');
    // Only actionable (unassigned, dispatchable) rows are bulk-selectable — the
    // assigned-but-not-started group has no Assign/checkbox.
    const selectableWells = queueRows.filter(q => !q.assignment && q.priority.state !== 'down').map(q => q.well.wellName);

    if (selectableWells.every(w => selectedWells.has(w))) {
      setSelectedWells(new Map());
    } else {
      const next = new Map(selectedWells);
      selectableWells.forEach(w => {
        if (!next.has(w)) next.set(w, 1);
      });
      setSelectedWells(next);
      syncQueueSelectionOperator(next);
    }
  }

  const totalSelectedLoads = useMemo(() => {
    let total = 0;
    selectedWells.forEach(count => total += count);
    return total;
  }, [selectedWells]);

  // ─── Bulk Dispatch ──────────────────────────────────────────────────────────

  async function submitBulkDispatch() {
    if (selectedWells.size === 0 || !assignDriverHash) return;
    if (user?.role === 'demo_viewer') {
      setMessage('Choose one demo well at a time to dispatch a single load.');
      return;
    }
    setAssigning(true);
    try {
      const driver = drivers.find(d => d.key === assignDriverHash);
      if (!driver) throw new Error('Driver not found');
      assertCanPredispatch(driver);
      const firestore = getFirestoreDb();

      const batchActionId = `multi_assign_${crypto.randomUUID()}`;
      beginAction('multi-assign-modal', batchActionId);
      const batchId = selectedWells.size > 1 ? await issueStaffDispatchBatch({
        actionId: batchActionId,
        driverId: String(assignmentIdentityForDriver(driver).driverId || ''),
        wellNames: [...selectedWells.keys()],
      }) : '';

      const assignedAt = Timestamp.now();
      // Create one dispatch doc per well with loadCount from Action # boxes
      const promises: Promise<any>[] = [];
      selectedWells.forEach((loadCount, wellName) => {
        const well = wells.find(w => w.wellName === wellName);
        const priority = well ? getPriority(well) : { sortOrder: 5 };

        // Resolve full NDIC/MBOGC legal name
        const resolvedNdic = well?.ndicName
          || allOperatorWells.find(w => w.well_name.toLowerCase().includes(wellName.toLowerCase()))?.well_name
          || '';

        const driverFirstName = driver.legalName ? driver.legalName.split(' ')[0] : driver.displayName;
        const job: Omit<DispatchJob, 'id'> = {
          // Canonical driver identity contract (driverId + canonical driverHash + real name).
          ...assignmentIdentityForDriver(driver),
          driverFirstName,
          wellName,
          ndicWellName: resolvedNdic,
          ...(operatorForBuilderWell(wellName, allOperatorWells, resolvedNdic)
            ? { operator: operatorForBuilderWell(wellName, allOperatorWells, resolvedNdic) } : {}),
          route: well?.route || '',
          jobType: 'pw',
          jobTypeId: 'pw',
          packageId: 'water-hauling',
          packetRevision: 4,
          status: 'pending',
          ...(batchId ? { staffBatchId: batchId } : {}),
          notes: assignNotes || '',
          priority: priority.sortOrder,
          assignedAt,
          assignedBy: user?.email || 'dashboard',
          estimatedPullTime: well?.nextPullTimeUTC || '',
          ...dispatchLevelSnapshot(well, assignedAt.toMillis()),
          ...(loadCount > 1 ? { loadCount } : {}),
          ...(assignDisposal ? {
            disposal: assignDisposal,
            ...(assignDisposalWell?.latitude ? { disposalLat: assignDisposalWell.latitude } : {}),
            ...(assignDisposalWell?.longitude ? { disposalLng: assignDisposalWell.longitude } : {}),
            ...(assignDisposalWell?.api_no ? { disposalApiNo: assignDisposalWell.api_no } : {}),
            ...(assignDisposalWell?.legal_desc ? { disposalLegalDesc: assignDisposalWell.legal_desc } : {}),
            ...(assignDisposalWell?.county ? { disposalCounty: assignDisposalWell.county } : {}),
          } : {}),
        };
        promises.push(staffCreateDispatch(job, {
          actionId: batchActionId,
          actionScope: 'multi-assign-modal',
          unitId: `${wellName}::${driver.key}`,
        }));
      });

      await Promise.all(promises);
      setTicketSeriesOverride(''); setInvoiceSeriesOverride('');
      setMessage(`Dispatched ${totalSelectedLoads} load${totalSelectedLoads !== 1 ? 's' : ''} across ${selectedWells.size} well${selectedWells.size !== 1 ? 's' : ''} to ${driver.legalName || driver.displayName}`);

      // Reset — clear selections + DPW form
      setSelectedWells(new Map());
      setAssignTarget(null);
      setAssignDriverHash('');
      setAssignNotes('');
      setAssignLoadCount(1);
      setAssignDisposal('');
      setAssignDisposalWell(null);
      setDisposalSearch('');
      setDisposalResults([]);
      finalizeAction(batchActionId);
      setTimeout(() => setMessage(''), 5000);
    } catch (err: any) {
      setMessage(`Error: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    } finally {
      setAssigning(false);
    }
  }

  // ─── Edit Service Work Handlers ─────────────────────────────────────────────

  function openEditSwModal(job: DispatchJob) {
    setEditSwJob(job);
    setEditSwNotes(job.notes || '');
    setEditSwRequestedDrivers(job.requestedDrivers == null ? '' : String(job.requestedDrivers));
    setEditSwWellName(job.ndicWellName || job.wellName || '');
    setEditSwAddDriverHashes(new Set());
    // PW-specific
    setEditPwDisposal(job.disposal || job.hauledTo || '');
    setEditPwDisposalResults([]);
    setEditPwShowDisposalDropdown(false);
    setEditPwSplitLoads(1);
    setEditPwSplitDriver('');
    // SW-specific
    setEditSwDisposal(job.disposal || job.disposalName || '');
    setEditSwDisposalResults([]);
    setEditSwShowDisposalDropdown(false);
    setEditSwOnsiteBy(job.onsiteBy || '');
  }

  // Get all dispatches in the same service group
  const editSwGroupJobs = useMemo(() => {
    if (!editSwJob) return [];
    if (editSwJob.serviceGroupId) {
      return dispatches.filter(d => d.serviceGroupId === editSwJob.serviceGroupId);
    }
    if (editSwJob.splitGroupId) {
      return dispatches.filter(d => d.splitGroupId === editSwJob.splitGroupId);
    }
    // Solo service work — just this one
    return [editSwJob];
  }, [editSwJob, dispatches]);
  const editSwCrewCount = new Set(editSwGroupJobs.map(job => job.driverId || job.driverHash)).size;

  // Drivers already assigned to this service group
  const editSwAssignedDriverHashes = useMemo(() => {
    return new Set(editSwGroupJobs.map(j => j.driverHash));
  }, [editSwGroupJobs]);

  async function saveEditServiceWork() {
    if (!editSwJob) return;
    const requestedDrivers = editSwRequestedDrivers.trim() ? Number(editSwRequestedDrivers) : undefined;
    if (editSwJob.jobType === 'service' && requestedDrivers !== undefined
      && (!Number.isSafeInteger(requestedDrivers) || requestedDrivers < 1 || requestedDrivers > 100)) {
      setMessage('Error: Requested drivers must be a whole number from 1 to 100.'); return;
    }
    if (editSwJob.jobType === 'service' && requestedDrivers === undefined && editSwJob.requestedDrivers != null) {
      setMessage('Error: Enter a new requested count; clearing an existing target is not supported here.'); return;
    }
    setEditSwSaving(true);
    try {
      const firestore = getFirestoreDb();

      // 1a. Update well name if changed (PW jobs — GPS resolved when driver accepts)
      const origWell = editSwJob.ndicWellName || editSwJob.wellName || '';
      if (editSwWellName.trim() && editSwWellName.trim() !== origWell && editSwJob.id) {
        const selectedName = editSwWellName.trim();
        const selectedWell = wells.find(w =>
          w.wellName.toLowerCase() === selectedName.toLowerCase()
          || w.ndicName?.toLowerCase() === selectedName.toLowerCase()
        );
        const selectedOperatorWell = !selectedWell
          ? allOperatorWells.find(w => w.well_name.toLowerCase() === selectedName.toLowerCase())
          : undefined;
        await staffUpdateDispatch(editSwJob.id, {
          wellName: selectedWell?.wellName || selectedOperatorWell?.well_name || selectedName,
          ndicWellName: selectedWell?.ndicName || selectedOperatorWell?.well_name || '',
          operator: operatorForBuilderWell(selectedWell?.wellName || selectedOperatorWell?.well_name || selectedName, allOperatorWells, selectedWell?.ndicName),
        });
      }

      // 1b. Update disposal if changed (PW jobs)
      if (editSwJob.jobType !== 'service' && editSwJob.id) {
        const origDisposal = editSwJob.disposal || editSwJob.hauledTo || '';
        if (editPwDisposal.trim() !== origDisposal) {
          await staffUpdateDispatch(editSwJob.id, { disposal: editPwDisposal.trim() });
        }
      }

      // 1b2. Update disposal and scheduled arrival if changed (SW jobs)
      if (editSwJob.jobType === 'service' && editSwJob.id) {
        const swUpdates: Record<string, any> = {};
        if (editSwDisposal.trim() !== (editSwJob.disposal || editSwJob.disposalName || '')) {
          swUpdates.disposal = editSwDisposal.trim();
        }
        if (editSwOnsiteBy !== (editSwJob.onsiteBy || '')) {
          swUpdates.onsiteBy = editSwOnsiteBy || null;
        }
        if (requestedDrivers !== undefined && editSwGroupJobs.some(job => job.requestedDrivers !== requestedDrivers)) {
          swUpdates.requestedDrivers = requestedDrivers;
        }
        if (Object.keys(swUpdates).length > 0) {
          // Update all jobs in the service group
          const groupUpdatePromises = editSwGroupJobs.map(j => {
            if (!j.id) return Promise.resolve();
            return staffUpdateDispatch(j.id, swUpdates);
          });
          await Promise.all(groupUpdatePromises);
        }
      }

      // 1c. Update notes on all group jobs (SW) or single job (PW)
      if (editSwNotes !== (editSwJob.notes || '')) {
        const updatePromises = editSwGroupJobs.map(j => {
          if (!j.id) return Promise.resolve();
          return staffUpdateDispatch(j.id, { notes: editSwNotes });
        });
        await Promise.all(updatePromises);
      }

      // 2. Add new drivers
      if (editSwAddDriverHashes.size > 0) {
        const newDrivers = drivers.filter(d => editSwAddDriverHashes.has(d.key));
        const getFirstName = (d: ApprovedDriver) => d.legalName ? d.legalName.split(' ')[0] : d.displayName;

        // Determine serviceGroupId — create one if this was a solo job
        let serviceGroupId = editSwJob.serviceGroupId;
        if (!serviceGroupId) {
          serviceGroupId = `sg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          // Tag the original job with this group ID
          if (editSwJob.id) {
            await staffUpdateDispatch(editSwJob.id, { serviceGroupId });
          }
        }

        // Build full crew list
        const allDrivers = [...editSwGroupJobs.map(j => j.driverFirstName || j.driverName), ...newDrivers.map(getFirstName)];

        const batchActionId = `edit_sw_crew_${editSwJob.id || editSwJob.wellName}`;
        beginAction('edit-sw-modal', batchActionId);

        // Create new dispatch docs for added drivers
        const addPromises = newDrivers.map(driver => {
          const job: Omit<DispatchJob, 'id'> = {
            ...(editSwJob.ticketSeriesId ? { ticketSeriesId: editSwJob.ticketSeriesId } : {}),
            ...(editSwJob.invoiceSeriesId ? { invoiceSeriesId: editSwJob.invoiceSeriesId } : {}),
            // Canonical driver identity contract (driverId + canonical driverHash + real name).
            ...assignmentIdentityForDriver(driver),
            ...(driver.legalName ? { driverFirstName: getFirstName(driver) } : {}),
            wellName: editSwJob.wellName,
            ndicWellName: editSwJob.ndicWellName || '',
            jobType: 'service',
            serviceType: editSwJob.serviceType || '',
            status: 'pending',
            notes: editSwNotes || '',
            priority: 5,
            assignedAt: Timestamp.now(),
            assignedBy: user?.email || 'dashboard',
            ...(editSwJob.projectId ? { projectId: editSwJob.projectId } : {}),
            serviceGroupId,
            ...(requestedDrivers !== undefined ? { requestedDrivers } : {}),
            assignedDrivers: allDrivers,
          };
          return staffCreateDispatch(job, {
            actionId: batchActionId,
            actionScope: 'edit-sw-modal',
            unitId: `${editSwJob.id || editSwJob.wellName}::${driver.key}`,
          });
        });
        await Promise.all(addPromises);

        // Update assignedDrivers on all existing group jobs
        const updateCrewPromises = editSwGroupJobs.map(j => {
          if (!j.id) return Promise.resolve();
          return staffUpdateDispatch(j.id, {
            assignedDrivers: allDrivers,
            ...(serviceGroupId && !j.serviceGroupId ? { serviceGroupId } : {}),
          });
        });
        await Promise.all(updateCrewPromises);
        finalizeAction(batchActionId);
      }

      setMessage('Dispatch updated');
      setEditSwJob(null);
      setTimeout(() => setMessage(''), 3000);
    } catch (err: any) {
      setMessage(`Error: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    } finally {
      setEditSwSaving(false);
    }
  }

  async function cancelSwDriverAssignment(jobId: string) {
    try {
      await staffCancelDispatch(jobId);
      setMessage('Driver assignment cancelled');
      setTimeout(() => setMessage(''), 3000);
    } catch (err: any) {
      setMessage(`Failed to cancel assignment: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    }
  }

  // ─── PW Split Loads Handler ────────────────────────────────────────────────

  async function splitPwLoads() {
    if (!editSwJob?.id || !editPwSplitDriver || editPwSplitLoads < 1) return;
    setEditSwSaving(true);
    try {
      const driver = drivers.find(d => d.key === editPwSplitDriver);
      if (!driver) throw new Error('Driver not found');

      const firestore = getFirestoreDb();
      const driverFirstName = driver.legalName ? driver.legalName.split(' ')[0] : driver.displayName;
      const remaining = (editSwJob.loadCount || 1) - (editSwJob.loadsCompleted || 0);
      const loadsToGive = Math.min(editPwSplitLoads, remaining - 1);
      const loadsKept = remaining - loadsToGive;

      const newJob: Record<string, any> = {
        ...(editSwJob.ticketSeriesId ? { ticketSeriesId: editSwJob.ticketSeriesId } : {}),
        ...(editSwJob.invoiceSeriesId ? { invoiceSeriesId: editSwJob.invoiceSeriesId } : {}),
        // Canonical driver identity contract (driverId + canonical driverHash + real name).
        ...assignmentIdentityForDriver(driver),
        driverFirstName,
        wellName: editSwJob.wellName,
        ndicWellName: editSwJob.ndicWellName || '',
        route: editSwJob.route || '',
        jobType: 'pw',
        jobTypeId: 'pw',
        packageId: editSwJob.packageId || 'water-hauling',
        packetRevision: 4,
        status: 'pending',
        notes: editSwJob.notes || '',
        priority: editSwJob.priority,
        assignedAt: Timestamp.now(),
        assignedBy: user?.email || 'dashboard',
        ...(editSwJob.projectId ? { projectId: editSwJob.projectId } : {}),
        estimatedPullTime: editSwJob.estimatedPullTime || '',
        currentLevel: editSwJob.currentLevel || '',
        flowRate: editSwJob.flowRate || '',
      };
      if (editSwJob.disposal) newJob.disposal = editSwJob.disposal;
      if (editSwJob.disposalLat) newJob.disposalLat = editSwJob.disposalLat;
      if (editSwJob.disposalLng) newJob.disposalLng = editSwJob.disposalLng;
      if (editSwJob.disposalApiNo) newJob.disposalApiNo = editSwJob.disposalApiNo;
      if (editSwJob.disposalCounty) newJob.disposalCounty = editSwJob.disposalCounty;
      if (editSwJob.disposalLegalDesc) newJob.disposalLegalDesc = editSwJob.disposalLegalDesc;
      if (loadsToGive > 1) newJob.loadCount = loadsToGive;

      const actionId = `split_loads_${editSwJob.id || editSwJob.wellName}_${driver.key}`;
      await staffCreateDispatch(newJob, {
        actionId,
        actionScope: 'split-loads',
        unitId: `${editSwJob.id || editSwJob.wellName}::${driver.key}`,
      });
      await staffUpdateDispatch(editSwJob.id, {
        loadCount: (editSwJob.loadsCompleted || 0) + loadsKept,
      });

      setMessage(`Gave ${loadsToGive} load${loadsToGive > 1 ? 's' : ''} to ${driverFirstName}`);
      setEditSwJob(null);
      finalizeAction(actionId);
      setTimeout(() => setMessage(''), 4000);
    } catch (err: any) {
      setMessage(`Error: ${err.message}`);
      setTimeout(() => setMessage(''), 5000);
    } finally {
      setEditSwSaving(false);
    }
  }

  // Toolbar form state (must be before render guards — React hooks can't be conditional)
  const [toolbarMode, setToolbarMode] = useState<'none' | 'sw' | 'pull'>('none');

  // Active jobs panel — count active drivers
  const activeDriverCount = useMemo(() => {
    const driverSet = new Set<string>();
    dispatches.forEach(d => driverSet.add(d.driverHash));
    return driverSet.size;
  }, [dispatches]);

  const swBblPlan = useMemo(() => {
    if (!swSplitTicket) return { plan: null, error: '' };
    try {
      const deliveries = [swSplitBBbls, ...swExtraSplitLegs.map(leg => leg.bbls)];
      return { plan: evaluateSplitBblPlan(swSplitABbls, deliveries), error: '' };
    } catch (error) {
      return { plan: null, error: error instanceof Error ? error.message : 'split_bbls_invalid' };
    }
  }, [swSplitTicket, swSplitABbls, swSplitBBbls, swExtraSplitLegs]);

  const swSplitRepeatError = useMemo(() => {
    if (!swSplitTicket) return '';
    if (!Number.isInteger(swSplitLoadCount) || swSplitLoadCount < 1 || swSplitLoadCount > 20) return 'Enter 1–20 loads for the first pickup.';
    for (const plan of swSplitLoadPlans) {
      if (!plan.wellName.trim() || !plan.dropoff.trim() || plan.extraSplitLegs?.some(leg => !leg.disposal.trim())) return 'Choose a pickup and every drop-off for each copied plan.';
      if (!Number.isInteger(plan.loadCount) || plan.loadCount < 1 || plan.loadCount > 20) return 'Enter 1–20 loads for every copied plan.';
      try {
        evaluateSplitBblPlan(plan.pickupBbls, [plan.splitBBbls, ...(plan.extraSplitLegs || []).map(leg => leg.bbls)]);
      } catch { return 'Enter valid non-negative BBLs for every copied plan.'; }
    }
    if (swSplitLoadCount + swSplitLoadPlans.reduce((sum, plan) => sum + plan.loadCount, 0) > 20) return 'Dispatch at most 20 split loads at a time.';
    return '';
  }, [swSplitTicket, swSplitLoadCount, swSplitLoadPlans]);

  async function updateProjectFromPanel(project: Project, id: string, data: Partial<Project>) {
    if (!guardCreateDispatch()) return;
    try {
      const governedFields = ['name', 'notes', 'operatorName', 'projectedEndDate', 'requiredBarrels', 'plannedLoads', 'requestedDrivers'] as const;
      const governedPatch = Object.fromEntries(Object.entries(data).filter(([key]) => governedFields.includes(key as typeof governedFields[number])));
      const remaining = Object.fromEntries(Object.entries(data).filter(([key]) => !governedFields.includes(key as typeof governedFields[number])));
      if (Object.keys(governedPatch).length) {
        const latest = projects.find(row => row.id === id);
        if (!latest) throw new Error('Project is no longer available. Refresh and retry.');
        await httpsCallable(getFirebaseFunctions(), 'staffReviseProject')({
          projectId: id, expectedRevision: latest.revision || 0,
          operationId: crypto.randomUUID(), patch: governedPatch,
        });
      }
      if (!Object.keys(remaining).length) return;
      const next = { ...remaining };
      if (data.dayDriverHashes || data.nightDriverHashes) {
        const canonicalIds = (hashes: string[]) => hashes.map(hash => {
          const driver = drivers.find(d => d.key === hash);
          return driver?.driverId || hash;
        });
        next.dayDriverIds = canonicalIds(data.dayDriverHashes || project.dayDriverHashes || []);
        next.nightDriverIds = canonicalIds(data.nightDriverHashes || project.nightDriverHashes || []);
      }
      await updateDoc(doc(getFirestoreDb(), 'projects', id), next as any);
    } catch (err) {
      console.error('Failed to update project:', err);
      setMessage('Error: ' + (err instanceof Error ? err.message : 'could not update project'));
      setTimeout(() => setMessage(''), 5000);
    }
  }

  function renderProjectPanel(project: Project) {
    return <ProjectDetailPanel project={project} projectDispatches={projectDispatches}
      projectInvoices={projectInvoices} drivers={drivers} shiftDate={builderShiftDate}
      onShiftDateChange={setBuilderShiftDate} onShiftChange={updateDriverShiftPlan}
      shiftDot={driverShiftDot} readOnlyShifts={user?.role === 'demo_viewer'}
      allDisposals={locationCatalog} cancelDispatch={cancelDispatch}
      onStatusChange={updateProjectStatus}
      onAddDriver={hash => addDriverToProjectToday(project.id!, hash)}
      onUpdateProject={(id, data) => void updateProjectFromPanel(project, id, data)}
      onDispatchLoad={(draft, workflow) => dispatchProjectLoad(project, draft, workflow)} />;
  }

  // ─── Render Guards ─────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white text-xl">Loading...</div>
      </div>
    );
  }

  if (!user) return null;

  // A scoped company with only Independent Dispatch must never render the
  // standard water-hauling workspace, including while its package check loads.
  if (user.companyId && (!independentJobPackage || independentJobPackage.companyId !== user.companyId
    || independentJobPackage.onlyIndependent || independentJobPackage.failed)) {
    return <div className="min-h-screen bg-gray-900 text-white"><AppHeader />
      <main className="p-4">{independentJobPackage?.failed ? 'Unable to verify company packages. Refresh to retry.' : 'Checking company packages…'}</main>
    </div>;
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <WellSearchStatusProvider wells={catalogRouteWells} nowMs={asOfMs}><div className="dashboard-viewport-shell bg-gray-900">
      <AppHeader />

      <main data-dashboard-scroll="dispatch" data-dispatch-scroll="primary" className={`dispatch-scroll-main dispatch-live-board px-4 py-4${boardMode === 'builder' ? ' dispatch-builder-focus' : ''}`}>

        {(message || readErrors.dispatches || readErrors.drivers || readErrors.wells || readErrors.operatorCatalog) && <div className="flex-shrink-0 mb-4">
          {/* Status message */}
          {message && (
            <div className={`p-2.5 rounded text-sm mb-3 ${message.startsWith('Error') || message.startsWith('Dismiss failed') ? 'bg-red-900/50 text-red-200' : 'bg-blue-900/60 text-blue-200'}`}>
              {message}
            </div>
          )}
          {(readErrors.dispatches || readErrors.drivers || readErrors.wells || readErrors.operatorCatalog) && (
            <div className="p-2.5 rounded text-sm mb-3 bg-red-900/50 text-red-200 space-y-1">
              {readErrors.dispatches && <div>{readErrors.dispatches}</div>}
              {readErrors.drivers && <div>{readErrors.drivers}</div>}
              {readErrors.wells && <div>{readErrors.wells}</div>}
              {readErrors.operatorCatalog && <div>{readErrors.operatorCatalog}</div>}
            </div>
          )}
        </div>}

        {recurring?.error && <p role="status" className="text-xs text-amber-300">Recurring routes unavailable. Retrying automatically.</p>}
        {boardMode==='overview' && user && viewedCompanyId && (user.companyId===viewedCompanyId || isPlatformAdmin(user)) && hasCapability(user,'viewChat') &&
          <ScopedDispatchInbox verifyCompany={isPlatformAdmin(user)} key={user.uid+':'+viewedCompanyId} companyId={viewedCompanyId} drivers={drivers} jobs={dispatches}
            canSend={hasCapability(user,'sendChat')} canRedirect={canCreateDispatch}/>}
        {boardMode === 'overview' && <DispatchMakeoverBoard
          drivers={drivers.map(driver => {
            const jobs = rosterWork.get(driver.key) || [];
            const availability = availabilityFor(driver,jobs);
            // Pending work is already committed to this driver. Do not show the
            // driver as free or describe that commitment as a safe next-job queue.
            const active = [...jobs].sort((a, b) => {
              const priority = (row: DispatchJob) => row.status === 'in_progress' ? 0 : row.status === 'accepted' ? 1 : row.status === 'paused' ? 2 : 3;
              return priority(a) - priority(b);
            });
            const current = active[0];
            const shift = driverShiftDot(driver).title;
            return { key: driver.key, name: operationalDriverName(driver),
              onShift: shift === 'On shift', shiftUnknown: shift === 'Shift status unavailable', eligible: !availability.serviceHold && !availability.incomplete && !preDispatchBlocked(driver, builderShiftDate, shift),
              ...availability, activeJobs: active.length, queuedJobs: availability.queueCount, recurring: recurringFor(driver),
              currentWork: current?.ndicWellName || current?.wellName || '',
              currentStage: current?.driverStage?.replace(/_/g, ' ') || current?.status?.replace(/_/g, ' '),
              destination: current?.driverDest || current?.hauledTo || current?.disposal || current?.disposalName,
              stageUpdatedAt: current?.stageUpdatedAt };
          })}
          available={makeoverAvailable} active={makeoverActive}
          pausedWells={pausedWellJobs}
          onSetWellPaused={canCreateDispatch && user?.role !== 'demo_viewer' && pausedWellCompany ? setSuggestionPaused : undefined}
          onChangeLoads={async input => {
            ensureCanCreateDispatch();
            if (!canCreateDispatch || user?.role === 'demo_viewer') throw new Error('Dispatch permission required');
            await changeDispatchLoads(input);
          }}
          requestModeControl={chatRequestCompany && user ? <ChatAssignmentModeControl key={user.uid + ':' + chatRequestCompany} companyId={chatRequestCompany} canManage={hasCapability(user, 'manageCompany', userCompany)} /> : undefined}
          onRefreshRequests={chatRequestCompany ? () => setChatRequestRefresh(value => value + 1) : undefined}
          onAssignRequest={planChatRequest}
          getRequestAssignment={getRequestAssignment}
          onDirectAssignRequest={assignChatRequest}
          renderRequestForm={renderChatRequestForm}
          renderDropoffEditor={renderAvailableDropoff}
          requestError={chatRequestState?.companyId === chatRequestCompany ? chatRequestState.error : undefined}
          planningLoadBbls={dispatchPlanningLoadBbls}
          canManagePlanningSize={!!user && hasCapability(user, 'manageCompany', userCompany)}
          onSavePlanningSize={async size => {
            if (!user || !hasCapability(user, 'manageCompany', userCompany) || !viewedCompanyId)
              throw new Error('Company settings permission is required.');
            if (!Number.isInteger(size) || size < 50 || size > 300) throw new Error('Choose 50–300 BBL.');
            await updateCompanyFields(viewedCompanyId, { dispatchPlanningLoadBbls: size });
            setDispatchPlanningLoadBbls(size);
          }}
          loading={driversLoading || !dispatchesLoaded || dataLoading}
          canAssign={canCreateDispatch && !statusUnavailable && !readErrors.wells && !dataLoading}
          canAddCrew={canCreateDispatch && user?.role !== 'demo_viewer'}
          canManageCrew={canCreateDispatch && user?.role !== 'demo_viewer'}
          canCancel={canCreateDispatch && user?.role !== 'demo_viewer'}
          onCancel={async (jobId, reason) => {
            ensureCanCreateDispatch();
            if (jobId.startsWith('chat:')) {
              const request = chatRequestJobs.find(row => row.id === jobId);
              if (!request || !chatRequestCompany) throw new Error('This request is no longer available.');
              const { data } = await httpsCallable(getFirebaseFunctions(), 'staffAvailableWork')({
                action: 'cancelChatRequest', companyId: chatRequestCompany, requestId: jobId.slice(5),
                ...(request.chatWellKey ? { wellKey: request.chatWellKey } : {}), reason,
              });
              const result = data as { ok?: boolean; companyId?: string; cancelledIds?: string[] };
              if (!result.ok || result.companyId !== chatRequestCompany) throw new Error('Request cancellation was not confirmed.');
              const cancelled = new Set((result.cancelledIds || []).map(id => 'chat:' + id));
              setChatRequestState(previous => previous?.companyId === chatRequestCompany
                ? { ...previous, jobs: previous.jobs.filter(row => !cancelled.has(row.id)) } : previous);
              setChatRequestRefresh(value => value + 1);
              return;
            }
            if (!jobId.startsWith('project:')) throw new Error('This job is no longer available.');
            const project = projects.find(row => row.id === jobId.slice(8));
            if (!project || project.companyId !== viewedCompanyId || project.status !== 'active'
              || dispatches.some(row => row.projectId === project.id)) {
              throw new Error('This job changed or already has an assignment. Refresh the board.');
            }
            await httpsCallable(getFirebaseFunctions(), 'staffCancelAvailableProject')({
              projectId: project.id, expectedRevision: project.revision || 0, reason,
            });
            setMessage(`${project.name} canceled. Its history is retained.`);
          }}
          onAssign={async (jobId, driverKey, loads) => {
            if (statusUnavailable || readErrors.wells || dataLoading) throw new Error('Current well status is unavailable. Wait for a fresh reading before assigning.');
            const well = routeWells.find(row => `well:${row.wellName}` === jobId);
            if (!well) throw new Error('This work is no longer available. Refresh the board.');
            if (pausedWellKeys?.has(well.wellName)) throw new Error('Resume this well from Paused Available Work before assigning it.');
            const liveFacts = availableWellFacts(well, Date.now(), dispatchPlanningLoadBbls);
            if ((well.routeType === 'freshwater' && classifyWell(well, Date.now()).state !== 'pull-now')
              || (well.routeType !== 'freshwater' && (well.isDown || well.currentLevel === 'DOWN' || well.pipelineOperation?.mode === 'running'
              || liveFacts.pullableBarrels == null || liveFacts.pullableBarrels <= 0
              ))
              || suppressCompletedReentry(well)
              || pwAssignmentByWell.has(well.wellName) || (well.ndicName && pwAssignmentByWell.has(well.ndicName)))
              throw new Error('This well is no longer eligible for assignment. Review its current status.');
            const driver = drivers.find(row => row.key === driverKey);
            if (!driver || preDispatchBlocked(driver, builderShiftDate, driverShiftDot(driver).title))
              throw new Error('This driver is unavailable on the planned date. Review their schedule.');
            if (user?.role === 'demo_viewer' && loads !== 1) throw new Error('Demo dispatch supports one load at a time.');
            await submitPWDispatch({ well, driverKey, loads, dropoff: availableDropoff(jobId) });
          }}
          onAssignActive={user?.role !== 'demo_viewer' ? async (jobId, driverKey, loads) => {
            if (user?.role === 'demo_viewer') throw new Error('Demo crew changes are unavailable.');
            const driver = drivers.find(row => row.key === driverKey);
            if (!driver || preDispatchBlocked(driver, builderShiftDate, driverShiftDot(driver).title))
              throw new Error('This driver is unavailable on the planned date. Review their schedule.');
            if (hasActiveDriverCommitment(dispatches, drivers, driverKey))
              throw new Error('This driver has another active job. Refresh and review their current work.');
            const sourceRows = dispatches.filter(row => isActiveDispatchCard(row)
              && (jobId.startsWith('project:') ? row.projectId === jobId.slice(8)
                : jobId.startsWith('service:') ? row.serviceGroupId === jobId.slice(8)
                  : jobId.startsWith('dispatch:') ? row.id === jobId.slice(9) : false));
            const source = sourceRows[0];
            if (!source || source.companyId !== viewedCompanyId || !['service', 'pw'].includes(source.jobType)
              || source.builderOwnership?.kind === 'driver' || source.source === 'driver' || source.splitGroupId
              || !source.wellName?.trim() || (source.jobType === 'service' && !source.disposal?.trim()) || !source.jobTypeId || !source.packageId
              || sourceRows.some(row => row.companyId !== viewedCompanyId || row.wellName !== source.wellName
                || row.disposal !== source.disposal || row.serviceType !== source.serviceType || row.jobType !== source.jobType
                || row.jobTypeId !== source.jobTypeId || row.packageId !== source.packageId || !!row.splitGroupId)) {
              throw new Error('This job has multiple or incomplete load details. Open the job and plan the replacement pickup and destination.');
            }
            const attemptKey = JSON.stringify([jobId, driver.key, loads, source.wellName, source.disposal,
              source.serviceType, source.jobTypeId, source.packageId, source.bbls]);
            const actionId = crewAddAttempts.current.get(attemptKey) || `active_crew_${crypto.randomUUID()}`;
            crewAddAttempts.current.set(attemptKey, actionId);
            const record: Record<string, unknown> = {
              ...(source.ticketSeriesId ? { ticketSeriesId: source.ticketSeriesId } : {}),
              ...(source.invoiceSeriesId ? { invoiceSeriesId: source.invoiceSeriesId } : {}),
              ...assignmentIdentityForDriver(driver),
              driverFirstName: driver.legalName ? driver.legalName.split(' ')[0] : driver.displayName,
              wellName: source.wellName, ndicWellName: source.ndicWellName || '',
              jobType: source.jobType, jobTypeId: source.jobTypeId, packageId: source.packageId,
              ...(source.jobType === 'service' ? { serviceType: source.serviceType || '' } : {}),
              ...(source.disposal ? { disposal: source.disposal } : {}),
              ...(source.operator ? { operator: source.operator } : {}),
              ...(source.route ? { route: source.route } : {}),
              ...(source.projectId ? { projectId: source.projectId } : {}),
              ...(source.serviceGroupId ? { serviceGroupId: source.serviceGroupId } : {}),
              ...(source.requestedDrivers != null ? { requestedDrivers: source.requestedDrivers } : {}),
              ...(source.bbls != null ? { bbls: source.bbls } : {}),
              ...(source.onsiteBy ? { onsiteBy: source.onsiteBy } : {}),
              ...(source.notes ? { notes: source.notes } : {}),
              ...(source.jobType === 'pw' && wells.find(well => well.wellName === source.wellName)
                ? dispatchLevelSnapshot(wells.find(well => well.wellName === source.wellName)!, Date.now()) : {}),
              ...(loads > 1 ? { loadCount: loads } : {}),
              status: 'pending', priority: source.priority ?? 5,
              assignedAt: Timestamp.now(), assignedBy: user?.email || 'dashboard',
            };
            const created = await staffCreateDispatch(record, { actionId, actionScope: 'active-crew', unitId: `${jobId}::${driver.key}` }, false);
            finalizeAction(actionId);
            crewAddAttempts.current.delete(attemptKey);
            setMessage(`${source.jobType === 'pw' ? 'Assigned the same well to' : 'Added'} ${driver.legalName || driver.displayName}${source.jobType === 'pw' ? '' : ` to ${source.wellName}`}. Dispatch ${created.dispatchId} was saved for the driver's job drawer.`);
          } : undefined}
          onCrewToggle={toggleBoardCrew}
          onCancelActive={async job => {
            ensureCanCreateDispatch();
            const members = job.crewMembers || [];
            const targets = job.kind === 'production' ? members.filter(member =>
              member.productionCancellation === 'cancel_queued' || member.productionCancellation === 'finish_current') : members;
            if (!targets.length || targets.some(member => !member.removable))
              throw new Error('This job has a crew assignment that needs individual review before cancellation.');
            for (const member of targets) {
              if (member.removalState === 'after_current_load') continue;
              await toggleBoardCrew(member);
            }
          }}
          onOpen={jobId => {
            setChatDetailsError('');
            setBoardCompleted(false);
            setBoardFocus(jobId);
          }}
          onEdit={jobId => {
            const project = jobId.startsWith('project:') ? projects.find(row => `project:${row.id}` === jobId) : null;
            if (project) { openProjectEditor(project); setBoardFocus(null); setBoardMode('builder'); }
            else {
              const source = dispatches.find(row => dispatchMatchesBoardFocus(row, jobId));
              if (source?.jobType === 'service') openEditSwModal(source);
              else setBoardFocus(jobId);
            }
          }}
          onCreate={() => { cancelProject(); handleBuilderTabChange('projects'); setBoardMode('builder'); setWorkspaceTab('build'); setBoardFocus(null); }}
          onCompleted={() => { setBoardFocus(null); setBoardCompleted(true); }}
        />}
        {boardMode === 'overview' && boardFocus && (() => {
          const job = [...makeoverAvailable, ...makeoverActive].find(row => row.id === boardFocus || row.groupId === boardFocus);
          const project = boardFocus.startsWith('project:') ? projects.find(row => row.id === boardFocus.slice(8)) : null;
          const chatRequest = boardFocus.startsWith('chat:') ? job : undefined;
          const well = chatRequest?.chatWellKey
            ? catalogRouteWells.find(row => row.wellName === chatRequest.chatWellKey)
            : boardFocus.startsWith('well:') ? routeWells.find(row => row.wellName === boardFocus.slice(5)) : undefined;
          const markedDown = !!well && (well.isDown || well.currentLevel === 'DOWN');
          const detailWellFacts = well && well.routeType !== 'freshwater' ? availableWellFacts(well, asOfMs, dispatchPlanningLoadBbls) : null;
          const assignments = dispatches.filter(row => dispatchMatchesBoardFocus(row, boardFocus)
            || (boardFocus.startsWith('haul:') && !!row.id && !!row.companyId && !!row.driverId
              && verifiedDispatchInvoices[row.id]?.invoiceDocId === row.invoiceDocId
              && `haul:${row.companyId}:${row.driverId}:${verifiedDispatchInvoices[row.id]?.group || ''}` === boardFocus));
          return <div className="dispatch-board-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setBoardFocus(null); }}>
            <section className={`dispatch-board-drawer${project ? ' dispatch-board-project' : ''}`} role="dialog" aria-modal="true" aria-label="Job details">
              <header><div><p className="dispatch-eyebrow">LIVE DISPATCH / JOB DETAILS</p><h2>{job?.title || project?.name || well?.ndicName || well?.wellName || 'Job unavailable'}</h2></div><button type="button" onClick={() => setBoardFocus(null)} aria-label="Close job details">×</button></header>
              {job && <p>{job.subtitle || 'Ready for dispatch'}{!chatRequest && ` · ${job.status || 'Available'}`}</p>}
              {chatRequest && !well && <p>Well details are unavailable until this request matches a well in the catalog.</p>}
              {project && <dl><dt>Operator</dt><dd>{project.operatorName || '—'}</dd><dt>Type</dt><dd>{project.jobType === 'pw' ? 'Production water' : project.serviceType || 'Service work'}</dd><dt>Started</dt><dd>{project.startDate || 'Not recorded'}</dd><dt>Projected end</dt><dd>{project.projectedEndDate || 'Not set'}</dd><dt>Required</dt><dd>{project.requiredBarrels == null ? 'Not set' : `${project.requiredBarrels} BBL`}</dd><dt>Planned loads</dt><dd>{project.plannedLoads ?? 'Not set'}</dd><dt>Drivers requested</dt><dd>{project.requestedDrivers ?? 'Not set'}</dd><dt>Pickup wells</dt><dd>{project.wellNames?.join(', ') || 'Chosen per load'}</dd></dl>}
              {project && <LiveDispatchProjectDetails key={project.id} project={project}
                projectDispatches={detailProjectId === project.id ? projectDispatches : []}
                projectInvoices={detailProjectId === project.id ? projectInvoices : []}
                invoiceState={detailProjectId === project.id ? projectInvoiceState : 'loading'}
                dispatchState={detailProjectId === project.id ? projectDispatchState : 'loading'}
                drivers={drivers} allDisposals={locationCatalog} canEdit={canCreateDispatch && user?.role !== 'demo_viewer'}
                shiftDate={builderShiftDate} onShiftDateChange={setBuilderShiftDate}
                onShiftChange={updateDriverShiftPlan} shiftDot={driverShiftDot}
                onStatusChange={updateProjectStatus}
                onUpdateProject={(id, patch) => void updateProjectFromPanel(project, id, patch)}
                onAddDriver={hash => void addDriverToProjectToday(project.id!, hash)}
                onDispatchLoad={(draft, workflow) => dispatchProjectLoad(project, draft, workflow)} />}
              {well && <dl><dt>Route</dt><dd>{well.route || '—'}</dd><dt>Ready estimate</dt><dd>{markedDown ? 'Marked down' : formatTTP(well, asOfMs)}</dd><dt>Current level</dt><dd>{markedDown ? 'See last measured level below' : projectWellLevel(well, asOfMs).estDisplay || 'Unavailable'}</dd>
                {detailWellFacts && <><dt>Last measured after pull</dt><dd>{detailWellFacts.measuredLevel} · {detailWellFacts.measuredAge}{detailWellFacts.measuredAtMs ? ` · ${new Date(detailWellFacts.measuredAtMs).toLocaleString()}` : ''}{detailWellFacts.measurementStale ? ' · verify current level' : ''}</dd>
                  <dt>Estimated current level</dt><dd>{detailWellFacts.estimatedLevel || 'Unavailable'}{detailWellFacts.estimatedAtMs ? ` · model as of ${new Date(detailWellFacts.estimatedAtMs).toLocaleString()}` : ' · no validated inflow projection'}</dd>
                  <dt>Pull threshold</dt><dd>{detailWellFacts.readyThreshold}{detailWellFacts.readyAge ? ` · ready ${detailWellFacts.readyAge}` : ' · ready duration unavailable'}</dd>
                  <dt>Pullable volume</dt><dd>{detailWellFacts.pullableBarrels == null ? 'Unknown' : `${Math.floor(detailWellFacts.pullableBarrels)} ${markedDown ? 'BBL at last reading' : 'estimated BBL'} · ${detailWellFacts.availableLoads} full ${dispatchPlanningLoadBbls}-BBL planning loads`}</dd>
                  <dt>Inflow / tank bank</dt><dd>{detailWellFacts.trend} · {detailWellFacts.tankCount == null ? 'tank count unavailable' : `${detailWellFacts.tankCount} configured tank${detailWellFacts.tankCount === 1 ? '' : 's'}`}</dd>
                  <dt>Availability</dt><dd>{chatRequest ? 'Driver request awaiting assignment' : 'Live well status suggestion · no saved job to cancel'}</dd></>}
              </dl>}
              {assignments.length > 0 && <><h3>Driver assignments</h3>{assignments.map(row => {
                const member = job?.crewMembers?.find(value => value.dispatchId === row.id);
                const canChangeCrew = canCreateDispatch && user?.role !== 'demo_viewer' && member?.removable;
                const productionIntent = row.jobType === 'pw' ? member?.productionCancellation : undefined;
                const dropoff = activeDispatchDropoff({ ...row, invoiceDropoff: row.id
                  && verifiedDispatchInvoices[row.id]?.invoiceDocId === row.invoiceDocId ? verifiedDispatchInvoices[row.id]?.dropoff : undefined });
                return <article key={row.id} className="dispatch-board-assignment dispatch-live-assignment">
                  <div className="dispatch-live-assignment-heading"><strong>{dispatchDriverDisplayName(row, drivers)}</strong><span>{row.status.replace(/_/g, ' ')}{row.driverStage ? ` · ${row.driverStage.replace(/_/g, ' ')}` : ''}</span></div>
                  <p>{row.ndicWellName || row.wellName}{dropoff ? ` → ${dropoff}` : ''}</p>
                  <dl><dt>Job</dt><dd>{row.jobType === 'pw' ? 'Production water' : row.serviceType || 'Service work'}{row.splitSequence ? ` · Ticket ${String.fromCharCode(64 + row.splitSequence)} of ${row.splitTotal || '—'}` : ''}{row.isHeavyWater ? ' · Heavy water' : ''}</dd>
                    <dt>Operator</dt><dd>{row.operator || project?.operatorName || 'Not recorded'}</dd>
                    <dt>Loads</dt><dd>{row.loadsCompleted || 0} completed · {remainingDispatchLoads(row)} remaining{row.loadCount ? ` · ${row.loadCount} assigned` : ''}</dd>
                    {row.bbls != null && <><dt>Planned BBL</dt><dd>{row.bbls}</dd></>}
                    {row.totalBBL != null && <><dt>Recorded BBL</dt><dd>{row.totalBBL}</dd></>}
                    {row.route && <><dt>Route</dt><dd>{row.route}</dd></>}
                    {row.currentLevel && <><dt>Level at dispatch</dt><dd>{row.currentLevel}</dd></>}
                    {row.flowRate && <><dt>Flow at dispatch</dt><dd>{row.flowRate}</dd></>}
                    {row.onsiteBy && <><dt>On site by</dt><dd>{row.onsiteBy}</dd></>}
                    {row.invoiceNumber && <><dt>Invoice</dt><dd>{row.invoiceNumber}</dd></>}
                    {row.ticketNumber && <><dt>Ticket</dt><dd>{row.ticketNumber}</dd></>}
                    {row.type === 'transfer' && <><dt>Transfer</dt><dd>{row.transferFromDriver || 'Previous driver unavailable'}{row.transferReason ? ` · ${row.transferReason}` : ''}</dd></>}
                    <dt>Assigned</dt><dd>{formatDispatchTime(row.assignedAt)}{row.assignedBy ? ` · ${row.assignedBy}` : ''}</dd>
                    {row.stageUpdatedAt && <><dt>Stage updated</dt><dd>{formatDispatchTime(row.stageUpdatedAt)}</dd></>}
                    {row.notes && <><dt>Notes</dt><dd>{row.notes}</dd></>}
                    {(row.ticketSeriesId || row.invoiceSeriesId) && <><dt>Series</dt><dd>Ticket: {row.ticketSeriesId || 'Not assigned'} · Invoice: {row.invoiceSeriesId || 'Not assigned'}</dd></>}
                  </dl>
                  {canCreateDispatch && user?.role !== 'demo_viewer' && <div className="dispatch-board-drawer-actions">
                    {row.jobType === 'service' && <button type="button" onClick={() => { openEditSwModal(row); setBoardFocus(null); }}>Edit service work</button>}
                    {(row.status === 'pending' || row.status === 'accepted') && !isDriverBuiltDispatch(row) && <button type="button" onClick={() => { openReassignModal(row); setBoardFocus(null); }}>Reassign driver</button>}
                    {canChangeCrew && member && (row.jobType !== 'pw' || productionIntent) && <button type="button" onClick={() => {
                      if (productionIntent && productionIntent !== 'undo' && !window.confirm(productionIntent === 'finish_current'
                        ? 'Cancel later loads? The driver will finish the current load.' : 'Cancel this unstarted load?')) return;
                      void toggleBoardCrew(member).catch(error => setMessage(`Error: ${error instanceof Error ? error.message : 'Crew change failed'}`));
                    }}>{productionIntent === 'undo' ? 'Undo planned stop' : productionIntent === 'finish_current' ? 'Cancel later loads'
                      : productionIntent === 'cancel_queued' ? 'Cancel queued load' : member.removalState === 'after_current_load' ? 'Undo removal'
                        : member.untouched ? 'Remove from crew' : 'Remove after current load'}</button>}
                    {row.jobType !== 'pw' && !canChangeCrew && row.status === 'pending' && !row.splitGroupId && <button type="button" onClick={() => { if (row.id && window.confirm(`Cancel the pending dispatch for ${dispatchDriverDisplayName(row, drivers)}?`)) void cancelDispatch(row.id); }}>Cancel pending dispatch</button>}
                  </div>}
                </article>;
              })}</>}
              {boardFocus.startsWith('dispatch:') && assignments[0]?.wellName && (() => {
                const current = assignments[0];
                const history = dispatches.filter(row => row.id && row.id !== current.id
                  && row.wellName === current.wellName
                  && !(current.projectId && row.projectId === current.projectId)
                  && !(current.serviceGroupId && row.serviceGroupId === current.serviceGroupId)
                  && !(current.splitGroupId && row.splitGroupId === current.splitGroupId)
                  && docBelongsToTenant(row.companyId, viewedCompanyId)
                  && ['completed', 'cancelled'].includes(row.status));
                return <details className="dispatch-well-history"><summary>Well History — separate completed jobs ({history.length})</summary>
                  <p>Earlier work at this well. These records are not part of the current job or its load counts.</p>
                  {history.length ? history.sort((a, b) => (b.completedAt?.toMillis?.() || b.assignedAt?.toMillis?.() || 0) - (a.completedAt?.toMillis?.() || a.assignedAt?.toMillis?.() || 0)).map(row =>
                    <article key={row.id}><strong>{formatDispatchTime(row.completedAt || row.assignedAt)}</strong> · {row.status} · {dispatchDriverDisplayName(row, drivers)}
                      <span>{row.hauledTo || row.disposal || row.disposalName ? ` → ${row.hauledTo || row.disposal || row.disposalName}` : ''}</span>
                    </article>) : <p>No separate completed jobs recorded for this well.</p>}
                </details>;
              })()}
              {job && renderAvailableDropoff(job)}
              {chatRequest && renderChatRequestForm(chatRequest)}
              {chatRequest && chatDetailsError && <p role="alert">{chatDetailsError}</p>}
              <div className="dispatch-board-drawer-actions">
                {project && canCreateDispatch && <button type="button" onClick={() => { openProjectEditor(project); setBoardMode('builder'); setBoardFocus(null); }}>Edit job</button>}
                {chatRequest && well && canCreateDispatch && user?.role !== 'demo_viewer' && chatRequest.chatRequesterId &&
                  chatRequest.chatRequestedType === 'Production Water' && chatRequest.chatRequestedLoads &&
                  <button type="button" onClick={() => {
                    setChatDetailsError('');
                    void planChatRequest(chatRequest).catch(error => setChatDetailsError(error instanceof Error ? error.message : 'Could not open assignment'));
                  }}>Plan assignment</button>}
                {!chatRequest && well && assignments.length === 0 && canCreateDispatch && <button type="button" onClick={() => { openAssignModal(well); handleBuilderTabChange('pw'); setWorkspaceTab('build'); setBoardMode('builder'); setBoardFocus(null); }}>Plan assignment</button>}
                {!project && !well && assignments[0]?.jobType === 'service' && canCreateDispatch && <button type="button" onClick={() => { openEditSwModal(assignments[0]); setBoardFocus(null); }}>Edit service work</button>}
                <button type="button" onClick={() => setBoardFocus(null)}>Back to board</button>
              </div>
            </section>
          </div>;
        })()}
        {boardMode === 'overview' && boardCompleted && <div className="dispatch-board-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setBoardCompleted(false); }}>
          <section className="dispatch-board-drawer dispatch-board-completed" role="dialog" aria-modal="true" aria-label="Completed jobs">
            <header><div><p className="dispatch-eyebrow">LIVE DISPATCH / HISTORY</p><h2>Completed jobs</h2></div><button type="button" onClick={() => setBoardCompleted(false)} aria-label="Close completed jobs">×</button></header>
            <CompletedJobsPanel jobs={dispatches.filter(row => row.status === 'completed')} drivers={drivers}
              allWells={locationCatalog} allDisposals={locationCatalog} highlightJobId={highlightJobId}
              onHighlightClear={() => setHighlightJobId(null)} authenticatedCompanyId={user?.companyId || null}
              updateCompletedJob={staffUpdateDispatch} />
            {projects.some(row => row.status === 'cancelled') && <section aria-label="Canceled available jobs"><h3>Canceled available jobs</h3>
              {projects.filter(row => row.status === 'cancelled').map(row => <article key={row.id} className="dispatch-board-assignment"><strong>{row.name}</strong><span>Canceled</span><p>{row.operatorName || 'No operator'} · {row.cancelReason || 'No reason entered'}</p></article>)}
            </section>}
          </section>
        </div>}
        {boardMode !== 'overview' && <><div className="dispatch-board-heading"><div><h1>{boardMode === 'builder' ? editingProject ? 'Edit job' : 'Create job' : 'Dispatch details'}</h1><p>{boardMode === 'builder' ? 'Build and review the assignment before sending it.' : 'Build assignments, review all wells, and manage job history.'}</p></div>{boardMode === 'detail' && <div className="dispatch-board-summary" aria-label="Dispatch overview"><span>{queueReady?needsPullSplit.unassigned:'—'} ready · unassigned</span><button type="button" onClick={()=>{setRightPanelTab('cancelled');setWorkspaceTab('jobs');}}>{dispatches.filter(isCancelledDispatchCard).length} jobs need review</button></div>}</div>
        <nav aria-label="Dispatch workspace" className="dispatch-board-navigation flex flex-wrap gap-2 mb-3 border-b border-gray-700 pb-2">
          <button type="button" className="dispatch-board-live-link" onClick={()=>{if(builderChatRequest)cancelPWDispatch();setBoardMode('overview');setRightPanelTab('jobs');setWorkspaceTab('jobs');if(builderTab==='water'||builderTab==='projects')handleBuilderTabChange('pw');setExpandedBuilder(false);}}>← Live board</button>
          {boardMode === 'detail' && independentJobPackage?.companyId === viewedCompanyId && independentJobPackage?.active === true && (
            <a href="/dispatch/independent" className="inline-flex items-center rounded px-4 py-2 text-sm font-medium text-cyan-300 hover:bg-gray-800">Independent Dispatch</a>
          )}
          {boardMode === 'detail' && <a href="/dispatch/fresh-water" className="inline-flex items-center rounded px-4 py-2 text-sm font-medium text-cyan-300 hover:bg-gray-800">Fresh Water Tanks</a>}
          {boardMode === 'detail' && ([
            ['jobs', 'Drivers & jobs'],
            ['build', 'Assignment'],
            ['queue', 'Wells to pull'],
          ] as const).map(([tab, label]) => {
            const poppedOut = (tab === 'queue' && queueDetached) || (tab === 'jobs' && jobsDetached);
            return <button key={tab} type="button" aria-pressed={workspaceTab === tab}
              disabled={poppedOut}
              title={poppedOut ? `${label} is open in another window` : undefined}
              onClick={() => { if (demoTourRunning.current) stopDemoDispatchTour(); setWorkspaceTab(tab); }}
              className={`dispatch-board-pane-tab inline-flex items-center gap-2 px-4 py-2 rounded text-sm font-medium transition-colors disabled:cursor-not-allowed ${poppedOut ? 'text-white bg-gray-800 border border-amber-500/70' : workspaceTab === tab ? 'bg-blue-600 text-white' : 'text-gray-300 hover:bg-gray-800 hover:text-white'}`}>
              {label}{tab === 'queue' && selectedWells.size > 0 ? ` · ${selectedWells.size} selected` : ''}
              {poppedOut && <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-gray-950">⧉ Popped out</span>}
            </button>;
          })}
        </nav>

        {boardMode === 'detail' && <details className="dispatch-board-exceptions" onToggle={e=>setShowBoardExceptions(e.currentTarget.open)}><summary>Outside-driver assignments</summary>
          {showBoardExceptions&&<>
          {independentDispatchAccess?.companyId === viewedCompanyId && independentDispatchAccess?.enabled === true && (
          <ExternalAssignmentDeliveryPanel
            canManage={canCreateDispatch && hasCapability(user, 'manageDrivers')}
            jobs={dispatches
              .filter(job => Boolean(job.id) && ['pending', 'pending_approval', 'accepted', 'in_progress', 'paused'].includes(job.status))
              .map(job => ({ id: job.id as string, wellName: job.wellName, driverName: job.driverName, status: job.status }))}
          />
          )}
          </>}
        </details>}
        {boardMode === 'detail' && workspaceTab==='jobs'&&<LoadTransferPanel companyId={viewedCompanyId || null} />}

        <div className={`dispatch-workspace${queueDetached ? ' is-queue-detached' : ''}${jobsDetached ? ' is-jobs-detached' : ''}${expandedBuilder||builderTab==='water'||builderTab==='projects'||builderTab==='sw'&&swSplitTicket?' is-builder-expanded':''}`}>

            {/* ── Tabbed Dispatch Builder (PW / SW / Projects) ── */}
            <div className={`dispatch-builder bg-gray-800 border rounded-lg p-4 flex flex-col ${workspaceTab !== 'build' ? 'is-inactive ' : ''}${
              builderTab === 'pw' ? 'border-blue-600/40' : builderTab === 'sw' ? 'border-purple-600/40' : builderTab === 'water' ? 'border-cyan-600/40' : 'border-emerald-600/40'
            }`}>
              <div className="dispatch-assignment-heading"><h2>{editingProject && builderTab === 'projects' ? 'Edit job' : 'New assignment'}</h2><button type="button" aria-pressed={expandedBuilder||builderTab==='sw'&&swSplitTicket||builderTab==='water'||builderTab==='projects'} disabled={builderTab==='sw'&&swSplitTicket||builderTab==='water'||builderTab==='projects'} onClick={()=>setExpandedBuilder(!expandedBuilder)}>{builderTab==='sw'&&swSplitTicket?'Expanded for splits':builderTab==='water'||builderTab==='projects'?'Expanded editor':expandedBuilder?'Compact editor':'Expand editor'}</button></div>
              {/* Builder tab bar + Add Pull */}
              <div className="dispatch-builder-tabs flex flex-wrap items-center gap-1 mb-3 border-b border-gray-700 pb-2">
                {([
                  { key: 'pw' as const, label: 'Production water', active: 'bg-blue-600/30 text-blue-400' },
                  { key: 'sw' as const, label: 'Service work', active: 'bg-purple-600/30 text-purple-400' },
                  { key: 'water' as const, label: 'Water Orders', active: 'bg-cyan-600/30 text-cyan-400' },
                  { key: 'projects' as const, label: 'Projects', active: 'bg-emerald-600/30 text-emerald-400' },
                ] as const).map(tab => (
                  <button key={tab.key} type="button" aria-pressed={builderTab === tab.key} onClick={() => { if (demoTourRunning.current) stopDemoDispatchTour(); if (tab.key !== 'projects') setEditingProject(null); handleBuilderTabChange(tab.key); }}
                    className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                      builderTab === tab.key
                        ? tab.active
                        : 'text-gray-400 hover:text-white hover:bg-gray-700'
                    }`}>
                    {tab.label}
                  </button>
                ))}
                <span className="flex-1" />
                {/* Add Pull — dispatch-write capability only (UI containment).
                    The submit path itself is a recorded BLOCKER pending a
                    governed staff pull-ingest callable; this only stops
                    view-only users from reaching it. */}
                {canCreateDispatch && (
                <button
                  onClick={() => setShowAddPullModal(true)}
                  className="px-2.5 py-1 text-xs font-medium rounded transition-colors flex items-center gap-1 bg-gray-700 text-green-400 hover:bg-gray-600 border border-gray-600"
                >
                  <span className="text-sm">+</span> Add Pull
                </button>
                )}
              </div>

              {(builderTab === 'pw' || builderTab === 'sw') && (
                <div className="mb-3">
                  <label htmlFor="dispatch-builder-operator" className="block text-xs text-gray-400 mb-1">Customer / Operator</label>
                  <select
                    id="dispatch-builder-operator"
                    data-demo-builder-target="operator"
                    value={builderOperator}
                    onChange={e => {
                      setBuilderOperator(e.target.value);
                      setAssignTarget(null);
                      // Multi-well Queue picks survive a PW search-filter change.
                      // The selected well cards display each well's own operator.
                      if (builderTab !== 'pw') setSelectedWells(new Map());
                      setAssignWellSearch('');
                      setSwWellName('');
                    }}
                    className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-blue-500"
                  >
                    <option value="">All operators</option>
                    {builderOperatorOptions.map(name => <option key={name} value={name}>{name}</option>)}
                  </select>
                </div>
              )}
              {(builderTab === 'pw' || builderTab === 'sw' || builderTab === 'projects') && managedSeries.length > 0 && (
                <div className="mb-3 grid grid-cols-2 gap-2">
                  {(['ticket', 'invoice'] as const).map(bookKind => <label key={bookKind} className="text-xs text-gray-400">
                    {bookKind === 'ticket' ? 'White ticket series' : 'Gold invoice series'}
                    {(() => {
                      const mixedWells = builderTab === 'pw' && selectedWells.size > 1 && !builderOperator;
                      const previewOperator = builderTab === 'projects' ? newProjectOperator : builderTab === 'pw' && assignTarget
                        ? operatorForBuilderWell(assignTarget.wellName, allOperatorWells, assignTarget.ndicName) || builderOperator
                        : builderOperator;
                      const selected = presentedSeries({companyId: viewedCompanyId || '', kind: bookKind, operator: previewOperator,
                        overrideId: bookKind === 'ticket' ? ticketSeriesOverride : invoiceSeriesOverride,
                        companyDefaultId: seriesDefaults[bookKind], customerDefaults: seriesCustomerDefaults,
                        rows: managedSeries});
                      return <span className="block text-[11px] text-gray-500">
                        {mixedWells && selected.source !== 'job' ? 'Each well inherits its customer or company default' :
                          selected.row ? `${selected.source} · ${seriesExample(selected.row)}` :
                          selected.selectedId ? 'Selected series unavailable' : 'No default series'}
                      </span>;
                    })()}
                    <select value={bookKind === 'ticket' ? ticketSeriesOverride : invoiceSeriesOverride}
                      disabled={builderTab === 'projects' && !!editingProject}
                      onChange={e => bookKind === 'ticket' ? setTicketSeriesOverride(e.target.value) : setInvoiceSeriesOverride(e.target.value)}
                      className="block w-full bg-gray-900 border border-gray-700 rounded text-white p-1.5">
                      <option value="">Use customer / company default</option>
                      {managedSeries.filter(row => row.kind === bookKind).map(row => <option value={row.id} key={row.id}>{seriesExample(row)}</option>)}
                    </select>
                  </label>)}
                  {builderTab === 'projects' && <p className="col-span-2 text-[11px] text-gray-400">The chosen series IDs are saved with this job and carried to each driver assignment. Existing jobs keep their original bindings.</p>}
                </div>
              )}

              {/* ── PW Tab ── */}
              {builderTab === 'water' && <WaterOrderBuilder key={`${viewedCompanyId}:${user?.uid || ''}`}
                companyId={viewedCompanyId} userId={user?.uid || ''} wells={wells} drivers={drivers} jobs={dispatches}
                shiftForDriver={driverShiftDot}
                shiftDate={builderShiftDate} onShiftDateChange={setBuilderShiftDate}
                onShiftChange={updateDriverShiftPlan} readOnlyShifts={user?.role === 'demo_viewer'}
                ready={!dataLoading && !driversLoading && dispatchesLoaded && !statusUnavailable && !readErrors.wells && !readErrors.dispatches}
                canWrite={canCreateDispatch} createDispatch={staffCreateDispatch} />}
              {builderTab === 'pw' && (
                <div data-pw-builder className="flex flex-col min-h-0">
                  <div className="text-blue-400 text-xs font-medium uppercase tracking-wider mb-3">Dispatch Production Water</div>
                  {isDemoCompany && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded border border-cyan-700/60 bg-cyan-950/30 px-3 py-2 text-xs text-cyan-100">
                      <span>Try a demo load: choose a ready Demo Well (1–3), select a demo driver, then search for Demo SWD 1. The real builder searches as you type.
                        {user?.role === 'demo_viewer' && ' Dispatch sends a real demo-company job to the selected driver.'}
                        {' '}Demo well levels recover on an accelerated clock that pauses at the next pull level; flow rates show their real-world target. Pull volume is capped by each well’s allowed bottom.
                        {user?.role === 'demo_viewer' && <> {[1, 2, 3].map(number => <span key={number} className="mr-2 whitespace-nowrap">Well {number}: {demoWellReadiness[`Demo Well ${number}`] === undefined ? 'checking' : demoWellReadiness[`Demo Well ${number}`] ? 'ready' : 'recovering'}</span>)}</>}</span>
                      {user?.role === 'demo_viewer' && <button type="button" onClick={demoTourRunning.current ? stopDemoDispatchTour : runDemoDispatchTour}
                        className="rounded border border-cyan-500 bg-cyan-700/50 px-3 py-1.5 font-semibold text-white hover:bg-cyan-600/70">
                        {demoTourTarget ? 'Stop walkthrough' : 'Watch a dispatch walkthrough'}
                      </button>}
                    </div>
                  )}
                  {/* Top: Well input + static info box */}
                  <div className="space-y-2 flex-shrink-0">
                    {/* Well — greyed out in multi-well mode */}
                    <div className="relative" data-demo-builder-target="well">
                      <label className="block text-xs text-gray-400 mb-1">Well</label>
                      {selectedWells.size > 0 ? (
                        <div className="w-full px-3 py-1.5 bg-gray-900/50 border border-blue-500/50 rounded text-blue-300 text-sm cursor-not-allowed">
                          {selectedWells.size} well{selectedWells.size !== 1 ? 's' : ''} checked
                          {totalSelectedLoads !== selectedWells.size && <span className="text-blue-400 ml-1">({totalSelectedLoads} loads)</span>}
                        </div>
                      ) : assignTarget ? (
                        <>
                          {/* A well is selected — show it (bold) with a clear (✕) control. */}
                          <input type="text"
                            value={assignTarget.ndicName || assignTarget.wellName}
                            readOnly={!!builderChatRequest}
                            onChange={(e) => { setAssignTarget(null); setAssignDriverHash(''); setAssignWellSearch(e.target.value); }}
                            placeholder="Search wells or click Assign below..."
                            aria-label="Selected well"
                            className="w-full px-3 py-1.5 bg-gray-900 border rounded text-white text-sm focus:outline-none border-blue-500 font-bold"
                          />
                          <button onClick={() => { if (builderChatRequest) cancelPWDispatch(); else { cancelScopedCreation('assign-modal'); setAssignTarget(null); setAssignDriverHash(''); setAssignWellSearch(''); } }}
                            className="absolute right-2 top-7 text-gray-400 hover:text-white text-xs">✕</button>
                        </>
                      ) : (
                        <BuilderAutocomplete
                          value={assignWellSearch}
                          onValueChange={setAssignWellSearch}
                          items={assignWellSearch.length >= 2
                            ? locationResults(assignWellSearch).filter(w => w.kind === 'WELL' && (!builderOperator || w.operator?.toLowerCase() === builderOperator.toLowerCase()))
                            : []}
                          onSelect={(w) => { setAssignTarget(wells.find(p => (p.ndicName || p.wellName) === w.well_name) || { wellName: w.well_name, ndicName: w.well_name, ndicApiNo: w.api_no, currentLevel: '', etaToMax: '', flowRate: '', timestamp: '' }); if (!builderOperator) setBuilderOperator(w.operator || ''); setAssignWellSearch(''); }}
                          getItemKey={(w) => w.well_name}
                          renderItem={(w) => <CatalogSearchResult row={w} />}
                          placeholder={isDemoCompany ? 'Search wells — Demo Well 1, 2, or 3' : 'Search wells or click Assign below...'}
                          ariaLabel="Search wells"
                          minChars={2}
                          inputClassName="w-full px-3 py-1.5 bg-gray-900 border rounded text-white text-sm focus:outline-none border-gray-700 focus:border-blue-500"
                          listClassName="absolute z-10 w-full bg-gray-900 border border-gray-700 rounded mt-0.5 max-h-32 overflow-y-auto"
                          optionClassName="wb-option-row px-3 py-1.5 text-white text-xs border-b border-gray-800 last:border-0"
                        />
                      )}
                    </div>
                    {/* Every checked well keeps its own live queue details and load count. */}
                    <details className="dispatch-well-summary bg-gray-900 rounded px-2 py-1.5 max-h-[min(30vh,260px)] overflow-y-auto"><summary className="text-xs text-gray-400 cursor-pointer">Well details · levels, flow and route</summary>
                      {(() => {
                        const chosen = selectedWells.size > 0
                          ? Array.from(selectedWells, ([name, loads]) => ({ name, loads }))
                          : assignTarget ? [{ name: assignTarget.wellName, loads: 0 }] : [];
                        if (chosen.length === 0) return <div className="text-gray-600 text-xs italic">Select a well to see info</div>;
                        return <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
                          {chosen.map(({ name, loads }) => {
                            // Always project the live pool well at the shared queue clock.
                            const liveWell = wells.find(w => w.wellName === name) ?? null;
                            const proj = liveWell ? projectWellLevel(liveWell, asOfMs) : null;
                            const info = liveWell ?? (assignTarget?.wellName === name ? assignTarget : null);
                            return <div key={name} className="rounded border border-gray-700/70 bg-gray-800/50 p-2 min-w-0">
                              <div className="flex flex-wrap items-center justify-between gap-1 mb-1 text-xs font-semibold text-white">
                                <span className="break-words">{info?.ndicName || name}</span>
                                {selectedWells.size > 0 && <span className="text-blue-300 whitespace-nowrap">{loads} {loads === 1 ? 'load' : 'loads'}</span>}
                              </div>
                              <div className="grid grid-cols-2 md:grid-cols-3 gap-x-3 gap-y-1 text-xs">
                                <span className="text-gray-400">Current Level (Est.): <span className="text-white font-mono">{proj?.available ? proj.estDisplay : '--'}</span></span>
                                <span className="text-gray-400">Last Pull: <span className="text-white font-mono">{liveWell?.lastPullBottomLevel || '--'}</span></span>
                                <span className="text-gray-400">Flow: <span className="text-white font-mono">{info?.flowRate || '--'}</span></span>
                                <span className="text-gray-400">TTP: <span className="text-white font-mono">{info?.timeTillPull || '--'}</span></span>
                                <span className="text-gray-400">Route: <span className="text-white">{info?.route || '--'}</span></span>
                                <span className="text-gray-400">BBL/day: <span className="text-white font-mono">{info?.windowBblsDay || info?.bbls24hrs || '--'}</span></span>
                                <span className="text-gray-400 md:col-span-2">Operator: <span className="text-white">{operatorForBuilderWell(name, allOperatorWells, info?.ndicName) || builderOperator || 'Not linked in well directory'}</span></span>
                                <span className="text-gray-400">ETA Max: <span className="text-white font-mono">{info?.etaToMax || '--'}</span></span>
                              </div>
                            </div>;
                          })}
                        </div>;
                      })()}
                    </details>
                  </div>
                  {/* Bottom: Driver, Disposal, Loads+Notes, Dispatch */}
                  <div className="flex flex-col gap-2">
                    {/* Driver */}
                    <div data-demo-builder-target="driver">
                      <DriverArrivalRecommendations
                        drivers={preDispatchEligibleDrivers} jobs={dispatches} companyId={viewedCompanyId}
                        shiftForDriver={driverShiftDot}
                        targetName={assignTarget?.ndicName || assignTarget?.wellName || ''}
                        visible={workspaceTab === 'build'}
                        locations={locationCatalog} jobsComplete={dispatchesLoaded && !readErrors.dispatches}
                        selectedKeys={new Set(assignDriverHash ? [assignDriverHash] : [])}
                        onSelect={setAssignDriverHash} picker="single" />
                    </div>
                    {/* Disposal */}
                    <div className="relative" data-demo-builder-target="disposal">
                      <label className="block text-xs text-gray-400 mb-1">Disposal</label>
                      {assignDisposalWell ? (
                        <div className="flex items-center gap-2 px-3 py-1.5 bg-gray-900 border border-cyan-700 rounded text-sm">
                          <span className="text-cyan-400 flex-1 truncate">{assignDisposal}</span>
                          <button onClick={() => { setAssignDisposal(''); setAssignDisposalWell(null); setDisposalSearch(''); }} className="text-gray-400 hover:text-white text-xs">✕</button>
                        </div>
                      ) : (
                        <BuilderAutocomplete
                          value={disposalSearch}
                          onValueChange={(v) => { setDisposalSearch(v); setDisposalResults(v.length >= 2 ? locationResults(v).filter(row => row.kind === 'SWD') : []); }}
                          items={assignDisposalWell ? [] : disposalResults.filter(row => row.kind === 'SWD')}
                          onSelect={(d) => { setAssignDisposal(d.well_name); setAssignDisposalWell(d); setDisposalSearch(''); setDisposalResults([]); }}
                          getItemKey={(d, i) => d.api_no || String(i)}
                          renderItem={(d) => <CatalogSearchResult row={d} />}
                          placeholder={isDemoCompany ? 'Search SWD — try Demo SWD 1' : 'Search SWD...'}
                          ariaLabel="Search SWD disposal"
                          inputClassName="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                          listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-36 overflow-y-auto shadow-lg"
                          optionClassName="wb-option-row px-3 py-1.5 border-b border-gray-700/50 last:border-0 text-white text-sm"
                        />
                      )}
                    </div>
                    {builderChatRequest && <p className="text-xs text-gray-300">
                      Chat request from {builderChatRequest.request.chatRequesterName || 'the driver'}.
                    </p>}
                    {builderChatIssue && <p role="status" className="text-sm text-amber-200">
                      {builderChatIssue}
                    </p>}
                    {/* Loads + Notes — loads greyed in multi-well mode */}
                    <div className="flex gap-2">
                      <div className="w-16">
                        <label className="block text-xs text-gray-400 mb-1">Loads</label>
                        {selectedWells.size > 0 ? (
                          <div className="w-full px-2 py-1.5 bg-gray-900/50 border border-gray-600 rounded text-gray-500 text-sm text-center cursor-not-allowed">
                            {totalSelectedLoads}
                          </div>
                        ) : user?.role === 'demo_viewer' ? (
                          <div className="w-full px-2 py-1.5 bg-gray-900/50 border border-gray-600 rounded text-gray-300 text-sm text-center" title="Demo jobs are one load each">1</div>
                        ) : (
                          <input type="number" min={1} max={20} value={assignLoadCount}
                            onChange={(e) => setAssignLoadCount(Math.max(1, parseInt(e.target.value) || 1))}
                            className="w-full px-2 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm text-center focus:outline-none focus:border-blue-500" />
                        )}
                      </div>
                      <div className="flex-1">
                        <label className="block text-xs text-gray-400 mb-1">Notes</label>
                        <input type="text" value={assignNotes} onChange={(e) => setAssignNotes(e.target.value)} data-demo-builder-target="notes"
                          placeholder="Special instructions..." className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500" />
                      </div>
                    </div>
                    {pwDispatchError && selectedWells.size === 0 && (
                      <p role="alert" className="rounded border border-red-800 bg-red-950/60 px-3 py-2 text-sm text-red-200">
                        {pwDispatchError}
                      </p>
                    )}
                    {/* Bottom Action Row: Clear + Dispatch */}
                    <div className="dispatch-builder-actions flex gap-2 mt-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={cancelPWDispatch}
                        disabled={assigning}
                        className="px-3 py-1.5 border border-gray-600 hover:border-gray-500 text-gray-300 text-xs rounded transition-colors"
                      >
                        Clear
                      </button>
                      {selectedWells.size > 0 ? (
                        <button onClick={submitBulkDispatch} disabled={!assignDriverHash || assigning || user?.role === 'demo_viewer'}
                          className="flex-1 px-4 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs font-medium rounded transition-colors">
                          {assigning ? 'Sending...' : `Dispatch ${totalSelectedLoads} Load${totalSelectedLoads !== 1 ? 's' : ''}`}
                        </button>
                      ) : (
                        <button onClick={() => void submitPWDispatch()}
                          disabled={!assignTarget || !assignDriverHash || assigning || !!builderChatIssue} data-demo-builder-target="dispatch"
                          className="flex-1 px-4 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs font-medium rounded transition-colors">
                          {assigning ? 'Sending...' : assignLoadCount > 1 ? `Dispatch ${assignLoadCount} Loads` : 'Dispatch'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* ── SW Tab ── */}
              {builderTab === 'sw' && (
                <div data-sw-builder className="flex flex-col flex-shrink-0">
                  <div className="text-purple-400 text-xs font-medium uppercase tracking-wider mb-2">Dispatch Service Work</div>
                  <section className="mb-3 rounded border border-purple-700/60 bg-purple-950/20 p-3" aria-label="Paste Service Work request">
                    <label htmlFor="paste-sw-request" className="block text-sm font-semibold text-purple-100">Paste job request</label>
                    <p className="mt-1 text-xs text-gray-300">Review local suggestions, then dispatch manually. Pasted text stays visible until the job is sent or cleared.</p>
                    <textarea id="paste-sw-request" value={pastedSwJobRequest} onChange={event => setPastedSwJobRequest(event.target.value)}
                      rows={3} maxLength={4000} placeholder={'Pickup: Gunslinger\nSWD: Hydro Clear\n2 drivers, 500 BBL by 2026-12-15'}
                      className="mt-2 w-full rounded border border-gray-600 bg-gray-900 p-2 text-sm text-white" />
                    {pastedSwJobRequest.trim() && <div className="mt-2 text-xs text-gray-200" aria-live="polite">
                      <p>Suggested: {[swRequestSuggestions.pickup && `Pickup ${swRequestSuggestions.pickup}`,
                        swRequestSuggestions.disposal && `Drop-off ${swRequestSuggestions.disposal}`,
                        swRequestSuggestions.operator && `Operator ${swRequestSuggestions.operator}`,
                        swRequestSuggestions.serviceType && `Type ${swRequestSuggestions.serviceType}`,
                        swRequestSuggestions.onsiteBy && `Onsite ${swRequestSuggestions.onsiteBy}`,
                        swRequestSuggestions.requestedDrivers && `${swRequestSuggestions.requestedDrivers} requested drivers`].filter(Boolean).join(' · ') || 'No safe Service Work fields identified yet.'}</p>
                      {(swRequestSuggestions.requiredBarrels || swRequestSuggestions.plannedLoads || swRequestSuggestions.endDate || swRequestSuggestions.name) &&
                        <p className="text-amber-200">Review manually: {[swRequestSuggestions.name && `job name ${swRequestSuggestions.name}`,
                          swRequestSuggestions.requiredBarrels && `${swRequestSuggestions.requiredBarrels} required BBL is not a per-load pickup amount`,
                          swRequestSuggestions.plannedLoads && `${swRequestSuggestions.plannedLoads} suggested loads need a split/load plan`,
                          swRequestSuggestions.endDate && `deadline ${swRequestSuggestions.endDate} needs an onsite time`].filter(Boolean).join(' · ')}</p>}
                      {[...swRequestSuggestions.review, ...swRequestSuggestions.unrecognized].length > 0 && <div className="mt-1 text-amber-200"><strong>Review manually:</strong><ul>{[...swRequestSuggestions.review, ...swRequestSuggestions.unrecognized].map((line, index) => <li key={index}>{line}</li>)}</ul></div>}
                      <div className="mt-2 flex gap-2"><button type="button" onClick={applySwJobRequestSuggestions} className="rounded bg-purple-700 px-3 py-1 text-white">Apply to empty fields</button><button type="button" onClick={() => setPastedSwJobRequest('')} className="rounded border border-gray-500 px-3 py-1">Clear pasted text</button></div>
                    </div>}
                  </section>
                  <label className="mb-3 block text-xs text-gray-300">Requested drivers (optional, not a limit)
                    <input type="number" min="1" max="100" step="1" inputMode="numeric" value={swRequestedDrivers}
                      onChange={event => setSwRequestedDrivers(event.target.value)}
                      className="mt-1 w-full rounded border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-white" />
                    <span className="mt-1 block text-gray-400">{swDriverHashes.size} selected; the request is advisory and does not cap the crew.</span>
                  </label>
                  <div className="flex flex-col gap-2">
                    {/* Decide the load before choosing its pickup well. */}
                    <div className="flex items-center gap-4 flex-shrink-0 flex-wrap rounded border border-purple-700/40 bg-gray-900/60 px-3 py-2">
                      <label className="flex items-center gap-2 cursor-pointer group">
                        <input type="checkbox" checked={swSplitTicket} disabled={user?.role === 'demo_viewer' || swServiceType === 'Fresh Water Tank Refill'} onChange={(e) => {
                          const checked = e.target.checked;
                          setSwSplitTicket(checked);
                          if (!checked) {
                            setSwExtraSplitLegs([]);
                            setSwSplitLoadCount(1);
                            setSwSplitLoadPlans([]);
                          }
                        }}
                          className="w-3.5 h-3.5 rounded border-gray-600 bg-gray-800 text-purple-600 focus:ring-purple-500" />
                        <span className={`text-xs ${swSplitTicket ? 'text-purple-400 font-medium' : 'text-gray-400 group-hover:text-gray-300'}`}>
                          Split Ticket
                        </span>
                        {swSplitTicket && (
                          <span className="text-[9px] text-purple-500 bg-purple-900/30 px-1.5 py-0.5 rounded">
                            {2 + swExtraSplitLegs.length} {swDropoff.trim() ? 'linked jobs' : 'planned jobs'}
                          </span>
                        )}
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer group">
                        <input type="checkbox" checked={swHeavyWater} onChange={(e) => setSwHeavyWater(e.target.checked)}
                          title="Show configured SW pickup wells by water weight group, then estimated level"
                          className="w-3.5 h-3.5 rounded border-gray-600 bg-gray-800 text-amber-600 focus:ring-amber-500" />
                        <span className={`text-xs ${swHeavyWater ? 'text-amber-400 font-medium' : 'text-gray-400 group-hover:text-gray-300'}`}>
                          Heavy Water (10+ lb)
                        </span>
                      </label>
                    </div>
                    {/* Top row: Well/Drop-off stacked left, Service Type + Onsite By stacked right */}
                    <div className="flex gap-3 flex-shrink-0">
                      {/* Left: Well + Drop-off stacked */}
                      {!swSplitTicket && <div className="flex-1 space-y-2">
                        <div className="relative">
                        <label className="block text-xs text-gray-400 mb-1">Well / Location</label>
                          <BuilderAutocomplete
                            value={swWellName}
                            onValueChange={value => { setSwWellName(value); setSwPickupChoice(null); setSwHotWater(false); }}
                            items={swWellOptions}
                            onSelect={(item) => {
                              setSwWellName(item.value);
                              setSwPickupChoice(item);
                              setSwHotWater(false);
                              if (!builderOperator) setBuilderOperator(operatorForBuilderWell(item.value, allOperatorWells));
                            }}
                            getItemKey={(item, i) => `${item.value}-${i}`}
                            renderItem={(item) => <LocationSearchResult item={item} />}
                            placeholder={swHeavyWater ? 'Tap to see wells by weight and level...' : 'Type to search...'}
                            ariaLabel="Well / location"
                            minChars={swHeavyWater ? 0 : 2}
                            inputClassName="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500"
                            listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-64 overflow-y-auto shadow-lg"
                            optionClassName="wb-option-row px-3 py-1.5 border-b border-gray-700/50 last:border-0 text-white text-sm"
                          />
                        </div>
                        {user?.role === 'demo_viewer' && (
                          <div className="flex gap-2 text-xs">
                            {['Demo Service Well 1', 'Demo Service Well 2'].map(name => (
                              <button key={name} type="button" onClick={() => setSwWellName(name)}
                                className="rounded border border-purple-600 px-2 py-1 text-purple-300 hover:bg-purple-900/30">{name} · Unrouted</button>
                            ))}
                          </div>
                        )}
                        {swHeavyWater && <div className="text-[11px] text-amber-300">10+ lb/gal wells first by estimated level, then 9.9, 9.8…; unknown weights last.</div>}
                        {swWellName.trim() && (
                          <div className="text-xs text-gray-400 mt-1">
                            Operator: <span className="text-gray-200">{operatorForBuilderWell(swWellName, allOperatorWells) || builderOperator || 'Not linked in well directory'}</span>
                          </div>
                        )}
                        <div className="relative">
                          <label className="block text-xs text-gray-400 mb-1">Drop-off (optional)</label>
                          <BuilderAutocomplete
                            value={swDropoff}
                            onValueChange={setSwDropoff}
                            items={swDestinationOptions(swDropoff)}
                            onSelect={(item) => setSwDropoff(item.value)}
                            getItemKey={(item, i) => `${item.value}-${i}`}
                            renderItem={(item) => <LocationSearchResult item={item} />}
                            placeholder="SWD or well..."
                            ariaLabel="Drop-off (optional)"
                            minChars={swHeavyWater ? 0 : 2}
                            inputClassName="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500"
                            listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-48 overflow-y-auto shadow-lg"
                            optionClassName="wb-option-row px-3 py-1.5 border-b border-gray-700/50 last:border-0 text-white text-sm"
                          />
                        </div>
                      </div>}{/* end left: Well + Drop-off */}
                      {/* Right: Service Type + Onsite By */}
                      <div className={`${swSplitTicket ? 'w-full grid grid-cols-1 sm:grid-cols-2 gap-3 sm:items-start' : 'flex-1 space-y-2'}`}>
                        <div>
                          <label className="block text-xs text-gray-400 mb-1">Service Type</label>
                          <select value={swServiceType} onChange={(e) => {
                            setSwServiceType(e.target.value); setSwHotWater(false);
                            if (e.target.value === 'Fresh Water Tank Refill') {
                              setSwSplitTicket(false);
                              setSwExtraSplitLegs([]);
                              setSwSplitLoadCount(1);
                              setSwSplitLoadPlans([]);
                            }
                          }}
                            className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-purple-500">
                            <option value="">Select type...</option>
                            {user?.role === 'demo_viewer' && <option value="Hot Oiler">Hot Oiler</option>}
                            {(user?.role === 'demo_viewer' ? [] : dynamicServiceTypes).map(st => (
                              <option key={st} value={st}>{st === 'Production Water' ? 'Production Water (hr)' : st}</option>
                            ))}
                          </select>
                          {swCanChooseHotWater && <label className="flex items-center gap-2 mt-2 text-sm text-white min-h-11">
                            <input type="checkbox" checked={swHotWater} onChange={e => setSwHotWater(e.target.checked)} />
                            Hot Water
                          </label>}
                        </div>
                        {user?.role === 'demo_viewer' && !swSplitTicket && (
                          <label className="block text-xs text-gray-400">Planned BBLs
                            <input type="number" min={5} max={120} step={5} value={swDemoBbls}
                              onChange={e => setSwDemoBbls(e.target.value)}
                              className="block mt-1 w-full rounded border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-white" />
                          </label>
                        )}
                        <div>
                          <label htmlFor="sw-onsite-by" className="block text-xs text-gray-400 mb-1">Be onsite by</label>
                          {swKeyboardDateInput ? (
                            <SegmentedOnsiteByInput
                              key={swOnsiteByInputKey}
                              value={swOnsiteBy}
                              onChange={(next, hasTypedPart) => {
                                setSwOnsiteBy(next);
                                setSwOnsiteByDraft(hasTypedPart);
                              }}
                            />
                          ) : (
                            <input
                              key={swOnsiteByInputKey}
                              id="sw-onsite-by"
                              type="datetime-local"
                              value={swOnsiteBy}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val && val.length > 16) return;
                                setSwOnsiteBy(val);
                              }}
                              max="2099-12-31T23:59"
                              className="sw-onsite-picker sw-onsite-visible-picker w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-purple-500"
                            />
                          )}
                        </div>
                      </div>
                    </div>{/* end top row */}
                    {/* A carries the pickup quantity. B's destination is also A's drop-off. */}
                    {swSplitTicket && (
                      <div className="flex-shrink-0 rounded-lg border border-purple-700/50 bg-gray-900 p-4">
                        <h3 className="text-base font-semibold text-purple-200">Pickup - Split A</h3>
                        <p className="text-xs text-gray-400">Drop-off at {swDropoff.trim() || 'Split B’s location below'}</p>
                        <div className="relative mt-3">
                          <label className="block text-sm text-gray-300 mb-1">Pickup well / location (required)</label>
                          <BuilderAutocomplete
                            value={swWellName}
                            onValueChange={value => { setSwWellName(value); setSwPickupChoice(null); setSwHotWater(false); }}
                            items={swWellOptions}
                            onSelect={(item) => {
                              setSwWellName(item.value);
                              setSwPickupChoice(item);
                              setSwHotWater(false);
                              if (!builderOperator) setBuilderOperator(operatorForBuilderWell(item.value, allOperatorWells));
                            }}
                            getItemKey={(item, i) => `${item.value}-${i}`}
                            renderItem={(item) => <LocationSearchResult item={item} />}
                            placeholder={swHeavyWater ? 'Tap to see wells by weight and level...' : 'Type to search...'}
                            ariaLabel="Split A pickup well / location"
                            minChars={swHeavyWater ? 0 : 2}
                            inputClassName="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500"
                            listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-64 overflow-y-auto shadow-lg"
                            optionClassName="wb-option-row px-3 py-1.5 border-b border-gray-700/50 last:border-0 text-white text-sm"
                          />
                        </div>
                        {swHeavyWater && <div className="mt-1 text-[11px] text-amber-300">10+ lb/gal wells first by estimated level, then 9.9, 9.8…; unknown weights last.</div>}
                        {swWellName.trim() && (
                          <div className="text-xs text-gray-400 mt-1">
                            Operator: <span className="text-gray-200">{operatorForBuilderWell(swWellName, allOperatorWells) || builderOperator || 'Not linked in well directory'}</span>
                          </div>
                        )}
                        <div className="mt-3 flex flex-wrap gap-3">
                          <div className="w-[140px]">
                            <label htmlFor="sw-split-a-bbls" className="block text-sm text-gray-300 mb-1">Pickup BBLs per load</label>
                            <input id="sw-split-a-bbls" type="text" inputMode="decimal" value={swSplitABbls}
                              onChange={(e) => setSwSplitABbls(e.target.value)} placeholder="BBLs"
                              className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500" />
                          </div>
                          <div className="w-[110px]">
                            <label htmlFor="sw-split-load-count" className="block text-sm text-gray-300 mb-1">Loads</label>
                            <input id="sw-split-load-count" type="number" min={1} max={20} step={1} value={swSplitLoadCount}
                              onChange={(e) => setSwSplitLoadCount(Number(e.target.value))}
                              className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm focus:outline-none focus:border-purple-500" />
                          </div>
                        </div>
                      </div>
                    )}
                    {swSplitTicket && (
                      <div className="relative z-20 flex flex-col gap-4 flex-shrink-0 bg-gray-900 border border-purple-700/50 rounded-lg p-4">
                        <div>
                          <h3 className="text-base font-semibold text-purple-200">Split B</h3>
                          <p className="text-xs text-gray-400">Next linked Service Work job, on site at its destination</p>
                        </div>
                        <div className="w-full">
                          <label htmlFor="sw-split-b-destination" className="block text-sm text-gray-300 mb-1">Destination / location (required)</label>
                          <BuilderAutocomplete
                            value={swDropoff}
                            onValueChange={setSwDropoff}
                            items={swDestinationOptions(swDropoff)}
                            onSelect={(item) => setSwDropoff(item.value)}
                            getItemKey={(item, i) => `${item.value}-${i}`}
                            renderItem={(item) => <LocationSearchResult item={item} />}
                            placeholder="Search well, location, or SWD..."
                            ariaLabel="Split B destination"
                            inputId="sw-split-b-destination"
                            minChars={swHeavyWater ? 0 : 2}
                            inputClassName="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500"
                            listClassName="relative z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-56 overflow-y-auto shadow-lg"
                            optionClassName="wb-option-row w-full px-3 py-2 border-b border-gray-700/50 last:border-0 text-left text-white text-sm"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-end gap-3">
                          <div>
                            <label htmlFor="sw-split-b-bbls" className="block text-sm text-gray-300 mb-1">Planned delivery BBLs (optional)</label>
                            <input id="sw-split-b-bbls" type="text" inputMode="decimal" value={swSplitBBbls}
                              onChange={(e) => setSwSplitBBbls(e.target.value)} placeholder="BBLs"
                              className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500" />
                          </div>
                          <div>
                            <label htmlFor="sw-split-b-notes" className="block text-sm text-gray-300 mb-1">Notes (optional)</label>
                            <input id="sw-split-b-notes" type="text" value={swSplitBNotes}
                              onChange={(e) => setSwSplitBNotes(e.target.value)} placeholder="Special instructions for this split job"
                              className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500" />
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-end items-center gap-2">
                          {swExtraSplitLegs.length === 0 && <button type="button"
                            onClick={() => setSwExtraSplitLegs([{ id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, disposal: '', bbls: '', notes: '' }])}
                            disabled={!swDropoff.trim() || !!swBblPlan.error}
                            className="px-4 py-2 text-sm font-medium rounded border border-purple-700/50 bg-purple-900/40 hover:bg-purple-900/60 text-purple-200 disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Add another split job (C, D, E…)">
                            + Add Split Job
                          </button>}
                        </div>
                      </div>
                    )}
                    {swSplitTicket && swExtraSplitLegs.map((leg, idx) => {
                      const letter = String.fromCharCode(67 + idx); // C, D, E…
                      return (
                        <div key={leg.id} className="relative z-20 flex flex-col gap-4 flex-shrink-0 bg-gray-900 border border-purple-700/50 rounded-lg p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="text-base font-semibold text-purple-200">Split {letter}</h3>
                              <p className="text-xs text-gray-400">Next linked Service Work job, on site at its destination</p>
                            </div>
                            <button type="button"
                              onClick={() => setSwExtraSplitLegs(prev => prev.filter(l => l.id !== leg.id))}
                              className="text-xs text-purple-300 hover:text-white underline"
                              aria-label={`Remove Split ${letter}`}>
                              Remove
                            </button>
                          </div>
                          <div className="w-full">
                            <label htmlFor={`sw-split-${leg.id}-destination`} className="block text-sm text-gray-300 mb-1">Destination / location (required)</label>
                            <BuilderAutocomplete
                              value={leg.disposal}
                              onValueChange={(value) => setSwExtraSplitLegs(prev => prev.map(item => item.id === leg.id ? { ...item, disposal: value } : item))}
                              items={swDestinationOptions(leg.disposal)}
                              onSelect={(item) => setSwExtraSplitLegs(prev => prev.map(entry => entry.id === leg.id ? { ...entry, disposal: item.value } : entry))}
                              getItemKey={(item, i) => `${item.value}-${i}`}
                              renderItem={(item) => <LocationSearchResult item={item} />}
                              placeholder="Search well, location, or SWD..."
                              ariaLabel={`Split ${letter} destination`}
                              inputId={`sw-split-${leg.id}-destination`}
                              minChars={swHeavyWater ? 0 : 2}
                              inputClassName="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500"
                              listClassName="relative z-10 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-56 overflow-y-auto shadow-lg"
                              optionClassName="wb-option-row w-full px-3 py-2 border-b border-gray-700/50 last:border-0 text-left text-white text-sm"
                            />
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-end gap-3">
                            <div>
                              <label htmlFor={`sw-split-${leg.id}-bbls`} className="block text-sm text-gray-300 mb-1">Planned delivery BBLs (optional)</label>
                              <input id={`sw-split-${leg.id}-bbls`} type="text" inputMode="decimal" value={leg.bbls}
                                onChange={(e) => setSwExtraSplitLegs(prev => prev.map(item => item.id === leg.id ? { ...item, bbls: e.target.value } : item))}
                                placeholder="BBLs"
                                className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500" />
                            </div>
                            <div>
                              <label htmlFor={`sw-split-${leg.id}-notes`} className="block text-sm text-gray-300 mb-1">Notes (optional)</label>
                              <input id={`sw-split-${leg.id}-notes`} type="text" value={leg.notes}
                                onChange={(e) => setSwExtraSplitLegs(prev => prev.map(item => item.id === leg.id ? { ...item, notes: e.target.value } : item))}
                                placeholder="Special instructions for this split job"
                                className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500" />
                            </div>
                          </div>
                          {idx === swExtraSplitLegs.length - 1 && <div className="flex justify-end">
                            <button type="button"
                              onClick={() => setSwExtraSplitLegs(prev => [...prev, { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, disposal: '', bbls: '', notes: '' }])}
                              disabled={!leg.disposal.trim() || !!swBblPlan.error}
                              className="px-4 py-2 text-sm font-medium rounded border border-purple-700/50 bg-purple-900/40 hover:bg-purple-900/60 text-purple-200 disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Add another split job">
                              + Add Split Job
                            </button>
                          </div>}
                        </div>
                      );
                    })}
                    {swSplitTicket && (
                      <div className="space-y-3 rounded-lg border border-purple-700/50 bg-gray-900 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-semibold text-purple-200">Another pickup for these drop-offs</h3>
                            <p className="text-xs text-gray-400">Set Loads above for repeated pickups at the same well. Add a pickup here when the source changes. Each load gets its own split family ID.</p>
                          </div>
                          <button type="button" onClick={() => setSwSplitLoadPlans(prev => [...prev, {
                            id: `repeat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                            wellName: swWellName, ndicWellName: swWellName, pickupBbls: swSplitABbls,
                            loadCount: 1, dropoff: swDropoff, splitBBbls: swSplitBBbls,
                            splitBNotes: swSplitBNotes, extraSplitLegs: swExtraSplitLegs.map(leg => ({ ...leg })),
                          }])}
                            disabled={!swWellName.trim() || !swDropoff.trim() || !!swBblPlan.error}
                            className="px-3 py-2 rounded border border-purple-600 bg-purple-900/40 text-purple-100 text-xs disabled:opacity-50">
                            + Add pickup
                          </button>
                        </div>
                        {swSplitLoadPlans.map((plan, idx) => (
                          <div key={plan.id} className="rounded border border-gray-700 p-3 space-y-2">
                            <div className="flex justify-between items-center">
                              <span className="text-sm font-medium text-purple-200">Pickup plan {idx + 2}</span>
                              <button type="button" onClick={() => setSwSplitLoadPlans(prev => prev.filter(p => p.id !== plan.id))}
                                className="text-xs text-purple-300 underline">Remove</button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className="block text-xs text-gray-400 mb-1">Pickup well / location</label>
                                <BuilderAutocomplete
                                  value={plan.wellName}
                                  onValueChange={(value) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, wellName: value, ndicWellName: value } : p))}
                                  items={swWellOptions}
                                  onSelect={(item) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, wellName: item.value, ndicWellName: item.value } : p))}
                                  getItemKey={(item, i) => `${item.value}-${i}`}
                                  renderItem={(item) => <LocationSearchResult item={item} />}
                                  placeholder="Search pickup..." ariaLabel={`Pickup plan ${idx + 2} well`}
                                  minChars={swHeavyWater ? 0 : 2}
                                  inputClassName="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm"
                                  listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-56 overflow-y-auto shadow-lg"
                                  optionClassName="wb-option-row px-3 py-2 border-b border-gray-700/50 text-white text-sm" />
                              </div>
                              <div>
                                <label className="block text-xs text-gray-400 mb-1">Split B drop-off</label>
                                <BuilderAutocomplete
                                  value={plan.dropoff}
                                  onValueChange={(value) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, dropoff: value } : p))}
                                  items={swDestinationOptions(plan.dropoff)}
                                  onSelect={(item) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, dropoff: item.value } : p))}
                                  getItemKey={(item, i) => `${item.value}-${i}`}
                                  renderItem={(item) => <LocationSearchResult item={item} />}
                                  placeholder="Search drop-off..." ariaLabel={`Pickup plan ${idx + 2} drop-off`}
                                  minChars={2}
                                  inputClassName="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm"
                                  listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-56 overflow-y-auto shadow-lg"
                                  optionClassName="wb-option-row px-3 py-2 border-b border-gray-700/50 text-white text-sm" />
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-3">
                              <label className="text-xs text-gray-400">Loads
                                <input type="number" min={1} max={20} step={1} value={plan.loadCount}
                                  onChange={(e) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, loadCount: Number(e.target.value) } : p))}
                                  className="block mt-1 w-24 px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                              </label>
                              <label className="text-xs text-gray-400">Pickup BBLs per load
                                <input type="text" inputMode="decimal" value={plan.pickupBbls ?? ''}
                                  onChange={(e) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, pickupBbls: e.target.value } : p))}
                                  className="block mt-1 w-36 px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                              </label>
                              <label className="text-xs text-gray-400">Split B BBLs per load
                                <input type="text" inputMode="decimal" value={plan.splitBBbls ?? ''}
                                  onChange={(e) => setSwSplitLoadPlans(prev => prev.map(p => p.id === plan.id ? { ...p, splitBBbls: e.target.value } : p))}
                                  className="block mt-1 w-36 px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                              </label>
                            </div>
                            {plan.extraSplitLegs?.map((leg, legIndex) => (
                              <div key={`${plan.id}-leg-${legIndex}`} className="grid grid-cols-1 sm:grid-cols-[1fr_9rem] gap-3">
                                <label className="text-xs text-gray-400">Split {String.fromCharCode(67 + legIndex)} drop-off
                                  <input value={leg.disposal}
                                    onChange={(e) => setSwSplitLoadPlans(prev => prev.map(p => p.id !== plan.id ? p : {
                                      ...p, extraSplitLegs: p.extraSplitLegs?.map((item, i) => i === legIndex ? { ...item, disposal: e.target.value } : item),
                                    }))}
                                    className="block mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                                </label>
                                <label className="text-xs text-gray-400">Planned BBLs
                                  <input type="text" inputMode="decimal" value={leg.bbls ?? ''}
                                    onChange={(e) => setSwSplitLoadPlans(prev => prev.map(p => p.id !== plan.id ? p : {
                                      ...p, extraSplitLegs: p.extraSplitLegs?.map((item, i) => i === legIndex ? { ...item, bbls: e.target.value } : item),
                                    }))}
                                    className="block mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                                </label>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                    {swSplitTicket && (swBblPlan.error || swBblPlan.plan?.warning || (swBblPlan.plan?.pickupBbls != null && swBblPlan.plan.plannedTotal > 0)) && (
                      <div role="status" className={`rounded border px-3 py-2 text-sm ${swBblPlan.error ? 'border-red-600/60 bg-red-950/30 text-red-200' : swBblPlan.plan?.warning ? 'border-amber-600/60 bg-amber-950/30 text-amber-200' : 'border-purple-700/50 bg-gray-900 text-gray-300'}`}>
                        {swBblPlan.error
                          ? 'Enter non-negative numbers for BBLs, or leave the fields blank.'
                          : swBblPlan.plan?.warning === 'missing_pickup'
                            ? `${swBblPlan.plan.plannedTotal} BBL planned for delivery. Add Split A pickup BBLs to compare the total.`
                            : swBblPlan.plan?.warning === 'exceeds_pickup'
                              ? `${swBblPlan.plan.plannedTotal} BBL planned for delivery; Split A starts with ${swBblPlan.plan.pickupBbls} BBL. That is ${Math.round((swBblPlan.plan.plannedTotal - (swBblPlan.plan.pickupBbls || 0)) * 100) / 100} BBL beyond the initial load. Review the source of the extra volume.`
                              : swBblPlan.plan?.unallocatedBbls === 0
                                ? 'All BBLs accounted for.'
                                : `${swBblPlan.plan?.plannedTotal} BBL planned for delivery; Split A starts with ${swBblPlan.plan?.pickupBbls} BBL. ${swBblPlan.plan?.unallocatedBbls} BBL has no planned stop yet.`}
                      </div>
                    )}
                    {/* The picker expands in the form's scroll area, with no nested driver scroll. */}
                    <div className="flex flex-col md:flex-row gap-3">
                      {/* Driver picker */}
                      <div className="min-w-0 flex-1">
                        <DispatchDriverPicker title="Drivers" drivers={drivers} selection="multiple"
                          selectedKeys={swDriverHashes}
                          onSelect={key => setSwDriverHashes(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; })}
                          shiftDate={builderShiftDate} onShiftDateChange={setBuilderShiftDate}
                          onShiftChange={updateDriverShiftPlan} shiftDot={driverShiftDot}
                          readOnlyShifts={user?.role === 'demo_viewer'} />
                      </div>
                      {/* Notes */}
                      <div className="min-w-0 flex-1 flex flex-col">
                        <label className="block text-xs text-gray-400 mb-1">Notes</label>
                        <textarea value={swNotes} onChange={(e) => setSwNotes(e.target.value)} placeholder="Special instructions, equipment needed, etc."
                          className="w-full min-h-24 px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500 resize-y" />
                      </div>
                    </div>{/* end bottom row */}
                  </div>{/* end SW body */}
                  {/* Error banner */}
                  {swError && (
                    <div className="mt-2 p-2 bg-red-950/80 border border-red-500 rounded text-red-200 text-xs flex items-center justify-between">
                      <span className="truncate mr-2">{swError}</span>
                      <button
                        type="button"
                        onClick={() => setSwError(null)}
                        className="text-red-400 hover:text-white font-bold px-1"
                        aria-label="Dismiss error"
                      >
                        ×
                      </button>
                    </div>
                  )}
                  {/* Dispatch button */}
                  <div className="dispatch-builder-actions flex gap-2 mt-2 flex-shrink-0">
                    <button
                      type="button"
                      onClick={cancelServiceWork}
                      disabled={swSubmitting}
                      className="px-3 py-1.5 border border-gray-600 hover:border-gray-500 text-gray-300 text-xs rounded transition-colors"
                    >
                      Clear
                    </button>
                    <button onClick={submitServiceWork}
                      disabled={!swWellName.trim() || !swServiceType || swDriverHashes.size === 0 || swSubmitting || (swSplitTicket && (!swDropoff.trim() || swExtraSplitLegs.some(leg => !leg.disposal.trim()) || !!swBblPlan.error || !!swSplitRepeatError))}
                      className="flex-1 px-4 py-1.5 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs font-medium rounded transition-colors">
                      {swSubmitting ? 'Sending...' : swSplitTicket && !swDropoff.trim() ? 'Set Split B location' : swSplitTicket && swExtraSplitLegs.some(leg => !leg.disposal.trim()) ? 'Set every split location' : 'Dispatch'}
                    </button>
                  </div>
                </div>
              )}

              {/* ── Projects Tab ── */}
              {builderTab === 'projects' && (
                <div className="dispatch-project-editor flex flex-col">
                  {editingProject && <p role="status" className="mb-2 text-xs text-amber-200">Editing the existing job. Crew, starting location and service type are managed in their existing workflows. Saving these fields creates one revision and notifies assigned drivers.</p>}
                  {!editingProject && <section className="dispatch-project-request mb-3 rounded border border-cyan-700/60 bg-cyan-950/20 p-3" aria-label="Paste job request">
                    <label htmlFor="paste-job-request" className="block text-sm font-semibold text-cyan-100">Paste job request</label>
                    <p className="mt-1 text-xs text-gray-300">Paste a company message here. Suggestions stay on this device until you review and manually create the job.</p>
                    <textarea id="paste-job-request" value={pastedJobRequest} onChange={event => setPastedJobRequest(event.target.value)}
                      rows={4} maxLength={4000} placeholder={'Job: Hydro Clear\nOperator: Example Energy\nPickup: Gunslinger\nNeed 500 BBL, 3 loads, 2 drivers\nDeadline: 2026-12-15'}
                      className="mt-2 w-full rounded border border-gray-600 bg-gray-900 p-2 text-sm text-white" />
                    {pastedJobRequest.trim() && <div className="mt-2 text-xs text-gray-200" aria-live="polite">
                      <p>Suggested: {[requestSuggestions.name && `Job ${requestSuggestions.name}`, requestSuggestions.operator && `Operator ${requestSuggestions.operator}`,
                        requestSuggestions.pickup && `Pickup ${requestSuggestions.pickup}`, requestSuggestions.requiredBarrels && `${requestSuggestions.requiredBarrels} required BBL`,
                        requestSuggestions.plannedLoads && `${requestSuggestions.plannedLoads} estimated loads`, requestSuggestions.requestedDrivers && `${requestSuggestions.requestedDrivers} requested drivers`,
                        requestSuggestions.endDate && `Deadline ${requestSuggestions.endDate}`].filter(Boolean).join(' · ') || 'No safe fields identified yet.'}</p>
                      {requestSuggestions.disposal && <p>Suggested SWD: {requestSuggestions.disposal}. Choose the drop-off for each driver below; it is not assigned automatically.</p>}
                      {[...requestSuggestions.review, ...requestSuggestions.unrecognized].length > 0 && <div className="mt-1 text-amber-200"><strong>Review manually:</strong><ul>{[...requestSuggestions.review, ...requestSuggestions.unrecognized].map((line, index) => <li key={index}>{line}</li>)}</ul></div>}
                      <div className="mt-2 flex gap-2"><button type="button" onClick={applyJobRequestSuggestions} className="rounded bg-cyan-700 px-3 py-1 text-white">Apply to empty fields</button><button type="button" onClick={() => setPastedJobRequest('')} className="rounded border border-gray-500 px-3 py-1">Clear pasted text</button></div>
                    </div>}
                  </section>}
                  <div className="dispatch-project-layout flex flex-col gap-4">
                  <section className="dispatch-project-section space-y-2" aria-label="Job essentials">
                    <div className="dispatch-project-section-head"><span>01 / Job</span><h3>Job essentials</h3><p>Set the customer, work type, pickup and target.</p></div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex-1">
                        <label className="block text-xs text-gray-400 mb-1">Project Name</label>
                        <input type="text" value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)}
                          placeholder="e.g. Hess Flowback - Antelope Creek"
                          className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-emerald-500" />
                      </div>
                      <div className="flex-1 relative">
                        <label className="block text-xs text-gray-400 mb-1">Operator</label>
                        <BuilderAutocomplete
                          value={newProjectOperator}
                          onValueChange={(v) => { setNewProjectOperator(v); setOperatorSuggestions(searchOperators(v, allOperators)); }}
                          items={operatorSuggestions}
                          onSelect={(op) => { setNewProjectOperator(op.name); setOperatorSuggestions([]); }}
                          getItemKey={(op) => op.name}
                          renderItem={(op) => op.name}
                          placeholder="e.g. Hess, Slawson"
                          ariaLabel="Operator / customer"
                          inputClassName="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-emerald-500"
                          listClassName="absolute z-10 w-full bg-gray-900 border border-gray-700 rounded mt-0.5 max-h-32 overflow-y-auto"
                          optionClassName="wb-option-row px-3 py-1.5 text-white text-xs border-b border-gray-800 last:border-0"
                        />
                      </div>
                    </div>
                    {!editingProject && <div>
                      <label className="block text-xs text-gray-400 mb-1">Starting well / location (optional)</label>
                      <BuilderAutocomplete
                        value={projectWellSearch}
                        onValueChange={setProjectWellSearch}
                        items={locationResults(projectWellSearch).filter(w => !newProjectWells.includes(w.well_name))}
                        onSelect={(w) => { setNewProjectWells(prev => [...prev, w.well_name]); setProjectWellSearch(''); }}
                        getItemKey={(w) => w.well_name}
                        renderItem={(w) => <CatalogSearchResult row={w} />}
                        placeholder={newProjectWells.length > 0 ? 'Add another well or location...' : 'Search for a well or location...'}
                        ariaLabel="Search wells or locations to add to the project"
                        minChars={2}
                        inputClassName="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-emerald-500"
                        listClassName="bg-gray-900 border border-gray-700 rounded max-h-24 overflow-y-auto mt-1"
                        optionClassName="wb-option-row px-3 py-1.5 text-white text-xs border-b border-gray-800 last:border-0"
                      />
                      {newProjectWells.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {newProjectWells.map(w => (
                            <span key={w} className="px-2 py-0.5 bg-emerald-600/30 text-emerald-300 text-[10px] rounded flex items-center gap-1">
                              {w}
                              <button onClick={() => setNewProjectWells(prev => prev.filter(n => n !== w))} className="text-emerald-400 hover:text-white">×</button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex-1">
                        <label className="block text-xs text-gray-400 mb-1">Service Type</label>
                        <select
                          value={newProjectServiceType}
                          disabled={!!editingProject}
                          onChange={(e) => {
                            setNewProjectServiceType(e.target.value);
                            setNewProjectJobType(e.target.value === 'Production Water' ? 'pw' : 'service');
                          }}
                          className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-emerald-500"
                        >
                          <option value="">Select type...</option>
                          {dynamicServiceTypes.map(t => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                          <option value="Production Water">Production Water</option>
                        </select>
                      </div>
                      <div className="flex-1">
                        <label className="block text-xs text-gray-400 mb-1">End Date (optional)</label>
                        <input type="date" value={newProjectEndDate} onChange={(e) => setNewProjectEndDate(e.target.value)}
                          min={editingProject ? undefined : new Date().toISOString().slice(0, 10)}
                          className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-emerald-500" />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                      <label className="text-xs text-gray-300">Required barrels
                        <input type="number" min="1" max="1000000" step="1" inputMode="numeric" value={newProjectBarrels}
                          onChange={event => setNewProjectBarrels(event.target.value)}
                          className="mt-1 w-full rounded border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-white" />
                      </label>
                      <label className="text-xs text-gray-300">Estimated loads (optional)
                        <input type="number" min="1" max="10000" step="1" inputMode="numeric" value={newProjectPlannedLoads}
                          onChange={event => setNewProjectPlannedLoads(event.target.value)}
                          className="mt-1 w-full rounded border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-white" />
                      </label>
                      <label className="text-xs text-gray-300">Requested drivers (optional, not a limit)
                        <input type="number" min="1" max="100" step="1" inputMode="numeric" value={newProjectRequestedDrivers}
                          onChange={event => setNewProjectRequestedDrivers(event.target.value)}
                          className="mt-1 w-full rounded border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm text-white" />
                      </label>
                    </div>
                    <p className="mt-2 text-xs text-gray-400">Barrels are the job target. Estimated loads help planning and do not complete the project; recorded hauled barrels and tickets determine progress.</p>
                  </section>
                  <div className="dispatch-project-lower grid grid-cols-1 md:grid-cols-2 gap-4">
                  {!editingProject &&
                  <section className="dispatch-project-section flex flex-col min-h-0" aria-label="Crew and drop-offs">
                    <div className="dispatch-project-section-head"><span>02 / Crew</span><h3>Crew and drop-offs</h3><p>Assign drivers and their destinations.</p></div>
                    <div>
                      <DispatchDriverPicker title="Project drivers" drivers={drivers} selection="multiple"
                        selectedKeys={newProjectDriverHashes}
                        onSelect={key => setNewProjectDriverHashes(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; })}
                        shiftDate={builderShiftDate} onShiftDateChange={setBuilderShiftDate}
                        onShiftChange={updateDriverShiftPlan} shiftDot={driverShiftDot}
                        readOnlyShifts={user?.role === 'demo_viewer'} />
                    </div>
                    {/* Drop-off assignments for selected drivers */}
                    {newProjectDriverHashes.size > 0 && (
                      <div className="mt-3 pt-3 border-t border-gray-700/50">
                        <div className="text-gray-400 text-[10px] font-bold uppercase tracking-wider mb-1.5">Drop-off Assignments</div>
                        <div className="space-y-1">
                          {Array.from(newProjectDriverHashes).map(hash => {
                            const driver = drivers.find(d => d.key === hash);
                            if (!driver) return null;
                            return (
                              <DriverDisposalRow
                                key={hash}
                                hash={hash}
                                name={driver.legalName || driver.displayName}
                                disposal={newProjectDriverDisposals[hash]}
                                borderColor="border-gray-700"
                                allDisposals={locationCatalog}
                                onRemove={() => {
                                  setNewProjectDriverHashes(prev => { const next = new Set(prev); next.delete(hash); return next; });
                                  setNewProjectDriverDisposals(prev => { const next = { ...prev }; delete next[hash]; return next; });
                                }}
                                onSetDisposal={(disp) => {
                                  setNewProjectDriverDisposals(prev => {
                                    const next = { ...prev };
                                    if (disp) next[hash] = disp;
                                    else delete next[hash];
                                    return next;
                                  });
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </section>}
                  <section className="dispatch-project-section flex flex-col min-h-[320px]" aria-label="Job instructions">
                    <div className="dispatch-project-section-head"><span>03 / Instructions</span><h3>Job instructions</h3><p>Include the details drivers need in the field.</p></div>
                    <label className="block text-xs text-gray-400 mb-1">Job Description & Instructions</label>
                    <textarea value={newProjectNotes} onChange={(e) => setNewProjectNotes(e.target.value)}
                      placeholder={"Be on location loaded at 7:00am\n\nEmpty truck to Pad 379. Suck up rain water by the Recycle pump. Haul to SWD.\n\nYou will meet the roustabout crew around 1:30-2:00pm to clear the Recycle line at Pad 379.\n\nOnce finished follow the crew to Atlas Pad."}
                      className="w-full flex-1 min-h-[300px] px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-emerald-500 resize-y" />
                  </section>
                  </div>
                  </div>
                {/* Bottom Action Row: Clear + Create Project */}
                <div className="dispatch-builder-actions dispatch-project-actions flex gap-2 mt-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={cancelProject}
                    disabled={creatingProject}
                    className="px-3 py-1.5 border border-gray-600 hover:border-gray-500 text-gray-300 text-xs rounded transition-colors"
                    >
                      {editingProject ? 'Cancel edit' : 'Clear'}
                  </button>
                  <button
                    onClick={editingProject ? saveProjectEdit : createProject}
                    disabled={!newProjectName.trim() || creatingProject}
                    className="flex-1 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs font-medium rounded transition-colors"
                  >
                    {creatingProject ? 'Saving...' : editingProject ? 'Save job changes' : 'Create Project'}
                  </button>
                </div>
                </div>
              )}{/* end Projects tab */}
            </div>{/* end Tabbed Builder panel */}

            {/* ═══════ Well Queue workspace tab (detachable on desktop) ═══════ */}
            <div className={`dispatch-queue bg-gray-800 rounded-lg border border-gray-700 flex flex-col${workspaceTab !== 'queue' ? ' is-inactive' : ''}${wellQueueExpanded ? ' is-expanded' : ''}${searchActive ? ' has-search' : ''}${queueDetached ? ' is-detached' : ''}`}>
            <DetachablePane
              detached={queueDetached}
              onDock={() => dockQueue(false)}
              title="Well Queue"
              mountClassName="detached-pane detached-pane-queue"
            >
              {/* Panel header with filters */}
              <div className="flex items-center gap-2 px-4 py-2.5 border-b border-gray-700 flex-shrink-0 flex-wrap">
                <h3 className="text-base font-semibold text-white flex-shrink-0">Wells to pull</h3>
                {/* Primary actionable views (route is a secondary filter below) */}
                <div className="flex rounded-md overflow-hidden border border-gray-600 flex-shrink-0">
                  {([
                    ['needs-pull', 'Needs Pull'],
                    ['next-24h', 'Next 24h'],
                    ['all', 'All Wells'],
                    ['needs-data', 'Needs Data'],
                  ] as [QueueView, string][]).map(([v, label]) => (
                    <button
                      key={v}
                      onClick={() => { setQueueView(v); setWellQueueExpanded(true); }}
                      className={`px-2.5 py-1 text-xs font-medium transition-colors ${
                        queueView === v ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400 hover:bg-gray-700'
                      }`}
                    >
                      {label}{queueReady && viewCounts[v] > 0 ? ` (${viewCounts[v]})` : ''}
                    </button>
                  ))}
                </div>
                {queueView === 'needs-pull' && queueReady && (
                  <span className="text-xs text-gray-300 whitespace-nowrap">
                    {needsPullSplit.unassigned} Unassigned · {needsPullSplit.assigned} Assigned
                  </span>
                )}
                <input
                  type="text"
                  placeholder="Search wells..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="dispatch-queue-search px-2.5 py-1 bg-gray-900 border border-gray-700 rounded text-white text-xs placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <select
                  value={routeFilter}
                  onChange={(e) => { setRouteFilter(e.target.value); setWellQueueExpanded(true); }}
                  className="dispatch-queue-route px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white text-xs focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Routes</option>
                  {routes.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
                <span className="flex-1" />
                <button
                  type="button"
                  onClick={() => { if (!queueDetached) setWorkspaceTab('build'); dockQueue(!queueDetached); }}
                  title={queueDetached ? 'Return the Well Queue to the dashboard' : 'Open the Well Queue in its own window'}
                  // Pop-Out is a tall desktop convenience; once detached, the
                  // pop-out window is narrow (~560px) so Reattach must ALWAYS be visible
                  // there — otherwise there is no way to dock back from inside the window.
                  className={`${queueDetached ? 'inline-flex' : 'dispatch-popout-control'} items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-gray-300 bg-gray-900 border border-gray-700 hover:bg-gray-700 flex-shrink-0`}
                >{queueDetached ? '⧉ Reattach' : '⧉ Pop Out'}</button>
                <button
                  type="button"
                  className="dispatch-queue-toggle"
                  aria-expanded={wellQueueExpanded}
                  aria-controls="dispatch-queue-body"
                  onClick={() => setWellQueueExpanded((open) => !open)}
                >
                  {wellQueueExpanded ? 'Hide list' : 'Show list'}
                </button>
                <span className="text-gray-500 text-xs flex-shrink-0">
                  {statusUnavailable
                    ? 'status unavailable'
                    : search.trim()
                      ? `${queueRows.length} matching of ${routeWells.length} route wells`
                      : `${queueRows.length} wells`}
                </span>
              </div>

              {/* Selection indicator — shows in Well Queue header area */}
              {selectedWells.size > 0 && (
                <div className="bg-blue-900/30 border-b border-blue-600/30 px-4 py-2 flex-shrink-0 flex items-center gap-3">
                  <span className="text-white text-xs font-medium">
                    {selectedWells.size} well{selectedWells.size !== 1 ? 's' : ''} selected
                    {totalSelectedLoads !== selectedWells.size && <span className="text-blue-300 ml-1">({totalSelectedLoads} loads)</span>}
                  </span>
                  <span className="flex-1" />
                  <button type="button" onClick={() => { handleBuilderTabChange('pw'); setWorkspaceTab('build'); }}
                    className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium">
                    Build PW Job
                  </button>
                  <button onClick={() => { cancelScopedCreation('multi-assign-modal'); setSelectedWells(new Map()); setAssignTarget(null); }} className="text-gray-400 hover:text-white text-xs">Clear</button>
                </div>
              )}

              <div id="dispatch-queue-body" data-dashboard-scroll="dispatch-queue" className="dispatch-queue-body">
              {/* Scrollable well table */}
              <div className="overflow-x-auto">
                {dataLoading ? (
                  <div className="text-gray-400 py-8 text-center">Loading well data...</div>
                ) : statusUnavailable ? (
                  <div className="py-8 text-center" role="alert">
                    <div className="text-amber-400 font-medium">Live well status unavailable</div>
                    <div className="text-gray-500 text-xs mt-1">{readErrors.wells || 'The authoritative status read failed — pull eligibility cannot be determined. Retrying…'}</div>
                  </div>
                ) : queueRows.length === 0 ? (
                  <div className="text-gray-400 py-8 text-center">{showingSearchHits ? 'No wells match search' : 'No wells match filters'}</div>
                ) : (
                  <table className="dispatch-well-cards w-full">
                    <thead className="bg-gray-700 sticky top-0 z-10">
                      <tr>
                        <th className="px-2 py-2 text-left text-[11px] font-medium text-gray-300 w-24 min-w-[88px]">Priority</th>
                        <th className="px-2 py-2 text-left text-[11px] font-medium text-gray-300 min-w-[130px]">Coverage</th>
                        <th className="px-2 py-2 text-left text-[11px] font-medium text-gray-300">Well</th>
                        <th className="px-2 py-2 text-left text-[11px] font-medium text-gray-300">Current Level (Est.)</th>
                        <th className="px-2 py-2 text-left text-[11px] font-medium text-gray-300">Flow</th>
                        <th className="px-2 py-2 text-left text-[11px] font-medium text-gray-300">TTP</th>
                        <th className="dispatch-queue-col-pulls px-2 py-2 text-left text-[11px] font-medium text-gray-300">Pulls/Day</th>
                        <th className="px-2 py-2 text-right text-[11px] font-medium text-gray-300 w-36">
                          <div className="flex items-center justify-end gap-1.5">
                            <span>Action</span>
                            {user?.role !== 'demo_viewer' && (() => { const sel = queueRows.filter(q => !q.assignment && q.priority.state !== 'down'); return (
                            <input type="checkbox" aria-label="Select all eligible wells" checked={sel.length > 0 && sel.every(q => selectedWells.has(q.well.wellName))} onChange={toggleSelectAll} className="w-4 h-4 rounded border-gray-600 bg-gray-800 text-blue-600 focus:ring-blue-500 focus:ring-offset-0 cursor-pointer" />
                            ); })()}
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-700/50">
                      {queueRows.map(({ well, priority, assignment }) => {
                        const isSelected = selectedWells.has(well.wellName);
                        const loadCount = selectedWells.get(well.wellName) || 1;
                        // Assignment state: rendered in dedicated Coverage column, never demoting physical urgency.
                        // Assigned rows show 'ASSIGNED — driver', visible View affordance, and Reassign (never Assign).
                        const isAssigned = !!assignment;
                        // Assignment eligibility (documented policy — does NOT blindly
                        // track "actionable"): a DOWN well is DELIBERATELY dispatchable
                        // via the Assign button with a required DOWN confirmation (status
                        // is never changed or faked), but is kept out of bulk select-all /
                        // checkbox so it is never swept into a batch unwarned; a predicted
                        // well (PULL NOW / APPROACHING) assigns normally; a NEEDS DATA /
                        // NO GAIN well has no pull prediction, so Assign is a visible manual
                        // OVERRIDE (dispatcher may send a driver to physically verify) —
                        // never presented as an agreeing prediction.
                        const isDownWell = priority.state === 'down';
                        const assignOverride = priority.state === 'verify' || priority.state === 'no-gain';
                        const assignWarn = assignOverride || isDownWell;
                        const bulkSelectBlocked = isDownWell;
                        const wbmHref = wellDetailHref(well);
                        return (
                          <tr
                            key={well.responseId || well.wellName}
                            data-selected={isSelected || assignTarget?.wellName===well.wellName || undefined}
                            onClick={wbmHref ? () => router.push(wbmHref) : undefined}
                            className={`transition-colors ${wbmHref ? 'cursor-pointer' : ''} ${isAssigned ? 'bg-gray-800/40 hover:bg-gray-750' : `hover:bg-gray-750 ${priority.state === 'pull-now' ? 'bg-red-900/10' : ''}`} ${isSelected ? 'bg-blue-900/20' : ''}`}
                          >
                            <td className="px-2 py-1.5">
                              <span className={`inline-block whitespace-nowrap px-1.5 py-0.5 text-[10px] font-bold rounded ${priority.color} ${priority.textColor}`}>{priority.label}</span>
                            </td>
                            <td className="px-2 py-1.5">
                              {isAssigned ? (
                                <span className="inline-flex items-center gap-1 whitespace-nowrap px-1.5 py-0.5 text-[10px] font-medium rounded bg-blue-900/40 text-blue-200 border border-blue-700/50">
                                  <span>ASSIGNED —</span>
                                  <span className="font-semibold text-white">{assignment!.driver}</span>
                                </span>
                              ) : (
                                <span className="inline-block whitespace-nowrap px-1.5 py-0.5 text-[10px] font-medium rounded bg-gray-700/50 text-gray-400 border border-gray-600/40">
                                  UNASSIGNED
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1.5">
                              {wbmHref ? (
                                <div className="text-blue-300 hover:text-blue-200 font-medium text-xs underline decoration-dotted underline-offset-2" title="Open the exact well in WB-M">{well.wellName}</div>
                              ) : (
                                <div className="text-white font-medium text-xs" title="Open in WB-M unavailable — no canonical company/well identity">{well.wellName}</div>
                              )}
                              <div className="text-blue-200 text-[10px] font-medium">
                                Operator: {operatorForBuilderWell(well.wellName, allOperatorWells, well.ndicName) || 'Not linked in well directory'}
                              </div>
                              <div className="text-gray-500 text-[10px]">{well.route || 'Unrouted'}</div>
                              {Number.isFinite(Date.parse(well.lastPullDateTimeUTC||well.timestamp||''))&&asOfMs-Date.parse(well.lastPullDateTimeUTC||well.timestamp||'')>48*3600000&&<div className="text-amber-300 text-xs mt-1" title="The estimate still uses the existing flow model; this is a reading-age notice, not a change to pull priority.">Older reading · verify current level</div>}
                            </td>
                            <td className="px-2 py-1.5 font-mono text-[10px]">
                              {(() => {
                                const c = classifyWell(well, asOfMs);
                                const hasEst = c.estFeet !== null;
                                return (
                                  <>
                                    {/* WB‑M vc58 estimated CURRENT level (the shared estimate) */}
                                    <span className={hasEst ? 'text-white font-bold' : 'text-gray-500'}>{c.estDisplay}</span>
                                    {!c.hasFlow && c.state !== 'down' && hasEst && (
                                      <span className="text-gray-500"> · frozen</span>
                                    )}
                                    {c.lastLevelAgeHours !== null && (
                                      <span className="text-gray-500"> · {formatAge(c.lastLevelAgeHours)}</span>
                                    )}
                                    {/* Pull-ready target + WB‑M loads available at the estimate */}
                                    {c.readyFeet !== null && (
                                      <span className="block text-gray-500">ready {inchesToLevel(c.readyFeet * 12)}{c.state === 'pull-now' && c.availableLoads > 0 ? ` · ${c.availableLoads} load${c.availableLoads !== 1 ? 's' : ''}` : c.remainingInches !== null && c.remainingInches > 0 ? ` · ${inchesToLevel(c.remainingInches)} to go` : ''}</span>
                                    )}
                                    {(c.state === 'verify' || c.state === 'no-gain') && (
                                      <span className={`block font-bold ${c.state === 'no-gain' ? 'text-gray-400' : 'text-amber-400'}`}>{c.label}</span>
                                    )}
                                  </>
                                );
                              })()}
                            </td>
                            <td className="px-2 py-1.5 text-white font-mono text-[10px]">{well.routeType === 'freshwater' ? <FreshWaterRate well={well}/> : well.flowRate || '--'}</td>
                            <td className="px-2 py-1.5 text-white font-mono text-[10px]">{formatTTP(well, asOfMs)}</td>
                            <td className="dispatch-queue-col-pulls px-2 py-1.5"><PullsPredictionCell well={well} /></td>
                            <td className="px-2 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-2">
                              {isAssigned ? (
                                <div className="flex items-center justify-end gap-1.5">
                                  {wbmHref ? (
                                    <button
                                      type="button"
                                      onClick={() => router.push(wbmHref)}
                                      aria-label={`View ${well.wellName} in WB-M`}
                                      title={`View ${well.wellName} in WB-M`}
                                      className="px-2 py-1 text-[10px] font-medium rounded whitespace-nowrap bg-gray-700 hover:bg-gray-600 text-gray-200"
                                    >
                                      View
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled
                                      aria-disabled="true"
                                      aria-label={`View ${well.wellName} (detail unavailable)`}
                                      title="Well detail unavailable (missing canonical company or NDIC API number)"
                                      className="px-2 py-1 text-[10px] font-medium rounded whitespace-nowrap bg-gray-800/60 text-gray-500 cursor-not-allowed border border-gray-700/50"
                                    >
                                      View
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openReassignInPlace(assignment!.job)}
                                    aria-label={`Reassign ${well.wellName} to another driver`}
                                    title={`Reassign ${well.wellName} to another driver`}
                                    className="px-2 py-1 text-[10px] font-medium rounded whitespace-nowrap bg-purple-700 hover:bg-purple-600 text-white">💃 Reassign</button>
                                </div>
                              ) : (
                              <div className="flex items-center justify-end gap-2">
                                {/* View is UNCONDITIONAL — beside Assign on unassigned rows, exactly as it is
                                    beside Reassign on assigned rows. Previously it lived only in the assigned
                                    branch, so unassigned (e.g. Stock Yards) rows rendered no View affordance. */}
                                {wbmHref ? (
                                  <button
                                    type="button"
                                    onClick={() => router.push(wbmHref)}
                                    aria-label={`View ${well.wellName} in WB-M`}
                                    title={`View ${well.wellName} in WB-M`}
                                    className="px-2 py-1 text-[10px] font-medium rounded whitespace-nowrap bg-gray-700 hover:bg-gray-600 text-gray-200"
                                  >
                                    View
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled
                                    aria-disabled="true"
                                    aria-label={`View ${well.wellName} (detail unavailable)`}
                                    title="Well detail unavailable (missing canonical company or NDIC API number)"
                                    className="px-2 py-1 text-[10px] font-medium rounded whitespace-nowrap bg-gray-800/60 text-gray-500 cursor-not-allowed border border-gray-700/50"
                                  >
                                    View
                                  </button>
                                )}
                                {isSelected ? (
                                  <div className="flex items-center gap-1">
                                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={loadCount}
                                      onFocus={(e) => e.target.select()}
                                      onChange={(e) => {
                                        const val = parseInt(e.target.value) || 0;
                                        if (val >= 1 && val <= 20) setWellLoadCount(well.wellName, val);
                                        else if (e.target.value === '') setWellLoadCount(well.wellName, 1);
                                      }}
                                      className="w-10 px-1 py-0.5 bg-gray-900 border border-blue-600 rounded text-white text-[10px] text-center focus:outline-none" />
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => {
                                      if (isDownWell) {
                                        // DOWN is a deliberate override — dispatching does NOT
                                        // change or clear the well's DOWN status.
                                        const ok = window.confirm(
                                          `${well.wellName} is marked DOWN.\n\n` +
                                          `Dispatching a Production Water or Service Work job will NOT change or clear its DOWN status. Send a driver anyway?`
                                        );
                                        if (!ok) return;
                                      } else if (assignOverride) {
                                        // Manual override: this well has no pull prediction. Explain the
                                        // exact verification reason and require confirmation before assigning.
                                        const reason = verifyReasonText(priority.reason);
                                        const ok = window.confirm(
                                          `${well.wellName} is not confirmed ready to pull — ${reason}.\n\n` +
                                          `The queue can't verify this well needs a pull right now. Assign a driver anyway?`
                                        );
                                        if (!ok) return;
                                      }
                                      openAssignModal(well);
                                    }}
                                    disabled={selectedWells.size > 0}
                                    title={isDownWell
                                      ? 'Well is DOWN — dispatch is a deliberate override (status is never changed; confirmation required)'
                                      : assignOverride ? `${priority.label}: ${verifyReasonText(priority.reason)} — manual override (confirmation required)` : undefined}
                                    className={`px-2 py-1 text-white text-[10px] font-medium rounded transition-colors whitespace-nowrap ${
                                      selectedWells.size > 0 ? 'bg-gray-600 cursor-not-allowed opacity-50'
                                        : assignWarn ? 'bg-amber-700 hover:bg-amber-600 ring-1 ring-amber-400/60'
                                        : 'bg-blue-600 hover:bg-blue-500'}`}>{assignWarn ? 'Assign anyway' : 'Assign'}</button>
                                )}
                              </div>
                              )}
                              {user?.role !== 'demo_viewer' && <input type="checkbox" checked={isSelected}
                                disabled={isAssigned || !!assignTarget || bulkSelectBlocked}
                                aria-label={`Select ${well.wellName} for bulk dispatch`}
                                title={isAssigned ? 'Already assigned' : bulkSelectBlocked ? 'DOWN wells require individual confirmation' : assignTarget ? 'Finish the current assignment first' : 'Select for bulk dispatch'}
                                onChange={() => toggleWellSelection(well.wellName)}
                                className={`w-4 h-4 flex-shrink-0 rounded border-gray-600 bg-gray-800 text-blue-600 focus:ring-blue-500 focus:ring-offset-0 ${isAssigned || assignTarget || bulkSelectBlocked ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer'}`} />}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              </div>
            </DetachablePane>
            </div>

          {/* ═══════ Jobs workspace tab (detachable on desktop) ═══════ */}
          <div className={`dispatch-pane dispatch-pane-jobs${workspaceTab !== 'jobs' ? ' is-inactive' : ''}${jobsDetached ? ' is-detached' : ''}`}>
            <div className="dispatch-jobs bg-gray-800 rounded-lg border border-gray-700 flex flex-col">
            <DetachablePane
              detached={jobsDetached}
              onDock={() => dockJobs(false)}
              title="Active Jobs"
              mountClassName="detached-pane detached-pane-jobs"
              width={1100}
              height={800}
            >
              {/* Panel header with tabs. flex-wrap so at narrow widths the controls
                  (including Reattach) wrap cleanly onto a second line instead of the
                  Reattach button being pushed off / hidden. */}
              <div className="flex flex-wrap items-center justify-between gap-y-1 px-4 py-2.5 border-b border-gray-700 flex-shrink-0">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    onClick={() => { setRightPanelTab('jobs'); setSelectedProject(null); }}
                    className={`px-3 py-1 rounded text-sm font-medium transition-colors ${
                      rightPanelTab === 'jobs'
                        ? 'bg-blue-600 text-white'
                        : 'text-gray-400 hover:text-white hover:bg-gray-700'
                    }`}
                  >
                    Active Jobs
                    {(() => {
                      const activeCount = dispatches.filter(isActiveDispatchCard).reduce((sum, d) => sum + remainingDispatchLoads(d), 0);
                      return activeCount > 0 ? (
                        <span className={`ml-1 px-1.5 py-0.5 text-[10px] rounded font-bold ${
                          rightPanelTab === 'jobs' ? 'bg-blue-500/40 text-blue-100' : 'bg-blue-600/20 text-blue-400'
                        }`}>{activeCount}</span>
                      ) : null;
                    })()}
                  </button>
                  <button onClick={() => setRightPanelTab('cancelled')}
                    className={`px-3 py-1 rounded text-sm font-medium ${rightPanelTab === 'cancelled' ? 'bg-red-900 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-700'}`}>
                    Needs Review
                    <span className="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-red-900/40 text-red-200">{dispatches.filter(isCancelledDispatchCard).length}</span>
                  </button>
                  <button
                    onClick={() => setRightPanelTab('completed')}
                    className={`px-3 py-1 rounded text-sm font-medium transition-colors flex items-center gap-1.5 ${
                      rightPanelTab === 'completed'
                        ? 'bg-green-600 text-white'
                        : 'text-gray-400 hover:text-white hover:bg-gray-700'
                    }`}
                  >
                    Completed
                    {dispatches.filter(d => d.status === 'completed').length > 0 && (
                      <span className={`px-1.5 py-0.5 text-[10px] rounded font-bold ${
                        rightPanelTab === 'completed' ? 'bg-green-500/40 text-green-100' : 'bg-green-600/20 text-green-400'
                      }`}>{dispatches.filter(d => d.status === 'completed').length}</span>
                    )}
                  </button>
                  <button
                    onClick={() => setRightPanelTab('projects')}
                    className={`px-3 py-1 rounded text-sm font-medium transition-colors flex items-center gap-1.5 ${
                      rightPanelTab === 'projects'
                        ? 'bg-emerald-600 text-white'
                        : 'text-gray-400 hover:text-white hover:bg-gray-700'
                    }`}
                  >
                    Projects
                    {projects.length > 0 && (
                      <span className={`px-1.5 py-0.5 text-[10px] rounded font-bold ${
                        rightPanelTab === 'projects' ? 'bg-emerald-500/40 text-emerald-100' : 'bg-emerald-600/20 text-emerald-400'
                      }`}>{projects.length}</span>
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <a href="/job-history" className="px-2.5 py-1 text-xs text-cyan-300 hover:text-white hover:underline">Job History</a>
                  <button
                    type="button"
                    onClick={() => { if (!jobsDetached) setWorkspaceTab('build'); dockJobs(!jobsDetached); }}
                    title={jobsDetached ? 'Return Active Jobs to the dashboard' : 'Open Active Jobs in its own window'}
                    // Same rule as the Well Queue: Pop-Out is tall-desktop only, but Reattach
                    // control MUST be visible in the narrow detached window so Active Jobs
                    // can always be docked back. (Fixes the missing-Reattach pop-out bug.)
                    className={`${jobsDetached ? 'inline-flex' : 'dispatch-popout-control'} items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-gray-300 bg-gray-900 border border-gray-700 hover:bg-gray-700 flex-shrink-0`}
                  >{jobsDetached ? '⧉ Reattach' : '⧉ Pop Out'}</button>
                  {rightPanelTab === 'projects' && selectedProject && (
                    <button
                      onClick={() => setSelectedProject(null)}
                      className="px-2.5 py-1 bg-gray-700 hover:bg-gray-600 text-white text-xs font-medium rounded transition-colors"
                    >
                      ← All Projects
                    </button>
                  )}
                </div>
              </div>
              {/* Project quick-switch pills */}
              {rightPanelTab === 'projects' && projects.length > 0 && (
                <div className="flex items-center gap-1.5 px-3 py-2 border-b border-gray-700/50 overflow-x-auto flex-shrink-0" style={{ scrollbarWidth: 'none' }}>
                  {projects.map(p => {
                    const isSelected = selectedProject?.id === p.id;
                    const colors = p.status === 'active'
                      ? isSelected ? 'bg-emerald-600 text-white' : 'border border-emerald-600/40 text-emerald-400 hover:bg-emerald-600/20'
                      : p.status === 'paused'
                      ? isSelected ? 'bg-amber-600 text-white' : 'border border-amber-600/40 text-amber-400 hover:bg-amber-600/20'
                      : isSelected ? 'bg-gray-600 text-white' : 'border border-gray-600 text-gray-400 hover:bg-gray-700';
                    return (
                      <button
                        key={p.id}
                        onClick={() => setSelectedProject(isSelected ? null : p)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-colors flex-shrink-0 ${colors}`}
                        title={`${p.name} (${p.status})`}
                      >
                        {p.name.length > 24 ? p.name.slice(0, 22) + '…' : p.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {/* Scrollable content (owns internal scroll in the CP2 desktop grid) */}
              <div data-dashboard-scroll="dispatch-jobs" className="dispatch-jobs-body p-3">
                {rightPanelTab==='jobs'&&<DispatchBoardDrivers
                  rows={drivers.map(driver=>{
                    const jobs=rosterWork.get(driver.key) || [];
                    const availability=availabilityFor(driver,jobs);
                    const active=jobs.filter(job=>job.status==='accepted'||job.status==='in_progress'||job.status==='paused');
                    const current=active[0];
                    const eligible = !availability.serviceHold && !availability.incomplete && !preDispatchBlocked(driver,builderShiftDate,driverShiftDot(driver).title);
                    return {...availability,key:driver.key,eligible,recurring:recurringFor(driver),name:driver.legalName||driver.displayName,shift:driverShiftDot(driver).title,
                      currentWork:current?`${current.wellName}${current.disposal?' → '+current.disposal:''}`:'',
                      stage:current?`${(current.driverStage||current.status).replace(/_/g,' ')}${active.length>1?' · '+active.length+' active jobs':''}`:'',
                      queued:availability.queueCount,active:active.length,
                      canSelect:canCreateDispatch&&eligible&&(builderTab==='pw'||builderTab==='sw')};
                  })}
                  selected={builderTab==='sw'?swDriverHashes:new Set(assignDriverHash?[assignDriverHash]:[])}
                  loading={driversLoading||!dispatchesLoaded}
                  onSelect={key=>{if(!canCreateDispatch)return;if(builderTab==='sw')setSwDriverHashes(prev=>{const next=new Set(prev);if(next.has(key))next.delete(key);else next.add(key);return next;});else setAssignDriverHash(key);setWorkspaceTab('build');}}
                />}
                {rightPanelTab==='jobs'&&<h3 className="text-sm font-semibold text-gray-300 mt-5 mb-2">Job details &amp; queued work</h3>}
                {rightPanelTab === 'jobs' && (
                  <ActiveDispatchPanel
                    dispatches={dispatches.filter(isActiveDispatchCard)}
                    cancelDispatch={cancelDispatch}
                    drivers={drivers}
                    assignTransfer={assignTransfer}
                    onEditServiceWork={openEditSwModal}
                    onReassignDeclined={openReassignModal}
                    onDismissDeclined={dismissDeclinedDispatch}
                    activeJobsReady={!driversLoading && dispatchesLoaded}
                    wells={wells}
                    operatorWells={allOperatorWells}
                    nowMs={asOfMs}
                  />
                )}
                {rightPanelTab === 'cancelled' && (
                  dispatches.some(isCancelledDispatchCard) ? <ActiveDispatchPanel
                    key="needs-review"
                    dispatches={dispatches.filter(isCancelledDispatchCard)}
                    cancelDispatch={cancelDispatch} drivers={drivers} assignTransfer={assignTransfer}
                    onEditServiceWork={openEditSwModal} onReassignDeclined={openReassignModal}
                    onDismissDeclined={dismissDeclinedDispatch} activeJobsReady={false}
                    wells={wells} operatorWells={allOperatorWells} nowMs={asOfMs}
                  /> : <div className="text-center text-gray-500 py-8">No jobs awaiting a dispatch decision</div>
                )}
                {rightPanelTab === 'completed' && (
                  <CompletedJobsPanel
                    jobs={dispatches.filter(d => d.status === 'completed')}
                    drivers={drivers}
                    allWells={locationCatalog}
                    allDisposals={locationCatalog}
                    highlightJobId={highlightJobId}
                    onHighlightClear={() => setHighlightJobId(null)}
                    authenticatedCompanyId={user?.companyId || null}
                    updateCompletedJob={staffUpdateDispatch}
                  />
                )}
                {rightPanelTab === 'projects' && !selectedProject && (
                  <ProjectsListPanel
                    projects={projects}
                    dispatches={dispatches}
                    drivers={drivers}
                    onSelect={(p) => setSelectedProject(p)}
                  />
                )}
                {rightPanelTab === 'projects' && selectedProject && (
                  renderProjectPanel(selectedProject)
                )}
              </div>
            </DetachablePane>
            </div>
          </div>
        </div>
        </>}
      </main>

      {/* ═══════════════════════════════════════════════════════════════════════════
          CREATE PROJECT MODAL
          ═══════════════════════════════════════════════════════════════════════════ */}
      {/* Old Create Project modal removed — now inline over PW+SW cards */}

      {/* PW ASSIGN MODAL removed — replaced by inline PW dispatch card above */}

      {/* ═══════════════════════════════════════════════════════════════════════════
          REASSIGN DECLINED JOB MODAL
          ═══════════════════════════════════════════════════════════════════════════ */}
      {/* ADD PULL MODAL — shared component */}
      {showAddPullModal && (
        <AddPullModal
          wells={wells}
          drivers={drivers}
          allDisposals={locationCatalog}
          onClose={() => setShowAddPullModal(false)}
          onMessage={(msg) => { setMessage(msg); setTimeout(() => setMessage(''), 5000); }}
          navigateOnSuccess={false}
        />

      )}

      {reassignJob && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-gray-800 rounded-lg p-6 max-w-md w-full mx-4 border border-gray-700 max-h-[90dvh] overflow-y-auto">
            <h3 className="text-lg font-semibold text-white mb-1">Reassign Job</h3>
            {reassignError && (
              <div role="alert" aria-live="assertive" className="bg-red-950 border border-red-500 rounded-lg p-3 my-3 text-sm text-white">
                <p className="font-semibold mb-1">Reassignment not completed</p>
                <p>{reassignError}</p>
              </div>
            )}
            <p className="text-gray-400 text-sm mb-4 flex items-center gap-2 flex-wrap">
              <JobTypeBadge type={reassignJob.jobType} serviceType={reassignJob.serviceType} />
              <span className="text-white font-medium">{reassignJob.ndicWellName || reassignJob.wellName}</span>
              {reassignJob.status === 'declined' && (
                <>
                  {' '}was declined by{' '}
                  <span className="text-red-400">{dispatchReviewDriverName(reassignJob, drivers || [])}</span>
                </>
              )}
              {reassignJob.status !== 'declined' && (
                <>
                  {' '}currently assigned to{' '}
                  <span className="text-amber-400">{reassignJob.driverFirstName || reassignJob.driverName}</span>
                </>
              )}
            </p>

            {/* Decline reason */}
            {reassignJob.declineReason && (
              <div className="bg-red-950/30 border border-red-600/20 rounded-lg px-3 py-2 mb-4">
                <span className="text-gray-500 text-xs">Reason: </span>
                <span className="text-gray-300 text-sm italic">&ldquo;{reassignJob.declineReason}&rdquo;</span>
              </div>
            )}

            {/* Job summary */}
            <div className="bg-gray-900 rounded-lg p-3 mb-4 grid grid-cols-2 gap-2 text-sm">
              {(() => {
                // The reassign job only carries a copied currentLevel — resolve the LIVE
                // pool well by name and project at the shared clock so this Current Level
                // (Est.) equals the queue's, never the stale copied value. The recorded
                // last-pull bottom is shown separately and labeled.
                const liveWell = wells.find(w => w.wellName === reassignJob.wellName);
                const proj = liveWell ? projectWellLevel(liveWell, asOfMs) : null;
                return (
                  <>
                    <div>
                      <span className="text-gray-500">Current Level (Est.):</span>
                      <span className="text-white ml-2 font-mono">{proj?.available ? proj.estDisplay : '--'}</span>
                    </div>
                    <div>
                      <span className="text-gray-500">Last Pull:</span>
                      <span className="text-white ml-2 font-mono">{liveWell?.lastPullBottomLevel || '--'}</span>
                    </div>
                  </>
                );
              })()}
              <div>
                <span className="text-gray-500">Flow Rate:</span>
                <span className="text-white ml-2 font-mono">{(() => {const live=wells.find(w=>w.wellName===reassignJob.wellName);return live?.routeType === 'freshwater' ? <FreshWaterRate well={live}/> : reassignJob.flowRate || '--';})()}</span>
              </div>
              {reassignJob.disposal && (
                <div className="col-span-2">
                  <span className="text-gray-500">Disposal:</span>
                  <span className="text-cyan-400 ml-2">{reassignJob.disposal}</span>
                </div>
              )}
              {reassignJob.notes && (
                <div className="col-span-2">
                  <span className="text-gray-500">Notes:</span>
                  <span className="text-gray-300 ml-2 italic">{reassignJob.notes}</span>
                </div>
              )}
            </div>

            {/* Load count picker — only for multi-load jobs; not for in-place
                reassign (which keeps the same single dispatch under a new driver). */}
            {reassignMode !== 'in_place' && (() => {
              const remaining = (reassignJob.loadCount || 1) - (reassignJob.loadsCompleted || 0);
              if (remaining <= 1) return null;
              return (
                <div className="mb-4">
                  <label className="block text-sm text-gray-400 mb-1">Loads to Reassign</label>
                  <div className="flex items-center gap-2">
                    <select
                      value={reassignLoads}
                      onChange={(e) => setReassignLoads(parseInt(e.target.value))}
                      className="flex-1 px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm focus:outline-none focus:border-blue-500"
                    >
                      <option value={0}>All {remaining} loads</option>
                      {Array.from({ length: remaining - 1 }, (_, i) => i + 1).map(n => (
                        <option key={n} value={n}>{n} of {remaining} loads</option>
                      ))}
                    </select>
                    {reassignLoads > 0 && (
                      <span className="text-gray-500 text-xs whitespace-nowrap">
                        {remaining - reassignLoads} stays with {reassignJob.driverFirstName || reassignJob.driverName}
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Driver picker */}
            <div className="mb-4">
              <label className="block text-sm text-gray-400 mb-1">Assign to Driver</label>
              <select
                value={reassignDriverHash}
                onChange={(e) => setReassignDriverHash(e.target.value)}
                className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm focus:outline-none focus:border-blue-500"
              >
                <option value="">Select driver...</option>
                {drivers.map(d => (
                  <option key={d.key} value={d.key} title={driverShiftDot(d).title}>{driverShiftDot(d).symbol + ' '}{operationalDriverName(d)}</option>
                ))}
              </select>
            </div>

            {/* Buttons */}
            <div className="flex gap-3">
              <button
                onClick={() => { cancelScopedCreation('reassign-modal'); setReassignJob(null); setReassignDriverHash(''); }}
                className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={submitReassign}
                disabled={!reassignDriverHash || reassigning}
                className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-medium rounded-lg transition-colors"
              >
                {reassigning ? 'Reassigning...' : 'Reassign'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════════
          EDIT DISPATCH MODAL — unified for PW + SW, conditional rendering by jobType
          ═══════════════════════════════════════════════════════════════════════════ */}
      {editSwJob && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-gray-800 rounded-lg p-6 max-w-lg w-full mx-4 border border-gray-700 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-white">
                Edit {editSwJob.jobType === 'service' ? 'Service Work' : 'Dispatch'}
              </h3>
              <button
                onClick={() => { cancelScopedCreation('edit-sw-modal'); setEditSwJob(null); }}
                className="text-gray-400 hover:text-white"
              >&#10005;</button>
            </div>

            {/* Job Info Header */}
            <div className="bg-gray-900 rounded-lg p-3 mb-4">
              <div className="flex items-center gap-2 mb-1">
                <JobTypeBadge type={editSwJob.jobType} serviceType={editSwJob.serviceType} />
                <span className="text-white font-medium text-sm">{editSwJob.ndicWellName || editSwJob.wellName}</span>
                {/* Multi-load badge */}
                {(() => {
                  const remaining = (editSwJob.loadCount || 1) - (editSwJob.loadsCompleted || 0);
                  return remaining > 1 ? (
                    <span className="px-1.5 py-0.5 bg-yellow-600/30 text-yellow-300 text-[10px] rounded font-bold">
                      {editSwJob.loadsCompleted || 0}/{editSwJob.loadCount} loads done · {remaining} remaining
                    </span>
                  ) : null;
                })()}
              </div>
              <div className="text-gray-500 text-xs">
                Assigned {formatDispatchTime(editSwJob.assignedAt)} by {editSwJob.assignedBy}
              </div>
            </div>

            {/* ── PW Layout ─────────────────────────────────────────────── */}
            {editSwJob.jobType !== 'service' && (
              <>
                {/* Pickup Well — editable with autocomplete */}
                <div className="mb-4">
                  <label className="block text-sm text-gray-400 mb-1">Pickup Well</label>
                  <div className="relative">
                    <BuilderAutocomplete
                      value={editSwWellName}
                      onValueChange={setEditSwWellName}
                      items={locationResults(editSwWellName)}
                      onSelect={w => setEditSwWellName(w.well_name)}
                      getItemKey={w => w.well_name}
                      renderItem={w => <CatalogSearchResult row={w} />}
                      ariaLabel="Edit pickup location"
                      minChars={2}
                      inputClassName="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white text-sm"
                      listClassName="absolute z-50 w-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-48 overflow-y-auto shadow-lg"
                      optionClassName="wb-option-row px-3 py-1.5 border-b border-gray-700/50 text-white text-sm"
                    />
                  </div>
                </div>

                {/* Drop-off / SWD — searchable */}
                <div className="mb-4 relative">
                  <label className="block text-sm text-gray-400 mb-1">Drop-off / SWD</label>
                  <input
                    type="text"
                    value={editPwDisposal}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditPwDisposal(val);
                      setEditPwDisposalResults(val.length >= 2 ? locationResults(val) : []);
                      setEditPwShowDisposalDropdown(val.length >= 2);
                    }}
                    onFocus={() => { if (editPwDisposal.length >= 2) setEditPwShowDisposalDropdown(true); }}
                    onBlur={() => setTimeout(() => setEditPwShowDisposalDropdown(false), 200)}
                    placeholder="Search SWDs..."
                    className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                  />
                  {editPwShowDisposalDropdown && editPwDisposalResults.length > 0 && (
                    <div className="absolute z-50 top-full left-0 w-full mt-1 bg-gray-900 border border-gray-600 rounded-lg shadow-lg max-h-40 overflow-y-auto">
                      {editPwDisposalResults.map((d, i) => (
                        <button
                          key={`${d.well_name}-${i}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => { setEditPwDisposal(d.well_name); setEditPwShowDisposalDropdown(false); }}
                          className="wb-option-row px-3 py-2 text-sm text-white"
                        >
                          <CatalogSearchResult row={d} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Notes */}
                <div className="mb-4">
                  <label className="block text-sm text-gray-400 mb-1">Notes</label>
                  <textarea
                    value={editSwNotes}
                    onChange={(e) => setEditSwNotes(e.target.value)}
                    placeholder="Special instructions..."
                    rows={2}
                    className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
                  />
                </div>

                {/* Driver row — show current + Reassign button */}
                <div className="mb-4 px-3 py-2.5 bg-gray-900 rounded-lg flex items-center gap-2">
                  <div className="w-7 h-7 rounded-full bg-blue-600/40 flex items-center justify-center text-xs font-bold text-blue-300 flex-shrink-0">
                    {(editSwJob.driverFirstName || editSwJob.driverName || '?').charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-white text-sm font-medium">{editSwJob.driverFirstName || editSwJob.driverName}</span>
                    <div className="flex items-center gap-2">
                      <StageBadge job={editSwJob} />
                      {editSwJob.assignedAt && <span className="text-gray-600 text-xs">{timeAgo(editSwJob.assignedAt)}</span>}
                    </div>
                  </div>
                  <button
                    onClick={() => { setEditSwJob(null); openReassignModal(editSwJob); }}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded transition-colors flex-shrink-0"
                  >
                    Reassign
                  </button>
                </div>

                {/* Multi-load: split loads to another driver */}
                {(() => {
                  const remaining = (editSwJob.loadCount || 1) - (editSwJob.loadsCompleted || 0);
                  if (remaining <= 1) return null;
                  return (
                    <div className="mb-4 p-3 rounded-lg border border-yellow-600/30 bg-yellow-950/20">
                      <label className="block text-sm text-yellow-400 font-medium mb-2">Give loads to another driver</label>
                      <div className="flex items-center gap-2">
                        <select
                          value={editPwSplitLoads}
                          onChange={(e) => setEditPwSplitLoads(parseInt(e.target.value))}
                          className="px-2 py-1.5 bg-gray-800 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-yellow-500"
                        >
                          {Array.from({ length: remaining - 1 }, (_, i) => i + 1).map(n => (
                            <option key={n} value={n}>{n} load{n > 1 ? 's' : ''}</option>
                          ))}
                        </select>
                        <span className="text-gray-500 text-sm">→</span>
                        <select
                          value={editPwSplitDriver}
                          onChange={(e) => setEditPwSplitDriver(e.target.value)}
                          className="flex-1 px-2 py-1.5 bg-gray-800 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-yellow-500"
                        >
                          <option value="">Select driver...</option>
                          {drivers
                            .filter(d => d.key !== editSwJob.driverHash)
                            .map(d => (
                              <option key={d.key} value={d.key} title={driverShiftDot(d).title}>{driverShiftDot(d).symbol + ' '}{operationalDriverName(d)}</option>
                            ))
                          }
                        </select>
                        <button
                          onClick={splitPwLoads}
                          disabled={!editPwSplitDriver || editSwSaving}
                          className="px-3 py-1.5 bg-yellow-600 hover:bg-yellow-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs font-medium rounded transition-colors flex-shrink-0"
                        >
                          Split
                        </button>
                      </div>
                      <p className="text-gray-500 text-xs mt-1.5">
                        {remaining - editPwSplitLoads} load{remaining - editPwSplitLoads !== 1 ? 's' : ''} stays with {editSwJob.driverFirstName || editSwJob.driverName}
                      </p>
                    </div>
                  );
                })()}

                {/* Action Buttons */}
                <div className="flex gap-3">
                  <button
                    onClick={() => { if (editSwJob.id && confirm(`Cancel this dispatch for ${editSwJob.ndicWellName || editSwJob.wellName}?`)) { cancelDispatch(editSwJob.id); setEditSwJob(null); } }}
                    className="px-4 py-2 bg-gray-700 hover:bg-red-900/50 text-gray-300 hover:text-red-300 rounded-lg transition-colors text-sm"
                  >
                    Cancel Job
                  </button>
                  <span className="flex-1" />
                  <button
                    onClick={() => { cancelScopedCreation('edit-sw-modal'); setEditSwJob(null); }}
                    className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors"
                  >
                    Close
                  </button>
                  <button
                    onClick={saveEditServiceWork}
                    disabled={editSwSaving}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-medium rounded-lg transition-colors"
                  >
                    {editSwSaving ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </>
            )}

            {/* ── SW Layout ─────────────────────────────────────────────── */}
            {editSwJob.jobType === 'service' && (
              <>
                <label className="mb-4 block text-sm text-gray-300">Requested drivers (advisory, not a limit)
                  <input type="number" min="1" max="100" step="1" value={editSwRequestedDrivers}
                    onChange={event => setEditSwRequestedDrivers(event.target.value)}
                    className="mt-1 w-full rounded border border-gray-700 bg-gray-900 px-3 py-2 text-white" />
                  <span className="mt-1 block text-xs text-gray-400">{editSwCrewCount} currently assigned. Additional eligible drivers may be added above the request.</span>
                </label>
                {/* Current Crew List */}
                <div className="mb-4">
                  <label className="block text-sm text-gray-400 mb-2">Current Crew ({editSwCrewCount})</label>
                  <div className="space-y-1">
                    {editSwGroupJobs.map(j => (
                      <div key={j.id} className="flex items-center justify-between px-3 py-2 bg-gray-900 rounded">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-purple-600/40 flex items-center justify-center text-[10px] font-bold text-purple-300 flex-shrink-0">
                            {(j.driverFirstName || j.driverName || '?').charAt(0).toUpperCase()}
                          </div>
                          <span className="text-white text-sm">{j.driverFirstName || j.driverName}</span>
                          <StageBadge job={j} />
                          {j.assignedAt && (
                            <span className="text-gray-600 text-xs">{timeAgo(j.assignedAt)}</span>
                          )}
                        </div>
                        {editSwGroupJobs.length > 1 && (
                          <button
                            onClick={() => j.id && cancelSwDriverAssignment(j.id)}
                            className="text-red-400/60 hover:text-red-300 text-xs px-2 py-0.5 rounded hover:bg-red-900/20 transition-colors"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Add Drivers */}
                <div className="mb-4">
                  <label className="block text-sm text-gray-400 mb-2">Add Drivers</label>
                  <div className="bg-gray-900 border border-gray-700 rounded-lg max-h-36 overflow-y-auto">
                    {drivers
                      .filter(d => !editSwAssignedDriverHashes.has(d.key))
                      .map(d => {
                        const checked = editSwAddDriverHashes.has(d.key);
                        return (
                          <button
                            key={d.key}
                            type="button"
                            onClick={() => {
                              setEditSwAddDriverHashes(prev => {
                                const next = new Set(prev);
                                if (next.has(d.key)) next.delete(d.key);
                                else next.add(d.key);
                                return next;
                              });
                            }}
                            className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left border-b border-gray-800 last:border-0 transition-colors ${
                              checked ? 'bg-purple-900/30 text-white' : 'text-gray-300 hover:bg-gray-800'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              readOnly
                              className="w-4 h-4 rounded border-gray-600 bg-gray-800 text-purple-600 focus:ring-purple-500 focus:ring-offset-0 pointer-events-none"
                            />
                            <span>{d.legalName || d.displayName}</span>
                          </button>
                        );
                      })
                    }
                    {drivers.filter(d => !editSwAssignedDriverHashes.has(d.key)).length === 0 && (
                      <div className="px-3 py-2 text-gray-500 text-sm">All drivers already assigned</div>
                    )}
                  </div>
                  {editSwAddDriverHashes.size > 0 && (
                    <div className="text-purple-400 text-xs mt-1">
                      +{editSwAddDriverHashes.size} driver{editSwAddDriverHashes.size !== 1 ? 's' : ''} will be added
                    </div>
                  )}
                </div>

                {/* Drop-off / SWD */}
                <div className="mb-4 relative">
                  <label className="block text-sm text-gray-400 mb-1">Drop-off (optional)</label>
                  <input
                    type="text"
                    value={editSwDisposal}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditSwDisposal(val);
                      setEditSwDisposalResults(val.length >= 2 ? locationResults(val) : []);
                      setEditSwShowDisposalDropdown(val.length >= 2);
                    }}
                    onFocus={() => { if (editSwDisposal.length >= 2) setEditSwShowDisposalDropdown(true); }}
                    onBlur={() => setTimeout(() => setEditSwShowDisposalDropdown(false), 200)}
                    placeholder="Search SWDs..."
                    className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500"
                  />
                  {editSwShowDisposalDropdown && editSwDisposalResults.length > 0 && (
                    <div className="absolute z-50 top-full left-0 w-full mt-1 bg-gray-900 border border-gray-600 rounded-lg shadow-lg max-h-40 overflow-y-auto">
                      {editSwDisposalResults.map((d, i) => (
                        <button
                          key={`${d.well_name}-${i}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => { setEditSwDisposal(d.well_name); setEditSwShowDisposalDropdown(false); }}
                          className="wb-option-row px-3 py-2 text-sm text-white"
                        >
                          <CatalogSearchResult row={d} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Scheduled Service Work arrival */}
                <div className="mb-4">
                  <label className="block text-sm text-gray-400 mb-1">Be onsite by (scheduled arrival)</label>
                  <input
                    type="datetime-local"
                    value={editSwOnsiteBy}
                    onChange={(e) => setEditSwOnsiteBy(e.target.value)}
                    max="9999-12-31T23:59"
                    className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white text-sm focus:outline-none focus:border-purple-500"
                  />
                </div>

                {/* Edit Notes */}
                <div className="mb-5">
                  <label className="block text-sm text-gray-400 mb-1">Notes / Instructions</label>
                  <textarea
                    value={editSwNotes}
                    onChange={(e) => setEditSwNotes(e.target.value)}
                    placeholder="Special instructions..."
                    rows={2}
                    className="w-full px-3 py-2 bg-gray-900 border border-gray-700 rounded-lg text-white text-sm placeholder-gray-500 focus:outline-none focus:border-purple-500 resize-none"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex gap-3">
                  <button
                    onClick={() => { if (editSwJob?.id && confirm(`Cancel this service work for ${editSwJob.ndicWellName || editSwJob.wellName}?`)) { cancelDispatch(editSwJob.id); setEditSwJob(null); } }}
                    className="px-4 py-2 bg-gray-700 hover:bg-red-900/50 text-gray-300 hover:text-red-300 rounded-lg transition-colors text-sm"
                  >
                    Cancel Job
                  </button>
                  <span className="flex-1" />
                  <button
                    onClick={() => { cancelScopedCreation('edit-sw-modal'); setEditSwJob(null); }}
                    className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors"
                  >
                    Close
                  </button>
                  <button
                    onClick={saveEditServiceWork}
                    disabled={editSwSaving}
                    className="flex-1 px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white font-medium rounded-lg transition-colors"
                  >
                    {editSwSaving ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {demoTourTarget && demoTourPointer && (
        <>
          <div className="pointer-events-none fixed z-[90] rounded border-2 border-cyan-300 shadow-[0_0_0_4px_#22d3ee55,0_0_18px_#22d3ee]"
            style={{ left: demoTourPointer.x, top: demoTourPointer.y, width: demoTourPointer.width, height: demoTourPointer.height }}>
            <svg aria-hidden="true" className="absolute -left-7 top-1 h-8 w-8 drop-shadow-lg" viewBox="0 0 32 32">
              <path d="M3 2v25l7-6 5 9 5-3-5-9h10L3 2Z" fill="white" stroke="#111827" strokeWidth="2" strokeLinejoin="round" />
            </svg>
          </div>
          <div aria-live="polite" data-demo-tour-label={demoTourTarget} className="pointer-events-none fixed left-1/2 top-20 z-[91] max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-lg border-2 border-cyan-400 bg-cyan-950 px-5 py-3 text-center text-base font-semibold text-white shadow-xl md:text-lg">
            {demoTourTarget === 'dispatch' ? 'Dispatching the real demo job' : demoTourTarget === 'well' || demoTourTarget === 'disposal' ? `Searching ${demoTourTarget}` : demoTourTarget === 'notes' ? 'Entering job notes' : `Choosing ${demoTourTarget}`}
          </div>
        </>
      )}
    </div></WellSearchStatusProvider>
  );
}

// ─── Sub-Components ──────────────────────────────────────────────────────────

function PullsPredictionCell({ well }: { well: WellResponse }) {
  const pred = getWellPrediction(well);

  if (pred.pullsPerDay === null) {
    return <span className="text-gray-500 text-sm">--</span>;
  }

  const pullsDisplay = pred.pullsPerDay.toFixed(1);
  const hoursDisplay = pred.hoursPerPull ? `${Math.round(pred.hoursPerPull)}h apart` : '';

  // Color and badge based on driver load
  if (pred.driverLoad === 'critical') {
    return (
      <div className="flex flex-col items-start gap-0.5">
        <span className="px-2 py-0.5 bg-red-600 text-white text-xs font-bold rounded animate-pulse">
          {pullsDisplay}/day
        </span>
        <span className="text-red-400 text-[10px]">{hoursDisplay}</span>
      </div>
    );
  }

  if (pred.driverLoad === 'high') {
    return (
      <div className="flex flex-col items-start gap-0.5">
        <span className="px-2 py-0.5 bg-orange-600 text-white text-xs font-bold rounded">
          {pullsDisplay}/day
        </span>
        <span className="text-orange-400 text-[10px]">{hoursDisplay}</span>
      </div>
    );
  }

  if (pred.driverLoad === 'normal') {
    return (
      <div className="flex flex-col items-start gap-0.5">
        <span className="text-white font-mono text-sm">{pullsDisplay}/day</span>
        <span className="text-gray-500 text-[10px]">{hoursDisplay}</span>
      </div>
    );
  }

  // Low — single pull or less per day
  return (
    <div className="flex flex-col items-start gap-0.5">
      <span className="text-gray-400 font-mono text-sm">{pullsDisplay}/day</span>
      {pred.hoursPerPull && pred.hoursPerPull < 48 && (
        <span className="text-gray-600 text-[10px]">{hoursDisplay}</span>
      )}
    </div>
  );
}

function ModalPredictionBanner({ well }: { well: WellResponse }) {
  const pred = getWellPrediction(well);

  if (!pred.warning) return null;

  const bgColor = pred.driverLoad === 'critical'
    ? 'bg-red-900/40 border-red-700/50'
    : 'bg-orange-900/40 border-orange-700/50';

  const textColor = pred.driverLoad === 'critical' ? 'text-red-300' : 'text-orange-300';
  const iconColor = pred.driverLoad === 'critical' ? 'text-red-400' : 'text-orange-400';

  return (
    <div className={`${bgColor} border rounded-lg p-3 mb-4`}>
      <div className="flex items-start gap-2">
        <span className={`${iconColor} text-lg`}>&#9888;</span>
        <div className="text-sm">
          <div className={`${textColor} font-medium`}>{pred.warning}</div>
          {pred.hoursPerPull && (
            <div className="text-gray-400 mt-0.5">
              Truck needed every ~{Math.round(pred.hoursPerPull)} hours to prevent overflow
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StageBadge({ job, slot }: { job: DispatchJob; slot?: boolean }) {
  // `slot` renders the categorical stage/status in the standardized Active-Job slot
  // (fixed width/height, centered); without it the original compact pill is used, so
  // shared surfaces (modals, history, crew panels) are unchanged.
  const Pill = ({ className, title, children }: { className: string; title?: string; children: ReactNode }) =>
    slot ? (
      <CategoryBadge className={className} title={title}>{children}</CategoryBadge>
    ) : (
      <span className={`px-2 py-0.5 text-xs font-medium rounded whitespace-nowrap ${className}`} title={title}>{children}</span>
    );
  const stageConfig: Record<string, { bg: string; text: string; icon: string; label: string }> = {
    en_route_pickup:  { bg: 'bg-blue-600/30',    text: 'text-blue-300',    icon: '>', label: 'To Pickup' },
    on_site_pickup:   { bg: 'bg-emerald-600/30',  text: 'text-emerald-300', icon: '*', label: 'At Pickup' },
    en_route_dropoff: { bg: 'bg-indigo-600/30',   text: 'text-indigo-300',  icon: '>', label: 'To Drop-off' },
    on_site_dropoff:  { bg: 'bg-teal-600/30',     text: 'text-teal-300',    icon: '#', label: 'At Drop-off' },
    paused:           { bg: 'bg-amber-600/30',     text: 'text-amber-300',   icon: '||', label: 'Paused' },
    completed:        { bg: 'bg-green-600/30',     text: 'text-green-300',   icon: 'ok', label: 'Done' },
  };

  const statusFallback: Record<string, { bg: string; text: string; label: string }> = {
    pending:           { bg: 'bg-yellow-600/30',  text: 'text-yellow-300', label: 'Pending' },
    pending_approval:  { bg: 'bg-orange-600/30',  text: 'text-orange-300', label: 'Needs Approval' },
    accepted:          { bg: 'bg-blue-600/30',    text: 'text-blue-300',   label: 'Accepted' },
    declined:          { bg: 'bg-red-600/30',     text: 'text-red-300',    label: 'Declined' },
    in_progress:       { bg: 'bg-purple-600/30',  text: 'text-purple-300', label: 'In Progress' },
    paused:            { bg: 'bg-amber-600/30',   text: 'text-amber-300',  label: 'Paused' },
  };

  // Use driver stage if available, otherwise fall back to dispatch status
  if (job.driverStage && stageConfig[job.driverStage]) {
    const cfg = stageConfig[job.driverStage];
    const dest = job.driverDest;
    return (
      <div className="flex items-center gap-1.5">
        {/* Categorical stage → standardized slot (when in an Active Job row). */}
        <Pill className={`${cfg.bg} ${cfg.text}`}>
          {cfg.label}
        </Pill>
        {/* Destination is informational, not categorical → separate truncated chip. */}
        {dest && (job.driverStage === 'en_route_pickup' || job.driverStage === 'en_route_dropoff') && (
          <span className="text-gray-500 text-xs truncate max-w-[140px]" title={dest}>{dest}</span>
        )}
      </div>
    );
  }

  const fb = statusFallback[job.status] || statusFallback.pending;
  const pendingAge = job.status === 'pending' ? timeAgo(job.assignedAt) : '';
  return (
    <Pill
      className={`${fb.bg} ${fb.text} ${job.status === 'pending_approval' ? 'animate-pulse' : ''}`}
      title={pendingAge ? `Pending for ${pendingAge} since assignment` : undefined}
    >
      {fb.label}{pendingAge ? ` · ${pendingAge}` : ''}
    </Pill>
  );
}

// Fixed-size categorical badge slot — ONE reusable treatment so every categorical
// pill in an Active Job row (PW/SW, load count, Ticket A/B, ★ Next, ⚠ DOWN, Heavy,
// Driver Started, Pending·age, and stage/status) shares an IDENTICAL width and
// height with centered content. A short label such as "PW" intentionally sits
// centered with empty slack inside the standardized slot. Long INFORMATIONAL text
// (transfer reason, driver name, stage destination) is not a category — it stays a
// separately constrained/truncated info chip and must NOT use this slot.
// w-[6.5rem] (104px) is a FIXED width — not a minimum — so every categorical badge
// is exactly the same size regardless of label length; short labels ("PW") center
// with empty slack, as requested. The width is sized to the widest categorical label
// the row can show (measured against the app font at 10px bold: "Needs Approval"
// ~89px, "Driver Started" ~79px, "Pending · 12h" ~78px, transient "Pending · just
// now" ~101px — all within the 104px box). h-5 fixes the height, text is centered,
// and whitespace-nowrap guarantees no wrap/clip.
const CATEGORY_BADGE_SLOT =
  'inline-flex items-center justify-center text-center h-5 w-[6.5rem] px-1.5 text-[10px] font-bold leading-none rounded whitespace-nowrap flex-shrink-0';
function CategoryBadge({ className = '', title, children }: { className?: string; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={`${CATEGORY_BADGE_SLOT} ${className}`}>
      {children}
    </span>
  );
}

// Job-type badge — its OWN compact identity group (~40x20), centered, ONE small
// shared size. Every job type renders as a canonical two-letter acronym (PW/SW/…);
// the full job-type name (and any service sub-type) is preserved in the tooltip /
// aria-label. This is deliberately NOT the larger 104px categorical slot — that slot
// stays for Next / DOWN / Heavy / Driver Started / stage-status badges.
const JOB_TYPE_BADGE_SLOT =
  'inline-flex items-center justify-center text-center w-10 h-5 text-[10px] font-bold leading-none rounded uppercase tracking-wider flex-shrink-0';
function JobTypeBadge({ type, serviceType }: { type: string; serviceType?: string }) {
  const { code, full } = jobTypeAcronym(type);
  const color =
    code === 'SW' ? 'bg-purple-600/30 text-purple-300'
    : code === 'PW' ? 'bg-blue-600/30 text-blue-300'
    : 'bg-slate-600/40 text-slate-200';
  const title = serviceType ? `${full} · ${serviceType}` : full;
  return (
    <span className={`${JOB_TYPE_BADGE_SLOT} ${color}`} title={title} aria-label={title}>
      {code}
    </span>
  );
}

// Single job row — shows all info a dispatcher needs
function DispatchJobRow({ job, cancelDispatch, compact, onClickServiceWork, onReassign, onDismiss, isRecommendedNext, isWellDown, operatorName, haulGroupId = '' }: {
  job: DispatchJob;
  cancelDispatch: (id: string) => void;
  compact?: boolean;
  onClickServiceWork?: (job: DispatchJob) => void;
  onReassign?: (job: DispatchJob) => void;
  onDismiss?: (job: DispatchJob) => void;
  /** Marks the existing card as the Recommended next job (never a duplicate card). */
  isRecommendedNext?: boolean;
  /** Canonical live well state is DOWN — show a prominent warning; the job stays actionable. */
  isWellDown?: boolean;
  operatorName?: string;
  haulGroupId?: string;
}) {
  const dropoff = job.hauledTo || job.disposal;
  const assignedDate = job.assignedAt?.toDate?.();
  const assignedLabel = assignedDate instanceof Date && Number.isFinite(assignedDate.getTime())
    ? assignedDate.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  // Resequencing changes the ticket letter without rewriting the original
  // planning note. Show the current letter from the dispatch sequence.
  const displayNotes = job.splitGroupId && typeof job.splitSequence === 'number'
    ? (job.notes || '').replace(/^Split ticket [A-Z](?=\s*[—-])/i,
      `Split ticket ${String.fromCharCode(64 + job.splitSequence)}`)
    : job.notes;
  const isClickable = !!onClickServiceWork;

  // Each complete job, including its flags and controls, gets one visible boundary.
  const splitBg = job.splitGroupId
    ? 'bg-purple-900/25 border-purple-500/50 border-l-[3px]'
    : 'bg-gray-900/75 border-gray-700/70';

  return (
    <div
      className={`${compact ? 'py-2 px-3' : 'py-3 px-4'} ${splitBg} border rounded-lg hover:bg-gray-800/70 transition-colors ${isClickable ? 'cursor-pointer' : ''}`}
      onClick={isClickable ? () => onClickServiceWork!(job) : undefined}
    >
      {/* Row 1: Identity: type, well, quantity, and linked-ticket facts always stay together. */}
      <div className="flex items-center gap-2 min-w-0">
        <JobTypeBadge type={job.jobType} serviceType={job.serviceType} />
        <span className="text-white font-medium text-sm break-words flex-1 min-w-0" title={job.ndicWellName || job.wellName}>
          {job.ndicWellName || job.wellName}
        </span>
        {(() => {
          const remaining = (job.loadCount || 1) - (job.loadsCompleted || 0);
          return remaining > 1 ? (
            <CategoryBadge className="bg-yellow-600/30 text-yellow-300 flex-shrink-0">
              x{remaining}
            </CategoryBadge>
          ) : null;
        })()}
        {job.splitGroupId && (
          <CategoryBadge className="bg-purple-600/30 text-purple-300 flex-shrink-0">
            {job.splitSequence === 1 ? 'TICKET A' : job.splitSequence === 2 ? 'TICKET B' : `TICKET ${String.fromCharCode(64 + (job.splitSequence || 1))}`}
          </CategoryBadge>
        )}
      </div>

      {/* Detail row — invoice #, drop-off, notes */}
      {(job.invoiceNumber || job.ticketNumber || dropoff || operatorName || displayNotes) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs">
          {(job.invoiceNumber || job.ticketNumber) && (
            <span className="text-gray-400 flex-shrink-0">
              <span className="text-gray-600">#</span>{job.invoiceNumber || job.ticketNumber}
            </span>
          )}
          {dropoff && (
            <span className="text-cyan-400/70 break-words" title={dropoff}>
              → {dropoff}
            </span>
          )}
          {operatorName && <span className="text-gray-300 break-words" title={`Operator: ${operatorName}`}>Operator: {operatorName}</span>}
          {displayNotes && (
            <span className="text-gray-500 italic break-words" title={displayNotes}>
              {displayNotes}
            </span>
          )}
        </div>
      )}

      {/* Use the available width for dispatch facts; retain labels for snapshot values. */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 text-xs text-gray-400">
        {assignedLabel && <span>Created / assigned: <span className="text-gray-200">{assignedLabel}</span></span>}
        {job.stageUpdatedAt && <span>Stage updated: <span className="text-gray-200">{new Date(typeof job.stageUpdatedAt === 'number' ? job.stageUpdatedAt : job.stageUpdatedAt.toMillis?.()).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span></span>}
        {job.route && <span>Route: <span className="text-gray-200">{job.route}</span></span>}
        {(job.loadCount || 1) > 1 && <span>Loads: <span className="text-gray-200">{job.loadsCompleted || 0}/{job.loadCount} completed</span></span>}
        {job.jobType === 'pw' && job.currentLevel && <span>Level at dispatch: <span className="text-gray-200">{job.currentLevel}</span></span>}
        {job.jobType === 'pw' && job.flowRate && <span>Flow at dispatch: <span className="text-gray-200">{job.flowRate}</span></span>}
        {job.jobType === 'service' && job.serviceType && <span>Service: <span className="text-gray-200">{job.serviceType}</span></span>}
        {job.jobType === 'service' && job.onsiteBy && <span>Be on site by: <span className="text-gray-200">{job.onsiteBy.replace('T', ' ')}</span></span>}
      </div>

      {/* Status and actions stay inside the same job boundary as the details. */}
      <div className={`flex flex-wrap items-center justify-between gap-1.5 ${compact ? 'mt-2' : 'mt-3'}`}>
        {/* Operational flags: recommendations, warnings, and special handling. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {isRecommendedNext && (
            <CategoryBadge
              className="bg-emerald-600/30 text-emerald-300"
              title="Recommended next job (first physically-ready assigned job)"
            >
              ★ Next
            </CategoryBadge>
          )}
          {isWellDown && (
            <CategoryBadge
              className="bg-red-600 text-white"
              title="Canonical well state is DOWN — job remains actionable (may still hold pullable water)"
            >
              ⚠ DOWN
            </CategoryBadge>
          )}
          {(job as any).isHeavyWater && (
            <CategoryBadge className="bg-amber-600/30 text-amber-300">
              HEAVY
            </CategoryBadge>
          )}
          {/* Informational (not categorical): driver name / transfer reason stay as
              separately constrained, truncated chips — never forced into the slot. */}
          {job.type === 'transfer' && job.transferFromDriver && (
            <span className="px-1.5 py-0.5 bg-orange-600/30 text-orange-300 text-[10px] rounded font-medium whitespace-nowrap max-w-[160px] truncate flex-shrink-0" title={`from ${job.transferFromDriver}`}>
              from {job.transferFromDriver}
            </span>
          )}
          {job.type === 'transfer' && job.transferReason && (
            <span
              className="px-1.5 py-0.5 bg-amber-700/30 text-amber-200 text-[10px] rounded font-medium max-w-[220px] truncate flex-shrink-0"
              title={job.transferReason}
            >
              Reason: {job.transferReason}
            </span>
          )}

          {/* Job state: origin/progress followed by the current stage and its age. */}
          {haulGroupId && <CategoryBadge className="bg-yellow-600/30 text-yellow-300" title={`Multi-haul group: ${haulGroupId}`}>Multi-Haul</CategoryBadge>}
          {job.source === 'driver' && (
            <CategoryBadge className="bg-emerald-600/30 text-emerald-300">
              Driver Started
            </CategoryBadge>
          )}
          <StageBadge job={job} slot />
        </div>

        {/* Controls always remain the final group. */}
        <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
          {isClickable && (
            <span className="text-gray-500 hover:text-gray-300 text-xs p-1" title="Edit dispatch">
              &#9998;
            </span>
          )}
          {onReassign && (job.status === 'pending' || job.status === 'accepted') && (
            <button
              onClick={(e) => { e.stopPropagation(); onReassign(job); }}
              className="text-blue-400/60 hover:text-blue-300 text-xs transition-colors p-1"
              title={isDriverBuiltDispatch(job) ? 'Driver-built job: the builder owns reassignment' : 'Reassign to another driver'}
            >👯</button>
          )}
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (!job.id) return;
              if (!onDismiss) {
                window.alert('Dismiss is not wired. This is a control failure, not an empty action.');
                return;
              }
              onDismiss(job);
            }}
            className="text-red-400/60 hover:text-red-300 text-xs transition-colors p-1"
            title="Remove dispatch"
            aria-label={`Remove dispatch for ${job.ndicWellName || job.wellName}`}
          >&#10005;</button>
        </div>
      </div>
    </div>
  );
}

// Driver-centric active dispatch panel — groups ALL jobs by driver
// Multi-driver SW jobs shown separately at bottom with all crew visible
function ActiveDispatchPanel({ dispatches, cancelDispatch, drivers, assignTransfer, onEditServiceWork, onReassignDeclined, onDismissDeclined, activeJobsReady = true, wells, operatorWells, nowMs }: {
  dispatches: DispatchJob[];
  cancelDispatch: (id: string) => void;
  drivers?: { key: string; driverId?: string; legacyAliases?: string[]; companyId?: string; displayName: string; legalName?: string; assignedRoutes?: string[] }[];
  assignTransfer?: (jobId: string, driverHash: string, driverName: string) => void;
  onEditServiceWork?: (job: DispatchJob) => void;
  onReassignDeclined?: (job: DispatchJob) => void;
  onDismissDeclined?: (jobId: string, reason?: string) => Promise<void> | void;
  /** True once auth/company resolved AND the first real Active Jobs dataset loaded. */
  activeJobsReady?: boolean;
  /** Canonical well pool + shared clock — for the SAME physical-readiness order + live DOWN state as the Well Queue. */
  wells?: WellResponse[];
  operatorWells?: NdicWell[];
  nowMs?: number;
}) {
  // Expanded driver groups persist across refresh — session-scoped by uid+companyId+
  // pathname, keyed by the canonical group id the Active Jobs render groups on
  // (dispatchDriverGroupKey — canonical driverId), never a display name or list index.
  const { user: expandedUser, operatingCompanyId: expandedCompany } = useAuth();
  const expandedPathname = usePathname();
  const expandedScope = useMemo(
    () => ({ uid: expandedUser?.uid ?? null, companyId: expandedCompany || expandedUser?.companyId || '@platform', pathname: expandedPathname }),
    [expandedUser?.uid, expandedUser?.companyId, expandedCompany, expandedPathname],
  );
  const [expandedList, setExpandedList] = useSessionDeepLinkState<string[]>(
    expandedScope,
    'activeJobs.expandedDrivers',
    [],
  );
  const expandedDrivers = useMemo(() => new Set(expandedList), [expandedList]);
  const [confirmDismissJob, setConfirmDismissJob] = useState<DispatchJob | null>(null);
  const [dismissSubmitting, setDismissSubmitting] = useState(false);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState('');
  const dismissRequiresCancellation = dispatchRemovalRequiresCancellation(confirmDismissJob?.status);
  useEffect(() => { setDismissReason(''); }, [confirmDismissJob?.id]);
  const [haulGroups, setHaulGroups] = useState<Record<string, string>>({});
  const haulSubscriptionKey = JSON.stringify(dispatches
    .filter(job => job.id && job.invoiceDocId && job.companyId)
    .map(job => [job.id!, job.invoiceDocId!, job.companyId!]).sort((a, b) => a[0].localeCompare(b[0])));
  useEffect(() => {
    setHaulGroups({});
    let current = true;
    const unsubs = (JSON.parse(haulSubscriptionKey) as string[][]).map(([id, invoiceDocId, companyId]) =>
      onSnapshot(doc(getFirestoreDb(), 'invoices', invoiceDocId), snap => {
        const invoice = snap.data();
        const group = invoice?.companyId === companyId && invoice?.dispatchId === id
          && invoice?.status === 'open' && typeof invoice?.haulGroupId === 'string' ? invoice.haulGroupId : '';
        if (current) setHaulGroups(prev => prev[id] === group ? prev : { ...prev, [id]: group });
      }, () => { if (current) setHaulGroups(prev => ({ ...prev, [id]: '' })); }));
    return () => { current = false; unsubs.forEach(unsub => unsub()); };
  }, [haulSubscriptionKey]);

  async function handleExecuteDismiss() {
    if (!confirmDismissJob?.id) return;
    if (dismissRequiresCancellation) {
      setDismissError('Cancel this started job with a reason before removing its dispatch.');
      return;
    }
    setDismissSubmitting(true);
    setDismissError(null);
    try {
      if (onDismissDeclined) {
        await onDismissDeclined(confirmDismissJob.id, dismissReason);
      }
      setConfirmDismissJob(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Dismiss failed';
      setDismissError(/job_in_progress|family_in_progress/.test(msg)
        ? 'This job or a linked job has started. Cancel it with a reason before removing its dispatch.'
        : msg.replace(/^FirebaseError:\s*/i, ''));
    } finally {
      setDismissSubmitting(false);
    }
  }

  // Separate declined/cancelled jobs from active (completed filtered out before passing to this component)
  const declinedJobs = dispatches.filter(isCancelledDispatchCard);
  const nonDeclined = dispatches.filter(d => !isCancelledDispatchCard(d));

  // Unassigned transfers need driver assignment
  const unassigned = nonDeclined.filter(d => d.type === 'transfer' && (!d.driverHash || d.status === 'pending_approval'));
  const assigned = nonDeclined.filter(d => !(d.type === 'transfer' && (!d.driverHash || d.status === 'pending_approval')));

  // Identify multi-driver SW groups (serviceGroupId with 2+ dispatches)
  // These appear in BOTH the driver's individual list AND the Crew Jobs section
  const crewGroups = useMemo(() => {
    const groupMap = new Map<string, DispatchJob[]>();

    assigned.forEach(d => {
      if (d.serviceGroupId) {
        if (!groupMap.has(d.serviceGroupId)) groupMap.set(d.serviceGroupId, []);
        groupMap.get(d.serviceGroupId)!.push(d);
      }
    });

    const crews: DispatchJob[][] = [];
    groupMap.forEach((jobs) => {
      if (jobs.length >= 2) crews.push(jobs);
    });

    return crews;
  }, [assigned]);

  // ONE canonical live-priority source: rank every well by the SAME comparator the Well
  // Queue uses (compareQueueRows over classifyWell at the SAME nowMs), so Active Jobs and
  // the Well Queue consume identical readiness. A job joins its well via matchWellInPool
  // (canonical NDIC identity, NOT display-name equality) — never a stale dispatch snapshot.
  const rankNowMs = nowMs ?? Date.now();
  const physicalWellRank = useMemo(() => buildWellQueueRankIndex(wells || [], rankNowMs), [wells, rankNowMs]);
  const rankOf = useCallback(
    (j: DispatchJob): PhysicalJobRankInput =>
      rankJob(
        { id: j.id, wellName: j.wellName, ndicWellName: j.ndicWellName, status: j.status, driverStage: j.driverStage, assignedAtMs: j.assignedAt?.toMillis?.() || 0 },
        wells || [],
        physicalWellRank,
        rankNowMs,
      ),
    [wells, physicalWellRank, rankNowMs],
  );

  // Group ALL jobs by driver — every dispatch shows in the driver's personal list
  // (multi-driver SW jobs also appear in Crew Jobs section for at-a-glance crew view)
  const grouped = useMemo(() => {
    const map = new Map<string, DispatchJob[]>();
    assigned.forEach(d => {
      // Group by the CANONICAL driver identity (driverId preferred; governed legacy-hash
      // fallback) so a driver's jobs consolidate even when driverHash is stale/legacy.
      const key = dispatchDriverGroupKey(d, drivers || []);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    });
    // Sort by physical readiness, then keep each linked Service Work split chain in
    // ticket sequence. Unrelated jobs retain Well Queue priority and stable ties.
    map.forEach((jobs, key) => {
      const rankById = new Map(jobs.map(jb => [jb.id, rankOf(jb)]));
      const physicalOrder = [...jobs].sort((a, b) => comparePhysicalJobs(rankById.get(a.id)!, rankById.get(b.id)!));
      const ordered = orderSplitTicketChains(physicalOrder, job => rankById.get(job.id)!.inProgress);
      map.set(key, ordered);
    });
    return new Map(
      Array.from(map.entries()).sort(([, a], [, b]) => {
        const aActive = a.filter(j => j.status !== 'pending').length;
        const bActive = b.filter(j => j.status !== 'pending').length;
        return bActive - aActive;
      })
    );
  }, [assigned, drivers, rankOf]);

  // PW recommendations use physical readiness. SW jobs have no Next badge because
  // split-ticket sequence is shown directly on their cards.
  const recommendedByGroup = useMemo(() => {
    const m = new Map<string, string | null>();
    grouped.forEach((jobs, key) => m.set(key, recommendedNextJobId(jobs.filter(j => j.jobType !== 'service').map(rankOf))));
    return m;
  }, [grouped, rankOf]);

  // Live canonical DOWN state per job (joined via matchWellInPool, not a stale snapshot).
  const downByJobId = useMemo(() => {
    const s = new Set<string>();
    grouped.forEach(jobs => jobs.forEach(j => { if (rankOf(j).down && j.id) s.add(j.id); }));
    return s;
  }, [grouped, rankOf]);

  // Prune stored expanded groups to the live canonical group set — but ONLY once
  // the dataset is ready (auth/company resolved + first real Active Jobs dataset +
  // canonical group keys available). While loading, hold the restored set verbatim
  // so a still-empty live set never collapses Mike's restored group or persists [].
  useEffect(() => {
    if (!activeJobsReady) return;
    const liveKeys = new Set(grouped.keys());
    const { next, changed } = pruneExpandedGroups(expandedList, liveKeys, true);
    if (changed) setExpandedList(next);
    // expandedList intentionally omitted from deps — this reconciles against the
    // live group set when data/readiness change, not on every expand/collapse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJobsReady, grouped]);

  function toggleDriver(hash: string) {
    setExpandedList(prev => (prev.includes(hash) ? prev.filter(h => h !== hash) : [...prev, hash]));
  }

  if (dispatches.length === 0) {
    return <div className="text-center text-gray-500 py-8">No active dispatches</div>;
  }

  return (
    <div className="space-y-3">
      {/* Declined jobs — need dispatcher attention */}
      {declinedJobs.length > 0 && (
        <>
          <div className="flex items-center gap-2">
            <div className="h-px bg-red-600/30 flex-1" />
            <span className="text-red-400 text-[10px] font-bold uppercase tracking-wider flex-shrink-0">Needs dispatch decision ({declinedJobs.length})</span>
            <div className="h-px bg-red-600/30 flex-1" />
          </div>
          {declinedJobs.map(job => (
            <div key={job.id} className="border border-red-600/30 rounded-lg overflow-hidden bg-red-950/20">
              <div className="px-4 py-3">
                {/* Row 1: Identity */}
                <div className="flex items-center gap-2 min-w-0">
                  <JobTypeBadge type={job.jobType} serviceType={job.serviceType} />
                  <span className="text-white font-medium text-sm break-words flex-1 min-w-0" title={job.ndicWellName || job.wellName}>{job.ndicWellName || job.wellName}</span>
                  {(() => {
                    const remaining = (job.loadCount || 1) - (job.loadsCompleted || 0);
                    return remaining > 1 ? (
                      <span className="px-1.5 py-0.5 bg-yellow-600/30 text-yellow-300 text-[10px] rounded font-bold flex-shrink-0">x{remaining}</span>
                    ) : null;
                  })()}
                </div>
                {/* Row 2: Destination & decline details */}
                <div className="mt-1.5 ml-[48px] space-y-1 text-xs">
                  {job.disposal && (
                    <div className="text-cyan-400/70 break-words">→ {job.disposal}</div>
                  )}
                  {job.operator && <div className="text-gray-300 break-words">Operator: {job.operator}</div>}
                  {(job.invoiceNumber || job.ticketNumber) && (
                    <div className="text-gray-400"><span className="text-gray-600">#</span>{job.invoiceNumber || job.ticketNumber}</div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-red-400/80 font-medium">
                      {dispatchReviewDriverName(job, drivers || [])}
                    </span>
                    {job.declinedAt && (
                      <span className="text-gray-600">{timeAgo(job.declinedAt)}</span>
                    )}
                  </div>
                  {job.declineReason && (
                    <div className="text-gray-400 italic break-words">&ldquo;{job.declineReason}&rdquo;</div>
                  )}
                </div>
                {/* Row 3: Status & action badges below well name and destination */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 mt-2 pt-1.5 border-t border-red-900/40">
                  <span className="px-2 py-0.5 bg-red-600/30 text-red-300 text-[10px] font-bold rounded">
                    {job.status.toUpperCase()}
                  </span>
                  <div className="flex items-center gap-2 ml-auto">
                    {job.status !== 'dismissed' && <>
                    <button
                      onClick={() => onReassignDeclined?.(job)}
                      className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded transition-colors"
                    >Reassign</button>
                    <button
                      onClick={() => {
                        setConfirmDismissJob(job);
                        setDismissError(null);
                      }}
                      className="px-3 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs font-medium rounded transition-colors"
                      title="Acknowledge this cancellation or decline without reassigning"
                    >Dismiss</button>
                    </>}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </>
      )}

      {/* Unassigned transfers — urgent, pulsing */}
      {unassigned.map(job => (
        <UnassignedTransferRow key={job.id} job={job} drivers={drivers || []} assignTransfer={assignTransfer} cancelDispatch={cancelDispatch} />
      ))}

      {/* Driver cards (solo jobs + single-driver SW) */}
      {Array.from(grouped.entries()).map(([driverHash, jobs]) => {
        const isExpanded = expandedDrivers.has(driverHash);
        // Resolve by canonical driverId (legacy-hash fallback), NOT driverHash===key, and
        // show the driver's REAL profile name — never the login/stamped name.
        const driverRecord = resolveDispatchDriver(jobs[0], drivers || []);
        const driverName = dispatchDriverDisplayName(jobs[0], drivers || []);
        const pwCount = jobs.filter(j => j.jobType === 'pw').reduce((s, j) => s + remainingDispatchLoads(j), 0);
        const swCount = jobs.filter(j => j.jobType === 'service').reduce((s, j) => s + remainingDispatchLoads(j), 0);

        const activeJob = jobs.find(j => j.driverStage && !['completed', 'paused'].includes(j.driverStage));
        const summaryJobs = activeJob ? jobs.filter(j => j.id !== activeJob.id) : jobs;
        const isPaused = jobs.some(j => j.driverStage === 'paused' || j.status === 'paused');
        const allPending = jobs.every(j => j.status === 'pending');
        const renderJob = (job: DispatchJob) => (
          <DispatchJobRow
            job={job}
            haulGroupId={haulGroups[job.id || ''] || ''}
            cancelDispatch={cancelDispatch}
            compact={jobs.length > 2}
            onClickServiceWork={onEditServiceWork}
            onReassign={onReassignDeclined}
            isRecommendedNext={job.jobType !== 'service' && recommendedByGroup.get(driverHash) === job.id}
            isWellDown={!!job.id && downByJobId.has(job.id)}
            operatorName={job.operator || operatorForBuilderWell(job.wellName, operatorWells || [], job.ndicWellName)}
            onDismiss={(j) => {
              setConfirmDismissJob(j);
              setDismissError(null);
            }}
          />
        );

        return (
          <div key={driverHash} className="border border-gray-700/50 rounded-lg overflow-hidden">
            <button
              onClick={() => toggleDriver(driverHash)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                allPending ? 'bg-gray-800/50' : 'bg-gray-800'
              } hover:bg-gray-750 cursor-pointer`}
            >
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${
                activeJob ? 'bg-blue-600 text-white' : isPaused ? 'bg-amber-600 text-white' : allPending ? 'bg-gray-600 text-gray-300' : 'bg-gray-600 text-white'
              }`}>
                {driverName.charAt(0).toUpperCase()}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-white font-semibold text-sm">{driverName}</span>
                  {pwCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-blue-600/20 text-blue-400 text-[10px] rounded font-bold">{pwCount} {jobTypeCode('pw')}</span>
                  )}
                  {swCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-purple-600/20 text-purple-400 text-[10px] rounded font-bold">{swCount} {jobTypeCode('service')}</span>
                  )}
                </div>
                {/* Active job detail line — shows what the driver is currently doing */}
                {!isExpanded && activeJob && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-xs">
                    <span className="max-w-full text-white font-medium [overflow-wrap:anywhere]">{activeJob.ndicWellName || activeJob.wellName}</span>
                    {(activeJob.hauledTo || activeJob.disposal || activeJob.disposalName) && (
                      <>
                        <span className="text-gray-600">→</span>
                        <span className="text-gray-400 truncate">{activeJob.hauledTo || activeJob.disposal || activeJob.disposalName}</span>
                      </>
                    )}
                    <div className="flex-shrink-0 ml-auto"><StageBadge job={activeJob} /></div>
                  </div>
                )}
                {!isExpanded && summaryJobs.length > 0 && (
                  <div className={`flex flex-wrap gap-x-1.5 gap-y-0.5 text-gray-500 mt-0.5 ${activeJob ? 'text-[10px]' : 'text-xs'}`}>
                    {summaryJobs.map((job, index) => (
                      <span key={job.id || index} className="max-w-full [overflow-wrap:anywhere]">
                        {job.ndicWellName || job.wellName}
                        {index < summaryJobs.length - 1 && <span aria-hidden="true" className="ml-1.5">·</span>}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Stage badge only shows standalone when no active job line (pending/paused drivers) */}
              {activeJob && isExpanded && <StageBadge job={activeJob} />}
              <span className="text-gray-500 text-xs flex-shrink-0">{isExpanded ? '▲' : '▼'}</span>
            </button>

            {isExpanded && (
              <div className="space-y-1 p-2 bg-gray-900/30">
                {groupDispatchRows(jobs, job => haulGroups[job.id || ''] || '').map(row => row.jobs.length === 1 ? (
                  <div key={row.key}>{renderJob(row.jobs[0])}</div>
                ) : (
                  <details key={row.key} open={row.multiHaul ? true : undefined} className={`group rounded-lg border ${row.multiHaul ? 'border-yellow-600/50' : 'border-gray-700/60'} bg-gray-900/40 overflow-hidden`}>
                    {/* Compact, tinted stack header: clearly a heading for the child loads */}
                    <summary className="cursor-pointer list-none flex items-center justify-between gap-2 px-3 py-2 bg-gray-800/80 hover:bg-gray-800 transition-colors border-b border-transparent group-open:border-gray-700/50 select-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <JobTypeBadge type={row.jobs[0].jobType} />
                        <span className="min-w-0 flex-1 break-words text-sm font-semibold text-white" title={row.jobs[0].ndicWellName || row.jobs[0].wellName}>
                          {row.multiHaul ? 'Multi-Haul' : (row.jobs[0].ndicWellName || row.jobs[0].wellName)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="px-2 py-0.5 bg-gray-700/70 text-gray-300 text-xs font-medium rounded">
                          {row.multiHaul ? <>{row.jobs.length} jobs</> : <>{row.remainingLoads} {row.remainingLoads === 1 ? 'load' : 'loads'}</>}
                        </span>
                        <span className="text-xs text-gray-400 transition-transform duration-150 group-open:rotate-180">▼</span>
                      </div>
                    </summary>
                    {/* Child cards: each retains full 3-row layout with its own destination, status badges, and actions */}
                    <div className="space-y-1.5 p-2 bg-gray-950/20">
                      {row.jobs.map(job => <div key={job.id}>{renderJob(job)}</div>)}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* ─── Multi-Driver Crew Jobs ─── */}
      {crewGroups.length > 0 && (
        <>
          <div className="flex items-center gap-2 pt-2">
            <div className="h-px bg-purple-600/30 flex-1" />
            <span className="text-purple-400 text-[10px] font-bold uppercase tracking-wider flex-shrink-0">Crew Jobs</span>
            <div className="h-px bg-purple-600/30 flex-1" />
          </div>

          {crewGroups.map((crewJobs, groupIdx) => {
            const firstJob = crewJobs[0];
            const wellName = firstJob.ndicWellName || firstJob.wellName;
            const serviceType = firstJob.serviceType || 'Service Work';
            const notes = firstJob.notes;
            const ago = timeAgo(firstJob.assignedAt);

            return (
              <div
                key={firstJob.serviceGroupId || `crew-${groupIdx}`}
                className="border border-purple-600/30 rounded-lg overflow-hidden bg-gray-800/50 cursor-pointer hover:bg-gray-800 transition-colors"
                onClick={() => onEditServiceWork?.(firstJob)}
              >
                {/* Job header */}
                <div className="px-4 py-2.5 border-b border-gray-700/50">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 bg-purple-600/30 text-purple-300 text-[10px] font-bold rounded uppercase tracking-wider flex-shrink-0">
                      SW · {serviceType}
                    </span>
                    <span className="text-white font-medium text-sm truncate">{wellName}</span>
                    {ago && <span className="text-gray-600 text-[10px] flex-shrink-0">{ago}</span>}
                    <span className="flex-1" />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Cancel entire crew job at ${wellName}? This will cancel all ${crewJobs.length} dispatches.`)) {
                          crewJobs.forEach(j => { if (j.id) cancelDispatch(j.id); });
                        }
                      }}
                      className="text-red-400/50 hover:text-red-300 text-xs font-medium flex-shrink-0 transition-colors px-2 py-0.5 rounded hover:bg-red-400/10"
                      title="Cancel entire crew job"
                    >Cancel Job</button>
                    <span className="text-purple-400/60 text-xs flex-shrink-0 ml-1" title="Edit crew">&#9998;</span>
                  </div>
                  {notes && (
                    <div className="text-gray-500 text-xs mt-1 italic truncate">{notes}</div>
                  )}
                  {(firstJob.operator || operatorForBuilderWell(firstJob.wellName, operatorWells || [], firstJob.ndicWellName)) && <div className="text-gray-300 text-xs mt-1 truncate">Operator: {firstJob.operator || operatorForBuilderWell(firstJob.wellName, operatorWells || [], firstJob.ndicWellName)}</div>}
                </div>

                {/* Crew list — each driver with their stage */}
                <div className="px-4 py-2 space-y-1.5">
                  {crewJobs.map(j => (
                    <div key={j.id} className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-full bg-purple-600/30 flex items-center justify-center text-[10px] font-bold text-purple-300 flex-shrink-0">
                        {(j.driverFirstName || j.driverName || '?').charAt(0).toUpperCase()}
                      </div>
                      <span className="text-white text-xs font-medium">{j.driverFirstName || j.driverName}</span>
                      <StageBadge job={j} />
                      {j.invoiceNumber && (
                        <span className="text-gray-500 text-[10px]">#{j.invoiceNumber}</span>
                      )}
                      <span className="flex-1" />
                      <button
                        onClick={(e) => { e.stopPropagation(); j.id && cancelDispatch(j.id); }}
                        className="text-red-400/40 hover:text-red-300 text-[10px] flex-shrink-0 transition-colors"
                        title="Remove from crew"
                      >✕</button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </>
      )}

      {/* Remove / Dismiss Confirmation Modal */}
      {confirmDismissJob && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={(e) => e.stopPropagation()}>
          <div className="bg-gray-800 rounded-lg p-6 max-w-md w-full border border-gray-700 shadow-xl text-white">
            <h3 className="text-lg font-semibold text-white mb-2">Remove Dispatch</h3>
            <p className="text-gray-300 text-sm mb-3">
              Are you sure you want to remove this dispatch? This will dismiss the dispatch record from active operations.
            </p>
            <div className="bg-gray-900/60 border border-gray-700/60 rounded p-3 mb-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Well:</span>
                <span className="text-white font-medium">{confirmDismissJob.ndicWellName || confirmDismissJob.wellName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Driver:</span>
                <span className="text-white">{dispatchDriverDisplayName(confirmDismissJob, drivers || []) || confirmDismissJob.driverName || 'Unassigned'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Status:</span>
                <span className="text-gray-200 capitalize">{confirmDismissJob.status.replace('_', ' ')}</span>
              </div>
              {(confirmDismissJob.invoiceNumber || confirmDismissJob.ticketNumber) && (
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">Ticket/Invoice:</span>
                  <span className="text-gray-200">{confirmDismissJob.invoiceNumber || confirmDismissJob.ticketNumber}</span>
                </div>
              )}
            </div>

            {dismissRequiresCancellation && <p className="mb-4 rounded border border-amber-700 bg-amber-950/40 p-3 text-sm text-amber-200">
              This job has started. Cancel it with a reason before removing its dispatch. Existing ticket and well history must be preserved.
            </p>}
            {!dismissRequiresCancellation && <>
            <label htmlFor="dispatch-dismiss-reason" className="block text-sm text-gray-300 mb-1">Reason (optional)</label>
            <textarea id="dispatch-dismiss-reason" value={dismissReason} onChange={e => setDismissReason(e.target.value)}
              maxLength={1000} rows={3} disabled={dismissSubmitting}
              className="mb-4 w-full rounded border border-gray-600 bg-gray-900 p-2 text-sm text-white focus:outline-none focus:border-blue-500 disabled:opacity-50"
              placeholder="Why is this dispatch being removed?" />
            </>}

            {dismissError && (
              <div className="mb-4 p-2.5 rounded bg-red-900/50 border border-red-700 text-red-200 text-xs">
                Removal failed: {dismissError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={dismissSubmitting}
                onClick={() => {
                  setConfirmDismissJob(null);
                  setDismissError(null);
                }}
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-medium rounded transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={dismissSubmitting || dismissRequiresCancellation}
                onClick={handleExecuteDismiss}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded transition-colors disabled:opacity-50 flex items-center gap-1.5"
              >
                {dismissSubmitting ? 'Removing...' : dismissRequiresCancellation ? 'Cancel job first' : 'Remove Dispatch'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

// ─── Completed Jobs Panel (own tab) ──────────────────────────────────────────

function CompletedJobsPanel({ jobs, drivers, allWells, allDisposals, highlightJobId, onHighlightClear, authenticatedCompanyId, updateCompletedJob }: {
  jobs: DispatchJob[];
  drivers?: ApprovedDriver[];
  allWells?: NdicWell[];
  allDisposals?: NdicWell[];
  highlightJobId?: string | null;
  onHighlightClear?: () => void;
  authenticatedCompanyId?: string | null;
  // Capability-guarded update supplied by the parent (blocks view-only users).
  updateCompletedJob: (dispatchId: string, record: Record<string, unknown>) => Promise<void>;
}) {
  const [driverFilter, setDriverFilter] = useState<string>('all');
  const searchWellStatus = useSearchWellStatus();
  const [searchQuery, setSearchQuery] = useState('');
  const [dateRange, setDateRange] = useState<'today' | '7d' | '30d' | 'custom' | 'all'>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [wellResults, setWellResults] = useState<NdicWell[]>([]);
  const [disposalResults, setDisposalResults] = useState<NdicWell[]>([]);
  const [showWellDropdown, setShowWellDropdown] = useState(false);
  const [showDisposalDropdown, setShowDisposalDropdown] = useState(false);
  const [ticketDetailJobId, setTicketDetailJobId] = useState<string | null>(null);

  // Auto-expand highlighted job from notification deep link
  useEffect(() => {
    if (highlightJobId && jobs.some(j => j.id === highlightJobId)) {
      setExpandedJobId(highlightJobId);
      setDateRange('all'); // Ensure the job is visible regardless of date filter
      // Clear highlight after 5 seconds
      const timer = setTimeout(() => onHighlightClear?.(), 5000);
      return () => clearTimeout(timer);
    }
  }, [highlightJobId, jobs]);
  const [ticketDetailData, setTicketDetailData] = useState<any>(null);
  const [ticketDetailLoading, setTicketDetailLoading] = useState(false);

  // Fetch invoice/ticket data from Firestore for inline viewing.
  // Durable invoiceDocId / ticketDocId first; human numbers only with companyId.
  async function loadTicketDetail(identifier: string, jobId: string, invoiceDocId?: string) {
    if (ticketDetailJobId === jobId) { setTicketDetailJobId(null); return; } // toggle off
    setTicketDetailJobId(jobId);
    setTicketDetailLoading(true);
    try {
      const { collection, query, where, getDocs, doc, getDoc } = await import('firebase/firestore');
      const { getFirestoreDb } = await import('@/lib/firebase');
      const db = getFirestoreDb();
      const job = jobs.find((j) => j.id === jobId);
      const companyId = scopeCompanyId({
        authenticatedCompanyId: authenticatedCompanyId || null,
        jobCompanyId: job?.companyId,
      });
      const plan = planInvoiceLookup({
        invoiceDocId,
        invoiceNumber: identifier,
        companyId,
      });
      if (plan.kind === 'refuse_unscoped') {
        setTicketDetailData(null);
        return;
      }

      let inv: any = null;
      if (plan.kind === 'by_doc_id') {
        const docSnap = await getDoc(doc(db, 'invoices', plan.invoiceDocId));
        if (docSnap.exists() && invoiceBelongsToCompany(docSnap.data(), plan.companyId)) {
          inv = docSnap.data();
        }
      }
      if (!inv && plan.kind === 'by_company_and_number') {
        const q = query(
          collection(db, 'invoices'),
          where('companyId', '==', plan.companyId),
          where('invoiceNumber', '==', plan.invoiceNumber),
        );
        const snap = await getDocs(q);
        const owned = snap.docs.filter((d) => invoiceBelongsToCompany(d.data(), plan.companyId));
        if (owned.length === 1) inv = owned[0].data();
      }

      if (inv) {
        const ticketPlan = planTicketFetch({
          companyId: plan.companyId,
          ticketSummaries: Array.isArray(inv.ticketSummaries) ? inv.ticketSummaries : [],
          ticketNumbers: Array.isArray(inv.tickets) ? inv.tickets : [],
        });
        const tickets: any[] = [];
        if (ticketPlan.kind === 'by_doc_ids') {
          for (const id of ticketPlan.ticketDocIds.slice(0, 10)) {
            const snap = await getDoc(doc(db, 'tickets', id));
            if (snap.exists()) tickets.push({ id: snap.id, ...snap.data() });
          }
        } else if (ticketPlan.kind === 'by_company_and_numbers') {
          const tq = query(
            collection(db, 'tickets'),
            where('companyId', '==', ticketPlan.companyId),
            where('ticketNumber', 'in', ticketPlan.ticketNumbers.slice(0, 10)),
          );
          const tsnap = await getDocs(tq);
          tsnap.forEach((d) => tickets.push({ id: d.id, ...d.data() }));
        }
        setTicketDetailData({
          invoice: inv,
          tickets: filterTicketsForCompany(tickets, plan.companyId),
        });
      } else {
        setTicketDetailData(null);
      }
    } catch (err) {
      console.error('[CompletedJobs] Failed to fetch ticket detail:', err);
      setTicketDetailData(null);
    } finally {
      setTicketDetailLoading(false);
    }
  }

  function startEdit(job: DispatchJob) {
    const completed = toDate(job.completedAt);
    const assigned = toDate(job.assignedAt);
    setEditingJobId(job.id || null);
    setEditForm({
      wellName: job.ndicWellName || job.wellName || '',
      disposal: job.hauledTo || job.disposal || job.disposalName || '',
      totalBBL: String(job.totalBBL || ''),
      notes: job.notes || '',
      operator: job.operator || '',
      invoiceNumber: job.invoiceNumber || '',
      date: completed ? completed.toISOString().split('T')[0] : '',
      startTime: assigned ? assigned.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '',
      stopTime: completed ? completed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '',
    });
  }

  async function saveEdit(jobId: string) {
    setSaving(true);
    try {
      const updates: Record<string, unknown> = {};
      if (editForm.wellName) { updates.ndicWellName = editForm.wellName; updates.wellName = editForm.wellName; }
      if (editForm.disposal !== undefined) { updates.hauledTo = editForm.disposal; updates.disposal = editForm.disposal; }
      if (editForm.totalBBL !== undefined) updates.totalBBL = parseFloat(editForm.totalBBL) || 0;
      if (editForm.notes !== undefined) updates.notes = editForm.notes;
      if (editForm.operator !== undefined) updates.operator = editForm.operator;
      if (editForm.invoiceNumber !== undefined) updates.invoiceNumber = editForm.invoiceNumber;
      await updateCompletedJob(jobId, updates);
      setEditingJobId(null);
    } catch (err: unknown) {
      console.error('Failed to save completed job edit:', err);
      window.alert(`Failed to save dispatch edit. This is a write failure, not a no-op.`);
    } finally {
      setSaving(false);
    }
  }

  function toDate(ts: any): Date | null {
    return dispatchTimestampToDate(ts);
  }

  function getDriverFullName(job: DispatchJob) {
    return dispatchDriverDisplayName(job, drivers || []);
  }

  // Get unique drivers from completed jobs
  const uniqueDrivers = useMemo(() => {
    const map = new Map<string, string>();
    jobs.forEach(j => {
      const key = dispatchDriverGroupKey(j, drivers || []);
      if (!map.has(key)) {
        map.set(key, getDriverFullName(j));
      }
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [jobs, drivers]);

  // Filter + search
  const filtered = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    return jobs.filter(job => {
      // Driver filter
      if (driverFilter !== 'all' && dispatchDriverGroupKey(job, drivers || []) !== driverFilter) return false;

      // Date range filter
      const completed = toDate(job.completedAt);
      if (dateRange === 'today') {
        if (!completed || completed < startOfToday) return false;
      } else if (dateRange === '7d') {
        const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        if (!completed || completed < cutoff) return false;
      } else if (dateRange === '30d') {
        const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        if (!completed || completed < cutoff) return false;
      } else if (dateRange === 'custom') {
        if (!completed) return false;
        if (customFrom) {
          const from = new Date(customFrom + 'T00:00:00');
          if (completed < from) return false;
        }
        if (customTo) {
          const to = new Date(customTo + 'T23:59:59');
          if (completed > to) return false;
        }
      }

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const wellName = (job.ndicWellName || job.wellName || '').toLowerCase();
        const disposal = (job.disposal || job.hauledTo || '').toLowerCase();
        const invoiceNum = (job.invoiceNumber || job.ticketNumber || '').toLowerCase();
        const driverName = getDriverFullName(job).toLowerCase();
        const serviceType = (job.serviceType || '').toLowerCase();
        if (!wellName.includes(q) && !disposal.includes(q) && !invoiceNum.includes(q) && !driverName.includes(q) && !serviceType.includes(q)) return false;
      }

      return true;
    }).sort((a, b) => {
      const aTime = toDate(a.completedAt)?.getTime() || 0;
      const bTime = toDate(b.completedAt)?.getTime() || 0;
      return bTime - aTime;
    });
  }, [jobs, driverFilter, searchQuery, dateRange, customFrom, customTo, drivers]);

  return (
    <div className="space-y-2">
      {/* ── Filter bar ── */}
      <div className="flex items-center gap-2 flex-wrap">
        {/* Driver dropdown */}
        <select
          value={driverFilter}
          onChange={e => setDriverFilter(e.target.value)}
          className="bg-gray-900 border border-gray-700 text-gray-300 text-xs rounded px-2 py-1.5 min-w-[120px]"
        >
          <option value="all">All Drivers</option>
          {uniqueDrivers.map(([hash, name]) => (
            <option key={hash} value={hash}>{name}</option>
          ))}
        </select>

        {/* Search */}
        <div className="relative flex-1 min-w-[140px]">
          <input
            type="text"
            placeholder="Search well, SWD, invoice#..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full bg-gray-900 border border-gray-700 text-gray-300 text-xs rounded px-2 py-1.5 pl-7"
          />
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-600 text-xs">⌕</span>
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 text-xs"
            >×</button>
          )}
        </div>

        {/* Date range pills */}
        <div className="flex items-center bg-gray-900 border border-gray-700 rounded overflow-hidden">
          {(['today', '7d', '30d', 'custom', 'all'] as const).map(range => (
            <button
              key={range}
              onClick={() => setDateRange(range)}
              className={`px-2 py-1 text-[10px] font-medium transition-colors ${
                dateRange === range
                  ? 'bg-green-600 text-white'
                  : 'text-gray-500 hover:text-gray-300 hover:bg-gray-800'
              }`}
            >
              {range === 'today' ? 'Today' : range === '7d' ? '7d' : range === '30d' ? '30d' : range === 'custom' ? 'Custom' : 'All'}
            </button>
          ))}
        </div>
      </div>

      {/* Custom date range inputs */}
      {dateRange === 'custom' && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-gray-500">From</span>
          <input
            type="date"
            value={customFrom}
            onChange={e => setCustomFrom(e.target.value)}
            className="bg-gray-900 border border-gray-700 text-gray-300 text-xs rounded px-2 py-1"
          />
          <span className="text-gray-500">To</span>
          <input
            type="date"
            value={customTo}
            onChange={e => setCustomTo(e.target.value)}
            className="bg-gray-900 border border-gray-700 text-gray-300 text-xs rounded px-2 py-1"
          />
          {(customFrom || customTo) && (
            <button
              onClick={() => { setCustomFrom(''); setCustomTo(''); }}
              className="text-gray-500 hover:text-gray-300 text-xs"
            >Clear</button>
          )}
        </div>
      )}

      {/* ── Count ── */}
      <div className="text-gray-500 text-xs">
        {filtered.length} completed job{filtered.length !== 1 ? 's' : ''}
        {driverFilter !== 'all' || searchQuery || dateRange !== 'today' ? ` (filtered${dateRange === 'custom' && customFrom ? ` from ${customFrom}` : ''}${dateRange === 'custom' && customTo ? ` to ${customTo}` : ''})` : ''}
      </div>

      {/* ── Job list ── */}
      {filtered.length === 0 ? (
        <div className="text-center text-gray-600 py-6 text-sm">
          {jobs.length === 0 ? 'No completed jobs yet' : 'No jobs match filters'}
        </div>
      ) : (
        filtered.map(job => {
          const completed = toDate(job.completedAt);
          const accepted = toDate((job as any).acceptedAt) || toDate(job.assignedAt);
          const assigned = toDate(job.assignedAt);
          const completedStamp = completed ? completed.toLocaleString([], {
            month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
          }) : '';
          const driverName = getDriverFullName(job);
          const loads = job.loadsCompleted || job.loadCount || 1;
          const isExpanded = expandedJobId === job.id;
          const isHighlighted = highlightJobId === job.id;

          return (
            <div
              key={job.id}
              className={`border rounded-lg transition-colors cursor-pointer ${
                isHighlighted
                  ? 'border-cyan-500 bg-cyan-950/30 ring-1 ring-cyan-500/50'
                  : isExpanded
                  ? 'border-green-600/50 bg-gray-800/80'
                  : 'border-gray-700/50 bg-gray-800/50 hover:border-gray-600/50'
              }`}
              onClick={() => setExpandedJobId(isExpanded ? null : (job.id || null))}
            >
              {/* Summary row */}
              <div className="px-4 py-3">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-full bg-green-600/30 flex items-center justify-center flex-shrink-0">
                    <span className="text-green-300 text-xs">✓</span>
                  </div>
                  <JobTypeBadge type={job.jobType} serviceType={job.serviceType} />
                  <span className="text-white font-medium text-sm truncate">{job.ndicWellName || job.wellName}</span>
                  {job.disposal && (
                    <span className="text-cyan-400/60 text-xs truncate">→ {job.disposal}</span>
                  )}
                  <span className="flex-1" />
                  <span className={`text-gray-600 text-xs transition-transform ${isExpanded ? 'rotate-180' : ''}`}>▾</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 ml-8 text-xs text-gray-500">
                  {completedStamp && <span className="font-medium text-gray-200">{completedStamp}</span>}
                  <span>{driverName}</span>
                  {(job.totalBBL || 0) > 0 && <span className="text-blue-400">{job.totalBBL} BBL</span>}
                  {loads > 1 && <span>{loads} load{loads !== 1 ? 's' : ''}</span>}
                  {(job.invoiceNumber || job.ticketNumber) && <span className="text-cyan-400/50">#{job.invoiceNumber || job.ticketNumber}</span>}
                  {job.source === 'driver' && (
                    <span className="px-1.5 py-0.5 bg-gray-700 text-gray-400 rounded text-[10px]">Driver Started</span>
                  )}
                  {job.projectId && (
                    <span className="px-1.5 py-0.5 bg-emerald-700/40 text-emerald-400 rounded text-[10px]">Project</span>
                  )}
                </div>
              </div>

              {/* Expanded detail */}
              {isExpanded && editingJobId === job.id ? (
                /* ── EDIT MODE ── */
                <div className="border-t border-green-600/30 px-4 py-3 space-y-2" onClick={e => e.stopPropagation()}>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div className="relative">
                      <span className="text-gray-500">Well</span>
                      <input value={editForm.wellName || ''} onChange={e => {
                        const v = e.target.value;
                        setEditForm(f => ({ ...f, wellName: v }));
                        if (v.length >= 2 && allWells) {
                          const q = v.toLowerCase();
                          setWellResults(rankWellSearchRows(allWells.filter(w => w.well_name.toLowerCase().includes(q)), v, w => w.well_name, searchWellStatus, 8, w => !w.kind || w.kind === 'WELL'));
                          setShowWellDropdown(true);
                        } else { setShowWellDropdown(false); }
                      }}
                        onFocus={() => { if (wellResults.length > 0) setShowWellDropdown(true); }}
                        onBlur={() => setTimeout(() => setShowWellDropdown(false), 150)}
                        className="w-full bg-gray-900 border border-gray-600 text-white text-xs rounded px-2 py-1.5 mt-0.5" />
                      {showWellDropdown && wellResults.length > 0 && (
                        <div className="absolute z-50 left-0 right-0 mt-0.5 bg-gray-800 border border-gray-600 rounded shadow-lg max-h-36 overflow-y-auto">
                          {wellResults.map((w, i) => (
                            <button key={i} type="button"
                              onMouseDown={() => { setEditForm(f => ({ ...f, wellName: w.well_name, operator: w.operator || f.operator })); setShowWellDropdown(false); }}
                              className="w-full text-left px-2 py-1 text-xs text-gray-200 hover:bg-gray-700 truncate"
                            ><CatalogSearchResult row={w} /></button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="relative">
                      <span className="text-gray-500">Drop-off</span>
                      <input value={editForm.disposal || ''} onChange={e => {
                        const v = e.target.value;
                        setEditForm(f => ({ ...f, disposal: v }));
                        if (v.length >= 2 && allDisposals) {
                          const q = v.toLowerCase();
                          setDisposalResults(rankWellSearchRows(allDisposals.filter(d => d.well_name.toLowerCase().includes(q)), v, d => d.well_name, searchWellStatus, 8, d => d.kind === 'WELL'));
                          setShowDisposalDropdown(true);
                        } else { setShowDisposalDropdown(false); }
                      }}
                        onFocus={() => { if (disposalResults.length > 0) setShowDisposalDropdown(true); }}
                        onBlur={() => setTimeout(() => setShowDisposalDropdown(false), 150)}
                        className="w-full bg-gray-900 border border-gray-600 text-white text-xs rounded px-2 py-1.5 mt-0.5" />
                      {showDisposalDropdown && disposalResults.length > 0 && (
                        <div className="absolute z-50 left-0 right-0 mt-0.5 bg-gray-800 border border-gray-600 rounded shadow-lg max-h-36 overflow-y-auto">
                          {disposalResults.map((d, i) => (
                            <button key={i} type="button"
                              onMouseDown={() => { setEditForm(f => ({ ...f, disposal: d.well_name })); setShowDisposalDropdown(false); }}
                              className="w-full text-left px-2 py-1 text-xs text-gray-200 hover:bg-gray-700 truncate"
                            ><CatalogSearchResult row={d} /></button>
                          ))}
                        </div>
                      )}
                    </div>
                    <label className="block">
                      <span className="text-gray-500">BBLs</span>
                      <input type="number" value={editForm.totalBBL || ''} onChange={e => setEditForm(f => ({ ...f, totalBBL: e.target.value }))}
                        className="w-full bg-gray-900 border border-gray-600 text-white text-xs rounded px-2 py-1.5 mt-0.5" />
                    </label>
                    <label className="block">
                      <span className="text-gray-500">Invoice #</span>
                      <input value={editForm.invoiceNumber || ''} onChange={e => setEditForm(f => ({ ...f, invoiceNumber: e.target.value }))}
                        className="w-full bg-gray-900 border border-gray-600 text-white text-xs rounded px-2 py-1.5 mt-0.5" />
                    </label>
                    <label className="block">
                      <span className="text-gray-500">Operator</span>
                      <input value={editForm.operator || ''} onChange={e => setEditForm(f => ({ ...f, operator: e.target.value }))}
                        className="w-full bg-gray-900 border border-gray-600 text-white text-xs rounded px-2 py-1.5 mt-0.5" />
                    </label>
                    <label className="block">
                      <span className="text-gray-500">Date</span>
                      <input type="date" value={editForm.date || ''} onChange={e => setEditForm(f => ({ ...f, date: e.target.value }))}
                        className="w-full bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded px-2 py-1.5 mt-0.5" />
                    </label>
                    <label className="block">
                      <span className="text-gray-500">Start Time</span>
                      <input type="time" value={editForm.startTime || ''} onChange={e => setEditForm(f => ({ ...f, startTime: e.target.value }))}
                        className="w-full bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded px-2 py-1.5 mt-0.5" />
                    </label>
                    <label className="block">
                      <span className="text-gray-500">Stop Time</span>
                      <input type="time" value={editForm.stopTime || ''} onChange={e => setEditForm(f => ({ ...f, stopTime: e.target.value }))}
                        className="w-full bg-gray-900 border border-gray-600 text-gray-300 text-xs rounded px-2 py-1.5 mt-0.5" />
                    </label>
                  </div>
                  <label className="block text-xs">
                    <span className="text-gray-500">Notes</span>
                    <textarea value={editForm.notes || ''} onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
                      rows={2} className="w-full bg-gray-900 border border-gray-600 text-white text-xs rounded px-2 py-1.5 mt-0.5 resize-none" />
                  </label>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => job.id && saveEdit(job.id)}
                      disabled={saving}
                      className="px-3 py-1 bg-green-600 hover:bg-green-500 text-white text-xs font-medium rounded transition-colors disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      onClick={() => setEditingJobId(null)}
                      className="px-3 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : isExpanded ? (
                /* ── VIEW MODE ── */
                <div className="border-t border-gray-700/50 px-4 py-3 space-y-3">
                  <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
                    <div>
                      <span className="text-gray-500">Driver</span>
                      <div className="text-gray-200">{getDriverFullName(job)}</div>
                    </div>
                    <div>
                      <span className="text-gray-500">Job Type</span>
                      <div className="text-gray-200">
                        {job.jobType === 'pw' ? 'Production Water' : `Service Work${job.serviceType ? ` — ${job.serviceType}` : ''}`}
                        {job.packageId && job.packageId !== 'water-hauling' && (
                          <span className="ml-1 text-gray-500">({job.packageId})</span>
                        )}
                      </div>
                    </div>
                    <div>
                      <span className="text-gray-500">Well</span>
                      <div className="text-gray-200">{job.ndicWellName || job.wellName}</div>
                    </div>
                    <div>
                      <span className="text-gray-500">Drop-off</span>
                      <div className="text-gray-200">{job.hauledTo || job.disposal || job.disposalName || '—'}</div>
                    </div>
                    <div>
                      <span className="text-gray-500">BBLs</span>
                      <div className="text-blue-300 font-medium">{job.totalBBL || '—'}</div>
                    </div>
                    {(job.loadCount || 0) > 1 && (
                      <div>
                        <span className="text-gray-500">Loads</span>
                        <div className="text-gray-200">{job.loadsCompleted || job.loadCount} / {job.loadCount}</div>
                      </div>
                    )}
                    <div>
                      <span className="text-gray-500">{job.invoiceNumber ? 'Invoice #' : 'Ticket #'}</span>
                      <div className="text-cyan-300">{job.invoiceNumber || job.ticketNumber || '—'}</div>
                    </div>
                    {job.operator && (
                      <div>
                        <span className="text-gray-500">Operator</span>
                        <div className="text-gray-200">{job.operator}</div>
                      </div>
                    )}
                    {job.route && (
                      <div>
                        <span className="text-gray-500">Route</span>
                        <div className="text-gray-200">{job.route}</div>
                      </div>
                    )}
                  </div>

                  {/* Timeline */}
                  <div className="border-t border-gray-700/30 pt-2">
                    <div className="text-gray-500 text-[10px] uppercase tracking-wider mb-1.5">Timeline</div>
                    <div className="flex items-center gap-4 text-xs">
                      {(accepted || assigned) && (
                        <div className="flex items-center gap-1.5">
                          <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                          <span className="text-gray-400">{job.source === 'driver' ? 'Created' : accepted ? 'Accepted' : 'Dispatched'}</span>
                          <span className="text-gray-300">{(accepted || assigned)!.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                        </div>
                      )}
                      {completed && (
                        <div className="flex items-center gap-1.5">
                          <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                          <span className="text-gray-400">Completed</span>
                          <span className="text-gray-300">{completed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                        </div>
                      )}
                      {assigned && completed && (
                        <span className="text-gray-600 text-[10px]">
                          ({Math.round((completed.getTime() - assigned.getTime()) / 60000)} min)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Notes */}
                  {job.notes && (
                    <div className="border-t border-gray-700/30 pt-2">
                      <div className="text-gray-500 text-[10px] uppercase tracking-wider mb-1">Notes</div>
                      <div className="text-gray-300 text-xs">{job.notes}</div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="border-t border-gray-700/30 pt-2 flex items-center gap-2">
                    <button
                      onClick={(e) => { e.stopPropagation(); startEdit(job); }}
                      className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded transition-colors"
                    >
                      Edit
                    </button>
                    {(job.invoiceNumber || job.ticketNumber || (job as any).invoiceDocId) && (
                      <button
                        onClick={(e) => { e.stopPropagation(); loadTicketDetail(job.invoiceNumber || job.ticketNumber || '', job.id!, (job as any).invoiceDocId); }}
                        className={`px-3 py-1 text-xs rounded transition-colors ${ticketDetailJobId === job.id ? 'bg-cyan-600 text-white' : 'bg-gray-700 hover:bg-gray-600 text-cyan-400'}`}
                      >
                        {ticketDetailJobId === job.id ? 'Hide Ticket' : 'View Ticket'}
                      </button>
                    )}
                  </div>

                  {/* Inline paper-style ticket detail */}
                  {ticketDetailJobId === job.id && (
                    <div className="mt-3">
                      {ticketDetailLoading ? (
                        <div className="bg-[#FAFAF8] rounded-lg p-6 text-center text-gray-400 text-sm animate-pulse">Loading...</div>
                      ) : ticketDetailData?.invoice ? (
                        <div className="bg-[#FAFAF8] rounded-lg shadow border-l-4 border-yellow-500">
                          <div className="p-4 space-y-0">
                            {/* Header */}
                            <div className="flex items-start justify-between mb-3">
                              <h4 className="text-[#111] font-black text-lg tracking-tight">
                                INVOICE
                              </h4>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border border-gray-400 text-gray-600">
                                {(ticketDetailData.invoice.status || 'closed').toUpperCase()}
                              </span>
                            </div>

                            {/* Invoice # / Date */}
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Invoice #</span>
                              <span className="text-xs text-[#111] font-mono font-semibold">{job.invoiceNumber || job.ticketNumber || '—'}</span>
                            </div>
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Date</span>
                              <span className="text-xs text-[#111]">{ticketDetailData.invoice.date || '--'}</span>
                            </div>

                            {/* Job Details */}
                            <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">JOB DETAILS</h5>
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Operator</span>
                              <span className="text-xs text-[#111] text-right">{ticketDetailData.invoice.operator || '--'}</span>
                            </div>
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Well</span>
                              <span className="text-xs text-[#111] text-right">{ticketDetailData.invoice.wellName || '--'}</span>
                            </div>
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Drop-off</span>
                              <span className="text-xs text-[#111] text-right">{ticketDetailData.invoice.hauledTo || '--'}</span>
                            </div>

                            {/* Driver & Vehicle */}
                            <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">DRIVER & VEHICLE</h5>
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Driver</span>
                              <span className="text-xs text-[#111]">{ticketDetailData.invoice.driver || '--'}</span>
                            </div>
                            <div className="flex items-center justify-between py-1 border-b border-gray-200">
                              <span className="text-xs text-gray-500">Truck #</span>
                              <span className="text-xs text-[#111]">{ticketDetailData.invoice.truckNumber || '--'}</span>
                            </div>
                            {ticketDetailData.invoice.trailer && (
                              <div className="flex items-center justify-between py-1 border-b border-gray-200">
                                <span className="text-xs text-gray-500">Trailer #</span>
                                <span className="text-xs text-[#111]">{ticketDetailData.invoice.trailer}</span>
                              </div>
                            )}

                            {/* Time */}
                            {(ticketDetailData.invoice.startTime || ticketDetailData.invoice.stopTime) && (
                              <>
                                <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">TIME</h5>
                                {ticketDetailData.invoice.startTime && (
                                  <div className="flex items-center justify-between py-1 border-b border-gray-200">
                                    <span className="text-xs text-gray-500">Start</span>
                                    <span className="text-xs text-[#111] font-mono">{ticketDetailData.invoice.startTime}</span>
                                  </div>
                                )}
                                {ticketDetailData.invoice.stopTime && (
                                  <div className="flex items-center justify-between py-1 border-b border-gray-200">
                                    <span className="text-xs text-gray-500">Stop</span>
                                    <span className="text-xs text-[#111] font-mono">{ticketDetailData.invoice.stopTime}</span>
                                  </div>
                                )}
                              </>
                            )}

                            {/* Ticket cards */}
                            <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">LINE ITEMS</h5>
                            {ticketDetailData.tickets.map((t: any, idx: number) => (
                              <div key={idx} className="border border-gray-300 rounded-lg overflow-hidden mb-2">
                                {/* s_t: ticket # is the invoice #, no separate header needed. i_t: show WATER TICKET header per line item */}
                                {ticketDetailData.tickets.length > 1 && (
                                  <div className="flex items-center justify-between px-3 py-1.5 bg-gray-100 border-b border-gray-300">
                                    <span className="text-[10px] font-bold tracking-wide text-red-500">WATER TICKET</span>
                                    <span className="text-[#111] font-mono font-semibold text-xs">#{t.ticketNumber}</span>
                                  </div>
                                )}
                                <div className="px-3 py-2 space-y-0.5">
                                  {t.location && <div className="flex justify-between"><span className="text-[10px] text-gray-500">Pickup</span><span className="text-[10px] text-[#111]">{t.location}</span></div>}
                                  {t.hauledTo && <div className="flex justify-between"><span className="text-[10px] text-gray-500">Drop-off</span><span className="text-[10px] text-[#111]">{t.hauledTo}</span></div>}
                                  {t.timeGauged && <div className="flex justify-between"><span className="text-[10px] text-gray-500">Time Gauged</span><span className="text-[10px] text-[#111]">{t.timeGauged}</span></div>}
                                </div>
                                {/* 5-col: TYPE | PICKUP BBL | DROP-OFF BBL | TOP | BOTTOM.
                                    Mirrored values for normal jobs; diverge for split-ticket chains. */}
                                <div className="grid grid-cols-5 border-t border-gray-300">
                                  <div className="text-center py-1.5 border-r border-gray-300"><div className="text-[8px] text-gray-400 uppercase">TYPE</div><div className="text-xs font-semibold text-[#111] font-mono">{t.type || 'PW'}</div></div>
                                  <div className="text-center py-1.5 border-r border-gray-300"><div className="text-[8px] text-gray-400 uppercase">PICKUP BBL</div><div className="text-xs font-semibold text-[#111] font-mono">{t.pickupBbls != null ? String(t.pickupBbls) : (t.qty || t.bbls || '--')}</div></div>
                                  <div className="text-center py-1.5 border-r border-gray-300"><div className="text-[8px] text-gray-400 uppercase">DROP-OFF BBL</div><div className="text-xs font-semibold text-[#111] font-mono">{t.dropoffBbls != null ? String(t.dropoffBbls) : (t.qty || t.bbls || '--')}</div></div>
                                  <div className="text-center py-1.5 border-r border-gray-300"><div className="text-[8px] text-gray-400 uppercase">TOP</div><div className="text-xs font-semibold text-[#111] font-mono">{t.top || '--'}</div></div>
                                  <div className="text-center py-1.5"><div className="text-[8px] text-gray-400 uppercase">BOTTOM</div><div className="text-xs font-semibold text-[#111] font-mono">{t.bottom || '--'}</div></div>
                                </div>
                                {(t.apiNo || t.legalDesc || t.county || t.hauledToApiNo || t.hauledToLegalDesc) && (
                                  <div className="px-3 py-1.5 border-t border-gray-200 grid grid-cols-2 gap-4">
                                    <div>
                                      <p className="text-[9px] font-semibold text-gray-500 mb-0.5">Pickup</p>
                                      {t.apiNo && <p className="text-[9px] text-gray-400">API# {t.apiNo}</p>}
                                      {t.county && <p className="text-[9px] text-gray-400">County: {t.county}</p>}
                                      {t.legalDesc && <p className="text-[9px] text-gray-400">Legal: {t.legalDesc}</p>}
                                      {t.gpsLat && <p className="text-[9px] text-gray-400">GPS: {Number(t.gpsLat).toFixed(7)}, {Number(t.gpsLng).toFixed(7)}</p>}
                                    </div>
                                    <div>
                                      <p className="text-[9px] font-semibold text-gray-500 mb-0.5">Drop-off</p>
                                      {t.hauledToApiNo && <p className="text-[9px] text-gray-400">API# {t.hauledToApiNo}</p>}
                                      {t.hauledToCounty && <p className="text-[9px] text-gray-400">County: {t.hauledToCounty}</p>}
                                      {t.hauledToLegalDesc && <p className="text-[9px] text-gray-400">Legal: {t.hauledToLegalDesc}</p>}
                                      {t.hauledToGpsLat && <p className="text-[9px] text-gray-400">GPS: {Number(t.hauledToGpsLat).toFixed(7)}, {Number(t.hauledToGpsLng).toFixed(7)}</p>}
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))}

                            {ticketDetailData.tickets.length === 0 && (
                              <div className="text-xs text-gray-400 py-2">No ticket records found</div>
                            )}

                            {/* Notes */}
                            {/* GPS Timeline */}
                            {ticketDetailData.invoice.timeline?.length > 0 && (
                              <>
                                <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">JOB TIMELINE</h5>
                                <div className="space-y-2 ml-1">
                                  {(() => { let arriveIdx = 0; return [...ticketDetailData.invoice.timeline]
                                    .sort((a: any, b: any) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
                                    .map((ev: any, i: number) => {
                                      const t = new Date(ev.timestamp);
                                      const time = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
                                      const dotColor = ev.type === 'depart' || ev.type === 'depart_site' ? 'bg-blue-400'
                                        : ev.type === 'arrive' ? 'bg-green-400'
                                        : ev.type === 'close' ? 'bg-red-400'
                                        : ev.type === 'pause' ? 'bg-yellow-400'
                                        : 'bg-gray-400';
                                      const label = ev.type === 'accept' ? 'Accepted'
                                        : ev.type === 'depart_site' ? 'Loaded / Departure'
                                        : ev.type === 'depart' ? 'Departed'
                                        : ev.type === 'arrive' ? (arriveIdx++ % 2 === 0 ? 'Pickup Arrival' : 'Drop-off Arrival')
                                        : ev.type === 'close' ? 'Job Closed'
                                        : ev.type === 'pause' ? 'Paused'
                                        : ev.type === 'resume' ? 'Resumed'
                                        : ev.type === 'reroute' ? 'Rerouted'
                                        : ev.type;
                                      return (
                                        <div key={i} className="flex items-start gap-2">
                                          <div className={`w-2 h-2 rounded-full mt-1 shrink-0 ${dotColor}`} />
                                          <span className="text-[10px] font-mono text-gray-500 w-14 shrink-0">{time}</span>
                                          <div>
                                            <span className="text-xs font-semibold text-[#111]">{label}</span>
                                            {ev.locationName && <div className="text-[10px] text-gray-400">{ev.locationName}</div>}
                                          </div>
                                        </div>
                                      );
                                    }); })()}
                                </div>
                              </>
                            )}

                            {ticketDetailData.invoice.notes && (
                              <>
                                <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">REMARKS</h5>
                                <p className="text-xs text-[#111] whitespace-pre-wrap">{ticketDetailData.invoice.notes}</p>
                              </>
                            )}

                            {/* Photos — type='jsa' renders as JSA tile after image photos */}
                            {ticketDetailData.invoice.photos?.length > 0 && (() => {
                              const imagePhotos: any[] = [];
                              const jsaPhotos: any[] = [];
                              for (const p of ticketDetailData.invoice.photos) {
                                const t = typeof p === 'object' ? p?.type : '';
                                if (t === 'jsa') jsaPhotos.push(p); else imagePhotos.push(p);
                              }
                              return (
                                <>
                                  <h5 className="text-[#111] font-extrabold text-[10px] tracking-[1.5px] uppercase pt-3 pb-1">PHOTOS ({imagePhotos.length}){jsaPhotos.length > 0 ? ' + JSA' : ''}</h5>
                                  <div className="flex gap-2 overflow-x-auto pb-2">
                                    {imagePhotos.map((photo: any, i: number) => {
                                      let url = typeof photo === 'string' ? photo : photo?.uri;
                                      const loc = typeof photo === 'object' ? photo?.location : '';
                                      const photoType = typeof photo === 'object' ? photo?.type : '';
                                      if (!url) return null;
                                      // Rewrite firebasestorage.googleapis.com URLs — that domain has DNS issues.
                                      // storage.googleapis.com/{bucket}/{path} is reliable.
                                      if (url.includes('firebasestorage.googleapis.com')) {
                                        const m = url.match(/\/o\/(.+?)(\?|$)/);
                                        const bucketM = url.match(/\/b\/([^/]+)\//);
                                        if (m && bucketM) url = `https://storage.googleapis.com/${bucketM[1]}/${decodeURIComponent(m[1])}`;
                                      }
                                      return (
                                        // The completed-job card collapses on outer-row click; stopPropagation
                                        // on the photo anchor prevents click-through from bubbling up and
                                        // collapsing the card behind the new browser tab.
                                        <div key={`img-${i}`} className="flex-shrink-0 text-center" onClick={(e) => e.stopPropagation()}>
                                          <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                                            <img src={url} alt={`Photo ${i + 1}`} className="w-16 h-16 object-cover rounded border border-gray-300 hover:border-yellow-500 transition-colors cursor-pointer" />
                                          </a>
                                          {loc && <p className="text-[8px] text-gray-400 mt-0.5 max-w-[64px] truncate">{photoType === 'pickup' ? '📍' : '📦'} {loc}</p>}
                                        </div>
                                      );
                                    })}
                                    {jsaPhotos.map((photo: any, i: number) => {
                                      let url = typeof photo === 'string' ? photo : photo?.uri;
                                      if (!url) return null;
                                      if (url.includes('firebasestorage.googleapis.com')) {
                                        const m = url.match(/\/o\/(.+?)(\?|$)/);
                                        const bucketM = url.match(/\/b\/([^/]+)\//);
                                        if (m && bucketM) url = `https://storage.googleapis.com/${bucketM[1]}/${decodeURIComponent(m[1])}`;
                                      }
                                      return (
                                        <div key={`jsa-${i}`} className="flex-shrink-0 text-center" onClick={(e) => e.stopPropagation()}>
                                          <a href={url} target="_blank" rel="noopener noreferrer" title="Open Job Safety Analysis PDF" onClick={(e) => e.stopPropagation()}>
                                            <div className="w-16 h-16 rounded border-2 border-yellow-500 bg-yellow-50 hover:bg-yellow-100 transition-colors cursor-pointer flex flex-col items-center justify-center">
                                              <svg className="w-7 h-7 text-yellow-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                                              </svg>
                                              <span className="text-[9px] font-bold text-yellow-700 mt-0.5 tracking-wider">JSA</span>
                                            </div>
                                          </a>
                                          <p className="text-[8px] text-yellow-700 mt-0.5 font-semibold">Tap to open</p>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </>
                              );
                            })()}

                            {/* Totals */}
                            <div className="border-t-2 border-yellow-500 mt-4 pt-2">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-[#111]">Total BBL</span>
                                <span className="text-xs font-semibold text-[#111] font-mono">{ticketDetailData.invoice.totalBBL || '--'}</span>
                              </div>
                              {ticketDetailData.invoice.totalHours > 0 && (
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-[#111]">Total Hours</span>
                                  <span className="text-xs font-semibold text-[#111] font-mono">{ticketDetailData.invoice.totalHours}</span>
                                </div>
                              )}
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-[#111]">Tickets</span>
                                <span className="text-xs font-semibold text-[#111] font-mono">{ticketDetailData.tickets.length}</span>
                              </div>
                            </div>

                            <div className="text-center pt-3 pb-1">
                              <span className="text-[10px] text-gray-400 tracking-wider">WellBuilt Tickets</span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="bg-[#FAFAF8] rounded-lg p-4 text-center text-gray-400 text-xs">No invoice found for #{job.invoiceNumber}</div>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}

// Row for unassigned transfer requests — pulsing orange, driver dropdown for dispatch to assign
function UnassignedTransferRow({ job, drivers, assignTransfer, cancelDispatch }: {
  job: DispatchJob;
  drivers: { key: string; displayName: string; legalName?: string; loginAlias?: string; onShift?: boolean }[];
  assignTransfer?: (jobId: string, driverHash: string, driverName: string) => void;
  cancelDispatch: (id: string) => void;
}) {
  // Pre-select intended driver if Driver A picked someone (pending_approval flow)
  const [selectedHash, setSelectedHash] = useState(job.intendedDriverHash || '');
  const isPendingApproval = job.status === 'pending_approval';

  const handleAssign = () => {
    if (!selectedHash || !job.id || !assignTransfer) return;
    const driver = drivers.find(d => d.key === selectedHash);
    if (driver) assignTransfer(job.id, driver.key, driver.displayName);
  };

  const handleDeny = () => {
    if (!job.id) return;
    if (!confirm('Deny this transfer request? Driver will be returned to the source job.')) return;
    cancelDispatch(job.id);
  };

  return (
    <div className="px-3 py-2 bg-orange-950/40 border border-orange-600/40 rounded text-sm space-y-2">
      <div className="flex items-center gap-2">
        <span className="relative flex h-2.5 w-2.5 flex-shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-orange-500" />
        </span>
        <span className="text-white font-medium truncate">{job.ndicWellName || job.wellName}</span>
        <span className="px-1.5 py-0.5 bg-orange-600/30 text-orange-300 text-xs rounded font-medium">
          Transfer from {job.transferFromDriver}
        </span>
        {isPendingApproval && job.intendedDriverName && (
          <span className="text-gray-400 text-xs">→ requested for {job.intendedDriverName}</span>
        )}
        {job.sourceInvoiceNumber && (
          <span className="text-gray-500 text-xs">Invoice #{job.sourceInvoiceNumber}</span>
        )}
        <span className="flex-1" />
      </div>
      {/* Transfer reason — driver's stated reason for requesting transfer.
          Prominent line so the dispatcher knows context before assigning. */}
      {job.transferReason && (
        <div className="px-2 py-1 bg-amber-700/20 border border-amber-600/40 rounded text-xs text-amber-100">
          <span className="font-semibold mr-1">Reason:</span>{job.transferReason}
        </div>
      )}
      <div className="flex items-center gap-2">
        <span className="text-orange-300 text-xs font-medium">{isPendingApproval ? 'Approve to:' : 'Assign to:'}</span>
        <select
          value={selectedHash}
          onChange={(e) => setSelectedHash(e.target.value)}
          className="flex-1 px-2 py-1 bg-gray-900 border border-gray-700 rounded text-white text-xs focus:outline-none focus:border-orange-500"
        >
          <option value="">Select driver...</option>
          {/* Transfer-approval sub-row: shift dot not resolved in this component's context. */}
          {drivers.map(d => (
            <option key={d.key} value={d.key} title="Shift status unavailable (transfer picker)">{'⚪ '}{operationalDriverName(d)}</option>
          ))}
        </select>
        <button
          onClick={handleAssign}
          disabled={!selectedHash}
          className="px-3 py-1 bg-orange-600 hover:bg-orange-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-xs font-medium rounded transition-colors"
        >
          {isPendingApproval ? 'Approve' : 'Assign'}
        </button>
        <button
          onClick={handleDeny}
          className="px-3 py-1 bg-gray-700 hover:bg-red-700 text-gray-200 hover:text-white text-xs font-medium rounded transition-colors"
          title="Deny transfer request and return Driver A to the source job"
        >
          Deny
        </button>
      </div>
    </div>
  );
}

// ─── Driver Disposal Row (Projects) ──────────────────────────────────────

function DriverDisposalRow({ hash, name, disposal, borderColor, allDisposals, onRemove, onSetDisposal }: {
  hash: string;
  name: string;
  disposal?: { name: string; lat?: number; lng?: number };
  borderColor: string;
  allDisposals: NdicWell[];
  onRemove: () => void;
  onSetDisposal: (disp: { name: string; lat?: number; lng?: number } | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const searchWellStatus = useSearchWellStatus();
  const [search, setSearch] = useState('');
  const results = search.length >= 2 ? rankWellSearchRows(searchDisposals(search, allDisposals, allDisposals.length), search, d => d.well_name, searchWellStatus, 15, d => d.kind === 'WELL') : [];

  return (
    <div className={`bg-gray-900 border ${borderColor} rounded px-3 py-1.5`}>
      <div className="flex items-center justify-between">
        <span className="text-white text-xs">{name}</span>
        <button onClick={onRemove} className="text-red-400/50 hover:text-red-400 text-[10px]">Remove</button>
      </div>
      {!editing ? (
        <button
          onClick={() => { setEditing(true); setSearch(disposal?.name || ''); }}
          className="text-[10px] mt-0.5 text-left w-full"
        >
          {disposal?.name
            ? <span className="text-cyan-400">{disposal.name}</span>
            : <span className="text-gray-500 italic">No drop-off assigned</span>
          }
        </button>
      ) : (
        <div className="mt-1 relative">
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SWD..."
              autoFocus
              className="flex-1 px-2 py-1 bg-gray-800 border border-gray-600 rounded text-white text-[11px] focus:outline-none focus:border-cyan-500"
            />
            {disposal && (
              <button
                onClick={() => { onSetDisposal(null); setEditing(false); setSearch(''); }}
                className="text-red-400 text-[10px] px-1"
              >Clear</button>
            )}
            <button
              onClick={() => { setEditing(false); setSearch(''); }}
              className="text-gray-400 text-[10px] px-1"
            >Done</button>
          </div>
          {results.length > 0 && (
            <div className="absolute z-50 left-0 right-0 top-full mt-1 bg-gray-800 border border-gray-600 rounded max-h-32 overflow-y-auto shadow-lg">
              {results.slice(0, 8).map((d, i) => (
                <button
                  key={i}
                  onClick={() => {
                    onSetDisposal({ name: d.well_name, lat: d.latitude || undefined, lng: d.longitude || undefined });
                    setEditing(false);
                    setSearch('');
                  }}
                  className="block w-full text-left px-2 py-1.5 hover:bg-gray-700 text-[11px]"
                >
                  <CatalogSearchResult row={d} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Projects List Panel ──────────────────────────────────────────────────

function ProjectsListPanel({ projects, dispatches, drivers, onSelect }: {
  projects: Project[];
  dispatches: DispatchJob[];
  drivers: { key: string; displayName: string; legalName?: string }[];
  onSelect: (p: Project) => void;
}) {
  if (projects.length === 0) {
    return (
      <div className="text-center py-12">
        <div className="text-gray-500 text-sm mb-2">No active projects</div>
        <div className="text-gray-600 text-xs">Create a project for long-running jobs like flowback, frac cleanup, or extended campaigns.</div>
      </div>
    );
  }

  function getDriverName(hash: string) {
    const d = drivers.find(dr => dr.key === hash);
    return d?.legalName?.split(' ')[0] || d?.displayName || hash.slice(0, 6);
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-3">
      {projects.map(project => {
        const projectJobs = dispatches.filter((d: any) => d.projectId === project.id);
        const activeJobs = projectJobs.filter(j => ['pending', 'accepted', 'in_progress'].includes(j.status));
        const todayDriverHashes = project.driverSchedule?.[today] || [];
        const daysActive = Math.max(1, Math.ceil((Date.now() - new Date(project.startDate).getTime()) / 86400000));

        return (
          <button
            key={project.id}
            onClick={() => onSelect(project)}
            className="w-full text-left bg-gray-900 border border-gray-700 rounded-lg p-4 hover:border-emerald-600/50 transition-colors"
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <h4 className="text-white font-medium text-sm">{project.name}</h4>
                <span className={`px-1.5 py-0.5 text-[10px] rounded font-bold ${
                  project.status === 'active' ? 'bg-emerald-600/20 text-emerald-400' :
                  project.status === 'paused' ? 'bg-amber-600/20 text-amber-400' :
                  'bg-gray-600/20 text-gray-400'
                }`}>
                  {project.status.toUpperCase()}
                </span>
              </div>
              <span className="text-gray-500 text-xs">{daysActive}d active</span>
            </div>

            <div className="flex items-center gap-3 text-xs text-gray-400 mb-2">
              <span>{project.operatorName}</span>
              <span>·</span>
              <span>{project.wellNames.length ? `${project.wellNames.length} starting site${project.wellNames.length !== 1 ? 's' : ''}` : 'Sites vary by load'}</span>
              {project.projectedEndDate && (
                <>
                  <span>·</span>
                  <span>→ {project.projectedEndDate}</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-3">
              {activeJobs.length > 0 && (
                <span className="px-1.5 py-0.5 bg-blue-600/20 text-blue-400 text-[10px] rounded font-bold">
                  {activeJobs.length} active
                </span>
              )}
              {todayDriverHashes.length > 0 && (
                <div className="flex items-center gap-1">
                  {todayDriverHashes.slice(0, 4).map(hash => (
                    <span key={hash} className="px-1.5 py-0.5 bg-gray-700 text-gray-300 text-[10px] rounded">
                      {getDriverName(hash)}
                    </span>
                  ))}
                  {todayDriverHashes.length > 4 && (
                    <span className="text-gray-500 text-[10px]">+{todayDriverHashes.length - 4}</span>
                  )}
                </div>
              )}
            </div>

            {activeJobs.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {activeJobs.map(job => (
                  <span key={job.id} className="flex items-center gap-1 px-1.5 py-0.5 bg-gray-800 rounded text-[10px]">
                    <span className="text-gray-400">{getDriverName(job.driverHash)}</span>
                    <StageBadge job={job} />
                  </span>
                ))}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ─── Project Detail Panel ─────────────────────────────────────────────────

/** The real project controls inside Live Dispatch. The older ProjectDetailPanel
 * remains mounted only in the legacy workspace, never behind Open Job. */
function LiveDispatchProjectDetails({ project, projectDispatches, projectInvoices, drivers, allDisposals,
  canEdit, invoiceState, dispatchState, shiftDate, onShiftDateChange, onShiftChange, shiftDot,
  onStatusChange, onUpdateProject, onAddDriver, onDispatchLoad }: {
  project: Project; projectDispatches: DispatchJob[]; projectInvoices: ProjectInvoice[];
  drivers: ApprovedDriver[]; allDisposals: NdicWell[]; canEdit: boolean;
  invoiceState: 'idle' | 'loading' | 'ready' | 'error';
  dispatchState: 'idle' | 'loading' | 'ready' | 'error';
  shiftDate: string; onShiftDateChange: (date: string) => void;
  onShiftChange: (driver: ApprovedDriver, date: string, shift: PlannedShift) => Promise<void>;
  shiftDot: (driver: ApprovedDriver) => { symbol: string; title: string };
  onStatusChange: (id: string, status: 'active' | 'paused' | 'completed') => void;
  onUpdateProject: (id: string, patch: Partial<Project>) => void;
  onAddDriver: (hash: string) => void;
  onDispatchLoad: (draft: ProjectLoadDraft, workflow: ServiceWorkWorkflowState) => Promise<void>;
}) {
  const [notes, setNotes] = useState(project.notes || '');
  const [editingNotes, setEditingNotes] = useState(false);
  const [update, setUpdate] = useState('');
  const [updateShift, setUpdateShift] = useState<'day' | 'night'>('day');
  const [addDriver, setAddDriver] = useState('');
  const [addShift, setAddShift] = useState<'day' | 'night'>('day');
  const [draft, setDraft] = useState<ProjectLoadDraft>({ driverHash: '', pickup: '', dropoff: '', loadCount: 1,
    splitTicket: false, pickupBbls: '', deliveryBbls: '' });
  const [workflow, setWorkflow] = useState<ServiceWorkWorkflowState>(() => createServiceWorkWorkflow());
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState('');
  const progress = projectBarrelProgress(project.requiredBarrels, projectInvoices.map(row => row.totalBarrels || 0));
  const ticketCount = projectInvoices.reduce((sum, row) => sum + (row.ticketCount || 0), 0);
  const roster = [...new Set([...(project.dayDriverHashes || []), ...(project.nightDriverHashes || [])])];
  const driverName = (hash: string) => { const driver = drivers.find(row => row.key === hash);
    return driver?.legalName || driver?.displayName || hash; };
  const pushUpdate = () => {
    if (!project.id || !update.trim() || !canEdit) return;
    onUpdateProject(project.id, { updates: [...(project.updates || []), {
      text: update.trim(), author: 'Dispatch', shift: updateShift, timestamp: new Date().toISOString(),
    }] });
    setUpdate('');
  };
  const copySummary = (shift?: 'day' | 'night') => {
    const driverLines = shift === 'day' ? [['Day shift', project.dayDriverHashes || []] as const]
      : shift === 'night' ? [['Night shift', project.nightDriverHashes || []] as const]
        : [['Day shift', project.dayDriverHashes || []] as const, ['Night shift', project.nightDriverHashes || []] as const];
    const lines = [`${project.name} — ${project.operatorName}`,
      `Sites: ${project.wellNames.length ? project.wellNames.join(', ') : 'Chosen per load'}`,
      `Date: ${new Date().toLocaleDateString()}`,
      ...driverLines.map(([label, hashes]) => `${label}: ${hashes.map(driverName).join(', ') || 'None assigned'}`)];
    if (invoiceState === 'ready') lines.push(`Recorded: ${progress.hauled.toLocaleString()} BBL (${projectInvoices.length} invoices)`);
    if (project.notes) lines.push(`Notes: ${project.notes}`);
    void navigator.clipboard.writeText(lines.join('\n'));
  };
  return <div className="dispatch-live-project-details">
    <div className="dispatch-live-metrics" aria-label="Project progress">
      <div><strong>{invoiceState === 'ready' ? progress.hauled.toLocaleString() : '—'}</strong><span>BBL recorded</span></div>
      <div><strong>{progress.required == null ? '—' : progress.required.toLocaleString()}</strong><span>BBL required</span></div>
      <div><strong>{invoiceState !== 'ready' || progress.remaining == null ? '—' : progress.remaining.toLocaleString()}</strong><span>BBL remaining</span></div>
      <div><strong>{invoiceState === 'ready' ? projectInvoices.length : '—'}</strong><span>Invoices</span></div>
      <div><strong>{invoiceState === 'ready' ? ticketCount : '—'}</strong><span>Linked tickets</span></div>
      <div><strong>{roster.length}</strong><span>Roster drivers</span></div>
    </div>
    {invoiceState === 'error' && <p role="alert">Recorded load history is unavailable. Retry by reopening this job.</p>}
    <div className="dispatch-board-drawer-actions">
      <button type="button" onClick={() => copySummary()}>Copy job summary</button>
      {!!project.dayDriverHashes?.length && <button type="button" onClick={() => copySummary('day')}>Copy day shift</button>}
      {!!project.nightDriverHashes?.length && <button type="button" onClick={() => copySummary('night')}>Copy night shift</button>}
      {canEdit && project.id && project.status === 'active' && <><button type="button" onClick={() => onStatusChange(project.id!, 'paused')}>Pause job</button><button type="button" disabled={invoiceState !== 'ready'} title={invoiceState !== 'ready' ? 'Load history must be available before completing this job' : undefined} onClick={() => onStatusChange(project.id!, 'completed')}>Complete job</button></>}
      {canEdit && project.id && project.status === 'paused' && <><button type="button" onClick={() => onStatusChange(project.id!, 'active')}>Resume job</button><button type="button" disabled={invoiceState !== 'ready'} title={invoiceState !== 'ready' ? 'Load history must be available before completing this job' : undefined} onClick={() => onStatusChange(project.id!, 'completed')}>Complete job</button></>}
    </div>
    <section><h3>Job description</h3>
      {editingNotes ? <><textarea aria-label="Job description" value={notes} onChange={event => setNotes(event.target.value)} rows={3} />
        <div className="dispatch-board-drawer-actions"><button type="button" onClick={() => { setNotes(project.notes || ''); setEditingNotes(false); }}>Cancel</button><button type="button" onClick={() => { if (project.id) onUpdateProject(project.id, { notes }); setEditingNotes(false); }}>Save description</button></div></>
        : <><p>{project.notes || 'No description recorded'}</p>{canEdit && <button type="button" onClick={() => setEditingNotes(true)}>Edit description</button>}</>}
    </section>
    <details open><summary>Dispatch activity ({projectDispatches.length})</summary>
      {dispatchState === 'loading' && <p>Loading dispatch activity…</p>}
      {dispatchState === 'error' && <p role="alert">Dispatch activity is unavailable. Retry by reopening this job.</p>}
      {dispatchState === 'ready' && projectDispatches.length ? projectDispatches.map(row => <article key={row.id} className="dispatch-live-activity">
        <strong>{row.ndicWellName || row.wellName}</strong><span>{row.status.replace(/_/g, ' ')}{row.driverStage ? ` · ${row.driverStage.replace(/_/g, ' ')}` : ''}</span>
        <p>{driverName(row.driverHash)}{row.disposal ? ` · ${row.disposal}` : ''}{row.serviceType ? ` · ${row.serviceType}` : ''}</p>
        <small>{remainingDispatchLoads(row)} load(s) remaining{row.invoiceNumber ? ` · invoice #${row.invoiceNumber}` : ''}{row.ticketNumber ? ` · ticket #${row.ticketNumber}` : ''}</small>
      </article>) : dispatchState === 'ready' && <p>No dispatches recorded for this project.</p>}
    </details>
    <details><summary>Plan a project load</summary>
      {canEdit && project.status === 'active' ? <div className="dispatch-live-form">
        <label>Driver<select value={draft.driverHash} onChange={event => setDraft(value => ({ ...value, driverHash: event.target.value, dropoff: project.driverDisposals?.[event.target.value]?.name || value.dropoff }))}><option value="">Select driver</option>{roster.map(hash => <option key={hash} value={hash}>{driverName(hash)}</option>)}</select></label>
        <label>Pickup well / location<input value={draft.pickup} onChange={event => setDraft(value => ({ ...value, pickup: event.target.value }))} list="live-project-pickups" /></label>
        <datalist id="live-project-pickups">{allDisposals.filter(row => !draft.pickup || row.well_name.toLowerCase().includes(draft.pickup.toLowerCase())).slice(0, 40).map((row, index) => <option key={`${row.well_name}-${index}`} value={row.well_name} />)}</datalist>
        <label>Drop-off<input value={draft.dropoff} onChange={event => setDraft(value => ({ ...value, dropoff: event.target.value }))} list="live-project-dropoffs" /></label>
        <datalist id="live-project-dropoffs">{allDisposals.filter(row => !draft.dropoff || row.well_name.toLowerCase().includes(draft.dropoff.toLowerCase())).slice(0, 40).map((row, index) => <option key={`${row.well_name}-${index}`} value={row.well_name} />)}</datalist>
        <label>Loads<input type="number" min={1} max={20} value={draft.loadCount} onChange={event => setDraft(value => ({ ...value, loadCount: Number(event.target.value) }))} /></label>
        {project.jobType !== 'pw' && <label className="dispatch-live-checkbox"><input type="checkbox" checked={draft.splitTicket} onChange={event => setDraft(value => ({ ...value, splitTicket: event.target.checked }))} />Split tickets</label>}
        {draft.splitTicket && <><label>Pickup BBL per load<input inputMode="decimal" value={draft.pickupBbls} onChange={event => setDraft(value => ({ ...value, pickupBbls: event.target.value }))} /></label><label>Planned delivery BBL per load<input inputMode="decimal" value={draft.deliveryBbls} onChange={event => setDraft(value => ({ ...value, deliveryBbls: event.target.value }))} /></label></>}
        {loadError && <p role="alert">{loadError}</p>}
        <button type="button" disabled={sending || !draft.driverHash || !draft.pickup.trim() || (draft.splitTicket && !draft.dropoff.trim())} onClick={async () => {
          setSending(true); setLoadError('');
          try { await onDispatchLoad(draft, workflow); setDraft({ driverHash: draft.driverHash, pickup: '', dropoff: draft.dropoff, loadCount: 1, splitTicket: false, pickupBbls: '', deliveryBbls: '' }); setWorkflow(createServiceWorkWorkflow()); }
          catch (error) { setLoadError(error instanceof Error ? error.message : 'Could not dispatch this load'); }
          finally { setSending(false); }
        }}>{sending ? 'Sending…' : 'Dispatch load'}</button>
      </div> : <p>Load planning is available while this project is active.</p>}
    </details>
    <details><summary>Driver roster ({roster.length})</summary>
      <DispatchDriverPicker title="Shift availability" drivers={drivers.filter(row => roster.includes(row.key))}
        selectedKeys={new Set(roster)} onSelect={() => {}} selection="multiple" disabledSelection
        shiftDate={shiftDate} onShiftDateChange={onShiftDateChange} onShiftChange={onShiftChange}
        shiftDot={shiftDot} readOnlyShifts={!canEdit} />
      {(['day', 'night'] as const).map(shift => <div key={shift}><h3>{shift === 'day' ? 'Day' : 'Night'} shift</h3>{(shift === 'day' ? project.dayDriverHashes || [] : project.nightDriverHashes || []).map(hash => canEdit ? <DriverDisposalRow key={hash} hash={hash} name={driverName(hash)} disposal={project.driverDisposals?.[hash]}
        borderColor="border-slate-600" allDisposals={allDisposals}
        onRemove={() => { if (!project.id) return; const field = shift === 'day' ? 'dayDriverHashes' : 'nightDriverHashes'; onUpdateProject(project.id, { [field]: (project[field] || []).filter(value => value !== hash) }); }}
        onSetDisposal={value => { if (project.id) onUpdateProject(project.id, { [`driverDisposals.${hash}`]: value }); }} />
        : <div key={hash} className="dispatch-live-roster"><span>{driverName(hash)}{project.driverDisposals?.[hash]?.name ? ` · ${project.driverDisposals[hash].name}` : ''}</span></div>)}{!(shift === 'day' ? project.dayDriverHashes || [] : project.nightDriverHashes || []).length && <p>No drivers assigned.</p>}</div>)}
      {canEdit && <div className="dispatch-live-form"><label>Shift<select value={addShift} onChange={event => setAddShift(event.target.value as 'day' | 'night')}><option value="day">Day</option><option value="night">Night</option></select></label><label>Driver<select value={addDriver} onChange={event => setAddDriver(event.target.value)}><option value="">Select driver</option>{drivers.map(row => <option key={row.key} value={row.key}>{row.legalName || row.displayName}</option>)}</select></label><button type="button" disabled={!addDriver} onClick={() => { if (!project.id || !addDriver) return; const field = addShift === 'day' ? 'dayDriverHashes' : 'nightDriverHashes'; const other = addShift === 'day' ? 'nightDriverHashes' : 'dayDriverHashes'; onUpdateProject(project.id, { [field]: [...new Set([...(project[field] || []), addDriver])], [other]: (project[other] || []).filter(value => value !== addDriver) }); if (!roster.includes(addDriver)) onAddDriver(addDriver); setAddDriver(''); }}>Add / move driver</button></div>}
    </details>
    <details><summary>Shift updates ({project.updates?.length || 0})</summary>
      {[...(project.updates || [])].reverse().map((entry, index) => <article key={`${entry.timestamp}-${index}`} className="dispatch-live-activity"><strong>{entry.shift === 'day' ? 'Day' : 'Night'} · {entry.author}</strong><span>{formatDispatchTime(entry.timestamp)}</span><p>{entry.text}</p></article>)}
      {!(project.updates || []).length && <p>No shift updates recorded.</p>}
      {canEdit && <div className="dispatch-live-form"><label>Shift<select value={updateShift} onChange={event => setUpdateShift(event.target.value as 'day' | 'night')}><option value="day">Day</option><option value="night">Night</option></select></label><label>Update<textarea value={update} onChange={event => setUpdate(event.target.value)} rows={3} /></label><button type="button" disabled={!update.trim()} onClick={pushUpdate}>Post update</button></div>}
    </details>
    <details><summary>Recorded load history ({projectInvoices.length})</summary>
      {invoiceState === 'loading' && <p>Loading recorded loads…</p>}
      {invoiceState === 'error' && <p role="alert">Recorded load history is unavailable.</p>}
      {invoiceState === 'ready' && projectInvoices.map(row => <article key={row.id} className="dispatch-live-activity"><strong>{row.invoiceNumber || 'Invoice number unavailable'}</strong><span>{row.status || 'Status unavailable'}</span><p>{row.driverName || 'Driver unavailable'} · {row.wellName || 'Well unavailable'}</p><small>{row.totalBarrels == null ? 'BBL unavailable' : `${row.totalBarrels.toLocaleString()} BBL`} · {row.ticketCount || 0} tickets · {formatDispatchTime(row.createdAt)}</small></article>)}
      {invoiceState === 'ready' && !projectInvoices.length && <p>No recorded loads yet.</p>}
    </details>
  </div>;
}

function ProjectDetailPanel({ project, projectDispatches, projectInvoices, drivers, shiftDate, onShiftDateChange, onShiftChange, shiftDot, readOnlyShifts, allDisposals, cancelDispatch, onStatusChange, onAddDriver, onUpdateProject, onDispatchLoad }: {
  project: Project;
  projectDispatches: DispatchJob[];
  projectInvoices: ProjectInvoice[];
  drivers: ApprovedDriver[];
  shiftDate: string;
  onShiftDateChange: (date: string) => void;
  onShiftChange: (driver: ApprovedDriver, date: string, shift: PlannedShift) => Promise<void>;
  shiftDot: (driver: ApprovedDriver) => { symbol: string; title: string };
  readOnlyShifts?: boolean;
  allDisposals: NdicWell[];
  cancelDispatch: (id: string) => void;
  onStatusChange: (id: string, status: 'active' | 'paused' | 'completed') => void;
  onAddDriver: (hash: string) => void;
  onUpdateProject?: (id: string, data: Partial<Project>) => void;
  onDispatchLoad: (draft: ProjectLoadDraft, workflow: ServiceWorkWorkflowState) => Promise<void>;
}) {
  const [detailTab, setDetailTab] = useState<'activity' | 'history' | 'drivers'>('activity');
  const [addDriverHash, setAddDriverHash] = useState('');
  const [addDriverShift, setAddDriverShift] = useState<'day' | 'night'>('day');
  const [editNotes, setEditNotes] = useState(project.notes || '');
  const [showNotesEdit, setShowNotesEdit] = useState(false);
  const [newUpdate, setNewUpdate] = useState('');
  const [updateShift, setUpdateShift] = useState<'day' | 'night'>('day');
  const [copied, setCopied] = useState(false);
  const [loadDraft, setLoadDraft] = useState<ProjectLoadDraft>({ driverHash: '', pickup: '', dropoff: '', loadCount: 1, splitTicket: false, pickupBbls: '', deliveryBbls: '' });
  const [loadWorkflow, setLoadWorkflow] = useState<ServiceWorkWorkflowState>(() => createServiceWorkWorkflow());
  const [showLoadForm, setShowLoadForm] = useState(false);
  const [loadSending, setLoadSending] = useState(false);
  const [loadError, setLoadError] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const todayDriverHashes = project.driverSchedule?.[today] || [];
  const daysActive = Math.max(1, Math.ceil((Date.now() - new Date(project.startDate).getTime()) / 86400000));

  function getDriverName(hash: string) {
    const d = drivers.find(dr => dr.key === hash);
    return d?.legalName || d?.displayName || hash.slice(0, 6);
  }

  const totalBbls = projectInvoices.reduce((sum, inv) => sum + (inv.totalBarrels || 0), 0);
  const totalLoads = projectInvoices.length;
  const recordedTickets = projectInvoices.reduce((sum, invoice) => sum + (invoice.ticketCount || 0), 0);
  const barrelProgress = projectBarrelProgress(project.requiredBarrels, projectInvoices.map(invoice => invoice.totalBarrels || 0));
  const bblsByDriver = useMemo(() => {
    const map = new Map<string, number>();
    projectInvoices.forEach(inv => {
      const name = inv.driverName || 'Unknown';
      map.set(name, (map.get(name) || 0) + (inv.totalBarrels || 0));
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [projectInvoices]);

  const activeJobs = projectDispatches.filter(j => ['pending', 'accepted', 'in_progress', 'paused'].includes(j.status));
  const completedJobs = projectDispatches.filter(j => j.status === 'completed' || j.status === 'cancelled');

  function generateSummary(shift?: 'day' | 'night') {
    const dayNames = (project.dayDriverHashes || []).map(h => getDriverName(h));
    const nightNames = (project.nightDriverHashes || []).map(h => getDriverName(h));
    const lines = [
      `${project.name} — ${project.operatorName}`,
      `Sites: ${project.wellNames.length ? project.wellNames.join(', ') : 'Chosen per load'}`,
      `Date: ${new Date().toLocaleDateString()}`,
    ];
    if (shift === 'day') {
      lines.push(`Day Shift: ${dayNames.join(', ') || 'None assigned'}`);
    } else if (shift === 'night') {
      lines.push(`Night Shift: ${nightNames.join(', ') || 'None assigned'}`);
    } else {
      if (dayNames.length > 0) lines.push(`Day: ${dayNames.join(', ')}`);
      if (nightNames.length > 0) lines.push(`Night: ${nightNames.join(', ')}`);
    }
    if (totalBbls > 0) lines.push(`Total: ${totalBbls.toLocaleString()} BBL (${totalLoads} loads)`);
    if (project.notes) lines.push(`Notes: ${project.notes}`);
    return lines.join('\n');
  }

  function copySummary(shift?: 'day' | 'night') {
    navigator.clipboard.writeText(generateSummary(shift));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-3">
      {/* Project header */}
      <div className="bg-gray-900 rounded-lg p-4 border border-gray-700">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-white font-semibold text-base">{project.name}</h3>
          <div className="flex items-center gap-1.5">
            {project.status === 'active' && (
              <>
                <button onClick={() => onStatusChange(project.id!, 'paused')} className="px-2 py-1 bg-amber-600/20 text-amber-400 text-[10px] font-bold rounded hover:bg-amber-600/30">PAUSE</button>
                <button onClick={() => onStatusChange(project.id!, 'completed')} className="px-2 py-1 bg-gray-700 text-gray-300 text-[10px] font-bold rounded hover:bg-gray-600">COMPLETE</button>
              </>
            )}
            {project.status === 'paused' && (
              <>
                <button onClick={() => onStatusChange(project.id!, 'active')} className="px-2 py-1 bg-emerald-600/20 text-emerald-400 text-[10px] font-bold rounded hover:bg-emerald-600/30">RESUME</button>
                <button onClick={() => onStatusChange(project.id!, 'completed')} className="px-2 py-1 bg-gray-700 text-gray-300 text-[10px] font-bold rounded hover:bg-gray-600">COMPLETE</button>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3 text-xs text-gray-400">
            <span>{project.operatorName}</span>
            <span>·</span>
            <span>{project.wellNames.length ? project.wellNames.join(', ') : 'Sites chosen per load'}</span>
          </div>
          <div className="flex items-center gap-1">
            {(project.dayDriverHashes || []).length > 0 && (
              <button
                onClick={() => copySummary('day')}
                className="px-2 py-1 bg-amber-600/20 text-amber-400 text-[10px] font-medium rounded hover:bg-amber-600/30 transition-colors"
                title="Copy summary with day shift roster"
              >
                {copied ? '✓' : 'Copy Day'}
              </button>
            )}
            {(project.nightDriverHashes || []).length > 0 && (
              <button
                onClick={() => copySummary('night')}
                className="px-2 py-1 bg-blue-600/20 text-blue-400 text-[10px] font-medium rounded hover:bg-blue-600/30 transition-colors"
                title="Copy summary with night shift roster"
              >
                {copied ? '✓' : 'Copy Night'}
              </button>
            )}
            <button
              onClick={() => copySummary()}
              className="px-2 py-1 bg-gray-700 text-gray-300 text-[10px] font-medium rounded hover:bg-gray-600 transition-colors"
              title="Copy full project summary"
            >
              {copied ? '✓ Copied' : 'Copy All'}
            </button>
          </div>
        </div>
        {(barrelProgress.required !== null || project.plannedLoads) && <div className="mb-3 rounded border border-emerald-800/60 bg-emerald-950/20 px-3 py-2 text-xs text-gray-200">
          {barrelProgress.required !== null && <div><strong>{totalBbls.toLocaleString()} / {barrelProgress.required.toLocaleString()} BBL recorded</strong>
            <span className="ml-2 text-gray-400">{barrelProgress.remaining?.toLocaleString()} BBL remaining</span></div>}
          <div className="mt-1 text-gray-400">{recordedTickets} linked tickets · {totalLoads} recorded invoices{project.plannedLoads ? ` · ${project.plannedLoads} estimated loads` : ''}. Load count does not complete the project.</div>
        </div>}

        {/* Editable job description */}
        {showNotesEdit ? (
          <div className="mb-3">
            <textarea
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-xs resize-y focus:outline-none focus:border-emerald-500 mb-1"
              placeholder="Job description, scope, equipment needed..."
            />
            <div className="flex gap-1 justify-end">
              <button onClick={() => { setShowNotesEdit(false); setEditNotes(project.notes || ''); }}
                className="px-2 py-1 text-gray-400 text-[10px] hover:text-white">Cancel</button>
              <button onClick={() => {
                onUpdateProject?.(project.id!, { notes: editNotes });
                setShowNotesEdit(false);
              }} className="px-2 py-1 bg-emerald-600 text-white text-[10px] rounded hover:bg-emerald-500">Save</button>
            </div>
          </div>
        ) : (
          <div
            className="text-xs text-gray-500 mb-3 italic cursor-pointer hover:text-gray-300 transition-colors"
            onClick={() => setShowNotesEdit(true)}
            title="Click to edit job description"
          >
            {project.notes || 'No description — click to add'}
          </div>
        )}

        <div className="grid grid-cols-4 gap-2">
          <div className="bg-gray-800 rounded px-3 py-2 text-center">
            <div className="text-emerald-400 font-bold text-lg">{totalBbls.toLocaleString()}</div>
            <div className="text-gray-500 text-[10px]">BBLs</div>
          </div>
          <div className="bg-gray-800 rounded px-3 py-2 text-center">
            <div className="text-blue-400 font-bold text-lg">{totalLoads}</div>
            <div className="text-gray-500 text-[10px]">Loads</div>
          </div>
          <div className="bg-gray-800 rounded px-3 py-2 text-center">
            <div className="text-white font-bold text-lg">{daysActive}</div>
            <div className="text-gray-500 text-[10px]">Days</div>
          </div>
          <div className="bg-gray-800 rounded px-3 py-2 text-center">
            <div className="text-amber-400 font-bold text-lg">{todayDriverHashes.length}</div>
            <div className="text-gray-500 text-[10px]">Drivers Today</div>
          </div>
        </div>
      </div>

      {/* Detail tabs */}
      <div className="flex items-center gap-1 border-b border-gray-700 pb-1">
        {(['activity', 'history', 'drivers'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setDetailTab(tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-t transition-colors ${
              detailTab === tab ? 'bg-gray-700 text-white' : 'text-gray-500 hover:text-gray-300'
            }`}
          >
            {tab === 'activity' ? `Activity (${activeJobs.length})` :
             tab === 'history' ? `Pull History (${projectInvoices.length})` :
             `Drivers (${(project.dayDriverHashes || []).length + (project.nightDriverHashes || []).length})`}
          </button>
        ))}
      </div>

      {/* Activity tab */}
      {detailTab === 'activity' && (
        <div className="space-y-2">
          {project.status === 'active' && (
            <div className="rounded-lg border border-emerald-700/40 bg-gray-900 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm text-white font-medium">Assign a project load</div>
                  <div className="text-xs text-gray-400">Choose this load’s driver, pickup and drop-off. The load stays in this project’s activity and totals.</div>
                </div>
                <button type="button" onClick={() => setShowLoadForm(value => !value)}
                  className="px-3 py-1.5 bg-emerald-700 text-white text-xs rounded">
                  {showLoadForm ? 'Hide' : '+ Load'}
                </button>
              </div>
              {showLoadForm && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div>
                        <DispatchDriverPicker title="Driver"
                          drivers={drivers.filter(driver => project.dayDriverHashes?.includes(driver.key) || project.nightDriverHashes?.includes(driver.key))}
                          selection="single" selectedKeys={new Set(loadDraft.driverHash ? [loadDraft.driverHash] : [])}
                          onSelect={hash => setLoadDraft(prev => ({ ...prev, driverHash: hash, dropoff: project.driverDisposals?.[hash]?.name || prev.dropoff }))}
                          shiftDate={shiftDate} onShiftDateChange={onShiftDateChange}
                          onShiftChange={onShiftChange} shiftDot={shiftDot} readOnlyShifts={readOnlyShifts} />
                      </div>
                    </div>
                    <label className="text-xs text-gray-400">Pickup well / location
                      <input value={loadDraft.pickup} onChange={e => setLoadDraft(prev => ({ ...prev, pickup: e.target.value }))}
                        list="project-load-pickups" placeholder="Search or type pickup..."
                        className="block mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                      <datalist id="project-load-pickups">
                        {allDisposals.filter(w => !loadDraft.pickup || w.well_name.toLowerCase().includes(loadDraft.pickup.toLowerCase())).slice(0, 40)
                          .map((w, i) => <option key={`${w.well_name}-${i}`} value={w.well_name} />)}
                      </datalist>
                    </label>
                    <label className="text-xs text-gray-400">Drop-off (optional for a regular job)
                      <input value={loadDraft.dropoff} onChange={e => setLoadDraft(prev => ({ ...prev, dropoff: e.target.value }))}
                        list="project-load-dropoffs" placeholder="Search or type drop-off..."
                        className="block mt-1 w-full px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                      <datalist id="project-load-dropoffs">
                        {allDisposals.filter(w => !loadDraft.dropoff || w.well_name.toLowerCase().includes(loadDraft.dropoff.toLowerCase())).slice(0, 40)
                          .map((w, i) => <option key={`${w.well_name}-${i}`} value={w.well_name} />)}
                      </datalist>
                    </label>
                    <label className="text-xs text-gray-400">Loads
                      <input type="number" min={1} max={20} step={1} value={loadDraft.loadCount}
                        onChange={e => setLoadDraft(prev => ({ ...prev, loadCount: Number(e.target.value) }))}
                        className="block mt-1 w-28 px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                    </label>
                  </div>
                  {project.jobType !== 'pw' && (
                    <label className="flex items-center gap-2 text-xs text-purple-200">
                      <input type="checkbox" checked={loadDraft.splitTicket}
                        onChange={e => setLoadDraft(prev => ({ ...prev, splitTicket: e.target.checked }))} />
                      Split tickets — one A/B family and split ID per load
                    </label>
                  )}
                  {loadDraft.splitTicket && (
                    <div className="flex flex-wrap gap-3">
                      <label className="text-xs text-gray-400">Pickup BBLs per load
                        <input type="text" inputMode="decimal" value={loadDraft.pickupBbls}
                          onChange={e => setLoadDraft(prev => ({ ...prev, pickupBbls: e.target.value }))}
                          className="block mt-1 w-32 px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                      </label>
                      <label className="text-xs text-gray-400">Planned delivery BBLs per load
                        <input type="text" inputMode="decimal" value={loadDraft.deliveryBbls}
                          onChange={e => setLoadDraft(prev => ({ ...prev, deliveryBbls: e.target.value }))}
                          className="block mt-1 w-32 px-3 py-2 bg-gray-800 border border-gray-600 rounded text-white text-sm" />
                      </label>
                    </div>
                  )}
                  {loadError && <div role="alert" className="text-red-300 text-xs">{loadError}</div>}
                  <button type="button" disabled={loadSending || !loadDraft.driverHash || !loadDraft.pickup.trim() || (loadDraft.splitTicket && !loadDraft.dropoff.trim())}
                    onClick={async () => {
                      setLoadSending(true); setLoadError('');
                      try {
                        await onDispatchLoad(loadDraft, loadWorkflow);
                        setLoadDraft({ driverHash: loadDraft.driverHash, pickup: '', dropoff: loadDraft.dropoff, loadCount: 1, splitTicket: false, pickupBbls: '', deliveryBbls: '' });
                        setLoadWorkflow(createServiceWorkWorkflow());
                        setShowLoadForm(false);
                      } catch (error) {
                        setLoadError(error instanceof Error ? error.message : 'Could not dispatch this load');
                      } finally { setLoadSending(false); }
                    }} className="px-4 py-2 bg-emerald-700 text-white text-xs font-medium rounded disabled:opacity-40">
                    {loadSending ? 'Sending...' : `Dispatch ${loadDraft.loadCount} load${loadDraft.loadCount === 1 ? '' : 's'}`}
                  </button>
                </div>
              )}
            </div>
          )}
          {/* Render a shift section */}
          {(['day', 'night'] as const).map(shift => {
            const shiftHashes = shift === 'day' ? (project.dayDriverHashes || []) : (project.nightDriverHashes || []);
            const isDay = shift === 'day';
            const shiftJobs = activeJobs.filter(j => shiftHashes.includes(j.driverHash));
            const shiftCompleted = completedJobs.filter(j => shiftHashes.includes(j.driverHash));
            return (
              <div key={shift}>
                <div className={`flex items-center justify-between mb-1.5 ${shift === 'night' ? 'mt-3 pt-3 border-t border-gray-700' : ''}`}>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${isDay ? 'text-amber-400' : 'text-blue-400'}`}>{shift} Shift</span>
                    <span className="text-gray-600 text-[10px]">({shiftHashes.length} driver{shiftHashes.length !== 1 ? 's' : ''})</span>
                  </div>
                </div>
                {shiftHashes.length === 0 && (
                  <div className="text-gray-600 text-[10px] py-2">No {shift} drivers assigned</div>
                )}
                {shiftJobs.map(job => (
                  <div key={job.id} className={`bg-gray-900 border rounded-lg px-4 py-2.5 mb-1.5 ${isDay ? 'border-amber-600/20' : 'border-blue-600/20'}`}>
                    <div className="flex items-center gap-2">
                      <JobTypeBadge type={job.jobType} serviceType={job.serviceType} />
                      <span className="text-white font-medium text-sm truncate">{job.ndicWellName || job.wellName}</span>
                      {(() => {
                        const remaining = (job.loadCount || 1) - (job.loadsCompleted || 0);
                        return remaining > 1 ? (
                          <span className="px-1.5 py-0.5 bg-yellow-600/30 text-yellow-300 text-[10px] rounded font-bold flex-shrink-0">x{remaining}</span>
                        ) : null;
                      })()}
                      <span className="flex-1" />
                      <StageBadge job={job} />
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs text-gray-400">
                      <span>{getDriverName(job.driverHash)}</span>
                      {job.driverDest && <><span>→</span><span className="text-gray-300">{job.driverDest}</span></>}
                      {job.invoiceNumber && <span className="text-gray-600">#{job.invoiceNumber}</span>}
                      {job.hauledTo && <span className="text-cyan-400/60">→ {job.hauledTo}</span>}
                      <span className="flex-1" />
                      <button onClick={() => {
                        if (!job.id) return;
                        cancelDispatch(job.id);
                        // Also remove from shift roster
                        const field = shift === 'day' ? 'dayDriverHashes' : 'nightDriverHashes';
                        const updated = shiftHashes.filter(h => h !== job.driverHash);
                        onUpdateProject?.(project.id!, { [field]: updated });
                      }} className="text-red-400/50 hover:text-red-400 text-[10px]">Remove</button>
                    </div>
                  </div>
                ))}
                {/* Drivers assigned to shift but no active dispatch */}
                {shiftHashes.filter(h => !shiftJobs.some(j => j.driverHash === h) && !shiftCompleted.some(j => j.driverHash === h)).map(hash => (
                  <div key={hash} className={`bg-gray-900/50 border border-gray-800 rounded-lg px-4 py-2 mb-1.5`}>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-gray-400">{getDriverName(hash)}</span>
                      <span className="text-gray-600 text-[10px]">No dispatch</span>
                      <span className="flex-1" />
                      <button onClick={() => {
                        const field = shift === 'day' ? 'dayDriverHashes' : 'nightDriverHashes';
                        const updated = shiftHashes.filter(h => h !== hash);
                        onUpdateProject?.(project.id!, { [field]: updated });
                      }} className="text-red-400/50 hover:text-red-400 text-[10px]">Remove</button>
                    </div>
                  </div>
                ))}
                {shiftCompleted.length > 0 && shiftCompleted.map(job => (
                  <div key={job.id} className="bg-gray-900/50 border border-gray-800 rounded-lg px-4 py-1.5 mb-1 opacity-50">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-gray-400">{getDriverName(job.driverHash)}</span>
                      <span className="text-gray-600">·</span>
                      <span className="text-gray-500">{job.ndicWellName || job.wellName}</span>
                      <span className="flex-1" />
                      <span className="text-emerald-400/50 text-[10px]">Done</span>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}

          {/* Unassigned dispatches (legacy projects without shift assignment) */}
          {(() => {
            const allShiftHashes = new Set([...(project.dayDriverHashes || []), ...(project.nightDriverHashes || [])]);
            const unassigned = activeJobs.filter(j => !allShiftHashes.has(j.driverHash));
            if (unassigned.length === 0) return null;
            return (
              <div className="mt-2 pt-2 border-t border-gray-700/50">
                <div className="text-gray-500 text-[10px] font-bold uppercase tracking-wider mb-1.5">Unassigned Shift</div>
                {unassigned.map(job => (
                  <div key={job.id} className="bg-gray-900 border border-gray-700 rounded-lg px-4 py-2.5 mb-1.5">
                    <div className="flex items-center gap-2">
                      <JobTypeBadge type={job.jobType} serviceType={job.serviceType} />
                      <span className="text-white font-medium text-sm truncate">{job.ndicWellName || job.wellName}</span>
                      <span className="flex-1" />
                      <StageBadge job={job} />
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs text-gray-400">
                      <span>{getDriverName(job.driverHash)}</span>
                      <span className="flex-1" />
                      <button onClick={() => job.id && cancelDispatch(job.id)} className="text-red-400/50 hover:text-red-400 text-[10px]">Cancel</button>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Shift Updates */}
          <div className="mt-4 pt-3 border-t border-gray-700 flex flex-col">
            <div className="text-gray-400 text-[10px] font-bold uppercase tracking-wider mb-2">Shift Updates</div>
            {/* Messages */}
            <div className="flex-1 overflow-y-auto space-y-1.5 mb-3" style={{ maxHeight: '200px' }}>
              {(project.updates || []).length === 0 && (
                <div className="text-gray-600 text-[10px] py-4 text-center">No updates yet — post one for the next shift</div>
              )}
              {[...(project.updates || [])].reverse().map((u, i) => (
                <div key={i} className="text-xs px-3 py-2 bg-gray-900/60 rounded-lg">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className={`px-1.5 py-0.5 text-[9px] font-bold rounded ${u.shift === 'day' ? 'bg-amber-600/20 text-amber-400' : 'bg-blue-600/20 text-blue-400'}`}>
                      {u.shift === 'day' ? 'DAY' : 'NIGHT'}
                    </span>
                    <span className="text-gray-400">{u.author}</span>
                    <span className="text-gray-600 text-[10px]">{new Date(u.timestamp).toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                  </div>
                  <div className="text-gray-300 whitespace-pre-wrap leading-relaxed">{u.text}</div>
                </div>
              ))}
            </div>
            {/* Input at bottom */}
            <div className="bg-gray-900 border border-gray-700 rounded-lg p-2">
              <div className="flex items-center gap-1.5 mb-1.5">
                <select value={updateShift} onChange={(e) => setUpdateShift(e.target.value as 'day' | 'night')}
                  className="px-2 py-1 bg-gray-800 border border-gray-600 rounded text-white text-[10px] font-medium">
                  <option value="day">Day</option>
                  <option value="night">Night</option>
                </select>
                <span className="flex-1" />
                <button
                  onClick={() => {
                    if (!newUpdate.trim()) return;
                    const update: ProjectUpdate = {
                      text: newUpdate.trim(),
                      author: 'Dispatch',
                      shift: updateShift,
                      timestamp: new Date().toISOString(),
                    };
                    onUpdateProject?.(project.id!, { updates: [...(project.updates || []), update] });
                    setNewUpdate('');
                  }}
                  disabled={!newUpdate.trim()}
                  className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-[10px] font-medium rounded transition-colors"
                >
                  Post
                </button>
              </div>
              <textarea
                value={newUpdate}
                onChange={(e) => setNewUpdate(e.target.value)}
                placeholder="Update for next shift..."
                rows={4}
                className="w-full px-2 py-1.5 bg-gray-800 border border-gray-600 rounded text-white text-xs focus:outline-none focus:border-emerald-500 resize-none"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && newUpdate.trim()) {
                    e.preventDefault();
                    const update: ProjectUpdate = {
                      text: newUpdate.trim(),
                      author: 'Dispatch',
                      shift: updateShift,
                      timestamp: new Date().toISOString(),
                    };
                    onUpdateProject?.(project.id!, { updates: [...(project.updates || []), update] });
                    setNewUpdate('');
                  }
                }}
              ></textarea>
              <div className="text-gray-600 text-[9px] mt-1">Shift+Enter for new line</div>
            </div>
          </div>
        </div>
      )}

      {/* Pull History tab */}
      {detailTab === 'history' && (
        <div className="space-y-1">
          {bblsByDriver.length > 0 && (
            <div className="bg-gray-900 rounded-lg p-3 border border-gray-700 mb-3">
              <div className="text-gray-400 text-[10px] font-bold uppercase tracking-wider mb-2">BBLs by Driver</div>
              <div className="space-y-1">
                {bblsByDriver.map(([name, bbls]) => (
                  <div key={name} className="flex items-center justify-between text-xs">
                    <span className="text-gray-300">{name}</span>
                    <span className="text-emerald-400 font-medium">{bbls.toLocaleString()} BBL</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {projectInvoices.length === 0 && (
            <div className="text-gray-500 text-sm text-center py-4">No tickets yet</div>
          )}
          {projectInvoices.map(inv => {
            const date = inv.createdAt?.toDate?.() || new Date();
            return (
              <div key={inv.id} className="bg-gray-900 border border-gray-700 rounded px-4 py-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-white font-medium">{inv.invoiceNumber || '—'}</span>
                  <span className="text-gray-500">·</span>
                  <span className="text-gray-400">{inv.driverName}</span>
                  <span className="text-gray-500">·</span>
                  <span className="text-gray-400">{inv.wellName}</span>
                  <span className="flex-1" />
                  <span className="text-emerald-400 font-medium">{inv.totalBarrels?.toLocaleString() || '—'} BBL</span>
                </div>
                <div className="flex items-center gap-2 text-[10px] text-gray-500 mt-0.5">
                  <span>{date.toLocaleDateString()} {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  {inv.ticketCount ? <span>· {inv.ticketCount} ticket{inv.ticketCount !== 1 ? 's' : ''}</span> : null}
                  {inv.status && <span>· {inv.status}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Schedule tab */}
      {/* Drivers tab */}
      {detailTab === 'drivers' && (
        <div className="space-y-3">
          {/* Day / Night roster side by side */}
          <div className="grid grid-cols-2 gap-3">
            {/* Day shift */}
            <div>
              <div className="text-amber-400 text-[10px] font-bold uppercase tracking-wider mb-1.5">Day Shift ({(project.dayDriverHashes || []).length})</div>
              <div className="space-y-1">
                {(project.dayDriverHashes || []).map(hash => (
                  <DriverDisposalRow
                    key={hash}
                    hash={hash}
                    name={getDriverName(hash)}
                    disposal={project.driverDisposals?.[hash]}
                    borderColor="border-amber-600/20"
                    allDisposals={allDisposals}
                    onRemove={() => {
                      const updated = (project.dayDriverHashes || []).filter(h => h !== hash);
                      onUpdateProject?.(project.id!, { dayDriverHashes: updated });
                    }}
                    onSetDisposal={(disp) => {
                      onUpdateProject?.(project.id!, { [`driverDisposals.${hash}`]: disp || null });
                    }}
                  />
                ))}
                {(project.dayDriverHashes || []).length === 0 && <div className="text-gray-600 text-[10px] py-2">No day drivers</div>}
              </div>
            </div>
            {/* Night shift */}
            <div>
              <div className="text-blue-400 text-[10px] font-bold uppercase tracking-wider mb-1.5">Night Shift ({(project.nightDriverHashes || []).length})</div>
              <div className="space-y-1">
                {(project.nightDriverHashes || []).map(hash => (
                  <DriverDisposalRow
                    key={hash}
                    hash={hash}
                    name={getDriverName(hash)}
                    disposal={project.driverDisposals?.[hash]}
                    borderColor="border-blue-600/20"
                    allDisposals={allDisposals}
                    onRemove={() => {
                      const updated = (project.nightDriverHashes || []).filter(h => h !== hash);
                      onUpdateProject?.(project.id!, { nightDriverHashes: updated });
                    }}
                    onSetDisposal={(disp) => {
                      onUpdateProject?.(project.id!, { [`driverDisposals.${hash}`]: disp || null });
                    }}
                  />
                ))}
                {(project.nightDriverHashes || []).length === 0 && <div className="text-gray-600 text-[10px] py-2">No night drivers</div>}
              </div>
            </div>
          </div>

          {/* Add / move driver */}
          <div className="flex items-center gap-2 pt-2 border-t border-gray-700/50">
            <select value={addDriverShift} onChange={(e) => setAddDriverShift(e.target.value as 'day' | 'night')}
              className="px-2 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-xs w-20">
              <option value="day">Day</option>
              <option value="night">Night</option>
            </select>
            <select
              value={addDriverHash}
              onChange={(e) => setAddDriverHash(e.target.value)}
              className="flex-1 px-2 py-1.5 bg-gray-900 border border-gray-700 rounded text-white text-xs focus:outline-none focus:border-emerald-500"
            >
              <option value="">Add / move driver...</option>
              {drivers
                .filter(d => {
                  const targetList = addDriverShift === 'day' ? (project.dayDriverHashes || []) : (project.nightDriverHashes || []);
                  return !targetList.includes(d.key);
                })
                .map(d => {
                  const inDay = (project.dayDriverHashes || []).includes(d.key);
                  const inNight = (project.nightDriverHashes || []).includes(d.key);
                  const label = d.legalName || d.displayName;
                  return (
                    <option key={d.key} value={d.key}>
                      {label}{inDay ? ' (day → move)' : inNight ? ' (night → move)' : ''}
                    </option>
                  );
                })}
            </select>
            <button
              onClick={() => {
                if (!addDriverHash) return;
                const targetField = addDriverShift === 'day' ? 'dayDriverHashes' : 'nightDriverHashes';
                const otherField = addDriverShift === 'day' ? 'nightDriverHashes' : 'dayDriverHashes';
                const targetList = (addDriverShift === 'day' ? project.dayDriverHashes : project.nightDriverHashes) || [];
                const otherList = (addDriverShift === 'day' ? project.nightDriverHashes : project.dayDriverHashes) || [];
                const updates: Record<string, any> = {};
                if (otherList.includes(addDriverHash)) {
                  updates[otherField] = otherList.filter(h => h !== addDriverHash);
                }
                if (!targetList.includes(addDriverHash)) {
                  updates[targetField] = [...targetList, addDriverHash];
                }
                if (Object.keys(updates).length > 0) {
                  onUpdateProject?.(project.id!, updates);
                }
                const isNew = !(project.dayDriverHashes || []).includes(addDriverHash) && !(project.nightDriverHashes || []).includes(addDriverHash);
                if (isNew) onAddDriver(addDriverHash);
                setAddDriverHash('');
              }}
              disabled={!addDriverHash}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-700 disabled:text-gray-500 text-white text-xs font-medium rounded transition-colors"
            >
              {addDriverHash && ((project.dayDriverHashes || []).includes(addDriverHash) || (project.nightDriverHashes || []).includes(addDriverHash)) ? 'Move' : 'Add'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Wrap in Suspense for useSearchParams
export default function DispatchPage() {
  return (
    <Suspense fallback={null}>
      <DispatchPageInner />
    </Suspense>
  );
}
