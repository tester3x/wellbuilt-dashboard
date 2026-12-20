'use client';

import { useEffect, useRef, useState } from 'react';
import candidates from '@/lib/dispatchDisposalCandidates.json';
import {
  type DisposalCandidate, disposalCandidateMessage, disposalPermissionLabels,
  scopedDisposalChatDrivers, searchDisposalCandidates,
} from '@/lib/dispatchDisposalLookup';
import { sendStaffChat, staffChatCall } from '@/lib/staffChatClient';
import DispatchDisposalApprovals from './DispatchDisposalApprovals';
import { staffDisposalLocator } from '@/lib/staffDisposalLocatorClient';

const sites: DisposalCandidate[] = candidates.map(site => ({ ...site, status: site.status === 'verified' ? 'verified' : 'candidate' }));

export function DispatchDisposalLookup({ companyId, canSend, canManage = false, canManageShared = false }: {
  companyId: string; canSend: boolean; canManage?: boolean; canManageShared?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);
  const current = useRef(false);
  const [query, setQuery] = useState('');
  const [overnight, setOvernight] = useState(false);
  const [siteId, setSiteId] = useState('');
  const [approvalSite, setApprovalSite] = useState('');
  const [driverId, setDriverId] = useState('');
  const [load, setLoad] = useState('');
  const [drivers, setDrivers] = useState<ReturnType<typeof scopedDisposalChatDrivers>>([]);
  const [directoryState, setDirectoryState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [submitted, setSubmitted] = useState<DisposalCandidate[]>([]);
  const [candidateFeedback, setCandidateFeedback] = useState('');
  const savingCandidate = useRef(false);
  const [candidateBusy, setCandidateBusy] = useState(false);
  const canAdd = canManageShared || (canManage && !!companyId);

  useEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);

  const visible = searchDisposalCandidates([...sites, ...submitted], query, overnight);
  const site = visible.find(row => row.id === siteId);
  const driver = drivers.find(row => row.hash === driverId);
  const message = site ? disposalCandidateMessage(site, load) : '';

  async function loadDrivers() {
    setDirectoryState('loading');
    try {
      const rows = await staffChatCall({ action: 'directory', companyId });
      const scoped = scopedDisposalChatDrivers(rows, companyId);
      if (current.current) {
        setDrivers(scoped);
        setDirectoryState('ready');
      }
    } catch {
      if (current.current) setDirectoryState('error');
    }
  }

  function open() {
    dialog.current?.showModal();
    if (canSend && companyId && directoryState !== 'loading') void loadDrivers();
    if (canAdd) void loadCandidates().catch(() => setCandidateFeedback('Could not load staff-added disposals.'));
  }

  async function loadCandidates() {
    const result = await staffDisposalLocator({ action: 'loadCandidates', companyId }) as { candidates?: DisposalCandidate[] };
    if (!Array.isArray(result.candidates)) throw new Error('Disposal directory response missing.');
    if (current.current) setSubmitted(result.candidates);
  }

  async function addCandidate(form: HTMLFormElement) {
    if (!canAdd || savingCandidate.current) return;
    savingCandidate.current = true;
    setCandidateBusy(true);
    setCandidateFeedback('');
    const fields = Object.fromEntries(new FormData(form));
    const coordinate = (key: string) => fields[key] ? Number(fields[key]) : null;
    try {
      const result = await staffDisposalLocator({ ...fields, action: 'addCandidate', companyId,
        latitude: coordinate('latitude'), longitude: coordinate('longitude') }) as { ok?: boolean; id?: string };
      if (!result.ok || !result.id) throw new Error('The disposal was not saved.');
      await loadCandidates();
      if (!current.current) return;
      form.reset();
      setQuery(''); setOvernight(false); setSiteId(result.id); setApprovalSite(''); changeDraft();
      setCandidateFeedback('Candidate saved for review.');
    } catch (error) {
      if (current.current) setCandidateFeedback(error instanceof Error ? error.message : 'Could not save the disposal.');
    } finally {
      savingCandidate.current = false;
      if (current.current) setCandidateBusy(false);
    }
  }

  function changeDraft() {
    setQueued(false);
    setFeedback('');
  }

  async function queueMessage() {
    if (!canSend || !companyId || directoryState !== 'ready' || !site || !driver || !message || queued || sending.current) return;
    sending.current = true;
    setBusy(true);
    setFeedback('');
    try {
      const thread = await staffChatCall({ action: 'dispatch', companyId, driverId: driver.hash });
      if (!current.current) return;
      if (thread?.ok !== true || typeof thread.threadId !== 'string' || !thread.threadId.trim()) {
        throw new Error('Driver chat could not be opened.');
      }
      await sendStaffChat(thread.threadId, message, companyId);
      if (current.current) {
        setQueued(true);
        setFeedback(`Message queued for ${driver.name} in Dispatch team chat.`);
      }
    } catch {
      if (current.current) setFeedback('Could not queue this message. Check chat access and try again.');
    } finally {
      sending.current = false;
      if (current.current) setBusy(false);
    }
  }

  const inputClass = 'min-h-10 w-full rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white';
  return <>
    <button ref={trigger} type="button" onClick={open}>Disposal lookup</button>
    <dialog ref={dialog} aria-labelledby="dispatch-disposal-title"
      onCancel={event => { if (sending.current || savingCandidate.current) event.preventDefault(); }}
      onClose={() => trigger.current?.focus()}
      className="fixed inset-0 m-auto max-h-[90vh] w-[min(94vw,58rem)] overflow-y-auto rounded-xl border border-slate-600 bg-slate-900 p-5 text-white shadow-2xl backdrop:bg-black/75">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="dispatch-disposal-title" className="text-xl font-semibold">Disposal lookup</h2>
        <button type="button" disabled={busy || candidateBusy} onClick={() => dialog.current?.close()}
          className="rounded-md border border-slate-600 px-3 py-2 text-sm disabled:opacity-50">Close</button>
      </div>
      {canAdd && <details className="mb-4 rounded-md border border-slate-700 p-3">
        <summary className="cursor-pointer font-semibold">Add disposal</summary>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); void addCandidate(event.currentTarget); }}>
          <label className="text-sm">Directory<select name="scope" className={inputClass}>
            {companyId && <option value="company">This company</option>}
            {canManageShared && <option value="shared">WellBuilt shared directory</option>}
          </select></label>
          {([
            ['name', 'Facility name', 120], ['location', 'Town or street address', 160], ['phone', 'Facility phone', 40],
            ['materials', 'Accepted materials', 240], ['solids', 'Solids restrictions', 240],
            ['tankBottoms', 'Tank bottoms restrictions', 240], ['washout', 'Washout availability', 160],
            ['overnight', 'Receiving hours or call-ahead instructions', 160],
          ] as const).map(([name, label, max]) => <label className="text-sm" key={name}>{label}
            <input name={name} className={inputClass} maxLength={max} required={name === 'name' || name === 'location'} />
          </label>)}
          <label className="text-sm">Latitude (optional)<input type="number" name="latitude" step="any" min={-90} max={90} className={inputClass} /></label>
          <label className="text-sm">Longitude (optional)<input type="number" name="longitude" step="any" min={-180} max={180} className={inputClass} /></label>
          <button type="submit" disabled={candidateBusy} className="rounded border border-cyan-300 px-3 py-2 text-sm disabled:opacity-50">Save candidate</button>
        </form>
        {candidateFeedback && <p role="status" className="mt-2 text-sm">{candidateFeedback}</p>}
      </details>}
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <section aria-label="Find a disposal site" className="space-y-3">
          <label className="block space-y-1 text-sm">
            <span>Site, town or material</span>
            <input type="search" value={query} disabled={busy} className={inputClass}
              onChange={event => { setQuery(event.target.value); changeDraft(); }} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={overnight} disabled={busy}
              onChange={event => { setOvernight(event.target.checked); changeDraft(); }} />
            Published overnight hours
          </label>
          <div className="max-h-64 space-y-2 overflow-y-auto" aria-label="Matching disposals">
            {visible.map(row => <button key={row.id} type="button" aria-pressed={site?.id === row.id} disabled={busy}
              onClick={() => { setSiteId(row.id); setApprovalSite(''); changeDraft(); }}
              className="block w-full rounded-lg border border-slate-600 px-3 py-2 text-left text-sm aria-pressed:border-cyan-300 aria-pressed:bg-cyan-950">
              <strong className="block">{row.name}</strong><span className="text-slate-300">{row.location}</span>
            </button>)}
            {!visible.length && <p role="status" className="text-sm text-slate-300">No matching sites.</p>}
          </div>
          <dl className="space-y-2 rounded-md border border-slate-700 p-3 text-xs text-slate-300">
            <div><dt className="inline font-semibold text-white">{disposalPermissionLabels.preapproved}</dt><dd className="ml-1 inline">Driver can select a verified gate when the standing rule allows the load.</dd></div>
            <div><dt className="inline font-semibold text-white">{disposalPermissionLabels.dispatch_permission}</dt><dd className="ml-1 inline">Dispatch approval is required for that job.</dd></div>
            <div><dt className="inline font-semibold text-white">{disposalPermissionLabels.not_allowed}</dt><dd className="ml-1 inline">Driver cannot select the gate for that load.</dd></div>
          </dl>
        </section>
        <section aria-label="Driver chat draft" className="space-y-3">
          {site ? <>
            <h3 className="font-semibold">{site.name} <span className="ml-1 text-sm text-amber-200">{site.status === 'verified' ? 'Facility verified' : 'Research candidate'}</span></h3>
            <dl className="grid grid-cols-2 gap-2 text-sm"><dt>Customer approval</dt><dd /></dl>
            {canManage && companyId && sites.some(catalogSite => catalogSite.id === site.id) && <details key={site.id} className="space-y-2">
              <summary onClick={() => setApprovalSite(site.id)}>Gate and approvals</summary>
              {approvalSite === site.id && <DispatchDisposalApprovals companyId={companyId} gateId={site.id} />}
            </details>}
            <label className="block space-y-1 text-sm"><span>Load to check (optional)</span>
              <input value={load} maxLength={140} disabled={busy} className={inputClass}
                onChange={event => { setLoad(event.target.value); changeDraft(); }} />
            </label>
            <label className="block space-y-1 text-sm"><span>Driver chat message</span>
              <textarea value={message} readOnly rows={8} className={inputClass} />
            </label>
            {site.sources.length > 0 && <details className="text-xs text-slate-300"><summary>Sources</summary>
              <ul className="mt-1 space-y-1">{site.sources.map(source => <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer" className="text-cyan-300 underline">{source.label}</a>
              </li>)}</ul>
            </details>}
            {canSend && companyId ? <>
              <label className="block space-y-1 text-sm"><span>Driver · Dispatch team chat</span>
                <select value={driverId} disabled={busy || directoryState !== 'ready'} className={inputClass}
                  onChange={event => { setDriverId(event.target.value); changeDraft(); }}>
                  <option value="">{directoryState === 'loading' ? 'Loading drivers…' : 'Select a driver'}</option>
                  {drivers.map(row => <option key={row.hash} value={row.hash}>{row.name}</option>)}
                </select>
              </label>
              {directoryState === 'error' && <button type="button" className="text-sm text-cyan-300" onClick={() => void loadDrivers()}>Retry driver lookup</button>}
              <button type="button" disabled={busy || !driver || queued || directoryState !== 'ready'}
                onClick={() => void queueMessage()} className="rounded-md bg-amber-300 px-4 py-2 font-semibold text-slate-950 disabled:opacity-45">
                {busy ? 'Queueing…' : 'Send to driver chat'}
              </button>
              <p role="status" className="text-sm text-slate-200">{feedback}</p>
            </> : <p className="text-sm text-slate-300">Chat sending is unavailable for this company or account.</p>}
          </> : <p className="text-sm text-slate-300">Choose a site to review the driver message.</p>}
        </section>
      </div>
    </dialog>
  </>;
}
