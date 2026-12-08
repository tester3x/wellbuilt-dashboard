'use client';

import { useEffect, useState } from 'react';
import { listNumberSeries, manageNumberSeries, setNumberSeriesDefault, setNumberSeriesCustomerDefault, MANAGED_SERIES_SERVICE_ENABLED, type CustomerSeriesDefault, type NumberSeriesRow } from '@/lib/numberSeries';
import { normalizeSeriesSuffix, normalizedOperator, seriesExample } from '@/lib/numberSeriesPresentation';

export function NumberSeriesCard({companyId, canEdit, operators}: {companyId: string; canEdit: boolean; operators: string[]}) {
  const [series, setSeries] = useState<NumberSeriesRow[]>([]);
  const [kind, setKind] = useState<'ticket' | 'invoice'>('ticket');
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [supportsSuffix, setSupportsSuffix] = useState(false);
  const [start, setStart] = useState('1');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [migrationReady, setMigrationReady] = useState(false);
  const [defaults, setDefaults] = useState<{ticket: string | null; invoice: string | null}>({ticket: null, invoice: null});
  const [customerDefaults, setCustomerDefaults] = useState<Record<string, CustomerSeriesDefault>>({});

  const refresh = async () => {
    setLoading(true); setSeries([]); setMigrationReady(false); setSupportsSuffix(false);
    setDefaults({ticket: null, invoice: null}); setCustomerDefaults({});
    if (!MANAGED_SERIES_SERVICE_ENABLED) { setLoading(false); return; }
    try { const result = await listNumberSeries();
      if (result.companyId !== companyId) throw Error('Number series account does not match this company.');
      setSeries(result.series.filter(row => row.companyId === companyId)); setMigrationReady(result.migrationReady);
      setSupportsSuffix(result.supportsSuffix === true);
      setDefaults({ticket: result.ticketDefaultSeriesId, invoice: result.invoiceDefaultSeriesId});
      setCustomerDefaults(result.customerDefaults || {}); setError(''); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load series'); }
    finally { setLoading(false); }
  };
  useEffect(() => { setSeries([]); setMigrationReady(false); void refresh(); }, [companyId]);

  const add = async () => {
    const normalized = prefix.trim().toUpperCase();
    const normalizedSuffix = normalizeSeriesSuffix(suffix);
    const number = Number(start);
    if (!/^[A-Z0-9]{0,12}$/.test(normalized) || normalizedSuffix === null || (normalizedSuffix && !supportsSuffix) || !Number.isSafeInteger(number) || number < 1) {
      setError('Use up to 12 prefix letters/digits, up to 8 suffix letters, and a positive starting number.');
      return;
    }
    setBusy(true);
    try {
      await manageNumberSeries({action: 'add', kind, prefix: normalized, ...(normalizedSuffix ? {suffix: normalizedSuffix} : {}), start: number});
      setPrefix(''); setSuffix(''); setStart('1'); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not add series'); }
    finally { setBusy(false); }
  };

  const toggle = async (row: NumberSeriesRow) => {
    setBusy(true);
    try {
      await manageNumberSeries({action: row.active ? 'retire' : 'reactivate', kind: row.kind, prefix: row.prefix,
        ...(row.suffix ? {suffix: row.suffix} : {})});
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not change series'); }
    finally { setBusy(false); }
  };

  const makeDefault = async (row: NumberSeriesRow) => {
    setBusy(true);
    try { await setNumberSeriesDefault(row.kind, row.id); await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not set default'); }
    finally { setBusy(false); }
  };
  const setCustomer = async (operator: string, kind: 'ticket' | 'invoice', seriesId: string) => {
    setBusy(true);
    try { await setNumberSeriesCustomerDefault(kind, operator, seriesId || null); await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not set customer default'); }
    finally { setBusy(false); }
  };
  const customerChoice = (operator: string, kind: 'ticket' | 'invoice') =>
    Object.values(customerDefaults).find(row => normalizedOperator(row.operator) === normalizedOperator(operator))?.[kind] || '';

  return <section className="bg-gray-800 rounded-lg overflow-hidden">
    <div className="px-4 py-3 border-b border-teal-500/30 bg-teal-900/20">
      <h3 className="text-teal-400 font-medium text-sm">Manage Prefixes</h3>
      <p className="text-gray-400 text-xs mt-1">White tickets and gold invoices have separate books. Existing numbers stay on their original series.</p>
    </div>
    <div className="p-4 space-y-3 text-sm">
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {!MANAGED_SERIES_SERVICE_ENABLED && <p className="text-amber-300 text-xs">Managed numbering is pending server verification. Existing ticket and invoice books continue unchanged.</p>}
      {MANAGED_SERIES_SERVICE_ENABLED && !loading && !migrationReady && <p className="text-amber-300 text-xs">Numbering migration is pending. New series cannot be opened until the existing books and their high-water marks are verified.</p>}
      {!loading && migrationReady && !supportsSuffix && <p className="text-gray-400 text-xs">Suffix creation will appear after the numbering service supports it. Existing prefix books remain available.</p>}
      {loading ? <p className="text-gray-400">Loading series…</p> :
        <div className="space-y-2">
          {MANAGED_SERIES_SERVICE_ENABLED && series.length === 0 && <p className="text-gray-400">No managed series yet. Existing books continue under legacy numbering.</p>}
          {series.map(row => <div key={row.id} className="flex items-center justify-between gap-2 rounded bg-gray-900 px-3 py-2">
            <span className="text-gray-100">{row.kind === 'ticket' ? 'White ticket' : 'Gold invoice'} · {row.prefix || '(no prefix)'}{row.suffix ? `…${row.suffix}` : ''}</span>
            <span className="text-gray-400">Next {seriesExample(row)}</span>
            {!row.active && <span className="text-amber-300">Retired</span>}
            {defaults[row.kind] === row.id ? <span className="text-teal-300">Default</span> : row.active &&
              <button type="button" disabled={!canEdit || busy} onClick={() => void makeDefault(row)} className="text-teal-300 disabled:opacity-40">Make default</button>}
            <button type="button" disabled={!canEdit || busy} onClick={() => void toggle(row)} className="text-teal-300 disabled:opacity-40">
              {row.active ? 'Retire' : 'Reactivate'}
            </button>
          </div>)}
        </div>}
      {MANAGED_SERIES_SERVICE_ENABLED && canEdit && migrationReady && <div className="flex flex-wrap gap-2 items-end border-t border-gray-700 pt-3">
        <label className="text-gray-300 text-xs">Book<br/><select value={kind} onChange={e => setKind(e.target.value as 'ticket' | 'invoice')} className="bg-gray-700 rounded p-2 text-white"><option value="ticket">White ticket</option><option value="invoice">Gold invoice</option></select></label>
        <label className="text-gray-300 text-xs">Prefix (blank allowed)<br/><input value={prefix} onChange={e => setPrefix(e.target.value)} maxLength={12} className="bg-gray-700 rounded p-2 text-white" /></label>
        <label className="text-gray-300 text-xs">Suffix (optional)<br/><input value={suffix} onChange={e => setSuffix(e.target.value)} maxLength={8} disabled={!supportsSuffix} title={supportsSuffix ? 'Up to 8 letters' : 'Waiting for the managed series service'} className="bg-gray-700 rounded p-2 text-white disabled:opacity-40" /></label>
        <label className="text-gray-300 text-xs">First number<br/><input value={start} onChange={e => setStart(e.target.value)} inputMode="numeric" className="bg-gray-700 rounded p-2 text-white w-28" /></label>
        <button type="button" disabled={busy} onClick={() => void add()} className="bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white rounded px-3 py-2">Add series</button>
      </div>}
      {operators.length > 0 && series.length > 0 && <div className="border-t border-gray-700 pt-3 space-y-2">
        <h4 className="text-gray-200">Customer defaults</h4>
        {operators.map(operator => <div key={operator} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center text-xs">
          <span className="text-gray-300">{operator}</span>
          {(['ticket', 'invoice'] as const).map(bookKind => <label key={bookKind} className="text-gray-400">
            {bookKind === 'ticket' ? 'White ticket' : 'Gold invoice'}
            <select value={customerChoice(operator, bookKind)} disabled={!canEdit || busy || !migrationReady}
              onChange={e => void setCustomer(operator, bookKind, e.target.value)}
              className="block w-full bg-gray-700 text-white rounded p-1">
              <option value="">Company default</option>
              {series.filter(row => row.kind === bookKind && row.active).map(row =>
                <option key={row.id} value={row.id}>{seriesExample(row)}</option>)}
            </select>
          </label>)}
        </div>)}
      </div>}
    </div>
  </section>;
}
