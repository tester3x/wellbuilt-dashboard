'use client';
import { DriverRecurringRoutes } from './DriverRecurringRoutes';
import {sortBoardDrivers} from '@/lib/dispatchMakeover';
import {useState} from 'react';
export interface DispatchBoardDriverRow {
  availabilityNote?:string; serviceHold?:boolean; pendingPwOnly?:boolean; nextAvailableAt?:number;
  recurring?: import('@/lib/dispatchMakeover').RecurringRoute[];
  key:string; name:string; shift:string; currentWork:string; stage:string;
  queued:number; active:number; eligible?:boolean; canSelect:boolean;
}
// Presentation only; identity, shift authority and permissions come from Dispatch.
export function DispatchBoardDrivers({rows,selected,onSelect,loading}:{rows:DispatchBoardDriverRow[];
  selected:Set<string>;onSelect:(key:string)=>void;loading:boolean}){
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState('all');
  const sorted = sortBoardDrivers(rows.map(row => ({
    ...row, eligible: row.eligible ?? true,
    onShift: row.shift === 'On shift', shiftUnknown: row.shift === 'Shift status unavailable',
    activeJobs: row.active, queuedJobs: row.queued
  })));
  const visible=sorted.filter(r=>(filter==='all'||(filter==='working'?r.active>0:r.shift==='On shift'&&!r.serviceHold&&r.active===0))&&
    `${r.name} ${r.currentWork}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="dispatch-board-drivers" aria-label="Driver roster">
    <div className="flex flex-wrap items-center justify-between gap-2 mb-2"><h3 className="text-base font-semibold text-white">Drivers &amp; active work</h3>
      <span className="text-xs text-gray-400">{rows.filter(r=>r.shift==='On shift'&&!r.serviceHold&&r.active===0).length} on shift without an active job</span></div>
    <div className="flex flex-wrap gap-2 mb-3"><input type="search" aria-label="Search board drivers" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search drivers or work" className="min-w-0 flex-1 rounded border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white"/>
      <select aria-label="Driver work filter" value={filter} onChange={e=>setFilter(e.target.value)} className="rounded border border-gray-600 bg-gray-900 px-2 text-sm text-white"><option value="all">All drivers</option><option value="unassigned">On shift · no active job</option><option value="working">Working</option></select></div>
    {loading?<p role="status" className="text-sm text-gray-400">Loading drivers and work…</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-xs text-gray-400"><tr><th className="py-2">Driver / shift</th><th>Current work</th><th>Next</th><th><span className="sr-only">Selection</span></th></tr></thead><tbody>
      {visible.map(r=><tr key={r.key} className={`border-t border-gray-700 ${selected.has(r.key)?'bg-cyan-950/60':''}`}><td className="py-3 pr-2"><div className="font-semibold text-white">{r.name}</div><div className={`mt-1 text-xs ${r.shift==='On shift'?'text-green-400':'text-gray-400'}`}>{r.shift}</div>{r.availabilityNote&&<div className="mt-1 text-xs text-amber-300">{r.availabilityNote}</div>}<DriverRecurringRoutes routes={r.recurring}/></td>
        <td className="max-w-52 py-3 pr-2"><div className="break-words text-gray-200">{r.currentWork||'No active job'}</div>{r.stage&&<div className="mt-1 text-xs text-cyan-300">{r.stage}</div>}</td><td className="py-3 pr-2 text-xs text-gray-300">{r.queued?`${r.queued} queued`:'—'}</td>
        <td className="py-3 text-right"><button type="button" aria-label={`Choose ${r.name} for assignment`} aria-pressed={selected.has(r.key)} disabled={!r.canSelect} onClick={()=>onSelect(r.key)} className="rounded border border-cyan-700 px-2 py-1.5 text-xs text-cyan-300 disabled:cursor-not-allowed disabled:opacity-40">{selected.has(r.key)?'Selected':'Choose'}</button></td></tr>)}
    </tbody></table>{!visible.length&&<p className="py-6 text-center text-sm text-gray-400">No drivers match this view</p>}</div>}
    <p className="mt-3 text-xs text-gray-500">Shift status is separate from job assignment. Driver checks still apply when work starts.</p>
  </section>;
}
