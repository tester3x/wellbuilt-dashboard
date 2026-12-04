import * as admin from 'firebase-admin';
import * as https from 'firebase-functions/v2/https';
import {createHash, randomBytes, timingSafeEqual} from 'crypto';
import {authorizeAdminCall} from '../admin/authority';
import {requireIndependentDispatchAuthority} from '../security/independentDispatchAuthority';
import {requireTrustedCompanyCapability} from '../security/trustedStaffAuthority';
import {validateWbpCapture, wbpLoadIdentity, wbpCaptureRevision} from './ticketCapture';
import {ArchiveRow, matchesArchiveTerms, planArchiveCapture, validateArchiveFilter} from './archiveModel';
import {carrierIdentity, verifiedCarrierAccess} from './carrierIdentity';

const COMPANY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DEVICE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const root = (companyId: string) => admin.firestore().collection('wbp_archive_companies').doc(companyId);
type Request = {auth?: {uid: string; token: Record<string, unknown>} | null; data: any};
function active() {
  if (process.env.WBP_REGISTER_ENABLED !== 'true') throw new https.HttpsError('failed-precondition', 'WBP ticket register is not enabled yet.');
}
function company(input: unknown): string {
  if (typeof input !== 'string' || !COMPANY.test(input)) throw new https.HttpsError('invalid-argument', 'Select a company.');
  return input;
}
/** Existing server-owned authority; body company/role flags never grant access. */
export async function authorizeWbpArchive(request: Request, manage = false) {
  const companyId = company(request.data?.companyId), uid = request.auth?.uid;
  if (!uid) throw new https.HttpsError('unauthenticated', 'Sign in required.');
  if (request.auth?.token.wellbuiltAdmin === true) {
    const record = await admin.firestore().collection('platform_admins').doc(uid).get();
    const result = authorizeAdminCall({uid, token: request.auth.token}, record.data());
    if (!result.ok) throw new https.HttpsError('permission-denied', 'Platform authority unavailable.');
  } else {
    const authority = await requireIndependentDispatchAuthority(uid, 'createDispatch');
    if (authority.companyId !== companyId) throw new https.HttpsError('permission-denied', 'Wrong company.');
    if (!manage) await requireTrustedCompanyCapability(uid, 'viewTickets');
  }
  const record = await admin.firestore().collection('companies').doc(companyId).get();
  if (!record.exists || record.data()?.status === 'inactive') throw new https.HttpsError('permission-denied', 'Company unavailable.');
  return {companyId, uid};
}

export async function createWbpPairing(request: Request) {
  active();
  const actor = await authorizeWbpArchive(request, true);
  const label = String(request.data?.label || '').trim();
  if (!label || label.length > 80) throw new https.HttpsError('invalid-argument', 'Device label required.');
  const code = 'WBP1-' + randomBytes(24).toString('base64url');
  const expiresAtUTC = new Date(Date.now() + 15 * 60_000).toISOString();
  await admin.firestore().collection('wbp_pairing_codes').doc(hash(code)).create({
    schemaVersion: 1, companyId: actor.companyId, label, createdBy: actor.uid, expiresAtUTC, deviceId: null,
  });
  return {code, expiresAtUTC};
}

/** No WB account required on a driver's phone. Pairing is one company-scoped grant. */
export async function exchangeWbpPairing(input: any) {
  active();
  const {code, deviceId, deviceSecret} = input || {};
  if (typeof code !== 'string' || !/^WBP1-[A-Za-z0-9_-]{32}$/.test(code) ||
    typeof deviceId !== 'string' || !DEVICE.test(deviceId) || typeof deviceSecret !== 'string' || !/^[a-f0-9]{64}$/.test(deviceSecret))
    throw new https.HttpsError('invalid-argument', 'Invalid pairing request.');
  const db = admin.firestore(), ref = db.collection('wbp_pairing_codes').doc(hash(code));
  const credentialHash = hash('wbp-device/v1/' + deviceSecret);
  return db.runTransaction(async tx => {
    const pairing = (await tx.get(ref)).data();
    if (!pairing || Date.parse(pairing.expiresAtUTC) < Date.now()) throw new https.HttpsError('permission-denied', 'Pairing code expired.');
    const companyId = company(pairing.companyId);
    const deviceRef = db.collection('wbp_devices').doc(deviceId);
    const device = (await tx.get(deviceRef)).data();
    const companyRecord = (await tx.get(db.collection('companies').doc(companyId))).data();
    if (!companyRecord || companyRecord.status === 'inactive') throw new https.HttpsError('permission-denied', 'Company unavailable.');
    if (pairing.deviceId) {
      if (pairing.deviceId !== deviceId || device?.credentialHash !== credentialHash || device?.enabled !== true)
        throw new https.HttpsError('permission-denied', 'Pairing code already used.');
      return {companyId, deviceId, enrolledAtUTC: device.enrolledAtUTC};
    }
    if (device) throw new https.HttpsError('already-exists', 'Device identity already paired; use a fresh pairing identity.');
    const enrolledAtUTC = new Date().toISOString();
    tx.create(deviceRef, {schemaVersion: 1, companyId, credentialHash, enrolledAtUTC,
      enabled: true, label: pairing.label, pairedBy: pairing.createdBy});
    tx.update(ref, {deviceId, consumedAtUTC: enrolledAtUTC});
    return {companyId, deviceId, enrolledAtUTC};
  });
}

export async function revokeWbpDevice(request: Request) {
  active();
  const actor = await authorizeWbpArchive(request, true);
  const deviceId = request.data?.deviceId;
  if (typeof deviceId !== 'string' || !DEVICE.test(deviceId)) throw new https.HttpsError('invalid-argument', 'Invalid device.');
  const ref = admin.firestore().collection('wbp_devices').doc(deviceId);
  await admin.firestore().runTransaction(async tx => {
    const device = (await tx.get(ref)).data();
    if (!device || device.companyId !== actor.companyId) throw new https.HttpsError('permission-denied', 'Wrong company.');
    tx.update(ref, {enabled: false, revokedAtUTC: new Date().toISOString(), revokedBy: actor.uid});
  });
  return {ok: true};
}

function bearer(value: unknown) {
  if (typeof value !== 'string') throw new https.HttpsError('unauthenticated', 'Device credential required.');
  const match = /^Bearer ([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(value);
  if (!match || !DEVICE.test(match[1])) throw new https.HttpsError('unauthenticated', 'Invalid device credential.');
  return {deviceId: match[1], credentialHash: hash('wbp-device/v1/' + match[2])};
}
/** A write-only installation credential. It conveys no company membership or archive read access. */
export async function registerWbpCaptureDevice(input: any) {
  active();
  if (process.env.WBP_CARRIER_CAPTURE_ENABLED !== 'true') throw new https.HttpsError('failed-precondition', 'Carrier capture is not enabled yet.');
  const {deviceId, deviceSecret} = input || {};
  if (typeof deviceId !== 'string' || !DEVICE.test(deviceId) || typeof deviceSecret !== 'string' || !/^[a-f0-9]{64}$/.test(deviceSecret))
    throw new https.HttpsError('invalid-argument', 'Invalid installation identity.');
  const db = admin.firestore(), ref = db.collection('wbp_devices').doc(deviceId);
  const credentialHash = hash('wbp-device/v1/' + deviceSecret), now = new Date().toISOString();
  const start = input.captureStartedAtUTC == null ? now : input.captureStartedAtUTC;
  if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(start) ||
    !Number.isFinite(Date.parse(start)) || new Date(start).toISOString().slice(0, 19) !== start.slice(0, 19) ||
    Date.parse(start) > Date.now() + 300_000 || Date.parse(start) < 0)
    throw new https.HttpsError('invalid-argument', 'Invalid local capture start.');
  return db.runTransaction(async tx => {
    const device = (await tx.get(ref)).data();
    if (device) {
      if (device.credentialHash !== credentialHash || device.enabled !== true) throw new https.HttpsError('permission-denied', 'Installation unavailable.');
      if (!device.captureStartedAtUTC) tx.update(ref, {captureStartedAtUTC: new Date(start).toISOString()});
      return {deviceId, enrolledAtUTC: device.enrolledAtUTC};
    }
    // Bound anonymous registration without retaining IP addresses or giving any read permission.
    const quotaRef = db.collection('wbp_capture_limits').doc(now.slice(0, 10));
    const quota = (await tx.get(quotaRef)).data();
    if ((quota?.registrations || 0) >= 1000) throw new https.HttpsError('resource-exhausted', 'Try again later; captures remain on the phone.');
    tx.set(quotaRef, {registrations: (quota?.registrations || 0) + 1});
    tx.create(ref, {schemaVersion: 1, mode: 'carrier-write-only', credentialHash, enrolledAtUTC: now, captureStartedAtUTC: new Date(start).toISOString(), enabled: true});
    return {deviceId, enrolledAtUTC: now};
  });
}

/** A public yes/no policy lookup discloses no tickets, company account ID or credentials. */
export async function wbpCarrierPolicy(input: any) {
  active();
  const key = input?.carrierKey;
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new https.HttpsError('invalid-argument', 'Invalid carrier key.');
  const db = admin.firestore(), grant = (await db.collection('wbp_carrier_access').doc(key).get()).data();
  let enabled = false, enabledAtUTC: string | null = null;
  if (process.env.WBP_CARRIER_CAPTURE_ENABLED === 'true' && grant && verifiedCarrierAccess(grant, grant.companyId)) {
    const [companyRecord, policy] = await Promise.all([
      db.collection('companies').doc(grant.companyId).get(), db.collection('wbp_company_capture').doc(grant.companyId).get()]);
    enabled = companyRecord.exists && companyRecord.data()?.status !== 'inactive' && policy.data()?.enabled === true;
    if (enabled && typeof policy.data()?.enabledAtUTC === 'string' && Number.isFinite(Date.parse(policy.data()?.enabledAtUTC))) enabledAtUTC = policy.data()?.enabledAtUTC;
    enabled = enabled && enabledAtUTC !== null;
  }
  return {carrierKey: key, enabled, enabledAtUTC, checkedAtUTC: new Date().toISOString(), maxAgeSeconds: 86400};
}
async function capturePolicyActor(request: Request) {
  const companyId = company(request.data?.companyId), uid = request.auth?.uid;
  if (!uid) throw new https.HttpsError('unauthenticated', 'Sign in required.');
  if (request.auth?.token.wellbuiltAdmin === true) return authorizeWbpArchive(request, true);
  const actor = await requireTrustedCompanyCapability(uid, 'manageCompany');
  if (actor.companyId !== companyId) throw new https.HttpsError('permission-denied', 'Wrong company.');
  const record = await admin.firestore().collection('companies').doc(companyId).get();
  if (!record.exists || record.data()?.status === 'inactive') throw new https.HttpsError('permission-denied', 'Company unavailable.');
  return actor;
}
export async function companyWbpCapturePolicy(request: Request) {
  active(); const actor = await capturePolicyActor(request), db = admin.firestore();
  const ref = db.collection('wbp_company_capture').doc(actor.companyId);
  if (request.data?.enabled !== undefined && typeof request.data.enabled !== 'boolean')
    throw new https.HttpsError('invalid-argument', 'Invalid switch value.');
  return db.runTransaction(async tx => {
    const prior = (await tx.get(ref)).data();
    if (request.data?.enabled === undefined) return {enabled: prior?.enabled === true};
    const enabled = request.data.enabled;
    const now = new Date().toISOString();
    tx.set(ref, {enabled, enabledAtUTC: enabled ? (prior?.enabled === true ? prior.enabledAtUTC : now) : null,
      updatedAtUTC: now, updatedBy: actor.uid});
    return {enabled};
  });
}

export async function acceptWbpCarrierCapture(input: unknown, authorization: unknown) {
  active();
  if (process.env.WBP_CARRIER_CAPTURE_ENABLED !== 'true') throw new https.HttpsError('failed-precondition', 'Carrier capture is not enabled yet.');
  const credential = bearer(authorization), capture = validateWbpCapture(input), carrier = carrierIdentity(capture.haulingCompany);
  const db = admin.firestore();
  return db.runTransaction(async tx => {
    const deviceRef = db.collection('wbp_devices').doc(credential.deviceId), device = (await tx.get(deviceRef)).data();
    if (!device?.enabled || typeof device.credentialHash !== 'string' || device.credentialHash.length !== credential.credentialHash.length ||
      !timingSafeEqual(Buffer.from(device.credentialHash), Buffer.from(credential.credentialHash)))
      throw new https.HttpsError('unauthenticated', 'Installation credential unavailable.');
    // Enforce company consent transactionally, including requests from older app versions.
    const grant = (await tx.get(db.collection('wbp_carrier_access').doc(carrier.key))).data();
    if (!grant || !verifiedCarrierAccess(grant, grant.companyId)) throw new https.HttpsError('permission-denied', 'Company capture is off.');
    const companyRecord = (await tx.get(db.collection('companies').doc(grant.companyId))).data();
    const policy = (await tx.get(db.collection('wbp_company_capture').doc(grant.companyId))).data();
    if (!companyRecord || companyRecord.status === 'inactive' || policy?.enabled !== true ||
        typeof policy.enabledAtUTC !== 'string' || !Number.isFinite(Date.parse(policy.enabledAtUTC)) || Date.parse(capture.capturedAtUTC) < Date.parse(policy.enabledAtUTC))
      throw new https.HttpsError('permission-denied', 'Company capture is off for this capture.');
    const identity = wbpLoadIdentity(carrier.key, capture), revision = wbpCaptureRevision(capture);
    const group = db.collection('wbp_archive_carriers').doc(carrier.key), rowRef = group.collection('loads').doc(identity);
    const revisionRef = rowRef.collection('revisions').doc(revision);
    const [prior, seen] = await Promise.all([tx.get(rowRef), tx.get(revisionRef)]);
    if (seen.exists) return {status: 'duplicate', identity, revision, carrierKey: carrier.key};
    const now = new Date().toISOString();
    // Observe explicit WBP captures after opt-in, including an already-started job. Never scan old tickets.
    const plan = planArchiveCapture(capture, carrier.key, device.captureStartedAtUTC || device.enrolledAtUTC, now, (prior.data() as ArchiveRow) || null, 'capture');
    if (!('row' in plan)) return {status: plan.status, identity, revision, carrierKey: carrier.key};
    const hour = now.slice(0, 13), count = device.captureHour === hour ? device.captureCount || 0 : 0;
    if (count >= 240) throw new https.HttpsError('resource-exhausted', 'Capture limit reached; retain and retry later.');
    tx.create(revisionRef, {capture, deviceId: credential.deviceId, receivedAtUTC: now, revision, provenance: 'printed-carrier-unverified'});
    tx.set(rowRef, {...plan.row, carrierKey: carrier.key, provenance: 'printed-carrier-unverified'});
    tx.set(group, {carrierKey: carrier.key, printedName: carrier.printedName, lastRecordedAtUTC: now}, {merge: true});
    tx.update(deviceRef, {captureHour: hour, captureCount: count + 1});
    return {status: plan.status, identity, revision, carrierKey: carrier.key};
  });
}

export async function listWbpCarrierAccess(request: Request) {
  active(); const actor = await authorizeWbpArchive(request);
  const snapshot = await admin.firestore().collection('wbp_carrier_access').where('companyId', '==', actor.companyId).limit(100).get();
  return {carriers: snapshot.docs.filter(doc => verifiedCarrierAccess(doc.data(), actor.companyId))
    .map(doc => ({key: doc.id, printedName: doc.data().printedName}))};
}

/** Company onboarding only: a platform authority must verify the account/carrier link separately. */
export async function bindWbpCarrierAccess(request: Request) {
  active(); const actor = await authorizeWbpArchive(request, true);
  if (request.auth?.token.wellbuiltAdmin !== true) throw new https.HttpsError('permission-denied', 'Verified platform authority required.');
  if (request.data?.authorizationVerified !== true) throw new https.HttpsError('invalid-argument', 'Verify the company account authorization before linking access.');
  const carrier = carrierIdentity(request.data?.printedName), ref = admin.firestore().collection('wbp_carrier_access').doc(carrier.key);
  await admin.firestore().runTransaction(async tx => {
    const prior = (await tx.get(ref)).data();
    if (prior && prior.companyId !== actor.companyId) throw new https.HttpsError('already-exists', 'Carrier access belongs to another account; no transfer performed.');
    tx.set(ref, {companyId: actor.companyId, printedName: carrier.printedName, verified: true, enabled: true,
      verifiedBy: actor.uid, verifiedAtUTC: new Date().toISOString()});
  });
  return {key: carrier.key, printedName: carrier.printedName};
}
export async function acceptWbpCapture(input: unknown, authorization: unknown) {
  active();
  const credential = bearer(authorization), capture = validateWbpCapture(input), db = admin.firestore();
  return db.runTransaction(async tx => {
    const deviceRef = db.collection('wbp_devices').doc(credential.deviceId);
    const device = (await tx.get(deviceRef)).data();
    if (!device?.enabled || typeof device.credentialHash !== 'string' ||
      device.credentialHash.length !== credential.credentialHash.length ||
      !timingSafeEqual(Buffer.from(device.credentialHash), Buffer.from(credential.credentialHash)))
      throw new https.HttpsError('unauthenticated', 'Device credential unavailable or revoked.');
    const companyId = company(device.companyId);
    const companyRecord = (await tx.get(db.collection('companies').doc(companyId))).data();
    if (!companyRecord || companyRecord.status === 'inactive') throw new https.HttpsError('permission-denied', 'Company unavailable.');
    const policy = (await tx.get(db.collection('wbp_company_capture').doc(companyId))).data();
    if (policy?.enabled !== true) throw new https.HttpsError('permission-denied', 'Company capture is off.');
    const identity = wbpLoadIdentity(companyId, capture), revision = wbpCaptureRevision(capture);
    const rowRef = root(companyId).collection('loads').doc(identity);
    const revisionRef = rowRef.collection('revisions').doc(revision);
    const [prior, seen] = await Promise.all([tx.get(rowRef), tx.get(revisionRef)]);
    if (seen.exists) return {status: 'duplicate', identity, revision};
    const receivedAtUTC = new Date().toISOString();
    const plan = planArchiveCapture(capture, companyId, device.enrolledAtUTC, receivedAtUTC, (prior.data() as ArchiveRow) || null);
    if (!('row' in plan)) return {status: plan.status, identity, revision};
    // Immutable revision and current projection commit together. No WB T billing write or WB M delivery here.
    tx.create(revisionRef, {capture, deviceId: credential.deviceId, receivedAtUTC, revision});
    tx.set(rowRef, plan.row);
    return {status: plan.status, identity, revision};
  });
}

export async function searchWbpArchive(request: Request) {
  active();
  const actor = await authorizeWbpArchive(request);
  const filter = validateArchiveFilter(request.data?.filter);
  const carrierKey = request.data?.carrierKey;
  let source = root(actor.companyId);
  if (carrierKey != null) {
    if (typeof carrierKey !== 'string' || !/^[a-f0-9]{64}$/.test(carrierKey)) throw new https.HttpsError('invalid-argument', 'Invalid carrier.');
    const grant = await admin.firestore().collection('wbp_carrier_access').doc(carrierKey).get();
    if (!verifiedCarrierAccess(grant.data(), actor.companyId)) throw new https.HttpsError('permission-denied', 'Carrier access is not verified for this account.');
    source = admin.firestore().collection('wbp_archive_carriers').doc(carrierKey);
  }
  let query = source.collection('loads').where(filter.timeBasis, '>=', filter.startUTC)
    .where(filter.timeBasis, '<', filter.endUTC).orderBy(filter.timeBasis).orderBy(admin.firestore.FieldPath.documentId()).limit(201);
  const cursor = request.data?.cursor;
  if (cursor != null) {
    if (!cursor || typeof cursor.time !== 'string' || typeof cursor.identity !== 'string' || !/^wbp_[a-f0-9]{64}$/.test(cursor.identity))
      throw new https.HttpsError('invalid-argument', 'Invalid page cursor.');
    query = query.startAfter(cursor.time, cursor.identity);
  }
  const snapshot = await query.get(), scanned = snapshot.docs.slice(0, 200);
  const rows = scanned.map(doc => doc.data() as ArchiveRow).filter(row => row.companyId === (carrierKey || actor.companyId) && matchesArchiveTerms(row, filter))
    .map(row => ({...row, companyId: actor.companyId})); // Read projection only, after verified grant; source provenance/identity retained.
  const last = scanned[scanned.length - 1];
  return {rows, scanned: scanned.length, coverage: 'Loads recorded through WBP',
    nextCursor: snapshot.docs.length > 200 && last ? {time: last.get(filter.timeBasis), identity: last.id} : null};
}

const options = {region: 'us-central1', timeoutSeconds: 30, memory: '256MiB' as const};
export const wbpCreatePairing = https.onCall(options, createWbpPairing);
export const wbpRevokeDevice = https.onCall(options, revokeWbpDevice);
export const wbpSearchTickets = https.onCall(options, searchWbpArchive);
export const wbpCompanyCapturePolicy = https.onCall(options, companyWbpCapturePolicy);
export const wbpListCarrierAccess = https.onCall(options, listWbpCarrierAccess);
export const wbpBindCarrierAccess = https.onCall(options, bindWbpCarrierAccess);
export const wbpTicketDevice = https.onRequest({...options, cors: false}, async (req, res) => {
  try {
    if (req.method !== 'POST' || req.get('origin') || !req.is('application/json') || !req.rawBody || req.rawBody.length > 18000)
      throw new https.HttpsError('invalid-argument', 'Invalid device request.');
    const deliveryId = req.body?.deliveryId;
    if (['capture', 'carrierCapture'].includes(req.body?.action) && (typeof deliveryId !== 'string' || !/^[a-f0-9]{64}$/.test(deliveryId)))
      throw new https.HttpsError('invalid-argument', 'Invalid delivery identity.');
    const result = req.body?.action === 'pair' ? await exchangeWbpPairing(req.body)
      : req.body?.action === 'policy' ? await wbpCarrierPolicy(req.body)
      : req.body?.action === 'register' ? await registerWbpCaptureDevice(req.body)
      : req.body?.action === 'carrierCapture' ? await acceptWbpCarrierCapture(req.body.capture, req.get('authorization'))
      : req.body?.action === 'capture' ? await acceptWbpCapture(req.body.capture, req.get('authorization'))
      : (() => { throw new https.HttpsError('invalid-argument', 'Unknown action.'); })();
    // Echo only after durable admission. Native retry IDs are not authoritative load IDs.
    res.set('Cache-Control', 'no-store').json({...result, ...(deliveryId ? {deliveryId} : {})});
  } catch (error) {
    const code = error instanceof https.HttpsError ? error.code : 'invalid-argument';
    const status = code === 'unauthenticated' ? 401 : code === 'permission-denied' ? 403 : code === 'failed-precondition' ? 503 : code === 'resource-exhausted' ? 429 : 400;
    res.status(status).set('Cache-Control', 'no-store').json({error: code});
  }
});
