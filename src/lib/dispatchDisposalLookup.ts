export type DisposalPin = { lat: number; lon: number; kind: string; verifiedEntrance: boolean };

export type DisposalCandidate = {
  id: string;
  name: string;
  location: string;
  materials: string;
  solids: string;
  tankBottoms: string;
  washout: string;
  overnight: string;
  publishedOvernight: boolean;
  status: 'candidate' | 'verified';
  sources: { label: string; url: string }[];
  phone?: string;
  pin?: DisposalPin;
};

export const disposalPermissionLabels = {
  preapproved: 'Pre-approved',
  dispatch_permission: 'Get dispatch permission',
  not_allowed: 'Not allowed',
} as const;

type DisposalPermission = keyof typeof disposalPermissionLabels;
type Scope = { companyId: string; operatorId: string; gateId: string; load: string };
type Rule = Scope & { permission: DisposalPermission; effectiveAt: number; validUntil: number };
type JobApproval = Scope & { jobId: string; approved: boolean; effectiveAt: number; validUntil: number };

export function driverDisposalDecision(input: {
  scope: Scope;
  jobId?: string;
  arrivalAt: number;
  facilityConfirmed: boolean;
  rules: readonly Rule[];
  jobApprovals?: readonly JobApproval[];
}): DisposalPermission | 'candidate_hold' | 'dispatch_approved' {
  const { scope, arrivalAt, facilityConfirmed, rules } = input;
  if (!Number.isFinite(arrivalAt) || !Object.values(scope).every(value => value.trim())) return 'candidate_hold';
  const current = (record: Scope & { effectiveAt: number; validUntil: number }) =>
    record.companyId === scope.companyId && record.operatorId === scope.operatorId
    && record.gateId === scope.gateId && record.load === scope.load
    && record.effectiveAt <= arrivalAt && record.validUntil >= arrivalAt;
  const matching = rules.filter(current);
  if (matching.some(rule => rule.permission === 'not_allowed')) return 'not_allowed';
  if (!facilityConfirmed || matching.length !== 1) return 'candidate_hold';
  if (matching[0].permission === 'preapproved') return 'preapproved';
  return input.jobId && input.jobApprovals?.some(approval =>
    approval.jobId === input.jobId && approval.approved === true && current(approval))
    ? 'dispatch_approved' : 'dispatch_permission';
}

export function searchDisposalCandidates(sites: readonly DisposalCandidate[], query: string, overnightOnly: boolean) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return sites.filter(site => {
    const haystack = [site.name, site.location, site.materials, site.solids, site.tankBottoms, site.washout, site.pin?.kind]
      .join(' ').toLowerCase();
    return (!overnightOnly || site.publishedOvernight) && words.every(word => haystack.includes(word));
  });
}

export function disposalCandidateMessage(site: DisposalCandidate, load: string) {
  const pin = site.pin;
  const coordinates = pin && Number.isFinite(pin.lat) && Math.abs(pin.lat) <= 90
    && Number.isFinite(pin.lon) && Math.abs(pin.lon) <= 180 ? `${pin.lat}, ${pin.lon}` : '';
  return [
    `${site.status === 'verified' ? 'Verified facility information' : 'Disposal candidate · HOLD'} — ${site.name}`,
    `Location: ${site.location}`,
    load.trim() && `Load to check: ${load.trim()}`,
    site.phone && `Facility phone: ${site.phone}`,
    `Overnight: ${site.overnight}`,
    `Materials: ${site.materials}`,
    `Solids: ${site.solids}`,
    `Tank bottoms: ${site.tankBottoms}`,
    `Washout: ${site.washout}`,
    coordinates && pin
      ? `${pin.verifiedEntrance ? 'Truck entrance' : 'GPS reference'}: ${coordinates} (${pin.kind}${pin.verifiedEntrance ? '' : '; truck entrance unverified'})\nhttps://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates)}`
      : 'Truck entrance GPS: unverified.',
    site.status === 'verified' ? 'Customer approval:' : 'Do not route this load here. Wait for dispatch to confirm the gate and approval.',
  ].filter(Boolean).join('\n');
}

type ChatDriver = { hash: string; name: string };
export function scopedDisposalChatDrivers(response: { companyId?: string; drivers?: unknown }, companyId: string): ChatDriver[] {
  if (!companyId || response.companyId !== companyId || !Array.isArray(response.drivers)) {
    throw new Error('Unable to verify the company chat directory.');
  }
  return response.drivers.filter((driver): driver is ChatDriver =>
    typeof driver?.name === 'string' && !!driver.name.trim()
    && typeof driver.hash === 'string' && !!driver.hash.trim())
    .sort((a, b) => a.name.localeCompare(b.name));
}
