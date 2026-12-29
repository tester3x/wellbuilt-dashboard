'use client';
import { DriverRecurringRoutes } from './DriverRecurringRoutes';

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { assignBoardCrew, boardStaffing, groupActiveBoardJobs, consolidateAvailableBoardJobs, sortBoardDrivers, uniqueBoardJobs, type BoardCrewMember, type BoardDriver, type BoardJob } from '@/lib/dispatchMakeover';

interface Props {
  drivers: BoardDriver[];
  available: BoardJob[];
  active: BoardJob[];
  onChangeLoads?: (input:{anchorId:string;operationId:string;action:'add'|'remove';count:1}) => Promise<void>;
  onRefreshRequests?: () => void;
  onAssignRequest?: (job: BoardJob, loads?: number) => Promise<void>;
  getRequestAssignment?: (job: BoardJob) => { driverName: string; maxLoads: number; reviewReason?: string } | null;
  onDirectAssignRequest?: (job: BoardJob, loads: number) => Promise<void>;
  renderRequestForm?: (job: BoardJob) => ReactNode;
  renderDropoffEditor?: (job: BoardJob) => ReactNode;
  requestError?: string;
  requestModeControl?: ReactNode;
  loading: boolean;
  canAssign: boolean;
  canAddCrew?: boolean;
  canManageCrew?: boolean;
  onAssign: (jobId: string, driverKey: string, loads: number) => Promise<void>;
  onAssignActive?: (jobId: string, driverKey: string, loads: number) => Promise<void>;
  onCrewToggle?: (member: BoardCrewMember) => Promise<void>;
  onCancelActive?: (job: BoardJob) => Promise<void>;
  onOpen: (jobId: string) => void;
  onEdit?: (jobId: string) => void;
  onCreate: () => void;
  onCompleted: () => void;
  canCancel?: boolean;
  onCancel?: (jobId: string, reason: string) => Promise<void>;
  pausedWells?: { wellName: string; name: string; route?: string }[];
  onSetWellPaused?: (wellName: string, paused: boolean) => Promise<void>;
  planningLoadBbls: number;
  canManagePlanningSize: boolean;
  onSavePlanningSize: (size: number) => Promise<void>;
}

function boardUpdateTime(value: unknown): { label: string; old: boolean } | null {
  if (!value) return null;
  const timestamp = value as { toDate?: () => Date; seconds?: number };
  const date = timestamp.toDate?.() || (typeof timestamp.seconds === 'number' ? new Date(timestamp.seconds * 1000) : new Date(value as string | number));
  if (!Number.isFinite(date.getTime())) return null;
  return { label: date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    old: Date.now() - date.getTime() > 60 * 60 * 1000 };
}

function boardStageVisual(code?: string): { icon: string; label: string } {
  switch (code) {
    case 'en_route_pickup': return { icon: '↗', label: 'En route to pickup' };
    case 'on_site_pickup': return { icon: '●', label: 'At pickup' };
    case 'en_route_dropoff': return { icon: '↘', label: 'En route to drop-off' };
    case 'on_site_dropoff': return { icon: '●', label: 'At drop-off' };
    case 'paused': return { icon: 'Ⅱ', label: 'Paused' };
    case 'completed': return { icon: '✓', label: 'Completed' };
    case 'mixed': return { icon: '≋', label: 'Mixed crew stages' };
    case 'in_progress': return { icon: '▶', label: 'In progress · stage unavailable' };
    case 'accepted': return { icon: '◷', label: 'Accepted · stage unavailable' };
    case 'pending_approval': return { icon: '!', label: 'Waiting for approval' };
    case 'pending': return { icon: '◷', label: 'Assigned · waiting' };
    default: return { icon: '—', label: 'Stage unavailable' };
  }
}

type DispatchIconName = 'truck' | 'pumpjack' | 'tanks' | 'level' | 'trend' | 'clock' | 'pin' | 'details' | 'assign';

/** UI-native versions of the pictograms in the owner-approved Dispatch mockup. */
function DispatchIcon({ name }: { name: DispatchIconName }) {
  const paths: Record<DispatchIconName, ReactNode> = {
    truck: <><rect x="3" y="18" width="28" height="16" rx="7" /><path d="M31 23h8l6 6v5H31M7 18v-4h21v4M17 23c-2 3-3 5 0 6 3-1 2-3 0-6Z" /><circle cx="12" cy="37" r="3" /><circle cx="37" cy="37" r="3" /></>,
    pumpjack: <><path d="M3 41h42M11 41l7-18 18-3 7 21M9 17l24-9 5 12-24 8-5-11ZM24 11l-1-5 9-2 3 5M17 34h20M15 27l-3 14" /></>,
    tanks: <><path d="M4 13c0-5 18-5 18 0v25c0 5-18 5-18 0V13Zm0 0c0 5 18 5 18 0m-18 25c0-5 18-5 18 0M26 18c0-4 18-4 18 0v20c0 4-18 4-18 0V18Zm0 0c0 4 18 4 18 0" /></>,
    level: <><rect x="10" y="3" width="25" height="42" rx="2" /><path d="M10 12h10m-10 8h15m-15 8h10m-10 8h15" /></>,
    trend: <><path d="m3 38 13-13 8 7 17-20M31 12h10v10" /></>,
    clock: <><circle cx="24" cy="24" r="19" /><path d="M24 12v13l9 6" /></>,
    pin: <><path d="M24 44s16-17 16-28a16 16 0 1 0-32 0c0 11 16 28 16 28Z" /><circle cx="24" cy="16" r="5" /></>,
    details: <><path d="M10 3h19l9 9v32H10V3Zm19 0v10h9M17 21h14M17 28h14M17 35h10" /></>,
    assign: <><path d="M4 22 44 5 32 43l-8-15-20-6Zm20 6L44 5" /></>,
  };
  return <svg className={`dispatch-icon dispatch-icon-${name}`} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" focusable="false" aria-hidden="true">{paths[name]}</svg>;
}

export function DispatchMakeoverBoard({ drivers, available, pausedWells = [], onSetWellPaused, active, loading, canAssign, canAddCrew, canManageCrew, canCancel, onCancel, onCancelActive, onAssign, onAssignActive, onCrewToggle, onOpen, onEdit, onCreate, onCompleted, planningLoadBbls, canManagePlanningSize, onSavePlanningSize, onRefreshRequests, requestError, onAssignRequest, getRequestAssignment, onDirectAssignRequest, renderRequestForm, renderDropoffEditor, onChangeLoads, requestModeControl }: Props) {
  const [workFilter, setWorkFilter] = useState<'full' | 'partials' | 'all'>('full');
  const [sizeDraft, setSizeDraft] = useState(planningLoadBbls);
  const [sizeSaving, setSizeSaving] = useState(false);
  const [sizeError, setSizeError] = useState('');
  useEffect(() => setSizeDraft(planningLoadBbls), [planningLoadBbls]);
  const [dragged, setDragged] = useState<{ type: 'driver' | 'job'; id: string; driverKeys?: string[] } | null>(null);
  const [selectedDriverKeys, setSelectedDriverKeys] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  function endDrag() { setDragged(null); setDropTarget(null); }
  function leaveTarget(event: DragEvent, id: string) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDropTarget(current => current === id ? null : current);
  }
  const [selection, setSelection] = useState<{ jobId: string; driverKeys: string[] } | null>(null);
  const [loadsInput, setLoadsInput] = useState('1');
  const loadInputRef = useRef<HTMLInputElement>(null);
  const loads = Number(loadsInput);
  const validLoads = /^[1-9]$/.test(loadsInput);
  const [busy, setBusy] = useState(false);
  const [requestBusy, setRequestBusy] = useState<string | null>(null);
  const requestFlight = useRef(false);
  const [requestLoadDrafts, setRequestLoadDrafts] = useState<Record<string, string>>({});
  const [requestActionError, setRequestActionError] = useState('');
  const [error, setError] = useState('');
  const [crewBusy, setCrewBusy] = useState<string | null>(null);
  const [crewError, setCrewError] = useState('');
  const [loadError,setLoadError]=useState('');
  const [loadBusy,setLoadBusy]=useState<string|null>(null);
  const loadFlight=useRef(false);
  const loadRetry=useRef<{anchorId:string;operationId:string;action:'add'|'remove';count:1}|null>(null);
  async function adjustLoads(job:BoardJob,action:'add'|'remove'){
    if (!onChangeLoads || !canAssign || !job.loadControl?.eligible || loadFlight.current) return;
    const anchorId=job.loadControl.anchorId;
    if (action==='remove' && !job.loadControl.removableCount) return;
    const retained=loadRetry.current;
    if (retained && (retained.anchorId!==anchorId || retained.action!==action)){
      setLoadError('Retry the previous load change first.'); return;
    }
    const input=retained || {anchorId,action,count:1 as const,operationId:crypto.randomUUID()};
    loadRetry.current=input;
    loadFlight.current=true; setLoadBusy(job.id); setLoadError('');
    try {await onChangeLoads(input); loadRetry.current=null;}
    catch(cause){setLoadError(cause instanceof Error?cause.message:'Load change not confirmed. Tap again to retry.');}
    finally{loadFlight.current=false;setLoadBusy(null);}
  }
  const [cancelJobId, setCancelJobId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [pauseBusy, setPauseBusy] = useState<string | null>(null);
  const [pauseError, setPauseError] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelActiveJobId, setCancelActiveJobId] = useState<string | null>(null);
  const [cancelActiveBusy, setCancelActiveBusy] = useState(false);
  const [cancelActiveError, setCancelActiveError] = useState('');
  const orderedDrivers = sortBoardDrivers(drivers);
  const work = uniqueBoardJobs(available).filter(job => job.id.startsWith('chat:') || !job.wellFacts || workFilter === 'all'
    || (workFilter === 'full' ? (job.wellFacts.availableLoads ?? 0) > 0
      : (job.wellFacts.availableLoads ?? 0) === 0 && (job.wellFacts.pullableBarrels ?? 0) > 0))
    .sort((a, b) => Number(b.id.startsWith('chat:')) - Number(a.id.startsWith('chat:')) || (a.id.startsWith('chat:') && b.id.startsWith('chat:') ? (b.chatRequestedAt || 0) - (a.chatRequestedAt || 0) : 0) || (workFilter === 'partials'
      ? (a.wellFacts?.route || '').localeCompare(b.wellFacts?.route || '') || a.title.localeCompare(b.title)
      : (a.priority ?? 99) - (b.priority ?? 99) || a.title.localeCompare(b.title)));
  function renderAvailableCancel(job: BoardJob) {
    if (!canCancel || !onCancel) return null;
    return <button type="button" className="dispatch-cancel-available" aria-label={'Cancel ' + job.title} disabled={requestBusy === job.id} onClick={() => {
      setCancelJobId(job.id);
      setCancelReason('');
      setCancelError('');
    }}>Cancel</button>;
  }
  async function changeWellPause(wellName: string, paused: boolean) {
    if (!onSetWellPaused || pauseBusy) return;
    setPauseBusy(wellName);
    setPauseError('');
    try { await onSetWellPaused(wellName, paused); }
    catch (cause) { setPauseError(cause instanceof Error ? cause.message : 'Pause change was not saved.'); }
    finally { setPauseBusy(null); }
  }
  function renderWellPause(job: BoardJob) {
    if (!onSetWellPaused) return null;
    return <button type="button" className="dispatch-pause-available" aria-label={'Pause ' + job.title}
      disabled={!!pauseBusy} onClick={() => void changeWellPause(job.id.slice(5), true)}>Pause</button>;
  }
  function renderChatActions(job: BoardJob) {
    const form = renderRequestForm?.(job);
    if (form) return <div className="card-actions dispatch-request-actions">
      <button type="button" onClick={() => onOpen(job.id)}><DispatchIcon name="details" /> Details</button>
      {form}
      {renderAvailableCancel(job)}
    </div>;
    const draft = requestLoadDrafts[job.id] ?? String(job.chatRequestedLoads ?? '');
    const count = Number(draft);
    const validCount = Number.isInteger(count) && count >= 1 && count <= 20;
    const assignment = getRequestAssignment?.(job);
    const maxLoads = assignment?.maxLoads ?? 0;
    const showDirect = maxLoads > 0 && !!onDirectAssignRequest;
    const direct = showDirect && validCount && count <= maxLoads;
    return <div className="card-actions dispatch-request-actions">
      {assignment && <button type="button" onClick={() => onOpen(job.id)}><DispatchIcon name="details" /> Details</button>}
      {showDirect && <label>Loads <input type="number" min={1} max={20} value={draft} disabled={!canAssign || !!requestBusy}
        onChange={event => setRequestLoadDrafts(previous => ({ ...previous, [job.id]: event.target.value }))} /></label>}
      <button type="button" className="dispatch-request-submit" disabled={!!requestBusy || (direct && !canAssign)} onClick={async () => {
        if (requestFlight.current) return;
        if (!assignment || !onAssignRequest || !canAssign) {
          onOpen(job.id);
          return;
        }
        requestFlight.current = true;
        setRequestBusy(job.id);
        setRequestActionError('');
        try {
          if (direct && onDirectAssignRequest) {
            await onDirectAssignRequest(job, count);
            setRequestLoadDrafts(previous => {
              const next = { ...previous };
              delete next[job.id];
              return next;
            });
          } else {
            await onAssignRequest(job, validCount ? count : undefined);
          }
        }
        catch (cause) { setRequestActionError(cause instanceof Error ? cause.message : 'Assignment could not be confirmed'); }
        finally { requestFlight.current = false; setRequestBusy(null); }
      }}><DispatchIcon name="assign" /> <span>{requestBusy === job.id ? (direct ? 'Assigning…' : 'Opening…') : direct ? `Assign to ${assignment?.driverName}` : 'Review'}</span></button>
      {renderAvailableCancel(job)}
      {assignment?.reviewReason && <span className="dispatch-request-reason">{assignment.reviewReason}</span>}
    </div>;
  }
  const availableCards = consolidateAvailableBoardJobs(work);
  const activeJobs = groupActiveBoardJobs(active);
  const selectedDrivers = selection?.driverKeys.map(key => orderedDrivers.find(driver => driver.key === key)).filter((driver): driver is BoardDriver => !!driver) || [];
  const selectedJob = [...work, ...activeJobs].find(job => job.id === selection?.jobId);
  const activeSelection = activeJobs.some(job => job.id === selection?.jobId);
  const cancelJob = work.find(job => job.id === cancelJobId);
  const cancelActiveJob = activeJobs.find(job => job.id === cancelActiveJobId);
  const cancelLaterLoads = cancelActiveJob?.kind === 'production' &&
    !!cancelActiveJob.crewMembers?.some(member => member.productionCancellation !== 'cancel_queued');
  useEffect(() => {
    if (!selection) return;
    loadInputRef.current?.focus();
    loadInputRef.current?.select();
  }, [selection?.jobId]);

  async function confirmCancel() {
    if (!cancelJob || !canCancel || !onCancel || cancelBusy) return;
    setCancelBusy(true); setCancelError('');
    try { await onCancel(cancelJob.id, cancelReason.trim()); setCancelJobId(null); setCancelReason(''); }
    catch (cause) { setCancelError(cause instanceof Error ? cause.message : 'Cancellation failed. Refresh and retry.'); }
    finally { setCancelBusy(false); }
  }

  async function confirmCancelActive() {
    if (!cancelActiveJob || !canManageCrew || !onCancelActive || cancelActiveBusy) return;
    setCancelActiveBusy(true); setCancelActiveError('');
    try { await onCancelActive(cancelActiveJob); setCancelActiveJobId(null); }
    catch (cause) { setCancelActiveError(cause instanceof Error ? cause.message : 'Could not stop this job. Refresh and review the crew.'); }
    finally { setCancelActiveBusy(false); }
  }

  function select(jobId: string, driverKeys: string[]) {
    const selected = [...new Set(driverKeys)];
    const chosen = selected.map(key => orderedDrivers.find(row => row.key === key));
    const job = [...work, ...activeJobs].find(row => row.id === jobId);
    const activeJob = activeJobs.some(row => row.id === jobId);
    if (!(activeJob ? canAddCrew && onAssignActive : canAssign) || !selected.length || chosen.some(driver => !driver?.eligible || driver.activeJobs > 0) || !job || job.assignable === false) return;
    setLoadsInput('1'); setError(''); setSelection({ jobId, driverKeys: selected });
  }
  function toggleDriver(key: string) {
    const driver = orderedDrivers.find(row => row.key === key);
    if (!driver?.eligible || driver.activeJobs > 0 || !(canAssign || canAddCrew)) return;
    setSelectedDriverKeys(previous => previous.includes(key) ? previous.filter(value => value !== key) : [...previous, key]);
  }
  function beginDrag(event: DragEvent, type: 'driver' | 'job', id: string) {
    const driverKeys = type === 'driver' ? selectedDriverKeys.includes(id) ? selectedDriverKeys : [id] : undefined;
    if (type === 'driver' && !selectedDriverKeys.includes(id)) setSelectedDriverKeys([id]);
    setDropTarget(null); setDragged({ type, id, driverKeys }); event.dataTransfer.setData('text/plain', `${type}:${id}`);
    event.dataTransfer.effectAllowed = 'link';
  }
  function drop(event: DragEvent, type: 'driver' | 'job', id: string) {
    event.preventDefault();
    if (dragged && dragged.type !== type) select(type === 'job' ? id : dragged.id,
      type === 'driver' ? selectedDriverKeys.includes(id) ? selectedDriverKeys : [id] : dragged.driverKeys || [dragged.id]);
    endDrag();
  }
  async function confirmAssignment() {
    if (!selection || !selectedJob || busy) return;
    if (!validLoads) { setError('Enter 1–9 loads.'); loadInputRef.current?.focus(); return; }
    if (selectedDrivers.length !== selection.driverKeys.length || selectedDrivers.some(driver => !driver.eligible || driver.activeJobs > 0)) {
      setError('One or more selected drivers are unavailable or already working. Refresh the roster and remove them before assigning.'); return;
    }
    if (selectedJob.assignable === false || (activeSelection ? !canAddCrew || !onAssignActive : !canAssign)) {
      setError('This job can no longer accept this assignment. Refresh the board.'); return;
    }
    setBusy(true); setError('');
    const result = await assignBoardCrew(selection.driverKeys, async key => {
      const save = () => (activeSelection ? onAssignActive! : onAssign)(selection.jobId, key, loads);
      try { await save(); }
      catch (cause) {
        const code = String((cause as { code?: unknown })?.code || '');
        if (/permission-denied|invalid-argument|failed-precondition|already-exists|not-found|unauthenticated/.test(code)) throw cause;
        // The governed writer retains this driver's operation ID and dispatch ID on uncertain responses.
        await save();
      }
    });
    if (result.saved.length) setSelectedDriverKeys(previous => previous.filter(key => !result.saved.includes(key)));
    if (result.remaining.length) {
      setSelection({ ...selection, driverKeys: result.remaining });
      const failed = orderedDrivers.find(driver => driver.key === result.remaining[0]);
      setError(`${result.saved.length ? `${result.saved.length} assigned. ` : ''}Assignment not confirmed for ${failed?.name || 'the remaining driver'}. Check the job card before trying again.`);
    } else { setSelection(null); setError(''); }
    setBusy(false);
  }
  async function toggleCrew(member: BoardCrewMember) {
    if (!onCrewToggle || crewBusy || !member.removable) return;
    setCrewBusy(member.dispatchId); setCrewError('');
    try { await onCrewToggle(member); }
    catch (cause) { setCrewError(cause instanceof Error ? cause.message : 'Crew change could not be saved. Refresh and retry.'); }
    finally { setCrewBusy(null); }
  }

  return <div className="dispatch-makeover" aria-label="Dispatch live board">
    <div className="dispatch-makeover-title"><div><p className="dispatch-eyebrow">OPERATIONS / LIVE DISPATCH</p><h1>Dispatch command board</h1><p>Drivers, available work, and current commitments in one view.</p></div>
      <div className="dispatch-makeover-actions"><button type="button" onClick={onCompleted}>Completed</button><button type="button" className="primary" onClick={onCreate} disabled={!canAssign}>+ Create job</button></div></div>
    <div className="dispatch-available-toolbar" role="group" aria-label="Available work filters">
      <strong>Available work</strong>
      {(['full', 'partials', 'all'] as const).map(value => <button key={value} type="button" aria-pressed={workFilter === value} onClick={() => setWorkFilter(value)}>{value === 'full' ? 'Full loads' : value === 'partials' ? 'Partials' : 'All'}</button>)}
      <label>Company planning load <input type="number" min={50} max={300} step={1} value={sizeDraft} disabled={!canManagePlanningSize || sizeSaving} onChange={event => setSizeDraft(Number(event.target.value))} /> BBL</label>
      {canManagePlanningSize && sizeDraft !== planningLoadBbls && <button type="button" disabled={sizeSaving || !Number.isInteger(sizeDraft) || sizeDraft < 50 || sizeDraft > 300} onClick={async () => { setSizeSaving(true); setSizeError(''); try { await onSavePlanningSize(sizeDraft); } catch (cause) { setSizeError(cause instanceof Error ? cause.message : 'Could not save planning size.'); } finally { setSizeSaving(false); } }}>Save</button>}
      {sizeError && <span role="alert">{sizeError}</span>}
      {requestModeControl}
      {onRefreshRequests && <button type="button" onClick={onRefreshRequests}>Refresh driver requests</button>}
      {requestError && <span role="alert">{requestError}</span>}
      {requestActionError && <span role="alert">{requestActionError}</span>}
      {pauseError && <span role="alert">{pauseError}</span>}
      {pausedWells.length > 0 && <details className="dispatch-paused-wells">
        <summary>Paused Available Work ({pausedWells.length})</summary>
        <ul>{pausedWells.map(well => <li key={well.wellName}>
          <div><strong>{well.name}</strong>{well.route && <small>{well.route}</small>}</div>
          <button type="button" aria-label={'Resume ' + well.name} disabled={!onSetWellPaused || !!pauseBusy}
            onClick={() => void changeWellPause(well.wellName, false)}>Resume</button>
        </li>)}</ul>
      </details>}
    </div>
    <div className="dispatch-makeover-columns">
      <section className="dispatch-makeover-panel drivers" aria-label="Drivers"><header><h2><DispatchIcon name="truck" /> Drivers <small>({orderedDrivers.length})</small></h2><p className="dispatch-driver-selection-status" role="status"><span className={selectedDriverKeys.length ? 'selected-count' : ''}>{selectedDriverKeys.length ? selectedDriverKeys.length + ' Selected' : `${orderedDrivers.filter(row => row.eligible && row.onShift && !row.activeJobs).length} available · ${orderedDrivers.filter(row => row.eligible && !row.onShift && !row.shiftUnknown && !row.activeJobs).length} pre-assign`}</span>{selectedDriverKeys.length > 0 && <button type="button" aria-label="Clear driver selection" onClick={() => setSelectedDriverKeys([])}>× Clear</button>}</p></header>
        {loading ? <p role="status">Loading driver roster…</p> : orderedDrivers.map(driver => <article key={driver.key} data-driver-state={!driver.onShift || !driver.eligible ? 'off' : driver.activeJobs ? 'assigned' : 'ready'} data-drop-target={dropTarget === `driver:${driver.key}`} draggable={(canAssign || canAddCrew) && driver.eligible && !driver.activeJobs} onDragStart={event => beginDrag(event, 'driver', driver.key)} onDragEnd={endDrag} onDragOver={event => { if (dragged?.type === 'job' && driver.eligible && !driver.activeJobs) { event.preventDefault(); event.dataTransfer.dropEffect = 'link'; setDropTarget(`driver:${driver.key}`); } }} onDragLeave={event => leaveTarget(event, `driver:${driver.key}`)} onDrop={event => { if (dragged?.type === 'job' && driver.eligible && !driver.activeJobs) drop(event, 'driver', driver.key); }} className={`dispatch-makeover-card driver-card${selectedDriverKeys.includes(driver.key) ? ' selected' : ''}`}>
          <button type="button" className="dispatch-driver-select" aria-pressed={selectedDriverKeys.includes(driver.key)} aria-label={`${selectedDriverKeys.includes(driver.key) ? 'Deselect' : 'Select'} ${driver.name}`} disabled={!(canAssign || canAddCrew) || !driver.eligible || !!driver.activeJobs} onClick={() => toggleDriver(driver.key)}>
          <div className="dispatch-driver-identity">
            <span className="dispatch-driver-check" aria-hidden="true">{selectedDriverKeys.includes(driver.key) ? '✓' : ''}</span>
            <strong className="dispatch-driver-name" title={driver.name}>{driver.name}</strong>
            <span className="dispatch-driver-status">{driver.serviceHold ? (driver.onShift ? 'Unavailable · SW' : driver.shiftUnknown ? 'SW · shift unknown' : 'Off shift · SW')
              : driver.shiftUnknown ? (driver.activeJobs ? 'Assigned · shift unknown' : 'Shift unknown')
              : driver.onShift && driver.availabilityNote === 'Availability unknown' ? driver.availabilityNote
              : driver.pendingPwOnly && driver.eligible ? 'No current haul'
              : driver.activeJobs ? driver.onShift ? 'On job' : 'Assigned · off shift'
              : !driver.eligible ? (driver.onShift ? 'Unavailable' : 'Off shift · unavailable') : driver.onShift ? 'Available' : 'Off shift · pre-assign'}</span>
          </div>
          {(driver.eligible || driver.serviceHold) && driver.activeJobs > 0 && <>
            <p>{driver.currentWork || 'Current job unavailable'}{driver.currentStage ? ' · ' + driver.currentStage : ''}{driver.destination ? ' · ' + driver.destination : ''}</p>
            <small>{[driver.stageUpdatedAt && boardUpdateTime(driver.stageUpdatedAt)?.label,
              !driver.serviceHold && driver.onShift && driver.availabilityNote,
              driver.queuedJobs ? driver.queuedJobs + ' queued' : ''].filter(Boolean).join(' · ')}</small>
          </>}
          </button>
          <DriverRecurringRoutes routes={driver.recurring} onCard/>
        </article>)}
      </section>
      <section className="dispatch-makeover-panel available" aria-label="Available work"><header><h2><DispatchIcon name="pumpjack" /> Available Work <small>({availableCards.length})</small></h2><span>{workFilter === 'full' ? 'Full loads' : workFilter === 'partials' ? 'Partials' : 'All work'}</span></header>
        {loading ? <p role="status">Loading available work…</p> : availableCards.length ? availableCards.map(job => <article key={job.id} data-work-type={job.id.startsWith('chat:') ? 'request' : job.id.startsWith('project:') ? 'saved' : 'suggestion'} draggable={canAssign && job.assignable !== false} onDragStart={event => beginDrag(event, 'job', job.id)} onDragEnd={endDrag} data-drop-target={dropTarget === job.id && dragged?.type === 'driver'} onDragOver={event => { if (canAssign && dragged?.type === 'driver' && job.assignable !== false) { event.preventDefault(); event.dataTransfer.dropEffect = 'link'; setDropTarget(job.id); } }} onDragLeave={event => leaveTarget(event, job.id)} onDrop={event => { if (canAssign && job.assignable !== false) drop(event, 'job', job.id); }} className="dispatch-makeover-card job-card">
          {!job.wellFacts && <div className="card-top"><strong>{job.title}</strong><span>{job.id.startsWith('chat:') ? 'Driver requested · review' : job.id.startsWith('project:') ? 'Saved job' : 'Ready'}</span></div>}
          {job.id.startsWith('project:') && <div className="dispatch-available-project-facts">
            <span>{job.pickup ? `Pickup: ${job.pickup}` : 'Pickup chosen during planning'}</span>
            <span>{job.requiredBarrels != null ? `Target: ${job.requiredBarrels} BBL` : 'Target BBL not set'}</span>
            <span>{job.estimatedLoads != null ? `Planned: ${job.estimatedLoads} loads` : 'Load plan not set'}</span>
            <span>{job.requestedDrivers != null ? `${job.requestedDrivers} drivers requested` : 'Crew target not set'}</span>
          </div>}
          {job.wellFacts ? <div className="dispatch-available-compact" data-urgency={job.chatWellDown ? 'verify' : job.wellFacts.measurementStale ? 'verify' : job.wellFacts.nearFull ? 'near-full' : job.wellFacts.availableLoads === 0 ? 'partial' : 'ready'}>
            <div className="dispatch-available-identity"><span className="dispatch-well-icon"><DispatchIcon name="pumpjack" /></span><div className="dispatch-available-name"><strong title={job.title}>{job.title}</strong><small><DispatchIcon name="pin" /> <span title={job.wellFacts.route}>{job.wellFacts.route}</span></small></div></div>
            <div className="dispatch-available-summary" data-kind={job.chatWellDown ? 'status' : 'estimate'}>
              {job.chatWellDown ? <>
                <strong>Marked down</strong>
                <span>{job.wellFacts.pullableBarrels == null ? 'Barrels unknown' : `${Math.floor(job.wellFacts.pullableBarrels)} BBL`}</span>
                {job.wellFacts.pullableBarrels != null && <b>At last reading</b>}
              </> : <>
                <b>Est. available</b>
                <strong>{job.wellFacts.availableLoads == null ? '—' : `${job.wellFacts.availableLoads} ${job.wellFacts.availableLoads === 1 ? 'Load' : 'Loads'}`}</strong>
                {job.wellFacts.pullableBarrels != null && <span>{Math.floor(job.wellFacts.pullableBarrels)} BBL</span>}
              </>}
            </div>
            <div className="dispatch-available-reading">
              <span><b><DispatchIcon name="level" /> {job.chatWellDown ? 'Last measured:' : 'Level:'}</b> {job.wellFacts.measuredLevel} <small>({job.wellFacts.measuredAge})</small></span>
              {job.wellFacts.tankCount != null && <span><DispatchIcon name="tanks" /> Tanks: {job.wellFacts.tankCount}</span>}
              {!job.chatWellDown && <>
                {job.wellFacts.readyThreshold !== 'Unavailable' && <span className="threshold-fact">Pull at: {job.wellFacts.readyThreshold}</span>}
                {job.wellFacts.estimatedLevel && <span>Est. level: {job.wellFacts.estimatedLevel}</span>}
              </>}
            </div>
            {!job.chatWellDown && (job.wellFacts.trend !== 'Inflow projection unavailable' || job.wellFacts.readyAge) &&
              <div className="dispatch-available-forecast">
                {job.wellFacts.trend !== 'Inflow projection unavailable' && <span><DispatchIcon name="trend" /> {job.wellFacts.trend}</span>}
                {job.wellFacts.readyAge && <span><DispatchIcon name="clock" /> Ready {job.wellFacts.readyAge}</span>}
              </div>}
            {!job.chatWellDown && <div className="dispatch-available-meta">
              {job.wellFacts.estimatedAtMs ? `Estimate as of ${boardUpdateTime(job.wellFacts.estimatedAtMs)?.label || 'time unavailable'}` : 'Current estimate unavailable'}
              {job.wellFacts.measurementStale && ' · Verify current level'}
            </div>}
            {job.id.startsWith('chat:') ? renderChatActions(job) : <div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}><DispatchIcon name="details" /> Details</button>{job.assignable === false
              ? <button type="button" onClick={() => onOpen(job.id)}>Plan crew</button>
              : <button type="button" disabled={!canAssign || !orderedDrivers.some(row => row.eligible && !row.activeJobs)} onClick={() => { const chosen = selectedDriverKeys.length ? selectedDriverKeys : orderedDrivers.filter(row => row.eligible && !row.activeJobs).slice(0, 1).map(row => row.key); select(job.id, chosen); }}><DispatchIcon name="assign" /> Assign</button>}{renderWellPause(job)}</div>}
          </div> : <p>{job.subtitle || 'Ready for dispatch'}</p>}
          {dropTarget === job.id && dragged?.type === 'driver' && <small className="dispatch-drop-hint">Drop {dragged.driverKeys?.length || 1} driver{(dragged.driverKeys?.length || 1) === 1 ? '' : 's'} to assign</small>}
          {job.id.startsWith('chat:') && job.wellFacts && <p className="dispatch-available-requester">{job.subtitle}</p>}
          {renderDropoffEditor?.(job)}
          {job.id.startsWith('chat:') && job.chatReviewReason && <p role="status">Automatic assignment held: {job.chatReviewReason.replace(/_/g,' ')}</p>}
          {job.id.startsWith('chat:') && !job.wellFacts && renderChatActions(job)}
          {!job.wellFacts && !job.id.startsWith('chat:') && <div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}>Details</button>{canCancel && onCancel && job.id.startsWith('project:') && <button type="button" className="dispatch-cancel-saved" onClick={() => { setCancelJobId(job.id); setCancelReason(''); setCancelError(''); }}>Cancel saved job</button>}{job.assignable === false
            ? <button type="button" onClick={() => onOpen(job.id)}>Plan crew</button>
            : <button type="button" disabled={!canAssign || !orderedDrivers.some(row => row.eligible && !row.activeJobs)} onClick={() => { const chosen = selectedDriverKeys.length ? selectedDriverKeys : orderedDrivers.filter(row => row.eligible && !row.activeJobs).slice(0, 1).map(row => row.key); select(job.id, chosen); }}>Assign</button>}{job.id.startsWith('well:') && renderWellPause(job)}</div>}
        </article>) : <p className="empty">No work waiting for a driver.</p>}
      </section>
      <section className="dispatch-makeover-panel active" aria-label="Active jobs"><header><h2><DispatchIcon name="details" /> Active jobs</h2><span>{activeJobs.length} {activeJobs.length === 1 ? "job" : "jobs"}</span></header>
        {loadError && <p role="alert" className="dispatch-coverage-warning">{loadError}</p>}
        {crewError && <p role="alert" className="dispatch-coverage-warning">{crewError}</p>}
        {loading ? <p role="status">Loading active jobs…</p> : activeJobs.length ? activeJobs.map(job => <article key={job.id} className="dispatch-makeover-card active-card" data-stage={job.stageCode || 'unknown'} data-kind={job.kind} data-drop-target={dropTarget === job.id && dragged?.type === 'driver'} draggable={!!(job.assignable !== false && canAddCrew && onAssignActive)} onDragStart={event => beginDrag(event, 'job', job.id)} onDragEnd={endDrag} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) onEdit?.(job.id); }} onDragOver={event => { if (dragged?.type === 'driver' && job.assignable !== false && canAddCrew && onAssignActive) { event.preventDefault(); event.dataTransfer.dropEffect = 'link'; setDropTarget(job.id); } }} onDragLeave={event => leaveTarget(event, job.id)} onDrop={event => { if (job.assignable !== false && canAddCrew && onAssignActive) drop(event, 'job', job.id); }}>
          <div className="card-top"><strong>{job.title}{job.recurringRoute && <span className="ml-2 whitespace-nowrap text-xs text-amber-300" title="Driver keeps this route · Read only">DRV ∞</span>}</strong><span className="dispatch-active-kind">{job.kind === 'production' ? 'Production water' : 'Service work'}</span></div>
          {job.id.startsWith('haul:') && <div className="dispatch-haul-legs" aria-label="Multi-haul pickup legs">
            {job.crewMembers?.map(member => <div key={member.dispatchId}><strong>{member.pickup || 'Pickup unavailable'}</strong><span>{member.stage || 'Stage unavailable'} · Actual BBL {member.actualBarrels == null ? 'pending' : member.actualBarrels}</span><small>{member.ticketNumber ? `Ticket #${member.ticketNumber}` : 'Ticket not assigned'} · {member.invoiceNumber ? `Invoice #${member.invoiceNumber}` : 'Invoice not assigned'}</small></div>)}
          </div>}
          <div className="dispatch-active-stage"><strong><span aria-hidden="true">{boardStageVisual(job.stageCode).icon}</span> {boardStageVisual(job.stageCode).label}</strong><span>{job.loadsCompleted ?? '—'} / {job.loadsAssigned ?? '—'} loads completed</span></div>
          {job.loadControl && <div aria-label="Load count controls" style={{display:'flex',alignItems:'center',justifyContent:'center',gap:10,margin:'4px 0'}}>
            <button type="button" aria-label="Add one load" title="Add one separate load" disabled={!canAssign || !onChangeLoads || !job.loadControl.eligible || !!loadBusy} style={{minWidth:36,minHeight:32}} onClick={()=>void adjustLoads(job,'add')}>+</button>
            <span aria-live="polite" style={{fontVariantNumeric:'tabular-nums'}}>{job.loadControl.count}</span>
            <button type="button" aria-label="Remove one unstarted load" title="Remove an unstarted load only" disabled={!canAssign || !onChangeLoads || !job.loadControl.eligible || !job.loadControl.removableCount || !!loadBusy} style={{minWidth:36,minHeight:32}} onClick={()=>void adjustLoads(job,'remove')}>&minus;</button>
          </div>}
          <div className="dispatch-active-facts">
            <div><b>Pickup / current job</b><span>{job.pickup || job.title}</span></div>
            <div><b>Drop-off</b><span>{job.dropoff || 'Not recorded'}</span></div>
            <div><b>Current direction</b><span>{job.destination ? `Toward ${job.destination}` : 'Destination not reported'}</span></div>
            <div><b>Loads</b><span>{job.loadsCompleted ?? '—'} completed · {job.loads ?? '—'} remaining · {job.loadsAssigned ?? '—'} assigned</span></div>
          </div>
          <p className="dispatch-active-update">{job.stageUpdatedAt && boardUpdateTime(job.stageUpdatedAt)
            ? `Stage updated ${boardUpdateTime(job.stageUpdatedAt)!.label}${boardUpdateTime(job.stageUpdatedAt)!.old ? ' · over 1 hour old' : ''}`
            : 'Stage update time unavailable'}</p>
          {job.needsDriver && <p className="dispatch-coverage-warning" role="status">Needs driver / replacement · remaining work exceeds committed future crew</p>}
          <div className="dispatch-makeover-crew" aria-label="Assigned crew">{job.crewMembers?.length ? (
            job.kind === 'production' ? [...new Set(job.crewMembers.map(member => member.name))].map(name => {
              const stopping = job.crewMembers!.find(member => member.name === name && member.removalState === 'after_current_load');
              return <div className="dispatch-crew-row" key={name}>
                <strong title={name}>{name}</strong>
                {stopping && <small>Finishing last load</small>}
                {stopping?.productionCancellation === 'undo' && canManageCrew && onCrewToggle &&
                  <button type="button" disabled={!!crewBusy} onClick={() => void toggleCrew(stopping)}>Undo planned stop</button>}
              </div>;
            }) : job.crewMembers.map(member => {
              const finishing = member.removalState === 'after_current_load';
              const action = finishing ? 'Undo removal' : member.untouched ? 'Remove from crew' : 'Remove after current load';
              return <div className="dispatch-crew-row" key={member.dispatchId}>
                <strong title={member.name}>{member.name}</strong>
                {finishing ? <small>Finishing last load</small> : job.stageCode === 'mixed' && member.stage && <small>{member.stage}</small>}
                {canManageCrew && onCrewToggle && member.removable &&
                  <button type="button" disabled={!!crewBusy} aria-label={`${action} for ${member.name}`} onClick={() => void toggleCrew(member)}>{action}</button>}
              </div>;
            })
          ) : (job.crew?.length ? job.crew : ['Driver pending']).map(name =>
            <div className="dispatch-crew-row" key={name}><strong title={name}>{name}</strong></div>)}</div>
          {job.requestedDrivers != null && <p className={boardStaffing(job).belowTarget ? 'dispatch-staffing-short' : 'dispatch-staffing'} role="status">{boardStaffing(job).assigned} assigned / {job.requestedDrivers} requested drivers{boardStaffing(job).belowTarget ? ' · needs staffing' : ''}</p>}
          <small>{job.requiredBarrels ? `${job.requiredBarrels} BBL required · ` : ''}{job.remainingBarrels != null ? `${job.hauledBarrels} BBL hauled · ${job.remainingBarrels} BBL remaining` : job.requiredBarrels ? 'Hauled BBL unavailable' : ''}{job.coverageUnknown ? ' · Crew coverage needs review' : ''}</small>
          <div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}>Open job</button>{job.id.startsWith('project:') && onEdit && <button type="button" onClick={() => onEdit(job.id)}>Edit job</button>}{job.assignable !== false && (onAssignActive ? <button type="button" disabled={!canAddCrew || !orderedDrivers.some(row => row.eligible && !row.activeJobs)} onClick={() => { const chosen = selectedDriverKeys.length ? selectedDriverKeys : orderedDrivers.filter(row => row.eligible && !row.activeJobs).slice(0, 1).map(row => row.key); select(job.id, chosen); }}>{job.kind === 'production' ? 'Assign same well' : 'Add driver'}</button> : <button type="button" disabled title="Crew lifecycle backend release is pending">Add driver · unavailable</button>)}{canManageCrew && onCancelActive && job.crewMembers?.length &&
            (job.kind === 'production' ? job.crewMembers.some(member => member.productionCancellation === 'cancel_queued' || member.productionCancellation === 'finish_current')
              : job.crewMembers.every(member => member.removable) && job.crewMembers.some(member => member.removalState !== 'after_current_load')) &&
            <button type="button" className="dispatch-cancel-active" onClick={() => { setCancelActiveJobId(job.id); setCancelActiveError(''); }}>
              {job.kind === 'production' && job.crewMembers.some(member => member.productionCancellation !== 'cancel_queued') ? 'Cancel remaining loads' : 'Cancel job'}
            </button>}</div>
        </article>) : <p className="empty">Assigned work appears here.</p>}
      </section>
    </div>
    {selection && selectedJob && selectedDrivers.length > 0 && <div className="dispatch-assign-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setSelection(null); }}><div role="dialog" aria-modal="true" aria-labelledby="dispatch-assign-title" className="dispatch-assign-dialog assignment-dialog">
      <h2 id="dispatch-assign-title">{activeSelection ? selectedJob.kind === 'production' ? 'Assign same well to' : 'Add drivers to' : 'Assign drivers to'} {selectedJob.title}</h2><p>{selectedDrivers.length} selected: {selectedDrivers.map(driver => driver.name).join(', ')}</p>
      {selectedDrivers.some(driver => !driver.onShift) && <p role="status">Pre-assignment: this job is sent as pending. The driver can accept when ready; assigning does not start their shift.</p>}
      {activeSelection && <p>{selectedJob.requiredBarrels ? `${selectedJob.requiredBarrels} BBL required · ` : ''}{selectedJob.estimatedLoads ? `${selectedJob.estimatedLoads} estimated total loads · ` : ''}{selectedJob.kind === 'production' ? 'Each driver gets a separate production-water assignment for this well.' : 'Each driver gets a new governed dispatch on this service job.'}</p>}
      {selectedDrivers.some(driver => driver.activeJobs > 0) && <p className="warning">A selected driver is busy. Queue next is not available until the driver ticket workflow supports it. Choose free drivers for immediate assignment.</p>}
      {error && <p role="alert" className="warning">{error}</p>}
      <div className="assignment-controls"><label className="assignment-loads">Loads<input ref={loadInputRef} type="text" inputMode="numeric" pattern="[1-9]" value={loadsInput} onKeyDown={event => {
        if (/^[0-9]$/.test(event.key)) { event.preventDefault(); if (event.key !== '0') setLoadsInput(event.key); }
        else if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void confirmAssignment(); }
      }} onChange={event => {
        const digit = [...event.target.value].reverse().find(character => /^[1-9]$/.test(character));
        if (digit) setLoadsInput(digit);
        else if (!event.target.value) setLoadsInput('');
      }} onFocus={event => event.currentTarget.select()} aria-invalid={!validLoads} aria-describedby="assignment-loads-hint" /></label>
        <div className="dialog-actions assignment-actions"><button type="button" disabled={busy} onClick={() => setSelection(null)}>Cancel</button><button type="button" className="primary" disabled={busy || !validLoads || selectedDrivers.some(driver => driver.activeJobs > 0)} onClick={confirmAssignment}>{busy ? 'Assigning…' : activeSelection ? selectedJob.kind === 'production' ? 'Assign same well' : 'Add to job' : 'Assign now'}</button></div></div>
      <small id="assignment-loads-hint" className="assignment-loads-hint">1–9 loads · Enter to assign</small>
    </div></div>}
    {cancelJob && <div className="dispatch-assign-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !cancelBusy) setCancelJobId(null); }}><div role="dialog" aria-modal="true" aria-labelledby="dispatch-cancel-title" className="dispatch-assign-dialog">
      <h2 id="dispatch-cancel-title">Cancel {cancelJob.title}?</h2>
      <p>{cancelJob.id.startsWith('chat:') ? 'This cancels the outstanding request and any repeats. The original messages remain in chat.'
        : 'This removes an unassigned saved job from Available Work and retains its canceled history. If a driver was assigned while this dialog was open, cancellation will be refused.'}</p>
      <label>Reason (optional)<textarea value={cancelReason} maxLength={500} onChange={event => setCancelReason(event.target.value)} rows={3} /></label>
      {cancelError && <p role="alert" className="warning">{cancelError}</p>}
      <div className="dialog-actions"><button type="button" disabled={cancelBusy} onClick={() => setCancelJobId(null)}>Keep job</button><button type="button" className="primary" disabled={cancelBusy} onClick={() => void confirmCancel()}>{cancelBusy ? 'Canceling…' : 'Confirm cancellation'}</button></div>
    </div></div>}
    {cancelActiveJob && <div className="dispatch-assign-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !cancelActiveBusy) setCancelActiveJobId(null); }}><div role="dialog" aria-modal="true" aria-labelledby="dispatch-cancel-active-title" className="dispatch-assign-dialog">
      <h2 id="dispatch-cancel-active-title">{cancelLaterLoads ? `Cancel remaining loads for ${cancelActiveJob.title}?` : `Cancel ${cancelActiveJob.title}?`}</h2>
      <p>{cancelActiveJob.kind === 'production'
        ? 'Unstarted loads are cancelled. Any load already underway stays assigned, and completed tickets stay in history.'
        : 'Untouched assignments cancel now. Drivers already on a load finish that load, then leave this job. Completed loads and ticket history remain.'}</p>
      {cancelActiveError && <p role="alert" className="warning">{cancelActiveError}</p>}
      <div className="dialog-actions"><button type="button" disabled={cancelActiveBusy} onClick={() => setCancelActiveJobId(null)}>Keep job</button><button type="button" className="primary" disabled={cancelActiveBusy} onClick={() => void confirmCancelActive()}>{cancelActiveBusy ? 'Saving…' : 'Confirm cancellation'}</button></div>
    </div></div>}
  </div>;
}
