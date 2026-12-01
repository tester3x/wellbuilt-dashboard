'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ref, onValue } from 'firebase/database';
import { httpsCallable } from 'firebase/functions';
import { useAuth } from '@/contexts/AuthContext';
import { hasCapability } from '@/lib/auth';
import { getFirebaseFunctions, getFirebaseDatabase } from '@/lib/firebase';
import { hasFreeOwnerWorkspace, hasOnlyIndependentDispatchPackage } from '@/lib/independentDispatchPackage';

export function AdministrationLinks() {
  const { user, userCompany } = useAuth();
  const pathname = usePathname();
  const independentOnly = !!user?.companyId && hasOnlyIndependentDispatchPackage(userCompany?.activePackages);
  const freeOwner = hasFreeOwnerWorkspace(userCompany, user?.uid);
  const limitedWorkspace = independentOnly || freeOwner;
  const canReviewLocations = !limitedWorkspace && (hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany));
  const [pendingLocations, setPendingLocations] = useState(0);
  useEffect(() => {
    if (!user || !canReviewLocations) { setPendingLocations(0); return; }
    let cancelled = false;
    const refresh = () => { void Promise.all([
      httpsCallable(getFirebaseFunctions(), 'reviewArrivalLocations')({ action: 'list' }),
      httpsCallable(getFirebaseFunctions(), 'reviewJobExceptions')({ action: 'list' }),
    ])
      .then(responses => { if (!cancelled) setPendingLocations(responses.reduce((total, response) => total + ((response.data as { items: unknown[] }).items || []).length, 0)); })
      .catch(() => {}); };
    refresh(); const timer = setInterval(refresh, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user?.uid, canReviewLocations]);
  const [pendingDriverCount, setPendingDriverCount] = useState(0);
  // Real-time listener: pending driver count → drives Admin button pulse
  // This is independent of the notification bell. Bell = awareness, pulse = persistent reminder.
  // Pulse stops ONLY when the actual pending drivers are approved/rejected.
  useEffect(() => {
    if (!user || limitedWorkspace) return;
    if (!hasCapability(user, 'manageDrivers', userCompany)) return;

    const db = getFirebaseDatabase();
    const pendingRef = ref(db, 'drivers/pending');
    const unsub = onValue(pendingRef, (snap) => {
      if (!snap.exists()) { setPendingDriverCount(0); return; }
      let count = 0;
      Object.values(snap.val()).forEach((entry: any) => {
        if (entry.status !== 'approved' && entry.status !== 'rejected') count++;
      });
      setPendingDriverCount(count);
    }, () => {
      import('@/lib/adminDashboardCatalog').then(({ adminGetDashboardCatalog }) =>
        adminGetDashboardCatalog().then((catalog) => {
          let count = 0;
          Object.values(catalog.pending || {}).forEach((entry: any) => {
            if (entry.status !== 'approved' && entry.status !== 'rejected') count++;
          });
          setPendingDriverCount(count);
        })
      ).catch(() => setPendingDriverCount(0));
    });
    return () => unsub();
  }, [user, userCompany, limitedWorkspace]);

  if (!user || limitedWorkspace) return null;
  return <div aria-label="Administration links" className="flex flex-wrap items-start gap-4 rounded-lg border border-gray-700 bg-gray-800 p-4">
          {!limitedWorkspace && hasCapability(user, 'viewAdmin', userCompany) && (
            <Link
              href={pendingDriverCount > 0 ? '/admin?tab=drivers' : '/admin'}
              className="relative px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors text-xs"
            >
              Admin
              {pendingDriverCount > 0 && !pathname.startsWith('/admin') && (
                <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-5 w-5 bg-red-500 text-[10px] text-white items-center justify-center font-bold">
                    {pendingDriverCount}
                  </span>
                </span>
              )}
            </Link>
          )}
          {!user?.companyId && (hasCapability(user, 'viewTruthDebug', userCompany) || hasCapability(user, 'viewDiagnostics', userCompany)) && (
            <details className="relative group">
              <summary className="cursor-pointer list-none rounded px-2.5 py-1.5 text-xs text-gray-200 bg-gray-700 hover:bg-gray-600 select-none">
                Admin Tools <span aria-hidden="true">▾</span>
              </summary>
              <div aria-label="Admin tools" className="mt-2 flex min-w-40 flex-col gap-1 rounded-lg border border-gray-600 bg-gray-800 p-2 shadow-xl">
                {!user?.companyId && hasCapability(user, 'viewTruthDebug', userCompany) && (
                  <>
                    {/* Plain <a> (full document load) — bypasses App Router prefetch
                        cache + stale chunk refs that caused intermittent click failures
                        on these admin-only routes. Right-click open-in-new-tab already
                        does this; the buttons should match. */}
                    <a
                      href="/admin/truth-debug/"
                      className={`px-3 py-2 rounded-lg transition-colors text-xs ${
                        pathname.startsWith('/admin/truth-debug')
                          ? 'bg-gray-600 text-white'
                          : 'bg-gray-700 hover:bg-gray-600 text-gray-200'
                      }`}
                    >
                      Truth Debug
                    </a>
                    <a
                      href="/admin/truth-rag-exports/"
                      className={`px-3 py-2 rounded-lg transition-colors text-xs ${
                        pathname.startsWith('/admin/truth-rag-exports')
                          ? 'bg-gray-600 text-white'
                          : 'bg-gray-700 hover:bg-gray-600 text-gray-200'
                      }`}
                    >
                      Truth RAG
                    </a>
                  </>
                )}
                {!user?.companyId && hasCapability(user, 'viewDiagnostics', userCompany) && (
                  <a
                    href="/admin/diagnostics/"
                    className={`px-3 py-2 rounded-lg transition-colors text-xs ${
                      pathname.startsWith('/admin/diagnostics')
                        ? 'bg-gray-600 text-white'
                        : 'bg-gray-700 hover:bg-gray-600 text-gray-200'
                    }`}
                  >
                    WB Diagnostics
                  </a>
                )}
              </div>
            </details>
          )}
          {canReviewLocations && (
            <Link href="/location-review" className="rounded-lg bg-gray-700 px-2.5 py-1.5 text-xs text-yellow-400 hover:bg-gray-600">Location Review{pendingLocations > 0 ? ' (' + pendingLocations + ')' : ''}</Link>
          )}

</div>;
}
