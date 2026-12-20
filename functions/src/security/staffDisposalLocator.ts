import { createHash } from 'node:crypto';
import * as admin from 'firebase-admin';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { requireTrustedCompanyCapability } from './trustedStaffAuthority';
import { authorizeAdminCall } from '../admin/authority';

const materials = new Set(['produced_water', 'flowback_water', 'tank_bottoms', 'settled_tank_bottoms', 'drilling_mud', 'dry_solids', 'produced_water_with_sand']);
const permissions = new Set(['preapproved', 'dispatch_permission', 'not_allowed']);
const hour = 3600000;

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(value)) throw new HttpsError('invalid-argument', 'Choose a valid site, job or directory entry.');
  return value;
}

export function disposalOperatorKey(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
  return name ? createHash('sha256').update(name).digest('hex') : '';
}

export function parseGateVerification(data: Record<string, unknown>, now: number) {
  const { latitude, longitude, receivingFrom, receivingUntil } = data;
  const evidence = typeof data.evidence === 'string' ? data.evidence.trim() : '';
  const accepted = data.materials;
  if (data.mapVerified !== true || data.publicTruckAccess !== true || typeof data.washout !== 'boolean' ||
      !evidence || evidence.length > 500 || !Array.isArray(accepted) || !accepted.length ||
      accepted.length > materials.size || accepted.some(material => !materials.has(material)) ||
      typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      (latitude === 0 && longitude === 0) ||
      typeof receivingFrom !== 'number' || !Number.isFinite(receivingFrom) ||
      typeof receivingUntil !== 'number' || !Number.isFinite(receivingUntil) || receivingUntil <= Math.max(now, receivingFrom) ||
      receivingUntil > now + 7 * 24 * hour) {
    throw new HttpsError('invalid-argument', 'Confirm the truck entrance, third-party access, materials, washout and a receiving window within the next 7 days.');
  }
  return { catalogId: id(data.catalogId), latitude, longitude, evidence, receivingFrom, receivingUntil,
    materials: [...new Set<string>(accepted)], washout: data.washout, truckEntranceVerified: true,
    publicTruckAccess: true, confirmedUntil: receivingUntil };
}

function usableDirectoryRow(row: FirebaseFirestore.DocumentData | undefined) {
  return typeof row?.displayName === 'string' && !!row.displayName.trim() && row.isBlacklisted !== true;
}

export function parseDisposalCandidate(data: Record<string, unknown>) {
  const field = (key: string, max: number, required = false) => {
    const raw = data[key];
    const value = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
    if ((raw != null && typeof raw !== 'string') || (required && !value) || value.length > max) {
      throw new HttpsError('invalid-argument', `Check ${key} and try again.`);
    }
    return value;
  };
  const name = field('name', 120, true);
  const location = field('location', 160, true);
  const { latitude, longitude } = data;
  const hasPin = latitude != null || longitude != null;
  if (hasPin && (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      (latitude === 0 && longitude === 0))) {
    throw new HttpsError('invalid-argument', 'Enter both valid GPS coordinates or leave both blank.');
  }
  const key = createHash('sha256').update(JSON.stringify([name.toLowerCase(), location.toLowerCase()])).digest('hex');
  return { id: 'submitted-' + key, name, location, phone: field('phone', 40), materials: field('materials', 240),
    solids: field('solids', 240), tankBottoms: field('tankBottoms', 240), washout: field('washout', 160), overnight: field('overnight', 160),
    ...(hasPin ? { pin: { lat: latitude, lon: longitude, kind: 'Submitted reference', verifiedEntrance: false } } : {}),
    status: 'candidate' as const, publishedOvernight: false, sources: [] };
}

async function candidateIntake(request: CallableRequest<Record<string, unknown>>) {
  const auth = request.auth;
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in to view disposal submissions.');
  const data = request.data;
  const db = admin.firestore();
  const companyId = data.companyId ? id(data.companyId) : '';
  const adminRecord = await db.collection('platform_admins').doc(auth.uid).get();
  const platform = authorizeAdminCall(auth, adminRecord.data() ?? null).ok;
  const shared = db.collection('wellbuiltDisposalCandidates');
  const company = companyId ? db.collection('companies').doc(companyId) : null;
  if (!platform) {
    const staff = await requireTrustedCompanyCapability(auth.uid, 'createDispatch');
    if (companyId !== staff.companyId || data.scope === 'shared') throw new HttpsError('permission-denied', 'Company scope mismatch.');
  }
  if (company && !(await company.get()).exists) throw new HttpsError('not-found', 'Company not found.');
  const own = company?.collection('disposalCandidates');
  if (data.action === 'loadCandidates') {
    const lists = await Promise.all([shared.limit(500).get(), ...(own ? [own.limit(500).get()] : [])]);
    return { candidates: lists.flatMap((list, index) => list.docs.map(row => {
      const { addedBy: _actor, addedAt: _time, ...candidate } = row.data();
      return { ...candidate, id: `${index === 0 ? 'shared' : 'company'}-${row.id}`, scope: index === 0 ? 'shared' : 'company' };
    })) };
  }
  const target = data.scope === 'shared' && platform ? shared : data.scope === 'company' ? own : null;
  if (!target) throw new HttpsError('permission-denied', 'Choose an allowed disposal directory.');
  const candidate = parseDisposalCandidate(data);
  const ref = target.doc(candidate.id);
  return db.runTransaction(async tx => {
    if (!(await tx.get(ref)).exists) tx.create(ref, { ...candidate, addedBy: auth.uid, addedAt: Date.now() });
    return { ok: true, id: `${data.scope}-${candidate.id}` };
  });
}

export async function staffDisposalLocatorHandler(request: CallableRequest<Record<string, unknown>>) {
  const data = request.data || {};
  if (data.action === 'loadCandidates' || data.action === 'addCandidate') return candidateIntake(request);
  const staff = await requireTrustedCompanyCapability(request.auth?.uid, 'createDispatch');
  if (data.companyId !== staff.companyId) throw new HttpsError('permission-denied', 'Company scope mismatch.');
  const db = admin.firestore();
  const company = db.collection('companies').doc(staff.companyId);
  const gateId = id(data.gateId);
  const gateRef = company.collection('disposalLocatorGates').doc(gateId);
  const directory = company.collection('swd_directory');
  const invoices = db.collection('invoices');
  const now = Date.now();

  if (data.action === 'load') {
    const [gate, jobs, catalog] = await Promise.all([
      gateRef.get(),
      invoices.where('companyId', '==', staff.companyId).where('status', '==', 'open').limit(150).get(),
      directory.limit(1000).get(),
    ]);
    return { gate: gate.data() ?? null, jobs: jobs.docs.flatMap(row => {
      const job = row.data();
      return disposalOperatorKey(job.operator) && (job.driverId || job.driverHash)
        ? [{ id: row.id, label: [job.invoiceNumber, job.wellName, job.operator].filter(Boolean).join(' · ') }] : [];
    }), catalog: catalog.docs.flatMap(row => usableDirectoryRow(row.data())
      ? [{ id: row.id, name: row.get('displayName') as string }] : []) };
  }
  if (data.action === 'verify') {
    const verification = parseGateVerification(data, now);
    return db.runTransaction(async tx => {
      const [previous, location] = await Promise.all([tx.get(gateRef), tx.get(directory.doc(verification.catalogId))]);
      if (!usableDirectoryRow(location.data())) {
        throw new HttpsError('failed-precondition', 'Choose an active company disposal directory entry.');
      }
      if (previous.get('catalogId') && previous.get('catalogId') !== verification.catalogId) {
        throw new HttpsError('failed-precondition', 'This gate is linked to a different directory entry.');
      }
      tx.set(gateRef, { ...verification, verifiedBy: staff.uid, verifiedAt: now });
      return { ok: true };
    });
  }
  if (data.action === 'hold') {
    await gateRef.set({ truckEntranceVerified: false, confirmedUntil: now, heldBy: staff.uid, heldAt: now }, { merge: true });
    return { ok: true };
  }
  if (data.action !== 'rule' && data.action !== 'grant' && data.action !== 'revoke' && data.action !== 'job') {
    throw new HttpsError('invalid-argument', 'Unknown disposal action.');
  }
  const jobId = id(data.jobId);
  return db.runTransaction(async tx => {
    const job = (await tx.get(invoices.doc(jobId))).data();
    const driverId = job?.driverId || job?.driverHash;
    const operatorId = disposalOperatorKey(job?.operator);
    if (!job || job.companyId !== staff.companyId || job.status !== 'open' ||
        typeof driverId !== 'string' || !driverId || !operatorId) {
      throw new HttpsError('permission-denied', 'Choose an open job assigned to a driver in your company.');
    }
    const ruleRef = company.collection('disposalLocatorOperators').doc(operatorId).collection('gates').doc(gateId);
    const approvalsRef = company.collection('disposalLocatorJobs').doc(jobId);
    const [policy, binding] = await Promise.all([tx.get(ruleRef), tx.get(approvalsRef)]);
    const rules: FirebaseFirestore.DocumentData[] = Array.isArray(policy.get('rules')) ? policy.get('rules') : [];
    const prior = binding.data();
    const approvals: FirebaseFirestore.DocumentData[] = prior?.driverId === driverId && prior.operatorId === operatorId &&
      Array.isArray(prior.approvals) ? prior.approvals : [];
    if (data.action === 'job') {
      const gate = (await tx.get(gateRef)).data();
      return { operator: job.operator, rules, approvals: approvals.filter(row =>
        row.gateId === gateId && row.gateVerifiedAt === gate?.verifiedAt &&
        rules.some(rule => rule.material === row.material && rule.permission === 'dispatch_permission' &&
          row.standingEffectiveAt === rule.effectiveAt && rule.validUntil > now)) };
    }
    const material = data.material;
    if (typeof material !== 'string' || !materials.has(material)) throw new HttpsError('invalid-argument', 'Choose an exact material.');
    const scope = { companyId: staff.companyId, operatorId, gateId, material };
    const validUntil = data.validUntil;
    if (data.action !== 'revoke' && (typeof validUntil !== 'number' || !Number.isFinite(validUntil) ||
      validUntil <= now || validUntil > now + (data.action === 'grant' ? 24 : 365 * 24) * hour)) {
      throw new HttpsError('invalid-argument', 'Enter a valid permission expiration.');
    }
    if (data.action === 'rule') {
      if (typeof data.permission !== 'string' || !permissions.has(data.permission)) throw new HttpsError('invalid-argument', 'Choose a standing rule.');
      tx.set(ruleRef, { rules: [...rules.filter(row => row.material !== material),
        { ...scope, permission: data.permission, effectiveAt: now, validUntil }],
        changedBy: staff.uid, changedAt: now });
      return { ok: true };
    }
    const remaining = approvals.filter(row => row.gateId !== gateId || row.material !== material);
    if (data.action === 'grant') {
      const gate = (await tx.get(gateRef)).data();
      const matching = rules.filter(row => row.material === material && row.effectiveAt <= now && now < row.validUntil);
      if (matching.length !== 1 || matching[0].permission !== 'dispatch_permission' ||
          gate?.truckEntranceVerified !== true || gate.publicTruckAccess !== true ||
          !Number.isFinite(gate.verifiedAt) || !Array.isArray(gate.materials) || !gate.materials.includes(material) || gate.confirmedUntil <= now ||
          gate.receivingUntil <= now || !usableDirectoryRow((await tx.get(directory.doc(id(gate.catalogId)))).data())) {
        throw new HttpsError('failed-precondition', 'Set Get dispatch permission and verify this gate for the material first.');
      }
      remaining.push({ ...scope, jobId, approved: true, effectiveAt: now,
        gateVerifiedAt: gate.verifiedAt, standingEffectiveAt: matching[0].effectiveAt,
        validUntil: Math.min(validUntil as number, matching[0].validUntil, gate.confirmedUntil, gate.receivingUntil), approvedBy: staff.uid });
    }
    tx.set(approvalsRef, { driverId, operatorId, approvals: remaining, changedBy: staff.uid, changedAt: now });
    return { ok: true };
  });
}

export const staffDisposalLocator = onCall({ region: 'us-central1' }, staffDisposalLocatorHandler);
