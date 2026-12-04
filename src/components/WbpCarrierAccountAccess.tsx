'use client';
import {useEffect, useState} from 'react';
import {httpsCallable} from 'firebase/functions';
import {getFirebaseFunctions} from '@/lib/firebase';

type Carrier = {key: string; printedName: string};
/** Account access is separate from driver capture. No carrier name or driver switch grants read permission. */
export function WbpCarrierAccountAccess({companyId, platformAdmin, onSelect}: {
  companyId: string | undefined; platformAdmin: boolean; onSelect: (companyId: string, key: string | undefined) => void;
}) {
  const [result,setResult]=useState<{companyId:string;carriers:Carrier[]}|null>(null);
  const [selected,setSelected]=useState<{companyId:string;key:string}|null>(null);
  const [name,setName]=useState(''),[verified,setVerified]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
  useEffect(()=>{
    if(!companyId || companyId==='__no_company_access__')return;
    let cancelled=false;setBusy(true);setError('');
    httpsCallable(getFirebaseFunctions(),'wbpListCarrierAccess')({companyId}).then(response=>{
      if(cancelled)return; const carriers=(response.data as {carriers:Carrier[]}).carriers;
      setResult({companyId,carriers}); const key=carriers[0]?.key;
      setSelected({companyId,key:key||''});onSelect(companyId,key);
    }).catch(e=>{if(!cancelled){setError(e instanceof Error?e.message:'Carrier access could not be loaded.');setResult(null);onSelect(companyId,undefined);}})
      .finally(()=>{if(!cancelled)setBusy(false);});
    return ()=>{cancelled=true;};
  },[companyId,refresh,onSelect]);
  const carriers=result&&result.companyId===companyId?result.carriers:[];
  return <section className="space-y-3 rounded-xl border border-gray-700 p-4">
    <p>Company administrators control automatic capture above. Carrier names come from the ticket; drivers have nothing to set up.</p>
    <label className="block">Ticket source<select aria-label="Ticket carrier group" disabled={busy} value={selected&&selected.companyId===companyId?selected.key:''} className="ml-3 rounded bg-gray-800 p-2" onChange={e=>{
      if(!companyId)return;setSelected({companyId,key:e.target.value});onSelect(companyId,e.target.value||undefined);
    }}><option value="">Earlier paired captures</option>{carriers.map(c=><option key={c.key} value={c.key}>{c.printedName}</option>)}</select></label>
    {!busy&&!carriers.length&&!error&&<p className="text-sm text-gray-400">No carrier groups are linked to this account yet. Automatic capture remains off until verified carrier access is linked and the company switch is on.</p>}
    {error&&<p role="alert" className="text-amber-300">{error}</p>}
    {platformAdmin&&<details><summary className="cursor-pointer text-amber-300">Verified company access</summary>
      <p className="my-2 text-sm text-gray-400">For company onboarding only. Link the exact printed carrier name after verifying this account is authorized to access its tickets. Names alone never grant access; no tickets are moved or merged.</p>
      <input aria-label="Verified printed carrier name" maxLength={200} value={name} onChange={e=>setName(e.target.value)} className="rounded bg-gray-800 p-2" placeholder="Carrier exactly as printed"/>
      <label className="my-2 block"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> I verified this company account is authorized for that carrier.</label>
      <button disabled={busy||!name.trim()||!verified||!companyId} className="rounded bg-blue-700 px-3 py-2 disabled:opacity-50" onClick={async()=>{
        if(!companyId||!verified)return;setBusy(true);setError('');
        try{await httpsCallable(getFirebaseFunctions(),'wbpBindCarrierAccess')({companyId,printedName:name.trim(),authorizationVerified:true});setName('');setVerified(false);setRefresh(v=>v+1);}
        catch(e){setError(e instanceof Error?e.message:'Could not link verified access.');}finally{setBusy(false);}
      }}>Link verified carrier access</button>
    </details>}
  </section>;
}
