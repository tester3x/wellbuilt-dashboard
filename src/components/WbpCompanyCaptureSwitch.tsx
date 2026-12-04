'use client';
import {useEffect, useState} from 'react';
import {httpsCallable} from 'firebase/functions';
import {getFirebaseFunctions} from '@/lib/firebase';

export function WbpCompanyCaptureSwitch({companyId}: {companyId: string | undefined}) {
  const [state, setState] = useState<{companyId: string; enabled: boolean} | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    if (!companyId) return;
    let cancelled = false; setBusy(true); setError('');
    httpsCallable(getFirebaseFunctions(), 'wbpCompanyCapturePolicy')({companyId})
      .then(response => {if (!cancelled) setState({companyId, enabled: (response.data as {enabled: boolean}).enabled === true});})
      .catch(() => {if (!cancelled) {setState(null); setError('Could not load company capture setting.');}})
      .finally(() => {if (!cancelled) setBusy(false);});
    return () => {cancelled = true;};
  }, [companyId]);
  const ready = !!companyId && state?.companyId === companyId;
  return <section className="rounded-xl border border-gray-700 p-4 space-y-2">
    <label className="flex items-center gap-3 font-semibold">
      <input type="checkbox" checked={ready && state?.enabled === true} disabled={!ready || busy}
        onChange={async event => {
          if (!companyId) return;
          const scope = companyId, enabled = event.target.checked; setBusy(true); setError('');
          try {
            const response = await httpsCallable(getFirebaseFunctions(), 'wbpCompanyCapturePolicy')({companyId: scope, enabled});
            setState({companyId: scope, enabled: (response.data as {enabled: boolean}).enabled === true});
          } catch {setError('Could not save company capture setting.');} finally {setBusy(false);}
        }}/> Automatically save WBP tickets
    </label>
    <p className="text-sm text-gray-400">Off by default. Applies to verified carrier names linked below. Drivers have no login, codes or capture setup. Printing never waits for capture. Turning off stops new server acceptance and preserves previously saved tickets.</p>
    {error && <p role="alert" className="text-amber-300">{error}</p>}
  </section>;
}
