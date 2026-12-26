export type Evidence = {
  requirementId?: string;
  compliance?: {
    customerId?: string; overrideUsed?: boolean; overrideAt?: string; status?: string; outcome?: string;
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
  rows:T[], company:string, read:(id:string)=>Promise<{companyId?:string;photos?:Photo[]}|undefined>, verifyInvoice=false
): Promise<(T & Evidence)[]> {
  if (!company || rows.some(p=>p.companyId!==company || !p.invoiceId || p.invoiceId.includes('/')))
    throw Error('Photo company could not be verified.');
  const unique = new Map(rows.map(p=>[JSON.stringify([p.invoiceId,p.photoId]),p]));
  const ids = [...new Set([...unique.values()].filter(p=>verifyInvoice || !p.compliance || !p.requirementId).map(p=>p.invoiceId))];
  const details = new Map<string,Evidence>();
  // Only fetch invoices already returned by the permission-checked review list.
  await Promise.all(Array.from({length:Math.min(ids.length,6)},async()=>{
    while(ids.length) {
      const id = ids.pop()!;
      let invoice;
      try { invoice = await read(id); } catch(e) { if(verifyInvoice)throw e; continue; }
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

type InvoiceEvidence = {
  companyId?: string; status?: string; finalPhotoIds?: string[];
  photos?: (Photo & {type?:string; takenAt?:string})[];
};
type Rule = {id:string; requiredCount?:number};

// Resolve the whole invoice before filtering by review state or page. A passing
// replacement may be outside the callable's current page of rejected photos.
export async function finalReviewRows<T extends Photo & {invoiceId:string; companyId:string}>(
  rows:T[], company:string, read:(id:string)=>Promise<InvoiceEvidence|undefined>,
  rules:(customer:string)=>Promise<Rule[]>
) {
  const invoices = new Map<string, InvoiceEvidence>();
  const specs = new Map<string,Promise<Rule[]>>();
  const allowed = new Map<string,Set<string>>();
  const evidence = await attachEvidence(rows,company,async id=>{
    const inv=await read(id);
    if(inv?.companyId===company) invoices.set(id,inv);
    return inv;
  },true);
  for(const [id,inv] of invoices) {
    if(!['closed','complete','completed'].includes(String(inv.status).toLowerCase())) continue;
    const finalIds=Array.isArray(inv.finalPhotoIds)?new Set(inv.finalPhotoIds):null;
    const photos=(inv.photos||[]).filter(p=>p?.photoId && (!finalIds || finalIds.has(p.photoId)));
    const keep=new Set<string>();
    allowed.set(id,keep);
    const slots=new Map<string,typeof photos>();
    for(const p of photos) {
      if(!p.requirementId){keep.add(p.photoId);continue;}
      const key=JSON.stringify([p.type,p.requirementId]);
      const group=slots.get(key)||[];
      group.push(p);
      slots.set(key,group);
    }
    for(const group of slots.values()){
      group.sort((a,b)=>(Date.parse(a.takenAt||'')||0)-(Date.parse(b.takenAt||'')||0));
      const last=group[group.length-1];
      let count=1;
      if(group.length>1){
        const customer=last.compliance?.customerId;
        if(customer && !customer.includes('/')){
          if(!specs.has(customer)) specs.set(customer,rules(customer));
          const rule=(await specs.get(customer))?.find(r=>r.id===last.requirementId);
          count=Math.max(1,Number(rule?.requiredCount)||1);
        }else if(finalIds) count=group.length;
      }
      for(const p of group.slice(-count))keep.add(p.photoId);
    }
  }
  return evidence.filter(p=>{
    const keep=allowed.get(p.invoiceId);
    return keep && (keep.has(p.photoId) || (!p.requirementId && p.photoId.startsWith('legacy_')));
  });
}
