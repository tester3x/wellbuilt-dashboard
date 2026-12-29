'use client';

import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from '@/lib/firebase';
import type { RecurringRoute } from '@/lib/dispatchMakeover';

type ByDriver = Record<string, RecurringRoute[]>;
type Query = { companyId: string; driverIds: string[] };

export function useDriverRoutes(companyId: string, uid: string, ids: (string | undefined | null)[]) {
  const roster = [...new Set(ids.filter((id): id is string =>
    !!id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))].sort().join(',');
  const scope = JSON.stringify([uid, companyId, roster]);
  const [snapshot, setSnapshot] = useState<{scope: string; routes: ByDriver; error?: boolean}>();
  useEffect(() => {
    if (!companyId || !uid || !roster) return;
    let disposed = false, busy = false;
    const refresh = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const read = httpsCallable<Query, {companyId: string; routes: ByDriver}>(getFirebaseFunctions(), 'staffListRecurringRoutes');
        const drivers = roster.split(',');
        const routes: ByDriver = {};
        for (let i = 0; !disposed && i < drivers.length; i += 50) {
          const {data} = await read({companyId, driverIds: drivers.slice(i, i + 50)});
          if (data.companyId !== companyId) throw Error('Company mismatch');
          Object.assign(routes, data.routes);
        }
        if (!disposed) setSnapshot({scope, routes});
      } catch {
        if (!disposed) setSnapshot({scope, routes: {}, error: true});
      } finally { busy = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [companyId, uid, roster, scope]);
  return snapshot?.scope === scope ? snapshot : undefined;
}

export function DriverRecurringRoutes({routes}: {routes?: RecurringRoute[]}) {
  if (!routes?.length) return null;
  return <details className="mt-2 border-t border-slate-600/60 pt-1 text-xs text-slate-200">
    <summary className="cursor-pointer py-1 text-amber-300" title="Driver-created recurring routes • Read only">
      <span className="font-bold">DRV ∞</span> · {routes.length === 1 ? routes[0].pickup : routes.length + ' recurring routes'}
    </summary>
    <ul aria-label="Driver recurring routes" className="space-y-1">
      {routes.map(({pickup, destination, activity, operator}, i) =>
        <li key={i} className="rounded bg-slate-950/40 px-2 py-1 break-words">
          <div>{pickup}{destination && ' → ' + destination}</div>
          <div className="text-slate-400">{[activity, operator].filter(Boolean).join(' · ')}</div>
        </li>)}
    </ul>
  </details>;
}
