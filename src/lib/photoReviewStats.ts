export type Evidence = {
  requirementId?: string;
  compliance?: {
    overrideUsed?: boolean; overrideAt?: string; status?: string; outcome?: string;
    redFlag?: boolean; concernLevel?: string; concernReason?: string;
    reason?: string; score?: number; threshold?: number;
  };
  readFailed?: boolean;
};
type Row = Evidence & {driverId: string; reviewStatus: string; driverReply?:{text:string}; replyUnavailable?:boolean};

export function classify(p: Evidence) {
  const c = p.compliance;
  const manual = c?.overrideUsed === true;
  const unavailable = c?.status === 'unavailable' || c?.outcome === 'unverified' ||
    /without verification|couldn.t verify|photo check was interrupted|recognition unavailable/i.test(c?.reason || '');
  const concern = c?.redFlag === true || c?.outcome === 'review' ||
    c?.concernLevel === 'high' || c?.concernLevel === 'medium';
  const failed = c?.status === 'fail' || c?.outcome === 'retake';
  const passed = c?.status === 'pass' || c?.outcome === 'verified' || c?.outcome === 'review';
  // Manual saves can synthesize "fail" even when no model decision exists.
  const unknown = manual && !unavailable && !Number.isFinite(c?.score) &&
    (!c?.reason || /^accepted manually$/i.test(c.reason));
  const checked = !unknown && !unavailable && (passed || failed || (manual && Number.isFinite(c?.score)));
  const required = !!p.requirementId || manual;
  const override = manual && checked;
  const labels: string[] = [];
  if (unavailable) labels.push('Recognition unavailable');
  if (unknown) labels.push('Check unknown');
  if (manual) labels.push('Use anyway');
  if (concern) labels.push('AI concern');
  if (failed && !manual && !unavailable) labels.push('Failed check');
  if (!labels.length) labels.push(p.readFailed ? 'Evidence unavailable' : passed ? 'Passed' :
    c?.status === 'pending' ? 'Check pending' : 'No check recorded');
  return {manual, unavailable, concern, required, checked, override, labels,
    exception: manual || concern || failed || unavailable};
}

export const categories = ['All results','Driver replies','Use anyway','Recognition unavailable','AI concerns','Failed checks'] as const;
export type Category = typeof categories[number];
export function matches(p: Row, category: Category, needs: boolean) {
  const x = classify(p);
  const followUp=p.reviewStatus==='rejected' && (!!p.driverReply || p.replyUnavailable);
  if (needs && !followUp && (p.reviewStatus !== 'unreviewed' || !x.exception)) return false;
  switch(category) {
    case 'Driver replies': return !!p.driverReply;
    case 'Use anyway': return x.override;
    case 'Recognition unavailable': return x.unavailable;
    case 'AI concerns': return x.concern;
    case 'Failed checks': return x.labels.includes('Failed check');
    default: return true;
  }
}

export function summarize(rows: Row[]) {
  const totals = new Map<string, {id:string; required:number; checked:number; overrides:number; unavailable:number; concerns:number}>();
  for (const p of rows) {
    const x = classify(p);
    if (!x.required && !x.concern && !x.unavailable) continue;
    const id = p.driverId || '';
    const t = totals.get(id) ?? {id,required:0,checked:0,overrides:0,unavailable:0,concerns:0};
    if (x.required) t.required++;
    if (x.required && x.checked) t.checked++;
    if (x.override) t.overrides++;
    if (x.unavailable) t.unavailable++;
    if (x.concern) t.concerns++;
    totals.set(id,t);
  }
  return [...totals.values()].map(t=>({...t,rate:t.checked ? t.overrides/t.checked : null}))
    .sort((a,b)=>(b.rate??-1)-(a.rate??-1) || b.checked-a.checked);
}

type Photo = Evidence & {photoId:string};
export async function attachEvidence<T extends Photo & {invoiceId:string;companyId:string}>(
  rows:T[], company:string, read:(id:string)=>Promise<{companyId?:string;photos?:Photo[]}|undefined>
): Promise<(T & Evidence)[]> {
  if (!company || rows.some(p=>p.companyId!==company || !p.invoiceId || p.invoiceId.includes('/')))
    throw Error('Photo company could not be verified.');
  const unique = new Map(rows.map(p=>[JSON.stringify([p.invoiceId,p.photoId]),p]));
  const ids = [...new Set([...unique.values()].filter(p=>!p.compliance || !p.requirementId).map(p=>p.invoiceId))];
  const details = new Map<string,Evidence>();
  // Only fetch invoices already returned by the permission-checked review list.
  await Promise.all(Array.from({length:Math.min(ids.length,6)},async()=>{
    while(ids.length) {
      const id = ids.pop()!;
      let invoice;
      try { invoice = await read(id); } catch { continue; }
      if (invoice?.companyId!==company || !Array.isArray(invoice.photos)) continue;
      for (const photo of invoice.photos) {
        if (!photo?.photoId) continue;
        const {requirementId,compliance}=photo;
        details.set(JSON.stringify([id,photo.photoId]),{requirementId,compliance});
      }
    }
  }));
  return [...unique].map(([key,p])=>{
    const e=details.get(key);
    return {...p,requirementId:e?.requirementId??p.requirementId,compliance:e?.compliance??p.compliance,
      readFailed:!e && !p.compliance && !p.photoId.startsWith('legacy_')};
  });
}
