'use client';

import { useState, type DragEvent } from 'react';
import { assignBoardCrew, boardStaffing, groupActiveBoardJobs, sortBoardDrivers, uniqueBoardJobs, type BoardCrewMember, type BoardDriver, type BoardJob } from '@/lib/dispatchMakeover';

interface Props {
  drivers: BoardDriver[];
  available: BoardJob[];
  active: BoardJob[];
  loading: boolean;
  canAssign: boolean;
  canAddCrew?: boolean;
  canManageCrew?: boolean;
  onAssign: (jobId: string, driverKey: string, loads: number) => Promise<void>;
  onAssignActive?: (jobId: string, driverKey: string, loads: number) => Promise<void>;
  onCrewToggle?: (member: BoardCrewMember) => Promise<void>;
  onOpen: (jobId: string) => void;
  onEdit?: (jobId: string) => void;
  onCreate: () => void;
  onCompleted: () => void;
  canCancel?: boolean;
  onCancel?: (jobId: string, reason: string) => Promise<void>;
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

export function DispatchMakeoverBoard({ drivers, available, active, loading, canAssign, canAddCrew, canManageCrew, canCancel, onCancel, onAssign, onAssignActive, onCrewToggle, onOpen, onEdit, onCreate, onCompleted }: Props) {
  const [dragged, setDragged] = useState<{ type: 'driver' | 'job'; id: string; driverKeys?: string[] } | null>(null);
  const [selectedDriverKeys, setSelectedDriverKeys] = useState<string[]>([]);
  const [selection, setSelection] = useState<{ jobId: string; driverKeys: string[] } | null>(null);
  const [loads, setLoads] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [crewBusy, setCrewBusy] = useState<string | null>(null);
  const [crewError, setCrewError] = useState('');
  const [cancelJobId, setCancelJobId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const orderedDrivers = sortBoardDrivers(drivers);
  const work = uniqueBoardJobs(available).sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99) || a.title.localeCompare(b.title));
  const activeJobs = groupActiveBoardJobs(active);
  const selectedDrivers = selection?.driverKeys.map(key => orderedDrivers.find(driver => driver.key === key)).filter((driver): driver is BoardDriver => !!driver) || [];
  const selectedJob = [...work, ...activeJobs].find(job => job.id === selection?.jobId);
  const activeSelection = activeJobs.some(job => job.id === selection?.jobId);
  const cancelJob = work.find(job => job.id === cancelJobId);

  async function confirmCancel() {
    if (!cancelJob || !canCancel || !onCancel || cancelBusy) return;
    setCancelBusy(true); setCancelError('');
    try { await onCancel(cancelJob.id, cancelReason.trim()); setCancelJobId(null); setCancelReason(''); }
    catch (cause) { setCancelError(cause instanceof Error ? cause.message : 'Cancellation failed. Refresh and retry.'); }
    finally { setCancelBusy(false); }
  }

  function select(jobId: string, driverKeys: string[]) {
    const selected = [...new Set(driverKeys)];
    const chosen = selected.map(key => orderedDrivers.find(row => row.key === key));
    const job = [...work, ...activeJobs].find(row => row.id === jobId);
    const activeJob = activeJobs.some(row => row.id === jobId);
    if (!(activeJob ? canAddCrew && onAssignActive : canAssign) || !selected.length || chosen.some(driver => !driver?.eligible || !driver.onShift) || !job || job.assignable === false) return;
    setLoads(1); setError(''); setSelection({ jobId, driverKeys: selected });
  }
  function toggleDriver(key: string) {
    const driver = orderedDrivers.find(row => row.key === key);
    if (!driver?.eligible || !driver.onShift || !(canAssign || canAddCrew)) return;
    setSelectedDriverKeys(previous => previous.includes(key) ? previous.filter(value => value !== key) : [...previous, key]);
  }
  function beginDrag(event: DragEvent, type: 'driver' | 'job', id: string) {
    const driverKeys = type === 'driver' ? selectedDriverKeys.includes(id) ? selectedDriverKeys : [id] : undefined;
    if (type === 'driver' && !selectedDriverKeys.includes(id)) setSelectedDriverKeys([id]);
    setDragged({ type, id, driverKeys }); event.dataTransfer.setData('text/plain', `${type}:${id}`);
    event.dataTransfer.effectAllowed = 'link';
  }
  function drop(event: DragEvent, type: 'driver' | 'job', id: string) {
    event.preventDefault();
    if (dragged && dragged.type !== type) select(type === 'job' ? id : dragged.id,
      type === 'driver' ? selectedDriverKeys.includes(id) ? selectedDriverKeys : [id] : dragged.driverKeys || [dragged.id]);
    setDragged(null);
  }
  async function confirmAssignment() {
    if (!selection || !selectedJob || busy) return;
    if (selectedDrivers.length !== selection.driverKeys.length || selectedDrivers.some(driver => !driver.eligible || !driver.onShift || driver.activeJobs > 0)) {
      setError('One or more selected drivers are unavailable or already working. Refresh the roster and remove them before assigning.'); return;
    }
    if (selectedJob.assignable === false || (activeSelection ? !canAddCrew || !onAssignActive : !canAssign)) {
      setError('This job can no longer accept this assignment. Refresh the board.'); return;
    }
    setBusy(true); setError('');
    const result = await assignBoardCrew(selection.driverKeys, key => (activeSelection ? onAssignActive! : onAssign)(selection.jobId, key, loads));
    if (result.saved.length) setSelectedDriverKeys(previous => previous.filter(key => !result.saved.includes(key)));
    if (result.remaining.length) {
      setSelection({ ...selection, driverKeys: result.remaining });
      const failed = orderedDrivers.find(driver => driver.key === result.remaining[0]);
      setError(`${result.saved.length} saved; ${result.remaining.length} still selected. ${failed?.name || 'Driver'}: ${result.error instanceof Error ? result.error.message : 'Assignment could not be saved.'} Retry saves only the remaining drivers.`);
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
    <div className="dispatch-makeover-columns">
      <section className="dispatch-makeover-panel drivers" aria-label="Drivers"><header><h2>Drivers</h2><span>{orderedDrivers.filter(row => row.eligible && row.onShift && !row.activeJobs).length} available</span></header>
        <p className="dispatch-driver-selection-status" role="status">{selectedDriverKeys.length ? `${selectedDriverKeys.length} selected · drag a highlighted driver onto a job` : 'Select driver cards, then drag onto a job'}{selectedDriverKeys.length > 0 && <button type="button" onClick={() => setSelectedDriverKeys([])}>Clear selection</button>}</p>
        {loading ? <p role="status">Loading driver roster…</p> : orderedDrivers.map(driver => <article key={driver.key} data-driver-state={!driver.eligible || !driver.onShift ? 'off' : driver.activeJobs ? 'assigned' : 'ready'} draggable={(canAssign || canAddCrew) && driver.eligible && driver.onShift} onDragStart={event => beginDrag(event, 'driver', driver.key)} onDragEnd={() => setDragged(null)} onDragOver={event => { if (dragged?.type === 'job') event.preventDefault(); }} onDrop={event => drop(event, 'driver', driver.key)} className={`dispatch-makeover-card driver-card${selectedDriverKeys.includes(driver.key) ? ' selected' : ''}`}>
          <button type="button" className="dispatch-driver-select" aria-pressed={selectedDriverKeys.includes(driver.key)} aria-label={`${selectedDriverKeys.includes(driver.key) ? 'Deselect' : 'Select'} ${driver.name}`} disabled={!(canAssign || canAddCrew) || !driver.eligible || !driver.onShift} onClick={() => toggleDriver(driver.key)}>
          <div className="card-top"><strong>{driver.name}</strong><span className={driver.eligible && driver.onShift && !driver.activeJobs ? 'good' : ''}>{!driver.eligible || !driver.onShift ? 'Off shift' : driver.activeJobs ? 'Assigned' : 'Available now'}</span></div>
          <p>{driver.currentWork ? `Current job: ${driver.currentWork}` : driver.onShift ? 'Ready for assignment' : 'Not available for dispatch'}</p>
          {driver.currentStage && <p className="dispatch-driver-work">Stage: {driver.currentStage}{driver.destination ? ` · destination ${driver.destination}` : ''}</p>}
          <small>{driver.activeJobs ? `Stage update ${boardUpdateTime(driver.stageUpdatedAt)?.label || 'unavailable'} · next available time ${driver.nextAvailableAt ? new Date(driver.nextAvailableAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'unknown'}` : driver.onShift ? 'Available now' : 'Shift unavailable'}{driver.queuedJobs ? ` · ${driver.queuedJobs} queued` : ''}</small>
          </button>
        </article>)}
      </section>
      <section className="dispatch-makeover-panel available" aria-label="Available work"><header><h2>Available work</h2><span>{work.length} jobs</span></header>
        {loading ? <p role="status">Loading available work…</p> : work.length ? work.map(job => <article key={job.id} data-work-type={job.id.startsWith('project:') ? 'saved' : 'suggestion'} draggable={canAssign && job.assignable !== false} onDragStart={event => beginDrag(event, 'job', job.id)} onDragEnd={() => setDragged(null)} onDragOver={event => { if (dragged?.type === 'driver' && job.assignable !== false) event.preventDefault(); }} onDrop={event => { if (job.assignable !== false) drop(event, 'job', job.id); }} className="dispatch-makeover-card job-card">
          <div className="card-top"><strong>{job.title}</strong><span>{job.id.startsWith('project:') ? 'Saved job' : 'Live well suggestion'}</span></div>
          {job.id.startsWith('project:') && <div className="dispatch-available-project-facts">
            <span>{job.pickup ? `Pickup: ${job.pickup}` : 'Pickup chosen during planning'}</span>
            <span>{job.requiredBarrels != null ? `Target: ${job.requiredBarrels} BBL` : 'Target BBL not set'}</span>
            <span>{job.estimatedLoads != null ? `Planned: ${job.estimatedLoads} loads` : 'Load plan not set'}</span>
            <span>{job.requestedDrivers != null ? `${job.requestedDrivers} drivers requested` : 'Crew target not set'}</span>
          </div>}
          {job.wellFacts ? <div className="dispatch-available-facts">
            <div><b>Last measured after pull</b><strong>{job.wellFacts.measuredLevel}</strong><small>{job.wellFacts.measuredAtMs ? `${boardUpdateTime(job.wellFacts.measuredAtMs)?.label || 'Time unavailable'} · ${job.wellFacts.measuredAge}` : 'Measurement time unavailable'}{job.wellFacts.measurementStale ? ' · older reading' : ''}</small></div>
            <div><b>Current estimate</b><strong>{job.wellFacts.estimatedLevel || 'Unavailable'}</strong><small>{job.wellFacts.estimatedAtMs ? `Model as of ${boardUpdateTime(job.wellFacts.estimatedAtMs)?.label}` : 'No validated inflow projection'}</small></div>
            <div><b>Ready threshold</b><strong>{job.wellFacts.readyThreshold}</strong><small>{job.wellFacts.readyAge ? `Model reached target ${job.wellFacts.readyAge}` : 'Ready duration unavailable'}</small></div>
            <div><b>Trend / capacity</b><strong>{job.wellFacts.trend}</strong><small>{job.wellFacts.availableLoads != null ? `${job.wellFacts.availableLoads} estimated load${job.wellFacts.availableLoads === 1 ? '' : 's'} available` : 'Available loads unknown'}</small></div>
            <p>Route: {job.wellFacts.route}{job.wellFacts.measurementStale ? ' · Verify current level' : ''}</p>
          </div> : <p>{job.subtitle || 'Ready for dispatch'}</p>}
          {job.id.startsWith('well:') && <small>Live well status suggestion · no saved job to cancel</small>}
          <div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}>Details</button>{canCancel && onCancel && job.id.startsWith('project:') && <button type="button" className="dispatch-cancel-saved" onClick={() => { setCancelJobId(job.id); setCancelReason(''); setCancelError(''); }}>Cancel saved job</button>}{job.assignable === false
            ? <button type="button" onClick={() => onOpen(job.id)}>Plan crew</button>
            : <button type="button" disabled={!canAssign || !orderedDrivers.some(row => row.eligible && row.onShift)} onClick={() => { const chosen = selectedDriverKeys.length ? selectedDriverKeys : orderedDrivers.filter(row => row.eligible && row.onShift && !row.activeJobs).slice(0, 1).map(row => row.key); select(job.id, chosen); }}>Assign</button>}</div>
        </article>) : <p className="empty">No work waiting for a driver.</p>}
      </section>
      <section className="dispatch-makeover-panel active" aria-label="Active jobs"><header><h2>Active jobs</h2><span>{activeJobs.length} jobs</span></header>
        {crewError && <p role="alert" className="dispatch-coverage-warning">{crewError}</p>}
        {loading ? <p role="status">Loading active jobs…</p> : activeJobs.length ? activeJobs.map(job => <article key={job.id} className="dispatch-makeover-card active-card" data-stage={job.stageCode || 'unknown'} data-kind={job.kind} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) onEdit?.(job.id); }} onDragOver={event => { if (dragged?.type === 'driver' && job.assignable !== false && canAddCrew && onAssignActive) event.preventDefault(); }} onDrop={event => { if (job.assignable !== false && canAddCrew && onAssignActive) drop(event, 'job', job.id); }}>
          <div className="card-top"><strong>{job.title}</strong><span className="dispatch-active-kind">{job.kind === 'production' ? 'Production water' : 'Service work'}</span></div>
          <div className="dispatch-active-stage"><strong><span aria-hidden="true">{boardStageVisual(job.stageCode).icon}</span> {boardStageVisual(job.stageCode).label}</strong><span>{job.loadsCompleted ?? '—'} / {job.loadsAssigned ?? '—'} loads completed</span></div>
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
          <div className="dispatch-makeover-crew" aria-label="Assigned crew">{job.crewMembers?.length ? job.crewMembers.map(member => <span key={member.dispatchId}>{member.name}{member.stage && <em> · {member.stage}{member.destination ? ` toward ${member.destination}` : ''}{member.stageUpdatedAt && boardUpdateTime(member.stageUpdatedAt) ? ` · ${boardUpdateTime(member.stageUpdatedAt)!.label}` : ''}</em>}{member.removalState === 'after_current_load' && <em> · Finishing Last Load</em>}<button type="button" disabled={!canManageCrew || !onCrewToggle || !member.removable || crewBusy === member.dispatchId} title={member.reason || (member.removalState === 'after_current_load' ? 'Undo removal before this load closes' : 'Remove now if untouched; otherwise finish the current load')} aria-label={`${member.removalState === 'after_current_load' ? 'Undo removal for' : 'Remove'} ${member.name}`} onClick={() => void toggleCrew(member)}>×</button></span>) : job.crew?.length ? job.crew.map(name => <span key={name}>{name}</span>) : <span>Driver pending</span>}</div>
          {job.requestedDrivers != null && <p className={boardStaffing(job).belowTarget ? 'dispatch-staffing-short' : 'dispatch-staffing'} role="status">{boardStaffing(job).assigned} assigned / {job.requestedDrivers} requested drivers{boardStaffing(job).belowTarget ? ' · needs staffing' : ''}</p>}
          <small>{job.requiredBarrels ? `${job.requiredBarrels} BBL required · ` : ''}{job.remainingBarrels != null ? `${job.hauledBarrels} BBL hauled · ${job.remainingBarrels} BBL remaining` : job.requiredBarrels ? 'Hauled BBL unavailable' : ''}{job.coverageUnknown ? ' · Crew coverage needs review' : ''}</small>
          <div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}>Open job</button>{job.id.startsWith('project:') && onEdit && <button type="button" onClick={() => onEdit(job.id)}>Edit job</button>}{job.assignable !== false && (onAssignActive ? <button type="button" disabled={!canAddCrew || !orderedDrivers.some(row => row.eligible && row.onShift && !row.activeJobs)} onClick={() => { const chosen = selectedDriverKeys.length ? selectedDriverKeys : orderedDrivers.filter(row => row.eligible && row.onShift && !row.activeJobs).slice(0, 1).map(row => row.key); select(job.id, chosen); }}>Add driver</button> : <button type="button" disabled title="Crew lifecycle backend release is pending">Add driver · unavailable</button>)}</div>
        </article>) : <p className="empty">Assigned work appears here.</p>}
      </section>
    </div>
    {selection && selectedJob && selectedDrivers.length > 0 && <div className="dispatch-assign-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setSelection(null); }}><div role="dialog" aria-modal="true" aria-labelledby="dispatch-assign-title" className="dispatch-assign-dialog">
      <h2 id="dispatch-assign-title">{activeSelection ? 'Add drivers to' : 'Assign drivers to'} {selectedJob.title}</h2><p>{selectedDrivers.length} selected: {selectedDrivers.map(driver => driver.name).join(', ')}</p>
      {activeSelection && <p>{selectedJob.requiredBarrels ? `${selectedJob.requiredBarrels} BBL required · ` : ''}{selectedJob.estimatedLoads ? `${selectedJob.estimatedLoads} estimated total loads · ` : ''}This creates a new governed driver dispatch on the existing job.</p>}
      <label>Loads <input type="number" min={1} max={20} value={loads} onChange={event => setLoads(Math.max(1, Math.min(20, Number(event.target.value) || 1)))} /></label>
      {selectedDrivers.some(driver => driver.activeJobs > 0) && <p className="warning">A selected driver is busy. Queue next is not available until the driver ticket workflow supports it. Choose free drivers for immediate assignment.</p>}
      {selectedDrivers.length > 1 && <p>Drivers save one at a time. If one fails, successful assignments stay saved and only the remaining drivers stay selected for retry.</p>}
      {error && <p role="alert" className="warning">{error}</p>}
      <div className="dialog-actions"><button type="button" disabled={busy} onClick={() => setSelection(null)}>Cancel</button><button type="button" className="primary" disabled={busy || selectedDrivers.some(driver => driver.activeJobs > 0)} onClick={confirmAssignment}>{busy ? 'Assigning…' : activeSelection ? 'Add to job' : 'Assign now'}</button></div>
    </div></div>}
    {cancelJob && <div className="dispatch-assign-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !cancelBusy) setCancelJobId(null); }}><div role="dialog" aria-modal="true" aria-labelledby="dispatch-cancel-title" className="dispatch-assign-dialog">
      <h2 id="dispatch-cancel-title">Cancel {cancelJob.title}?</h2>
      <p>This removes an unassigned saved job from Available Work and retains its canceled history. If a driver was assigned while this dialog was open, cancellation will be refused.</p>
      <label>Reason (optional)<textarea value={cancelReason} maxLength={500} onChange={event => setCancelReason(event.target.value)} rows={3} /></label>
      {cancelError && <p role="alert" className="warning">{cancelError}</p>}
      <div className="dialog-actions"><button type="button" disabled={cancelBusy} onClick={() => setCancelJobId(null)}>Keep job</button><button type="button" className="primary" disabled={cancelBusy} onClick={() => void confirmCancel()}>{cancelBusy ? 'Canceling…' : 'Confirm cancellation'}</button></div>
    </div></div>}
  </div>;
}
