'use client';
import { freshWaterLabel } from '@/lib/freshWater';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { AppHeader } from '@/components/AppHeader';
import { hasCapability, isPlatformAdmin } from '@/lib/auth';
import { downloadLoads, ticketExportRows, type LoadExportFormat } from '@/lib/loadExports';
import { docBelongsToTenant, viewedCompanyId } from '@/lib/tenantScope';
import { loadCompanyById } from '@/lib/companySettings';
import { Ticket, fetchTickets, searchTicketsArchive } from '@/lib/tickets';
import { TicketDetailModal } from '@/components/TicketDetailModal';

export default function TicketsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-900 flex items-center justify-center"><div className="text-white">Loading...</div></div>}>
      <TicketsPageInner />
    </Suspense>
  );
}

function TicketsPageInner() {
  const { user, loading, operatingCompanyId, userCompany, authResolved } = useAuth();
  const [exportFormat, setExportFormat] = useState<LoadExportFormat>('csv');
  const [exporting, setExporting] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [submittedSearch, setSubmittedSearch] = useState((searchParams.get('search') || '').trim());
  const [refreshToken, setRefreshToken] = useState(0);
  const [scannedTickets, setScannedTickets] = useState(0);
  const [selectedTicket, setSelectedTicket] = useState<Ticket | null>(null);
  const [loadedCompanyId, setLoadedCompanyId] = useState<string | undefined | null>(null);
  const [operatorCatalog, setOperatorCatalog] = useState<{ companyId: string; companyName: string; names: string[] } | null>(null);
  const [operatorFilter, setOperatorFilter] = useState<{ companyId: string | undefined; names: string[] } | null>(null);
  const companyId = viewedCompanyId(user?.companyId, operatingCompanyId, isPlatformAdmin(user));

  useEffect(() => {
    if (!companyId || companyId === '__no_company_access__') return;
    let cancelled = false;
    loadCompanyById(companyId)
      .then(company => {
        if (!cancelled) setOperatorCatalog({ companyId, companyName: company?.name || companyId, names: company?.assignedOperators || [] });
      })
      .catch(() => {
        if (!cancelled) setOperatorCatalog({ companyId, companyName: companyId, names: [] });
      });
    return () => { cancelled = true; };
  }, [companyId]);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [user, loading, router]);

  useEffect(() => {
    if (loading || !user) return;
    let cancelled = false;
    const loadTickets = async () => {
      if (companyId === '__no_company_access__') {
        setTickets([]);
        setLoadedCompanyId(companyId);
        setDataLoading(false);
        setError('Company access is unavailable. Tickets were not loaded.');
        return;
      }
      setDataLoading(true);
      setTickets([]);
      setSelectedTicket(null);
      setScannedTickets(0);
      setError(null);
      try {
        const data = submittedSearch
          ? await searchTicketsArchive(submittedSearch, companyId || undefined, (count) => {
              if (!cancelled) setScannedTickets(count);
            }, () => cancelled)
          : await fetchTickets(200, companyId || undefined);
        if (!cancelled) {
          setTickets(data);
          setLoadedCompanyId(companyId);
          if (submittedSearch && submittedSearch === searchParams.get('search')?.trim() && data.length === 1) {
            setSelectedTicket(data[0]);
          }
        }
      } catch (err: unknown) {
        if (!cancelled) {
          console.error('Failed to fetch tickets:', err);
          setLoadedCompanyId(companyId);
          setError(err instanceof Error ? err.message : 'Failed to load tickets');
        }
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    };
    void loadTickets();
    return () => { cancelled = true; };
  }, [user, loading, companyId, submittedSearch, refreshToken, searchParams]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmittedSearch(search.trim());
    setRefreshToken((previous) => previous + 1);
  };

  // Hide rows from the previous selection immediately, before its replacement
  // request starts. Show all remains available only to platform admins.
  const companyViewLoading = loadedCompanyId !== companyId;
  const scopedTickets = companyViewLoading
    ? []
    : tickets.filter(ticket => docBelongsToTenant(ticket.companyId, companyId));
  const selectedOperators = operatorFilter?.companyId === companyId ? (operatorFilter?.names || []) : [];
  const operatorNames = Array.from(new Set([
    ...(operatorCatalog?.companyId === companyId ? (operatorCatalog?.names || []) : []),
    ...scopedTickets.map(ticket => ticket.company || ticket.operator),
    ...selectedOperators,
  ].map(name => name.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const filtered = selectedOperators.length
    ? scopedTickets.filter(ticket => selectedOperators.some(name => name.toLowerCase() === (ticket.company || ticket.operator).trim().toLowerCase()))
    : scopedTickets;

  const toggleOperator = (name: string) => {
    const next = selectedOperators.includes(name)
      ? selectedOperators.filter(selected => selected !== name)
      : [...selectedOperators, name];
    setOperatorFilter({ companyId, names: next });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white text-xl">Loading...</div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="min-h-screen bg-gray-900">
      <AppHeader />

      <main className="px-4 py-8">
        {/* Title and Controls */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
          <h2 className="text-xl font-semibold text-white">
            Tickets
            <span className="text-gray-400 text-base font-normal ml-2">
              ({filtered.length}{submittedSearch ? ' matching tickets' : ' recent tickets'})
            </span>
          </h2>

          <div className="flex flex-wrap items-center gap-3">
            {authResolved && hasCapability(user, 'viewTickets', userCompany) &&
              (hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany)) && (
              <a href="/tickets/wbp/" className="px-3 py-2 rounded-lg border border-amber-500/50 text-amber-300 hover:bg-gray-800 text-sm">
                WBP Ticket Register
              </a>
            )}
            <details className="relative text-sm">
              <summary className="cursor-pointer select-none px-3 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg text-white">
                Operators: {selectedOperators.length ? `${selectedOperators.length} selected` : 'All'}
              </summary>
              <div className="absolute right-0 z-30 mt-1 w-72 max-h-80 overflow-y-auto rounded-lg border border-gray-600 bg-gray-800 p-2 shadow-xl">
                <button type="button" onClick={() => setOperatorFilter({ companyId, names: [] })} className="w-full text-left px-2 py-2 text-blue-300 hover:bg-gray-700 rounded">
                  All operators
                </button>
                {operatorNames.map(name => (
                  <label key={name} className="flex items-center gap-2 px-2 py-2 text-gray-200 hover:bg-gray-700 rounded cursor-pointer">
                    <input type="checkbox" checked={selectedOperators.includes(name)} onChange={() => toggleOperator(name)} />
                    <span>{name}</span>
                  </label>
                ))}
                {!operatorNames.length && <p className="px-2 py-2 text-gray-400">No operators in the loaded tickets.</p>}
              </div>
            </details>
          <form onSubmit={submitSearch} className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              placeholder="Search tickets..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="px-3 py-2 bg-gray-800 border border-gray-600 rounded-lg text-white placeholder-gray-500 text-sm focus:outline-none focus:border-blue-500 w-64"
            />
            <button
              type="submit"
              disabled={!search.trim()}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50"
            >
              Search all tickets
            </button>
            {submittedSearch && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSubmittedSearch('');
                  setRefreshToken((previous) => previous + 1);
                }}
                className="px-3 py-2 text-gray-300 hover:text-white text-sm"
              >
                Clear search
              </button>
            )}
            <button
              type="button"
              onClick={() => setRefreshToken((previous) => previous + 1)}
              disabled={dataLoading}
              className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg transition-colors text-sm disabled:opacity-50"
            >
              Refresh
            </button>
          </form>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-900/50 text-red-200 rounded-lg">{error}</div>
        )}

        {authResolved && hasCapability(user, 'viewTickets', userCompany) &&
          (hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany)) && (
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
            <label className="text-gray-300" htmlFor="load-export-format">Export displayed results</label>
            <select id="load-export-format" value={exportFormat} onChange={e => setExportFormat(e.target.value as LoadExportFormat)}
              className="rounded border border-gray-600 bg-gray-800 px-3 py-2 text-white">
              <option value="csv">CSV</option><option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF</option>
              <option value="xml">XML</option><option value="json">JSON</option>
            </select>
            <button type="button" disabled={exporting || dataLoading || companyViewLoading || !filtered.length || !companyId}
              className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
              onClick={async () => {
                if (!authResolved || !hasCapability(user, 'viewTickets', userCompany) ||
                  !(hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany))) return;
                setExporting(true);
                try { await downloadLoads(ticketExportRows(filtered, companyId || ''), exportFormat); }
                catch (e) { setError(e instanceof Error ? e.message : 'Export failed.'); }
                finally { setExporting(false); }
              }}>{exporting ? 'Preparing export…' : `Export ${filtered.length} records`}</button>
            <span className="text-gray-400">{companyId && companyId !== '__no_company_access__'
              ? `Hauling company: ${operatorCatalog?.companyId === companyId ? operatorCatalog.companyName : companyId}. Operators filters oil-company customers.`
              : 'Choose a hauling company using Company in the header.'} Search the archive to include older tickets.</span>
          </div>
        )}

        {dataLoading || companyViewLoading ? (
          <div className="text-gray-400">
            {submittedSearch ? `Searching the full ticket archive... ${scannedTickets} tickets checked.` : 'Loading recent tickets...'}
          </div>
        ) : error ? null : filtered.length === 0 ? (
          <div className="text-gray-400">{submittedSearch ? `No tickets match “${submittedSearch}” in the full archive.` : 'No tickets found'}</div>
        ) : (
          <div className="bg-gray-800 rounded-lg border border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-700">
                  <tr>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300 whitespace-nowrap min-w-[80px]">Ticket #</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Invoice #</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Date</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Company</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Location</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Hauled To</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Type</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Qty</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Top</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Bottom</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Driver</th>
                    <th className="px-4 py-2 text-left text-sm font-medium text-gray-300">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700">
                  {filtered.map((ticket) => (
                    <tr
                      key={ticket.id}
                      className="hover:bg-gray-700/50 cursor-pointer transition-colors"
                      onClick={() => setSelectedTicket(ticket)}
                    >
                      <td className="px-4 py-3 text-blue-400 font-mono whitespace-nowrap">{ticket.ticketNumber}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {ticket.invoiceNumber ? (
                          <button
                            onClick={(e) => { e.stopPropagation(); router.push(`/billing?search=${ticket.invoiceNumber}`); }}
                            className="text-blue-400 font-mono text-sm hover:underline"
                          >
                            {ticket.invoiceNumber}
                          </button>
                        ) : (
                          <span className="text-gray-500 text-sm">--</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-white text-sm">{ticket.date}</td>
                      <td className="px-4 py-3 text-white">{ticket.company}</td>
                      <td className="px-4 py-3 text-white">{ticket.location}</td>
                      <td className="px-4 py-3 text-white">{ticket.hauledTo}</td>
                      <td className="px-4 py-3 text-gray-400 text-sm">{freshWaterLabel(ticket.type, ticket.waterTemperature)}</td>
                      <td className="px-4 py-3 text-white font-mono">{ticket.qty}</td>
                      <td className="px-4 py-3 text-white font-mono">{ticket.top || '--'}</td>
                      <td className="px-4 py-3 text-white font-mono">{ticket.bottom || '--'}</td>
                      <td className="px-4 py-3 text-gray-400">{ticket.driver}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {ticket.status === 'void' ? (
                          <span className="px-2 py-0.5 bg-red-900/40 text-red-400 text-xs font-medium rounded">VOID</span>
                        ) : (
                          <span className="px-2 py-0.5 bg-gray-600/30 text-gray-400 text-xs rounded">Active</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>

      {/* Paper-style detail modal */}
      {selectedTicket && !companyViewLoading && docBelongsToTenant(selectedTicket.companyId, companyId) && (
        <TicketDetailModal
          ticket={selectedTicket}
          onClose={() => setSelectedTicket(null)}
          onNavigateTicket={(t) => setSelectedTicket(t)}
        />
      )}
    </div>
  );
}
