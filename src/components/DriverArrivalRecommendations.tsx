'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { getFirestoreDb } from '@/lib/firebase';
import type { DriverIdentity } from '@/lib/dispatchDriverIdentity';
import { operationalDriverName } from '@/lib/operationalDriverName';
import { buildArrivalHistory, arrivalPoint, recommendDriverArrivals,
  type ArrivalInvoice, type ArrivalJob, type ArrivalPoint, type ArrivalRecommendation, type ArrivalTravel } from '@/lib/driverArrivalRecommendations';

import { createDriverRoadComparison } from '@/lib/driverRoadTimes';
import {getDispatchDriverSignals,type DispatchAccountSignal} from '@/lib/dispatchDriverSignals';
import type {ShiftDotView} from '@/lib/shiftDotCore';

type Location = { well_name: string; latitude?: number; longitude?: number };
export interface DriverArrivalRecommendationsProps {
  drivers: DriverIdentity[]; jobs: ArrivalJob[]; companyId?: string | null;
  targetName: string; locations: Location[]; jobsComplete: boolean;
  selectedKeys: ReadonlySet<string>; onSelect: (key: string) => void;
  picker?: 'single' | 'multiple';
  visible?: boolean;
  onSuggestedDriverChange?: (key: string | null) => void;
  roadTime?: (from: ArrivalPoint, to: ArrivalPoint) => Promise<ArrivalTravel | null>;
  shiftForDriver?: (driver:DriverIdentity)=>ShiftDotView;
}
const normalized = (s: string) => s.trim().toLowerCase();

/** Advisory only: never creates jobs, changes a queue or restricts driver selection. */
export function DriverArrivalRecommendations(props: DriverArrivalRecommendationsProps) {
  const { drivers, jobs, companyId, targetName, locations, jobsComplete, roadTime, onSuggestedDriverChange } = props;
  const single = props.picker === 'single';
  const selectionKey = [...props.selectedKeys].sort().join('\n');
  const [disclosure, setDisclosure] = useState<{ selectionKey: string; expanded: boolean } | null>(null);
  const expanded = disclosure?.selectionKey === selectionKey ? disclosure.expanded : single && props.selectedKeys.size === 0;
  const setExpanded = (next: boolean) => setDisclosure({ selectionKey, expanded: next });
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const alignOnOpen = useRef(false);
  useEffect(() => {
    if (!expanded || !alignOnOpen.current) return;
    alignOnOpen.current = false;
    toggleRef.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [expanded]);
  const canCompare = expanded && props.visible !== false && Boolean(companyId && targetName.trim());
  const [invoices, setInvoices] = useState<ArrivalInvoice[]>([]);
  const [historyScope, setHistoryScope] = useState('');
  const [historyError, setHistoryError] = useState(false);
  const [historyCapped, setHistoryCapped] = useState(false);
  const [linkedScope, setLinkedScope] = useState('');
  const [linksSeen, setLinksSeen] = useState<Record<string, boolean>>({});
  const [linked, setLinked] = useState<Record<string, ArrivalInvoice>>({});
  const [openInvoices, setOpenInvoices] = useState<ArrivalInvoice[]>([]);
  const [openScope, setOpenScope] = useState('');
  const [openError, setOpenError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [rows, setRows] = useState<ArrivalRecommendation[]>([]);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const scope = JSON.stringify([companyId, targetName, retry]);
  const historyReady = historyScope === scope;
  const openReady = openScope === scope;
  const running = useRef<{ scope: string; controller: AbortController } | null>(null);
  const [usage, setUsage] = useState<{ lookups: number; failures: number; configured: boolean } | null>(null);
  const [checkedScope, setCheckedScope] = useState('');
  const [accountSignals,setAccountSignals]=useState<Record<string,DispatchAccountSignal>>({});
  const [accountScope,setAccountScope]=useState('');
  const driverIdsKey=JSON.stringify(drivers.map(d=>d.driverId).filter((id):id is string=>!!id).sort());
  useEffect(()=>{
    let alive=true;setAccountSignals({});setAccountScope('');
    if(!canCompare||!companyId)return;
    getDispatchDriverSignals(companyId,JSON.parse(driverIdsKey)).then(signals=>{if(alive){setAccountSignals(signals);setAccountScope(scope+driverIdsKey);}}).catch(()=>{if(alive)setAccountScope(scope+driverIdsKey);});
    return()=>{alive=false;};
  },[canCompare,companyId,scope,driverIdsKey]);
  const accountsReady=accountScope===scope+driverIdsKey;
  useEffect(() => () => running.current?.controller.abort(), []);
  const refresh = () => { running.current?.controller.abort(); setRows([]); setUsage(null); setRetry(v => v + 1); };
  const locationIndex = useMemo(() => {
    const result = new Map<string, ArrivalPoint | null>();
    for (const row of locations) {
      const point = arrivalPoint(row.latitude, row.longitude);
      if (!point) continue;
      const name = normalized(row.well_name);
      const prev = result.get(name);
      if (prev === null) continue;
      if (prev && (Math.abs(prev.lat - point.lat) > 0.0001 || Math.abs(prev.lng - point.lng) > 0.0001)) result.set(name, null);
      else result.set(name, point);
    }
    return result;
  }, [locations]);
  const target = locationIndex.get(normalized(targetName)) || null;
  useEffect(() => {
    let alive = true;
    setInvoices([]); setHistoryScope(''); setHistoryError(false); setHistoryCapped(false);
    if (!canCompare || !companyId) return;
    const db = getFirestoreDb();
    const load = async () => {
      try {
        const history = await getDocs(query(collection(db, 'invoices'), where('companyId', '==', companyId),
          where('createdAt', '>=', Timestamp.fromMillis(Date.now() - 14 * 86400000)), orderBy('createdAt', 'desc'), limit(600)));
        if (!alive) return;
        const all = new Map<string, ArrivalInvoice>();
        for (const snap of history.docs) {
          const data = snap.data();
          if (data.companyId === companyId && data.status !== 'open') all.set(snap.id, { ...data, id: snap.id } as ArrivalInvoice);
        }
        setInvoices([...all.values()]); setHistoryCapped(history.size === 600); setHistoryScope(scope);
      } catch { if (alive) { setHistoryError(true); setHistoryScope(scope); } }
    };
    void load();
    return () => { alive = false; };
  }, [canCompare, companyId, retry, scope]);
  useEffect(() => {
    setOpenInvoices([]); setOpenScope(''); setOpenError(false);
    if (!canCompare || !companyId) return;
    return onSnapshot(query(collection(getFirestoreDb(), 'invoices'), where('companyId', '==', companyId), where('status', '==', 'open')), snapshot => {
      setOpenInvoices(snapshot.docs.filter(s => s.data().companyId === companyId).map(s => ({ ...s.data(), id: s.id } as ArrivalInvoice)));
      setOpenScope(scope); setOpenError(false);
    }, () => { setOpenError(true); setOpenScope(scope); setOpenInvoices([]); });
  }, [canCompare, companyId, retry, scope]);
  const linkKey = JSON.stringify(jobs.filter(j => j.companyId === companyId && j.id && j.invoiceDocId && ['accepted', 'in_progress', 'paused'].includes(j.status))
    .map(j => [j.id, j.invoiceDocId]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  useEffect(() => {
    setLinked({}); setLinksSeen({}); setLinkedScope(scope + linkKey);
    if (!canCompare || !companyId) return;
    let alive = true;
    const unsubs = (JSON.parse(linkKey) as string[][]).map(([jobId, invoiceId]) => onSnapshot(doc(getFirestoreDb(), 'invoices', invoiceId), snap => {
      if (!alive) return;
      const data = snap.data();
      setLinksSeen(prev => ({ ...prev, [invoiceId]: true }));
      setLinked(prev => {
        const next = { ...prev }; delete next[invoiceId];
        if (data?.companyId === companyId && data.dispatchId === jobId) next[invoiceId] = { ...data, id: invoiceId } as ArrivalInvoice;
        return next;
      });
    }, () => { if (alive) { setLinksSeen(prev => ({ ...prev, [invoiceId]: true })); setLinked(prev => { const next = { ...prev }; delete next[invoiceId]; return next; }); } }));
    return () => { alive = false; unsubs.forEach(fn => fn()); };
  }, [canCompare, companyId, linkKey, scope]);
  const linksReady = linkedScope === scope + linkKey && (JSON.parse(linkKey) as string[][]).every(([, id]) => linksSeen[id]);
  const combined = useMemo(() => [...new Map([...invoices, ...openInvoices, ...Object.values(linked)].map(i => [i.id, i])).values()], [invoices, openInvoices, linked]);
  const history = useMemo(() => buildArrivalHistory(combined, companyId || '', now), [combined, companyId, now]);
  // Snapshot once per explicit open/refresh. Live feed changes never trigger paid polling.
  useEffect(() => {
    if (!canCompare || !companyId || !historyReady || !openReady || !linksReady || !accountsReady || running.current?.scope === scope) return;
    running.current?.controller.abort();
    const controller = new AbortController();
    running.current = { scope, controller };
    const checkedAt = Date.now(); setNow(checkedAt); setBusy(true); setRows([]);
    onSuggestedDriverChange?.(null);
    const comparison = createDriverRoadComparison({ signal: controller.signal });
    recommendDriverArrivals({ drivers, jobs, invoices: combined, companyId, target, nowMs: checkedAt,
      jobsComplete: jobsComplete && !openError, history: buildArrivalHistory(combined, companyId, checkedAt),
      accountPresence:driver=>accountSignals[driver.driverId||'']?.state==='signed_out'?'logged_out':accountSignals[driver.driverId||'']?.state==='recently_active'?'logged_in':'unknown',
      locate: name => locationIndex.get(normalized(name)) || null, roadTime: roadTime || comparison.roadTime,
    }).then(result => {
      if (!controller.signal.aborted) { setRows(result); onSuggestedDriverChange?.(result.find(row => row.arrivalMinutes !== null)?.driverKey || null); setUsage(comparison.usage()); setCheckedScope(scope); setBusy(false); }
    }).catch(() => { if (!controller.signal.aborted) setBusy(false); });
  }, [canCompare, companyId, historyReady, openReady, linksReady, accountsReady, accountSignals, drivers, jobs, combined, target, jobsComplete, historyError, openError, locationIndex, roadTime, scope, onSuggestedDriverChange]);
  const selectedNames = drivers.filter(d => props.selectedKeys.has(d.key)).map(operationalDriverName);
  const displayRows: ArrivalRecommendation[] = checkedScope === scope && rows.length ? rows : drivers.map(d => ({
    driverKey: d.key, arrivalMinutes: null, releaseMinutes: null, travelMinutes: null,
    queueCount: 0, confidence: 'unknown' as const, reasons: [!targetName.trim() ? 'Select a well for estimates' : busy || !historyReady || !openReady ? 'Checking arrival evidence…' : 'Arrival evidence unavailable'],
  }));
  if (!single && !targetName.trim()) return null;
  return <section className="rounded border border-cyan-800/60 bg-gray-950/40 text-xs" data-driver-arrival-recommendations>
    <button ref={toggleRef} type="button" className="flex w-full scroll-mt-2 items-center justify-between gap-2 px-3 py-2 text-left text-cyan-300" aria-expanded={expanded} aria-controls={panelId} onClick={() => {
      alignOnOpen.current = single && !expanded;
      refresh();
      setExpanded(!expanded);
    }}>
      <span>{single ? <><span className="font-semibold text-gray-200">Driver</span>{' '}<span className="ml-2">{selectedNames[0] || (props.selectedKeys.size ? 'Selected driver unavailable' : 'Select a driver')}</span></> : 'Driver arrival recommendations'}</span><span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
    </button>
    {expanded && <div id={panelId} className="space-y-2 border-t border-cyan-900/60 p-2" onKeyDown={event => {
      if (event.key === 'Escape') { running.current?.controller.abort(); setExpanded(false); toggleRef.current?.focus({ preventScroll: true }); }
    }}>
      <div aria-label="Driver list" className="max-h-80 space-y-1.5 overflow-y-auto">
        {!displayRows.length && <p className="p-2 text-gray-400">No eligible drivers</p>}
        {displayRows.map((row, index) => {
          const driver = drivers.find(d => d.key === row.driverKey);
          if (!driver) return null;
          const selected = props.selectedKeys.has(row.driverKey);
          const account=accountsReady?accountSignals[driver.driverId||'']:undefined;
          const accountAge=account?.verifiedAt?Math.max(0,Math.floor((now-account.verifiedAt)/60000)):null;
          const accountText=account?.state==='recently_active'?`Account active · verified ${accountAge}m ago`:account?.state==='signed_out'?'Account signed out · last recorded':accountsReady?'Account status unverified':'Checking account status…';
          const shift=props.shiftForDriver?.(driver);
          const workText=row.workState==='idle'?'No active job':row.workState==='busy'?'On a job':row.workState==='paused'?'Job paused':row.workState==='unknown'?'Work status needs review':'Checking work status…';
          return <button key={row.driverKey} type="button" className={`block w-full rounded border p-2 text-left text-white hover:border-cyan-400 ${selected ? 'border-cyan-500 bg-cyan-950/20' : 'border-gray-700'}`}
            onClick={() => { props.onSelect(row.driverKey); if (single) { running.current?.controller.abort(); setExpanded(false); toggleRef.current?.focus({ preventScroll: true }); } }} aria-pressed={selected}>
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words">{row.arrivalMinutes !== null ? `${index + 1}. ` : ''}{operationalDriverName(driver)}</span>
              <span className="shrink-0 text-cyan-300">{row.arrivalMinutes === null ? 'Arrival unknown' : `~${row.arrivalMinutes}m · ${new Date(now + row.arrivalMinutes * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}{selected ? ' ✓' : ''}</span>
            </span>
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-gray-300"><span>{accountText}</span><span title={shift?.title}>{shift?`${shift.symbol} ${shift.title}`:'Shift status unavailable'}</span><span>{workText}</span>{row.queueCount>0&&<span>{row.queueCount} queued</span>}</span>
            {single
              ? <span className="mt-1 block truncate text-gray-400" title={row.reasons.join(' · ')}>{row.reasons.join(' · ')}</span>
              : <span className="mt-1 block space-y-0.5 pl-4 text-gray-400">{row.reasons.map((reason, i) => <span key={i} className="block break-words">{reason}</span>)}</span>}
            {row.queueCount > 0 && row.arrivalMinutes === null && <span className="mt-1 block text-amber-300">{row.queueCount} queued assignment{row.queueCount === 1 ? '' : 's'}</span>}
          </button>;
        })}
      </div>
      {single && props.selectedKeys.size > 0 && <button type="button" className="text-cyan-400 underline" onClick={() => {
        props.onSelect(''); setDisclosure(null);
      }}>Clear selection</button>}
      {!companyId && <p className="text-amber-300">Select a company to compare arrivals.</p>}
      {!!companyId && !!targetName.trim() && !target && <p className="text-amber-300">Pickup coordinates unavailable or ambiguous.</p>}
      {(historyError || openError) && <p className="text-amber-300">Some work history is unavailable. <button type="button" className="underline" onClick={refresh}>Retry</button></p>}
      {canCompare && (!historyReady || !openReady || busy) ? <p role="status" className="text-gray-400">Checking current work and travel estimates…</p> : null}
      {historyReady && <p className="text-gray-500">{history.length} usable timing samples from the last 14 days{historyCapped ? ' (600-invoice sample limit)' : ''}. Estimates, not a guaranteed finish time. HOS/equipment not verified.</p>}
      {usage && <p className="text-gray-400">Checked {new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. {usage.lookups} Google road lookups; recorded history used first. Refresh to include newer location/job updates.</p>}
      {!!usage?.lookups && <p className="text-gray-400">Road travel times: <span translate="no" className="whitespace-nowrap font-normal text-white">Google Maps</span>{usage.failures ? ` · ${usage.failures} unavailable; affected arrivals withheld.` : ''}</p>}
      {usage && !usage.configured && <p className="text-amber-300">Google road times unavailable; using recorded history only.</p>}
      {canCompare && <button type="button" className="text-cyan-400 underline" onClick={refresh}>Refresh estimates</button>}
    </div>}
  </section>;
}
