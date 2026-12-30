export function Priority({value,change}:{value:string;change:(v:string)=>void}){
 return <select aria-label="Driver notification" className="rounded border border-slate-600 bg-slate-900 text-xs text-white p-2" value={value} onChange={e=>change(e.target.value)}>
 <option value="normal">Normal</option><option value="ack">Require acknowledgment</option><option value="urgent">Urgent + voice</option></select>
}
