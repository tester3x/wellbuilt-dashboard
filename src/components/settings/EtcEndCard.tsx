'use client';

import { useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from '@/lib/firebase';
import type { CompanyConfig } from '@/lib/companySettings';

const choices = [
  ['independent', 'Independent', 'Keep the Suite shift open without prompting.'],
  ['prompt', 'Prompt driver', 'Let the driver continue working or open End Shift in Suite.'],
  ['linked', 'Linked', 'Open End Shift in Suite so the driver can finish the required steps.'],
] as const;
type Mode = typeof choices[number][0];

export function EtcEndCard({company, canEdit, onSave}: {
  company: CompanyConfig; canEdit: boolean; onSave: () => void;
}) {
  const mode = company.etcEndMode === 'independent' || company.etcEndMode === 'linked' ? company.etcEndMode : 'prompt';
  const [saved, setSaved] = useState<Mode>(mode);
  const [draft, setDraft] = useState<Mode>(mode);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => { setSaved(mode); setDraft(mode); }, [mode]);
  async function save() {
    if (!canEdit || saving || saved === draft) return;
    setSaving(true);
    setNotice('');
    try {
      const result = await httpsCallable<{companyId:string;mode:Mode},{ok:boolean;mode:Mode}>(
        getFirebaseFunctions(), 'staffSetEtcEndMode')({companyId:company.id, mode:draft});
      if (!result.data.ok || result.data.mode !== draft) throw Error('Unconfirmed');
      setSaved(draft);
      setNotice('Saved for ' + company.name + '.');
      onSave();
    } catch {
      setNotice('Could not confirm the change. Refresh and try again.');
    } finally { setSaving(false); }
  }
  return <section className="bg-gray-800 rounded-lg overflow-hidden">
    <h3 className="px-4 py-3 border-b border-orange-500/30 font-semibold text-white">ETC and Suite shifts</h3>
    <fieldset disabled={!canEdit || saving} className="m-4">
      <legend className="text-sm text-gray-200">When a driver stops the hours-of-service clock in ETC</legend>
      <div className="grid gap-2 mt-3 lg:grid-cols-3">
        {choices.map(([value,title,help]) => <label key={value}
          className={'rounded-lg border p-3 flex items-start gap-2 ' + (canEdit ? 'cursor-pointer ' : '') +
            (draft === value ? 'border-orange-400 bg-orange-500/10' : 'border-gray-600')}>
          <input className="mt-1 accent-orange-500" type="radio" name="etcEndMode" checked={draft === value}
            onChange={() => { setDraft(value); setNotice(''); }}/>
          <span><span className="block text-sm font-medium text-white">{title}
            {value === 'prompt' && <span className="ml-2 text-xs text-orange-300">Default</span>}</span>
            <span className="block mt-1 text-xs text-gray-300">{help}</span></span>
        </label>)}
      </div>
      <p className="mt-3 text-xs text-gray-400">The work shift stays open until the driver finishes in Suite. Return, mileage and post-trip requirements still apply.</p>
      <div className="flex items-center gap-3 mt-3">
        {canEdit && <button type="button" onClick={save} disabled={saved === draft || saving}
          className="rounded bg-orange-500 text-black text-sm font-medium px-3 py-2 disabled:opacity-50">{saving ? 'Saving…' : 'Save setting'}</button>}
        <span role="status" className="text-sm text-gray-200">{notice}</span>
      </div>
    </fieldset>
  </section>;
}
