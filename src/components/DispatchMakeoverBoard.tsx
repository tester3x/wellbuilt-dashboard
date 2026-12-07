'use client';

import { useState, type DragEvent } from 'react';
import { groupActiveBoardJobs, sortBoardDrivers, uniqueBoardJobs, type BoardCrewMember, type BoardDriver, type BoardJob } from '@/lib/dispatchMakeover';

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
}

export function DispatchMakeoverBoard({ drivers, available, active, loading, canAssign, canAddCrew, canManageCrew, onAssign, onAssignActive, onCrewToggle, onOpen, onEdit, onCreate, onCompleted }: Props) {
  const [dragged, setDragged] = useState<{ type: 'driver' | 'job'; id: string } | null>(null);
  const [selection, setSelection] = useState<{ jobId: string; driverKey: string } | null>(null);
  const [loads, setLoads] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [crewBusy, setCrewBusy] = useState<string | null>(null);
  const [crewError, setCrewError] = useState('');
  const orderedDrivers = sortBoardDrivers(drivers);
  const work = uniqueBoardJobs(available).sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99) || a.title.localeCompare(b.title));
  const activeJobs = groupActiveBoardJobs(active);
  const selectedDriver = orderedDrivers.find(driver => driver.key === selection?.driverKey);
  const selectedJob = [...work, ...activeJobs].find(job => job.id === selection?.jobId);
  const activeSelection = activeJobs.some(job => job.id === selection?.jobId);

  function select(jobId: string, driverKey: string) {
    const driver = orderedDrivers.find(row => row.key === driverKey);
    const job = [...work, ...activeJobs].find(row => row.id === jobId);
    const activeJob = activeJobs.some(row => row.id === jobId);
    if (!(activeJob ? canAddCrew && onAssignActive : canAssign) || !driver?.eligible || !driver.onShift || !job || job.assignable === false) return;
    setLoads(1); setError(''); setSelection({ jobId, driverKey });
  }
  function beginDrag(event: DragEvent, type: 'driver' | 'job', id: string) {
    setDragged({ type, id }); event.dataTransfer.setData('text/plain', `${type}:${id}`);
    event.dataTransfer.effectAllowed = 'link';
  }
  function drop(event: DragEvent, type: 'driver' | 'job', id: string) {
    event.preventDefault();
    if (dragged && dragged.type !== type) select(type === 'job' ? id : dragged.id, type === 'driver' ? id : dragged.id);
    setDragged(null);
  }
  async function confirmAssignment() {
    if (!selection || !selectedDriver || !selectedJob || busy) return;
    if (selectedDriver.activeJobs > 0) { setError('This driver has active work. Queue next requires the driver ticket workflow; choose a free driver for Assign now.'); return; }
    setBusy(true); setError('');
    try { await (activeSelection ? onAssignActive! : onAssign)(selection.jobId, selection.driverKey, loads); setSelection(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Assignment could not be saved.'); }
    finally { setBusy(false); }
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
        {loading ? <p role="status">Loading driver roster…</p> : orderedDrivers.map(driver => <article key={driver.key} draggable={(canAssign || canAddCrew) && driver.eligible && driver.onShift} onDragStart={event => beginDrag(event, 'driver', driver.key)} onDragEnd={() => setDragged(null)} onDragOver={event => { if (dragged?.type === 'job') event.preventDefault(); }} onDrop={event => drop(event, 'driver', driver.key)} className="dispatch-makeover-card driver-card">
          <div className="card-top"><strong>{driver.name}</strong><span className={driver.eligible && driver.onShift && !driver.activeJobs ? 'good' : ''}>{!driver.eligible || !driver.onShift ? 'Off shift' : driver.activeJobs ? 'Working' : 'Available now'}</span></div>
          <p>{driver.currentWork || (driver.onShift ? 'Ready for assignment' : 'Not available for dispatch')}</p><small>{driver.activeJobs ? driver.nextAvailableAt ? `Next available ${new Date(driver.nextAvailableAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Next available time unknown' : driver.onShift ? 'Available now' : 'Shift unavailable'}{driver.queuedJobs ? ` · ${driver.queuedJobs} queued` : ''}</small>
          {canAssign && driver.eligible && driver.onShift && <button type="button" onClick={() => { const job = work.find(row => row.assignable !== false); if (job) select(job.id, driver.key); }} disabled={!work.some(row => row.assignable !== false)}>Assign work</button>}
        </article>)}
      </section>
      <section className="dispatch-makeover-panel available" aria-label="Available work"><header><h2>Available work</h2><span>{work.length} jobs</span></header>
        {loading ? <p role="status">Loading available work…</p> : work.length ? work.map(job => <article key={job.id} draggable={canAssign && job.assignable !== false} onDragStart={event => beginDrag(event, 'job', job.id)} onDragEnd={() => setDragged(null)} onDragOver={event => { if (dragged?.type === 'driver' && job.assignable !== false) event.preventDefault(); }} onDrop={event => { if (job.assignable !== false) drop(event, 'job', job.id); }} className="dispatch-makeover-card job-card">
          <div className="card-top"><strong>{job.title}</strong><span>{job.kind}</span></div><p>{job.subtitle || 'Ready for dispatch'}</p><small>{job.loads ? `${job.loads} load${job.loads === 1 ? '' : 's'}` : 'Assignment needed'}</small>
          <div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}>Details</button>{job.assignable === false
            ? <button type="button" onClick={() => onOpen(job.id)}>Plan crew</button>
            : <button type="button" disabled={!canAssign || !orderedDrivers.some(row => row.eligible && row.onShift)} onClick={() => { const free = orderedDrivers.find(row => row.eligible && row.onShift && !row.activeJobs); const first = free || orderedDrivers.find(row => row.eligible && row.onShift); if (first) select(job.id, first.key); }}>Assign</button>}</div>
        </article>) : <p className="empty">No work waiting for a driver.</p>}
      </section>
      <section className="dispatch-makeover-panel active" aria-label="Active jobs"><header><h2>Active jobs</h2><span>{activeJobs.length} jobs</span></header>
        {crewError && <p role="alert" className="dispatch-coverage-warning">{crewError}</p>}
        {loading ? <p role="status">Loading active jobs…</p> : activeJobs.length ? activeJobs.map(job => <article key={job.id} className="dispatch-makeover-card active-card" onDoubleClick={event => { if (!(event.target as HTMLElement).closest('button')) onEdit?.(job.id); }} onDragOver={event => { if (dragged?.type === 'driver' && job.assignable !== false && canAddCrew && onAssignActive) event.preventDefault(); }} onDrop={event => { if (job.assignable !== false && canAddCrew && onAssignActive) drop(event, 'job', job.id); }}><div className="card-top"><strong>{job.title}</strong><span>{job.status || 'Assigned'}</span></div><p>{job.subtitle}</p>{job.needsDriver && <p className="dispatch-coverage-warning" role="status">Needs driver / replacement · remaining work exceeds committed future crew</p>}<div className="dispatch-makeover-crew" aria-label="Assigned crew">{job.crewMembers?.length ? job.crewMembers.map(member => <span key={member.dispatchId}>{member.name}{member.removalState === 'after_current_load' && <em>Finishing Last Load</em>}<button type="button" disabled={!canManageCrew || !onCrewToggle || !member.removable || crewBusy === member.dispatchId} title={member.reason || (member.removalState === 'after_current_load' ? 'Undo removal before this load closes' : 'Remove now if untouched; otherwise finish the current load')} aria-label={`${member.removalState === 'after_current_load' ? 'Undo removal for' : 'Remove'} ${member.name}`} onClick={() => void toggleCrew(member)}>×</button></span>) : job.crew?.length ? job.crew.map(name => <span key={name}>{name}</span>) : <span>Driver pending</span>}</div><small>{job.requiredBarrels ? `${job.requiredBarrels} BBL required · ` : ''}{job.remainingBarrels != null ? `${job.hauledBarrels} BBL hauled · ${job.remainingBarrels} BBL remaining · ` : job.requiredBarrels ? 'Hauled BBL unavailable · ' : ''}{job.loads ? `${job.loads} dispatched loads remaining` : 'Open for job progress'}{job.estimatedLoads ? ` · ${job.estimatedLoads} estimated total loads` : ''}{job.coverageUnknown ? ' · Crew coverage needs review' : ''}</small><div className="card-actions"><button type="button" onClick={() => onOpen(job.id)}>Open job</button>{job.id.startsWith('project:') && onEdit && <button type="button" onClick={() => onEdit(job.id)}>Edit job</button>}{job.assignable !== false && (onAssignActive ? <button type="button" disabled={!canAddCrew || !orderedDrivers.some(row => row.eligible && row.onShift && !row.activeJobs)} onClick={() => { const free = orderedDrivers.find(row => row.eligible && row.onShift && !row.activeJobs); if (free) select(job.id, free.key); }}>Add driver</button> : <button type="button" disabled title="Crew lifecycle backend release is pending">Add driver · unavailable</button>)}</div></article>) : <p className="empty">Assigned work appears here.</p>}
      </section>
    </div>
    {selection && selectedJob && selectedDriver && <div className="dispatch-assign-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setSelection(null); }}><div role="dialog" aria-modal="true" aria-labelledby="dispatch-assign-title" className="dispatch-assign-dialog">
      <h2 id="dispatch-assign-title">{activeSelection ? 'Add driver to' : 'Assign'} {selectedJob.title}</h2><p>{selectedDriver.name} · {selectedDriver.activeJobs ? 'currently working' : 'available now'}</p>
      {activeSelection && <p>{selectedJob.requiredBarrels ? `${selectedJob.requiredBarrels} BBL required · ` : ''}{selectedJob.estimatedLoads ? `${selectedJob.estimatedLoads} estimated total loads · ` : ''}This creates a new governed driver dispatch on the existing job.</p>}
      <label>Loads <input type="number" min={1} max={20} value={loads} onChange={event => setLoads(Math.max(1, Math.min(20, Number(event.target.value) || 1)))} /></label>
      {selectedDriver.activeJobs > 0 && <p className="warning">This driver is busy. Queue next is not available until the driver ticket workflow supports it. Choose a free driver for immediate assignment.</p>}
      {error && <p role="alert" className="warning">{error}</p>}
      <div className="dialog-actions"><button type="button" disabled={busy} onClick={() => setSelection(null)}>Cancel</button><button type="button" className="primary" disabled={busy || selectedDriver.activeJobs > 0} onClick={confirmAssignment}>{busy ? 'Assigning…' : activeSelection ? 'Add to job' : 'Assign now'}</button></div>
    </div></div>}
  </div>;
}
