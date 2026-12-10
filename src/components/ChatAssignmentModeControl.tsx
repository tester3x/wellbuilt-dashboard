'use client';
import { useEffect, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseAuth, getFirebaseFunctions } from '@/lib/firebase';

type Mode = 'manual' | 'auto';
export function ChatAssignmentModeControl({companyId, canManage}: {companyId:string;canManage:boolean}) {
  const [mode,setMode]=useState<Mode|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const alive=useRef(false);
  const flight=useRef(false);
  useEffect(()=>{
    alive.current=true;
    const owner=getFirebaseAuth().currentUser;
    let current=true;
    const refresh=async()=>{
      if (!current || !owner || getFirebaseAuth().currentUser!==owner || flight.current || document.visibilityState==='hidden') return;
      flight.current=true;
      try {
        const {data}=await httpsCallable(getFirebaseFunctions(),'chatDispatchAssignmentSettings')({op:'get',companyId});
        const row=data as {companyId?:string;mode?:Mode};
        if(row.companyId!==companyId || !['manual','auto'].includes(row.mode||''))throw Error('Assignment mode scope unavailable');
        if(current && getFirebaseAuth().currentUser===owner){setMode(row.mode!);setError('');}
      }catch{if(current){setMode(null);setError('Assignment mode unavailable.');}}
      finally{flight.current=false;}
    };
    void refresh();
    window.addEventListener('focus',refresh);
    const timer=window.setInterval(refresh,30000);
    return()=>{current=false;alive.current=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[companyId]);
  async function change(next:Mode){
    const owner=getFirebaseAuth().currentUser;
    if(!owner || !canManage || !mode || mode===next || flight.current)return;
    flight.current=true;setBusy(true);setError('');
    try{
      const {data}=await httpsCallable(getFirebaseFunctions(),'chatDispatchAssignmentSettings')({op:'set',mode:next,companyId});
      const row=data as {companyId?:string;mode?:Mode};
      if(row.companyId!==companyId || row.mode!==next)throw Error('Assignment mode not confirmed');
      if(alive.current && getFirebaseAuth().currentUser===owner)setMode(next);
    }catch{if(alive.current){setMode(null);setError('Assignment mode not confirmed. Refocus to refresh.');}}
    finally{flight.current=false;if(alive.current)setBusy(false);}
  }
  return <div role="group" aria-label="Chat request assignment mode" className="flex flex-wrap items-center gap-1">
    <span>Chat assignment:</span>
    {mode===null ? <span role="status">{error||'Checking mode...'}</span> : <>
      <button type="button" aria-pressed={mode==='manual'} disabled={!canManage||busy} onClick={()=>void change('manual')}>Manual</button>
      <button type="button" aria-pressed={mode==='auto'} disabled={!canManage||busy} onClick={()=>void change('auto')}>Auto</button>
      <span title="Only new eligible requests are automatically assigned; unresolved requests remain available.">{mode==='auto'?'Eligible new requests auto-assign':'Review then assign'}</span>
    </>}
  </div>;
}
