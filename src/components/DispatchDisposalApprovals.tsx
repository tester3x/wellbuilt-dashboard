'use client';

import { useEffect, useRef, useState } from 'react';
import { staffDisposalLocator } from '@/lib/staffDisposalLocatorClient';
import { disposalPermissionLabels } from '@/lib/dispatchDisposalLookup';

const materials = {
  produced_water: 'Produced water',
  flowback_water: 'Flowback water',
  tank_bottoms: 'Pumpable tank bottoms',
  settled_tank_bottoms: 'Settled tank-bottom solids',
  drilling_mud: 'Drilling mud',
  dry_solids: 'Dry solids',
  produced_water_with_sand: 'Produced water with sand',
};
type Option = { id: string; name?: string; label?: string };
type Gate = { catalogId?: string; latitude?: number; longitude?: number; evidence?: string; materials?: string[];
  washout?: boolean; truckEntranceVerified?: boolean; confirmedUntil?: number; receivingFrom?: number; receivingUntil?: number };
type Load = { gate: Gate | null; jobs: Option[]; catalog: Option[] };
type Rule = { material: string; permission?: keyof typeof disposalPermissionLabels; validUntil: number };
type Job = { operator: string; rules: Rule[]; approvals: Rule[] };
const field = 'rounded border border-slate-500 bg-slate-950 p-2 text-white';
const button = 'rounded bg-cyan-900 px-3 py-2 text-white disabled:opacity-50';
function localDate(value?: number) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function DispatchDisposalApprovals({ gateId, companyId }: { gateId: string; companyId: string }) {
  const [directory, setDirectory] = useState<Load>();
  const [job, setJob] = useState<Job>();
  const [jobId, setJobId] = useState('');
  const [material, setMaterial] = useState('');
  const [message, setMessage] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [busy, setBusy] = useState(false);
  const [gateRevision, setGateRevision] = useState(0);
  const lock = useRef(false);
  const attempt = useRef(0);
  const call = (action: string, values: Record<string, unknown> = {}) =>
    staffDisposalLocator({ action, ...values, companyId, gateId });
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try { await work(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The disposal update failed.'); }
    finally { lock.current = false; setBusy(false); }
  }
  async function loadDirectory() {
    const next = await call('load') as Load;
    setDirectory(next);
    setLatitude(next.gate?.latitude?.toString() ?? '');
    setLongitude(next.gate?.longitude?.toString() ?? '');
    setGateRevision(value => value + 1);
  }
  async function loadJob(nextJobId: string) {
    const generation = ++attempt.current;
    const next = nextJobId ? await call('job', { jobId: nextJobId }) as Job : undefined;
    if (attempt.current === generation) setJob(next);
  }
  useEffect(() => { void run(loadDirectory); }, [companyId, gateId]);
  const gate = directory?.gate;
  const verified = gate?.truckEntranceVerified === true && (gate.confirmedUntil || 0) > Date.now();
  const standing = job?.rules.find(rule => rule.material === material && rule.validUntil > Date.now());
  const granted = job?.approvals.some(rule => rule.material === material && rule.validUntil > Date.now());
  const pin = latitude.trim() && longitude.trim() && Math.abs(Number(latitude)) <= 90 && Math.abs(Number(longitude)) <= 180
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(latitude + ',' + longitude)}`
    : '';
  return <section aria-label="Disposal gate and approvals" className="space-y-3 rounded border border-slate-600 p-3">
    <h4 className="font-semibold">{verified ? 'Truck gate verified' : 'Candidate · hold'}</h4>
    {!directory ? <button type="button" disabled={busy} className={button} onClick={() => void run(loadDirectory)}>
      {busy ? 'Loading settings…' : 'Retry settings'}
    </button> : <fieldset disabled={busy} className="space-y-4">
      <form key={gateRevision} className="space-y-3" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        void run(async () => {
          await call('verify', {
            catalogId: values.get('catalogId'), latitude: Number(values.get('latitude')), longitude: Number(values.get('longitude')),
            evidence: values.get('evidence'), materials: values.getAll('accepted'),
            receivingFrom: new Date(String(values.get('receivingFrom'))).getTime(),
            receivingUntil: new Date(String(values.get('receivingUntil'))).getTime(),
            washout: values.get('washout') === 'yes', mapVerified: values.has('verified'),
            publicTruckAccess: values.has('publicTruckAccess'),
          });
          await loadDirectory();
          setMessage('Truck gate verification saved.');
        });
      }}>
        <label className="grid gap-1">Company drop-off entry
          <select name="catalogId" required className={field} defaultValue={gate?.catalogId || ''}>
            <option value="">Choose a directory entry</option>
            {directory.catalog.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1">Truck entrance latitude<input name="latitude" type="number" step="any" required className={field} value={latitude} onChange={event => setLatitude(event.target.value)} /></label>
          <label className="grid gap-1">Truck entrance longitude<input name="longitude" type="number" step="any" required className={field} value={longitude} onChange={event => setLongitude(event.target.value)} /></label>
        </div>
        {pin && <a className="text-cyan-300 underline" href={pin} target="_blank" rel="noreferrer">Check entrance on map</a>}
        <label className="grid gap-1">Confirmation source
          <input name="evidence" required maxLength={500} className={field} defaultValue={gate?.evidence} placeholder="Operator, date and confirmation reference" />
        </label>
        <fieldset className="space-y-1"><legend>Materials confirmed at this gate</legend>
          {Object.entries(materials).map(([key, label]) => <label className="flex gap-2" key={key}>
            <input type="checkbox" name="accepted" value={key} defaultChecked={gate?.materials?.includes(key)} />{label}
          </label>)}
        </fieldset>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1">Receiving from (local time)<input type="datetime-local" name="receivingFrom" required className={field} defaultValue={localDate(gate?.receivingFrom)} /></label>
          <label className="grid gap-1">Receiving until (local time)<input type="datetime-local" name="receivingUntil" required className={field} defaultValue={localDate(gate?.receivingUntil)} /></label>
        </div>
        <label className="grid gap-1">Tank washout in this receiving window
          <select required name="washout" className={field} defaultValue={gate?.washout ? 'yes' : ''}>
            <option value="">Choose washout status</option><option value="yes">Verified available</option><option value="no">Unavailable or unconfirmed</option>
          </select>
        </label>
        <label className="flex gap-2"><input key={pin} type="checkbox" name="verified" required />I verified this is the truck entrance</label>
        <label className="flex gap-2"><input type="checkbox" name="publicTruckAccess" required />Operator confirmed third-party tanker access</label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={button}>Save gate verification</button>
          {verified && <button type="button" className={button} onClick={() => void run(async () => {
            await call('hold');
            await loadDirectory();
            setMessage('Gate returned to candidate hold.');
          })}>Return gate to hold</button>}
        </div>
      </form>
      <div className="grid gap-2 border-t border-slate-600 pt-3">
        <label className="grid gap-1">Open job
          <select value={jobId} className={field} onChange={event => {
            const next = event.target.value;
            setJobId(next); setJob(undefined);
            void run(() => loadJob(next));
          }}>
            <option value="">Choose an open job</option>
            {directory.jobs.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
          </select>
        </label>
        {job && <>
          <label className="grid gap-1">Material for approval
            <select value={material} className={field} onChange={event => setMaterial(event.target.value)}>
              <option value="">Choose a material</option>
              {Object.entries(materials).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          {material && <>
            <p>{job.operator}{standing?.permission ? ` · ${disposalPermissionLabels[standing.permission]}` : ''}</p>
            <form className="flex flex-wrap items-end gap-2" key={jobId + material + standing?.validUntil} onSubmit={event => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              void run(async () => {
                await call('rule', { jobId, material, permission: values.get('permission'),
                  validUntil: new Date(String(values.get('expiration'))).getTime() });
                await loadJob(jobId);
                setMessage('Standing material rule saved.');
              });
            }}>
              <label className="grid gap-1">Standing rule<select aria-label="Standing rule" name="permission" required className={field} defaultValue={standing?.permission || ''}>
                <option value="">Choose a rule</option>
                {Object.entries(disposalPermissionLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label className="grid gap-1">Rule expires (local time)<input type="datetime-local" name="expiration" required className={field} defaultValue={localDate(standing?.validUntil)} /></label>
              <button type="submit" className={button}>Save material rule</button>
            </form>
            {(granted || (standing?.permission === 'dispatch_permission' && verified)) && <>
              <button type="button" className={button} onClick={() => void run(async () => {
                await call(granted ? 'revoke' : 'grant', { jobId, material, validUntil: Date.now() + 23 * 3600000 });
                await loadJob(jobId);
                setMessage(granted ? 'One-job permission revoked.' : 'Approved for this job only.');
              })}>{granted ? 'Revoke one-job permission' : 'Approve this job only'}</button>
              <p className="text-sm text-slate-300">One-job permission expires when the receiving window or standing rule ends, and within 24 hours.</p>
            </>}
          </>}
        </>}
      </div>
    </fieldset>}
    <p role="status" className="text-sm">{message}</p>
  </section>;
}
