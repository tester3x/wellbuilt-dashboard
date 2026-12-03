'use client';
import {useEffect, useRef, useState} from 'react';
import {useAuth} from '@/contexts/AuthContext';
import {hasCapability} from '@/lib/auth';
import {viewedCompanyId} from '@/lib/tenantScope';
import {isPlatformAdmin} from '@/lib/auth';
import {type LoadExportFormat} from '@/lib/loadExports';
import {downloadReconciliation} from '@/lib/wbpReconciliationExport';
import {localRegisterTimeUTC, registerTotals, searchRegister, type ArchiveRow, type TimeBasis, type ArchiveFilter} from '@/lib/wbpRegister';
import {loadCompanyById} from '@/lib/companySettings';

export function WbpTicketRegister() {
  const {user, userCompany, operatingCompanyId, authResolved} = useAuth();
  const companyId = viewedCompanyId(user?.companyId, operatingCompanyId, isPlatformAdmin(user));
  const allowed = authResolved && hasCapability(user, 'viewTickets', userCompany) &&
    (hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany));
  const [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [zone, setZone] = useState('America/Chicago'), [basis, setBasis] = useState<TimeBasis>('startedAtUTC');
  const [well, setWell] = useState(''), [destination, setDestination] = useState(''), [search, setSearch] = useState('');
  const [format, setFormat] = useState<LoadExportFormat>('pdf');
  const [result, setResult] = useState<{companyId: string; rows: ArchiveRow[]; filter: ArchiveFilter} | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [deviceLabel, setDeviceLabel] = useState(''), [pairing, setPairing] = useState<{companyId: string; code: string; expires: string} | null>(null);
  const [companyLabel, setCompanyLabel] = useState<{id: string; name: string} | null>(null);
  const companySelected = !!companyId && companyId !== '__no_company_access__';
  useEffect(() => {
    if (!allowed || !companySelected || !companyId) return;
    let cancelled = false;
    loadCompanyById(companyId).then(company => {if (!cancelled) setCompanyLabel({id: companyId, name: company?.name || companyId});})
      .catch(() => {if (!cancelled) setCompanyLabel({id: companyId, name: companyId});});
    return () => {cancelled = true;};
  }, [allowed, companyId, companySelected]);
  const requestId = useRef(0);
  // A previous company's result is never rendered or exported after company switching.
  const activeResult = result && result.companyId === companyId ? result : null;
  const rows = allowed && activeResult ? activeResult.rows : [];
  const totals = registerTotals(rows);
  const time = (value: string | null) => value ? new Intl.DateTimeFormat('en-US', {timeZone: activeResult?.filter.timeZone || zone, dateStyle:'short', timeStyle:'short'}).format(new Date(value)) : 'Not recorded';
  if (!authResolved) return <p className="text-gray-400">Checking access…</p>;
  if (!allowed) return <p className="text-gray-300">Dispatch or company administration access is required.</p>;
  return <section className="space-y-5 text-white">
    <div><h1 className="text-2xl font-semibold">WBP ticket register</h1>
      <p className="mt-2 text-gray-400">Loads recorded through WBP from each driver’s enrollment onward. Other haulers and drivers not using WBP are outside this report.</p></div>
    <p role="status" className="rounded-lg border border-gray-700 p-3">{companySelected
      ? <>Hauling company: <strong>{companyLabel?.id === companyId ? companyLabel.name : companyId}</strong>. Pairing codes and ticket searches use this company.</>
      : 'Choose a hauling company using Company in the header before connecting a phone or searching. The Operators list on Tickets contains oil-company customers.'}</p>
    <details className="rounded-xl border border-gray-700 p-4">
      <summary className="cursor-pointer text-amber-300">Connect a driver’s WBP app</summary>
      <p className="mt-3 text-sm text-gray-400">Create a one-use code for the selected company. The driver opens WBP → Ticket register and connects with this code. Only new ticket summaries are recorded; drivers do not need a WB account. Share the code privately with the intended driver.</p>
      <div className="mt-3 flex flex-wrap gap-3"><input aria-label="Phone or driver label" maxLength={80} value={deviceLabel} onChange={e=>setDeviceLabel(e.target.value)} placeholder="Phone / driver label" className="rounded bg-gray-800 p-2"/>
        <button disabled={busy || !deviceLabel.trim() || !companySelected} className="rounded bg-blue-700 px-4 py-2 disabled:opacity-50" onClick={async()=>{
          if (!companyId || companyId === '__no_company_access__') {setError('Select a company first.');return;}
          const scope=companyId; setBusy(true);setError('');setPairing(null);
          try {const [{httpsCallable},{getFirebaseFunctions}]=await Promise.all([import('firebase/functions'),import('@/lib/firebase')]);
            const call=httpsCallable(getFirebaseFunctions(),'wbpCreatePairing');
            const response=await call({companyId:scope,label:deviceLabel.trim()});
            const data=response.data as {code:string;expiresAtUTC:string};
            setPairing({companyId:scope,code:data.code,expires:data.expiresAtUTC});
          } catch(e){setError(e instanceof Error?e.message:'Could not create pairing code.');}finally{setBusy(false);}
        }}>Create pairing code</button></div>
      {pairing && pairing.companyId === companyId && <div className="mt-3 break-all"><code className="text-lg text-amber-200">{pairing.code}</code><p className="mt-1 text-sm text-gray-400">Expires {new Date(pairing.expires).toLocaleTimeString()}. One phone only.</p></div>}
    </details>
    <form className="grid gap-4 rounded-xl border border-gray-700 bg-gray-800 p-5 sm:grid-cols-2 lg:grid-cols-3" onSubmit={async event => {
      event.preventDefault(); if (!companyId || companyId === '__no_company_access__') {setError('Select a company first.'); return;}
      const id = ++requestId.current, scope = companyId; setBusy(true); setError(''); setResult(null);
      try {
        const filter: ArchiveFilter = {startUTC: localRegisterTimeUTC(start, zone), endUTC: localRegisterTimeUTC(end, zone), timeZone: zone, timeBasis: basis, well, destination, search};
        const rows = await searchRegister(scope, filter);
        if (id === requestId.current) setResult({companyId: scope, rows, filter});
      } catch (e) {if (id === requestId.current) setError(e instanceof Error ? e.message : 'Search failed.');}
      finally {if (id === requestId.current) setBusy(false);}
    }}>
      <label>From<input required type="datetime-local" value={start} onChange={e=>setStart(e.target.value)} className="mt-1 block w-full rounded bg-gray-900 p-2"/></label>
      <label>Until (exclusive)<input required type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)} className="mt-1 block w-full rounded bg-gray-900 p-2"/></label>
      <label>Time zone<select value={zone} onChange={e=>setZone(e.target.value)} className="mt-1 block w-full rounded bg-gray-900 p-2"><option>America/Chicago</option><option>America/Denver</option><option>America/Regina</option><option>America/Edmonton</option><option>UTC</option></select></label>
      <label>Recorded time to search<select value={basis} onChange={e=>setBasis(e.target.value as TimeBasis)} className="mt-1 block w-full rounded bg-gray-900 p-2"><option value="startedAtUTC">Ticket start</option><option value="actualPickupTimeUTC">Actual pickup</option><option value="completedAtUTC">Completed</option><option value="firstRecordedAtUTC">First recorded by WBP</option></select></label>
      <label>Pickup well or API<input value={well} onChange={e=>setWell(e.target.value)} placeholder="Iceman, or full API number" className="mt-1 block w-full rounded bg-gray-900 p-2"/></label>
      <label>Destination or API<input value={destination} onChange={e=>setDestination(e.target.value)} placeholder="Hydro Clear, White Owl Watford…" className="mt-1 block w-full rounded bg-gray-900 p-2"/></label>
      <label className="sm:col-span-2">Ticket, driver, hauling company or truck<input value={search} onChange={e=>setSearch(e.target.value)} className="mt-1 block w-full rounded bg-gray-900 p-2"/></label>
      <button disabled={busy} className="self-end rounded bg-blue-700 px-4 py-2 font-medium disabled:opacity-50">{busy ? 'Searching the register…' : 'Find loads'}</button>
    </form>
    {error && <p role="alert" className="rounded border border-amber-700 bg-amber-950 p-3 text-amber-100">{error}</p>}
    {activeResult && <>
      <div className="flex flex-wrap items-center gap-5 rounded-xl border border-gray-700 p-4">
        <strong>{totals.loads} load records</strong><strong>{totals.knownBarrels.toLocaleString()} bbl {totals.missingBarrels ? 'known subtotal' : 'recorded total'}</strong>
        {!!totals.missingBarrels && <span className="text-amber-300">{totals.missingBarrels} loads missing barrels; total incomplete</span>}
        {!!totals.prePickup && <span className="text-gray-400">{totals.prePickup} pre-pickup records excluded from volume total</span>}
        <select aria-label="Export format" value={format} onChange={e=>setFormat(e.target.value as LoadExportFormat)} className="rounded bg-gray-800 p-2"><option value="pdf">PDF</option><option value="csv">CSV</option><option value="xlsx">Excel XLSX</option><option value="xml">XML</option><option value="json">JSON</option></select>
        <button disabled={!rows.length || busy} className="rounded bg-blue-700 px-4 py-2 disabled:opacity-50" onClick={async()=>{
          if (!allowed || !companyId || activeResult.companyId !== companyId) return;
          try {await downloadReconciliation(rows, companyId, activeResult.filter, format);}
          catch(e){setError(e instanceof Error ? e.message : 'Export failed.');}
        }}>Export matched records</button>
      </div>
      <p className="text-sm text-gray-400">Window: {time(activeResult.filter.startUTC)} to before {time(activeResult.filter.endUTC)} ({activeResult.filter.timeZone}). Records without the selected time are not included. Reprints count once.</p>
      <div className="overflow-auto rounded-xl border border-gray-700"><table className="w-full text-left text-sm"><thead className="bg-gray-800"><tr>{['Ticket','Driver','Pickup','Destination','Barrels','Recorded time','Stage'].map(v=><th key={v} className="p-3">{v}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.identity} className="border-t border-gray-700"><td className="p-3">{row.capture.ticketNumber}</td><td className="p-3">{row.capture.driverName}</td><td className="p-3">{row.capture.wellName}<div className="text-xs text-gray-400">{row.capture.wellApiNumber}</div></td><td className="p-3">{row.capture.destinationName || 'Not recorded'}<div className="text-xs text-gray-400">{row.capture.destinationApiNumber}</div></td><td className="p-3">{row.capture.barrelsPulled ?? 'Unknown'}</td><td className="p-3">{time(row[activeResult.filter.timeBasis])}</td><td className="p-3">{row.capture.stage.replace('_',' ')}</td></tr>)}</tbody></table></div>
      {!rows.length && <p className="text-gray-400">No WBP records matched this window and search.</p>}
    </>}
  </section>;
}
