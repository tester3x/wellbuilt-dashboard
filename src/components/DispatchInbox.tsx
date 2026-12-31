'use client';
import {useEffect,useState} from 'react';
import {httpsCallable} from 'firebase/functions';
import {getFirebaseFunctions,getFirebaseAuth} from '@/lib/firebase';
import {staffChatCall,chatIntentId,watchStaffChatCompany} from '@/lib/staffChatClient';

type Job={id?:string;driverId?:string;driverHash:string;wellName:string;status:string};
type Driver={key:string;driverId?:string;displayName:string;phone?:string;active?:boolean};
type Row={id:string;driverId:string;kind:string;priority:string;sent:number;due:number;opened:number;ack:number;delivered:number;audio:string;required:boolean;resolved:boolean;text:string;revision:number};
import {Priority} from './DispatchPriority';
// Platform accounts select an operating company. Only show this company's
// recipients when staffChat independently confirms the same tenant.
export function ScopedDispatchInbox({verifyCompany,...props}:React.ComponentProps<typeof DispatchInbox>&{verifyCompany:boolean}){
 const [confirmed,setConfirmed]=useState('');
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  if(!verifyCompany)return;
  return watchStaffChatCompany(id=>{setConfirmed(id);setFailed(false)},()=>setFailed(true));
 },[verifyCompany,props.companyId]);
 if(verifyCompany&&confirmed!==props.companyId)return failed?<p role="status">Could not verify driver alerts. Retrying…</p>:null;
 return <DispatchInbox {...props}/>;
}
export function DispatchInbox({companyId,drivers,jobs,canSend,canRedirect}:{companyId:string;drivers:Driver[];jobs:Job[];canSend:boolean;canRedirect:boolean}){
 const [rows,setRows]=useState<Row[]>([]),[now,setNow]=useState(Date.now()),[error,setError]=useState(false);
 const [driver,setDriver]=useState(''),[job,setJob]=useState(''),[text,setText]=useState(''),[level,setLevel]=useState('normal');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[tick,setTick]=useState(0);
 const [intent,setIntent]=useState('');
 useEffect(()=>{
  let stopped=false,waiting=false;
  const auth=getFirebaseAuth(),owner=auth.currentUser;
  const refresh=async()=>{
   if(stopped||waiting||document.hidden||!owner||auth.currentUser!==owner)return;
   waiting=true;
   try{
    const r=(await httpsCallable(getFirebaseFunctions(),'staffDispatchNotices')({companyId})).data as {rows:Row[];now:number};
    if(!stopped&&auth.currentUser===owner){setRows(r.rows);setNow(r.now);setError(false)}
   }catch{if(!stopped)setError(true)}finally{waiting=false}
  };
  void refresh();const timer=setInterval(refresh,15000);
  document.addEventListener('visibilitychange',refresh);
  return()=>{stopped=true;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)};
 },[companyId,tick]);
 const send=async()=>{
  if(!driver||!text.trim()||busy)return;
  const clientId=intent||chatIntentId();setIntent(clientId);setBusy(true);setMessage('');
  try{
   const {threadId}=await staffChatCall({action:'dispatch',companyId,driverId:driver});
   await staffChatCall({action:'send',companyId,threadId,clientId,text:text.trim(),noticePriority:level,redirectJobId:job});
   setIntent('');setText('');setLevel('normal');setJob('');setTick(n=>n+1);setMessage('Sent to driver chat');
  }catch{setMessage('Send unconfirmed. Check the assignment and retry.')}finally{setBusy(false)}
 };
 const pending=rows.filter(r=>r.required&&!r.ack),late=(r:Row)=>r.required&&!r.ack&&r.due<=now;
 const call=pending.filter(late).length;
 return <details className="rounded-lg border border-slate-600 bg-slate-900 text-white mb-2 px-3 py-2">
 <summary className="cursor-pointer text-sm font-semibold">Driver alerts · <span className={pending.length?'text-amber-300':''}>{pending.length} awaiting acknowledgment</span> {call>0&&<span className="text-red-300"> · {call} need a call</span>} {error&&' · Status unavailable'}</summary>
 {canSend&&<fieldset disabled={busy} onChange={()=>{setIntent('');setMessage('')}} className="flex flex-wrap gap-2 mt-3 text-sm">
 <select aria-label="Driver" className="bg-slate-800 rounded p-2" value={driver} onChange={e=>{setDriver(e.target.value);setJob('')}}><option value="">Choose driver</option>
 {drivers.filter(d=>d.active!==false&&d.driverId).map(d=><option value={d.driverId} key={d.key}>{d.displayName}</option>)}</select>
 {canRedirect&&<select aria-label="Update type" className="bg-slate-800 rounded p-2" value={job} onChange={e=>{setJob(e.target.value);if(e.target.value&&level==='normal')setLevel('ack')}}>
 <option value="">New message</option>{jobs.filter(j=>driver&&j.id&&(j.driverId||j.driverHash)===driver&&['pending','accepted','paused','in_progress'].includes(j.status)).map(j=><option value={j.id} key={j.id}>Redirect · {j.wellName} · {j.status} · {j.id?.slice(-5)}</option>)}</select>}
 <Priority value={level} change={v=>setLevel(job&&v==='normal'?'ack':v)}/>
 <input className="bg-slate-800 rounded p-2 flex-1 min-w-48" maxLength={4000} value={text} onChange={e=>setText(e.target.value)} placeholder={job?'Updated destination or route instructions':'Message to driver'}/>
 <button className="rounded bg-amber-300 px-4 py-2 text-black disabled:opacity-50" disabled={!driver||!text.trim()} onClick={send} type="button">{busy?'Sending…':'Send'}</button>
 <p className="w-full text-xs text-slate-300">{message|| (job?'Updates the driver notice only. Edit the job separately to change ticket destinations.':'Urgent alerts request one spoken reminder. Acknowledgment does not start a job.')}</p>
 </fieldset>}
 <div className="max-h-72 overflow-auto">{[...rows].sort((a,b)=>Number(late(b))-Number(late(a))||Number(b.required&&!b.ack)-Number(a.required&&!a.ack)||b.sent-a.sent).map(r=>{
 const d=drivers.find(d=>(d.driverId||d.key)===r.driverId);
 const phone=d?.phone?.replace(/[^+0-9]/g,'');
 const status=r.ack?'Acknowledged':r.opened?'Opened':r.delivered?'Delivered':'Sent';
 return <div className="flex gap-3 items-center border-t border-slate-700 mt-2 pt-2 text-sm" key={r.id}>
 <div className="flex-1 min-w-0"><b>{d?.displayName||'Driver'} · {r.priority==='urgent'?'Urgent · ':''}{r.kind}</b> <span className="text-slate-400">{new Date(r.sent).toLocaleString()}</span><p className="break-words">{r.text}</p></div>
 <div className={r.ack?'text-green-300':r.required?'text-amber-300':'text-slate-300'}>{status} · {new Date(r.ack||r.opened||r.delivered||r.sent).toLocaleTimeString()}<br/>{r.required&&!r.ack?'Awaiting acknowledgment · '+Math.max(0,Math.floor((now-r.sent)/60000))+'m':''}{r.audio&&<div>Audio · {r.audio}</div>}</div>
 {late(r)&&(phone?<a className="text-red-300 underline" href={'tel:'+phone}>Call driver</a>:<b className="text-red-300">Call driver · no number</b>)}</div>
 })}</div></details>
}
