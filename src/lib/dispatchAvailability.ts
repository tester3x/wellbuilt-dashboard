import { arrivalPoint, arrivalTimestampMs, type ArrivalInvoice, type ArrivalJob, type ArrivalPoint } from './driverArrivalRecommendations';
import type { RecurringRoute } from './dispatchMakeover';

const minute = 60000;
const norm = (s?: string | null) => typeof s === 'string' ? s.trim().toLowerCase() : '';
const phases = ['en_route_pickup','on_site_pickup','en_route_dropoff','on_site_dropoff'];
const near = (a: ArrivalPoint, b: ArrivalPoint) => Math.hypot((a.lat-b.lat)*111.2,
  (a.lng-b.lng)*111.2*Math.cos(a.lat*Math.PI/180)) <= .5;

type Sample = { company: string; driver: string; pickup: string; drop: string; phase: number;
  point: ArrivalPoint | null; end: number; duration: number };
export type Availability = { incomplete?: boolean; serviceHold?: boolean; pendingPwOnly?: boolean; nextAvailableAt?: number;
  availabilityNote?: string; queueCount: number };

// Learn time to close, not the time to drive to a hypothetical next job.
// Only uninterrupted, single-haul timelines with plausible remaining legs.
export function finishSamples(invoices: ArrivalInvoice[], company: string): Sample[] {
  const samples: Sample[] = [];
  const seen = new Set<string>();
  for (const inv of invoices) {
    if (!company || inv.companyId !== company || !inv.driverId || inv.haulGroupId ||
        !['closed','submitted','approved','paid'].includes(inv.status || '') ||
        norm(inv.commodityType) !== 'production water' || !Array.isArray(inv.timeline)) continue;
    const events = [...inv.timeline].filter(e => e && e.type !== 'accept')
      .sort((a,b) => arrivalTimestampMs(a.timestamp)-arrivalTimestampMs(b.timestamp));
    if (events.map(e=>e.type).join(',') !== 'depart,arrive,depart_site,arrive,close') continue;
    const times = events.map(e=>arrivalTimestampMs(e.timestamp));
    const pickup = norm(inv.wellName), drop = norm(inv.hauledTo);
    if (!pickup || !drop || norm(events[1].locationName)!==pickup || norm(events[3].locationName)!==drop ||
        (events[2].locationName && ![pickup,drop].includes(norm(events[2].locationName)))) continue;
    for (let i=3;i>=0;i--) {
      const leg = times[i+1]-times[i];
      if (!times[i] || leg < minute || leg > 180*minute) break;
      const key = JSON.stringify([inv.driverId,i,times[i],times[4]]);
      if (seen.has(key)) continue;
      seen.add(key);
      samples.push({company,driver:inv.driverId,pickup,drop,phase:i,
        point:arrivalPoint(events[i].lat,events[i].lng),end:times[4],duration:times[4]-times[i]});
    }
  }
  return samples;
}

type Work = ArrivalJob & { disposalName?: string; haulGroupId?: string; verifiedHaulGroupId?: string };
export function driverAvailability(jobs: Work[], recurring: RecurringRoute[], samples: Sample[],
  company: string, now: number): Availability {
  const current = jobs.filter(j => ['in_progress','accepted','paused'].includes(j.status));
  const queue = jobs.filter(j => ['pending','pending_approval'].includes(j.status));
  const queueCount = queue.reduce((sum,j)=>sum+Math.max(0,(j.loadCount || 1)-(j.loadsCompleted || 0)),0)
    + current.reduce((sum,j)=>sum+Math.max(0,(j.loadCount || 1)-(j.loadsCompleted || 0)-1),0);
  const unknown = (availabilityNote: string): Availability => ({queueCount,availabilityNote});
  if ([...current,...queue].some(j=>j.jobType==='service') ||
      recurring.some(r=>!['pw','production water'].includes(norm(r.activity)))) {
    return {queueCount,serviceHold:true,availabilityNote:'Unavailable · SW'};
  }
  if (!current.length) return {queueCount,pendingPwOnly:queue.length>0 && queue.every(j=>j.jobType==='pw')};
  if (current.some(j=>j.status==='paused'||j.driverStage==='paused')) return unknown('Paused · finish unknown');
  const job = current[0];
  const destination = (j: Work) => norm(j.hauledTo) || norm(j.disposalName) || norm(j.disposal);
  const drop = destination(job);
  if (current.some(j=>j.jobType!=='pw' || j.companyId!==company || j.splitGroupId) ||
      ((current.length>1 || job.haulGroupId || job.verifiedHaulGroupId) &&
       (!job.verifiedHaulGroupId || current.some(j=>j.verifiedHaulGroupId!==job.verifiedHaulGroupId ||
          j.driverStage!=='on_site_dropoff' || destination(j)!==drop)))) return unknown('Itinerary uncertain');
  const phase = phases.indexOf(job.driverStage || '');
  const start = arrivalTimestampMs(job.stageUpdatedAt);
  if (!company || !start || phase<0 || start>now || now-start>360*minute || !drop) return unknown('Finish unknown');
  const pickup = norm(job.ndicWellName || job.wellName);
  // WB T captures GPS at the transition. It identifies the start of this leg,
  // never the truck's live position. Ignore a previous stage's leftover fix.
  const point = Math.abs(arrivalTimestampMs(job.driverGpsAt)-start)<=2*minute
    ? arrivalPoint(job.driverLat,job.driverLng) : null;
  if (phase===0 && !point) return unknown('Pickup drive unknown');
  const route = samples.filter(s=>s.company===company && s.phase===phase && s.end<=start &&
    s.end>=now-14*86400000 && s.drop===drop && (phase===3 || s.pickup===pickup));
  const local = point ? route.filter(s=>s.point && near(s.point,point)) : [];
  const matches = local.length>=3 || phase===0 ? local : route;
  const own = matches.filter(s=>s.driver===job.driverId);
  const times = (own.length>=3 ? own : matches).map(s=>s.duration).sort((a,b)=>a-b);
  if (times.length<3) return unknown('Limited trip history');
  const middle = Math.floor(times.length/2);
  const typical = (times[middle]+times[Math.floor((times.length-1)/2)])/2;
  const finish = start+typical;
  if (finish<=now) return unknown('Taking longer than usual');
  return {queueCount,nextAvailableAt:finish,availabilityNote:
    (phase<3 ? 'Rough finish ~' : 'Est. finish ~')+new Date(finish).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})};
}
