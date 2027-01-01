import * as admin from 'firebase-admin';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { requireSecureDriver } from '../security/requireDriverAuth';
import { requireTrustedCompanyCapability } from '../security/trustedStaffAuthority';
import { equipmentCollection, type Equipment } from './types/equipment';
import type { ActorRef } from './types/actor';

type Data = Record<string, unknown>;
const db = admin.firestore();
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const word = (value: unknown, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const optional = (value: unknown, max = 300) => value == null ? '' : word(value, max);
const required = (value: unknown, label: string, max = 300) => {
  const text = word(value, max);
  if (!text) throw new HttpsError('invalid-argument', `${label} is required`);
  return text;
};
const validId = (value: unknown, label: string) => {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new HttpsError('invalid-argument', `Invalid ${label}`);
  return value;
};
const stringArray = (value: unknown, max = 12) => {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max || value.some(item => typeof item !== 'string' || item.length > 180))
    throw new HttpsError('invalid-argument', 'Invalid reference list');
  return [...new Set(value.map(item => item.trim()).filter(Boolean))];
};
const numberOrNull = (value: unknown, label: string) => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1000000000) throw new HttpsError('invalid-argument', `Invalid ${label}`);
  return number;
};
const dateOrNull = (value: unknown, label: string) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'string' ? new Date(`${value}T00:00:00Z`) : new Date(NaN);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    throw new HttpsError('invalid-argument', `Invalid ${label}`);
  return value;
};
const partKey = (manufacturer: string, partNumber: string) =>
  `${manufacturer}|${partNumber}`.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 120);

async function actor(request: CallableRequest<unknown>): Promise<{ companyId: string; uid: string; actorRef: ActorRef }> {
  if (request.auth?.token?.kind === 'driver') {
    const driver = await requireSecureDriver(request, { allowLegacyHash: false });
    if (!driver.companyId || !idPattern.test(driver.companyId)) throw new HttpsError('permission-denied', 'Driver company required');
    return { companyId: driver.companyId, uid: driver.uid, actorRef: { type: 'canonical_driver', driverId: driver.driverId } };
  }
  const staff = await requireTrustedCompanyCapability(request.auth?.uid, 'manageEquipment');
  return { companyId: staff.companyId, uid: staff.uid, actorRef: { type: 'dashboard', uid: staff.uid } };
}

async function equipmentFor(companyId: string, equipmentId: string): Promise<Equipment> {
  const snapshot = await db.collection(equipmentCollection(companyId)).doc(validId(equipmentId, 'equipmentId')).get();
  const equipment = snapshot.data() as Equipment | undefined;
  if (!equipment || equipment.companyId !== companyId || equipment.equipmentTypeId !== 'truck')
    throw new HttpsError('not-found', 'Truck not found in this company');
  return equipment;
}

function parsePart(input: Data) {
  const name = required(input.name, 'Name');
  const category = required(input.category, 'Category', 100);
  const manufacturer = required(input.manufacturer, 'Manufacturer', 150);
  const partNumber = required(input.partNumber, 'Part number', 150);
  const referencePrice = numberOrNull(input.referencePrice, 'reference price');
  const referencePriceDate = dateOrNull(input.referencePriceDate, 'reference price date');
  if (referencePrice !== null && !referencePriceDate)
    throw new HttpsError('invalid-argument', 'Reference price date is required');
  const sourceUrl = optional(input.sourceUrl, 1000);
  if (sourceUrl && !/^https:\/\/[^\s]+$/i.test(sourceUrl)) throw new HttpsError('invalid-argument', 'Source must be an HTTPS URL');
  return {
    name, category, manufacturer, partNumber,
    references: stringArray(input.references),
    dimensions: optional(input.dimensions, 1000), material: optional(input.material, 300),
    notes: optional(input.notes, 2000), fitment: optional(input.fitment, 1000),
    sourceUrl, supplier: optional(input.supplier, 200),
    referencePrice, referencePriceDate, referenceCurrency: referencePrice === null ? '' : 'USD',
    verification: input.verification === 'confirmed' ? 'confirmed' : 'identified',
    photos: stringArray(input.photos, 8),
  };
}

function parseReplacement(input: Data) {
  const date = dateOrNull(input.date, 'replacement date');
  if (!date) throw new HttpsError('invalid-argument', 'Replacement date required');
  const quantity = numberOrNull(input.quantity, 'quantity');
  if (quantity === null || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000)
    throw new HttpsError('invalid-argument', 'Quantity must be a whole number from 1 to 1000');
  return {
    date, quantity, mileage: numberOrNull(input.mileage, 'mileage'),
    hours: numberOrNull(input.hours, 'hours'), actualCost: numberOrNull(input.actualCost, 'actual cost'),
    supplier: optional(input.supplier, 200), notes: optional(input.notes, 2000),
    receipt: optional(input.receipt, 1000), installedBy: optional(input.installedBy, 200),
  };
}

export const eQuipmentParts = onCall({ timeoutSeconds: 60, memory: '256MiB' }, async request => {
  const { companyId, uid, actorRef } = await actor(request);
  const input = request.data as Data | null;
  const op = word(input?.op, 40);
  const parts = db.collection(`companies/${companyId}/parts_catalog`);
  const events = db.collection(`companies/${companyId}/part_replacements`);

  if (op === 'ensureTruck') {
    const unitNumber = required(input?.unitNumber, 'Truck number', 40).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 -]{0,39}$/.test(unitNumber))
      throw new HttpsError('invalid-argument', 'Invalid truck number');
    const collection = db.collection(equipmentCollection(companyId));
    const ref = collection.doc();
    const equipment = await db.runTransaction(async transaction => {
      const matches = await transaction.get(collection.where('unitNumber', '==', unitNumber));
      const trucks = matches.docs.map(doc => doc.data() as Equipment)
        .filter(item => item.companyId === companyId && item.equipmentTypeId === 'truck');
      if (trucks.length > 1) throw new HttpsError('failed-precondition', 'Duplicate truck numbers need fleet review');
      if (trucks.length === 1) return trucks[0];
      const now = new Date().toISOString();
      const newTruck: Equipment = {
        equipmentId: ref.id, companyId, equipmentTypeId: 'truck', unitNumber,
        status: 'ready', active: true, healthScore: null,
        createdAt: now, updatedAt: now,
        createdBy: actorRef, updatedBy: actorRef,
      };
      transaction.create(ref, newTruck);
      return newTruck;
    });
    return { truck: equipment };
  }

  if (op === 'listTrucks') {
    const snapshots = await db.collection(equipmentCollection(companyId)).where('equipmentTypeId', '==', 'truck').get();
    return { trucks: snapshots.docs.map(doc => doc.data()).filter(item => item.companyId === companyId) };
  }
  if (op === 'list') {
    const equipmentId = input?.equipmentId ? validId(input.equipmentId, 'equipmentId') : '';
    if (equipmentId) await equipmentFor(companyId, equipmentId);
    const [partSnapshots, eventSnapshots] = await Promise.all([parts.get(), events.get()]);
    const all = partSnapshots.docs.map(doc => ({ ...doc.data(), id: doc.id })) as Array<Data & { id: string }>;
    const replacements = eventSnapshots.docs.map(doc => ({ ...doc.data(), id: doc.id })) as Array<Data & { id: string }>;
    return {
      parts: equipmentId ? all.filter(part => Array.isArray(part.equipmentIds) && part.equipmentIds.includes(equipmentId)) : all,
      replacements: equipmentId ? replacements.filter(event => event.equipmentId === equipmentId) : replacements,
      trucks: equipmentId ? [] : (await db.collection(equipmentCollection(companyId)).where('equipmentTypeId', '==', 'truck').get()).docs.map(doc => doc.data()),
    };
  }
  if (op === 'savePart') {
    const equipmentId = validId(input?.equipmentId, 'equipmentId');
    await equipmentFor(companyId, equipmentId);
    const part = parsePart((input?.part || {}) as Data);
    const id = partKey(part.manufacturer, part.partNumber);
    if (!id) throw new HttpsError('invalid-argument', 'Invalid part identity');
    if (input?.edit === true && validId(input?.partId, 'partId') !== id)
      throw new HttpsError('invalid-argument', 'Part identity cannot change during edit');
    const ref = parts.doc(id);
    const now = new Date().toISOString();
    await db.runTransaction(async transaction => {
      const prior = await transaction.get(ref);
      const existing = prior.data();
      if (input?.edit === true && !existing)
        throw new HttpsError('not-found', 'Part to edit was not found');
      if (existing && (word(existing.manufacturer).toLowerCase() !== part.manufacturer.toLowerCase() ||
        word(existing.partNumber).toLowerCase() !== part.partNumber.toLowerCase()))
        throw new HttpsError('already-exists', 'Part key collision; review the existing catalog entry');
      if (existing && !(existing.equipmentIds || []).includes(equipmentId) && input?.confirmSharedFitment !== true)
        throw new HttpsError('failed-precondition', 'Confirm this part fits the selected truck before sharing it');
      const equipmentIds = [...new Set([...(Array.isArray(existing?.equipmentIds) ? existing.equipmentIds : []), equipmentId])];
      // An existing fleet entry keeps its curated data; linking another truck never overwrites it.
      const updateFields = existing ? (input?.edit === true ? part : {}) : part;
      transaction.set(ref, {
        ...updateFields, id, companyId, equipmentIds,
        createdAt: existing?.createdAt || now, createdBy: existing?.createdBy || uid,
        updatedAt: now, updatedBy: uid,
      }, { merge: true });
    });
    return { part: (await ref.get()).data() };
  }
  if (op === 'logReplacement' || op === 'correctReplacement') {
    const eventId = validId(input?.eventId, 'eventId');
    const equipmentId = validId(input?.equipmentId, 'equipmentId');
    const partId = validId(input?.partId, 'partId');
    await equipmentFor(companyId, equipmentId);
    const partSnap = await parts.doc(partId).get();
    if (!partSnap.exists || !(partSnap.data()?.equipmentIds || []).includes(equipmentId))
      throw new HttpsError('not-found', 'Part is not linked to this truck');
    const replacement = parseReplacement((input?.replacement || {}) as Data);
    const ref = events.doc(eventId);
    const now = new Date().toISOString();
    const event = await db.runTransaction(async transaction => {
      const prior = await transaction.get(ref);
      const existing = prior.data();
      if (existing && (existing.equipmentId !== equipmentId || existing.partId !== partId))
        throw new HttpsError('already-exists', 'Event ID belongs to another replacement');
      if (op === 'logReplacement' && existing) return existing;
      if (op === 'correctReplacement' && !existing)
        throw new HttpsError('not-found', 'Replacement to correct was not found');
      const next = { ...replacement, id: eventId, companyId, equipmentId, partId,
        createdAt: existing?.createdAt || now, createdBy: existing?.createdBy || uid,
        updatedAt: now, updatedBy: uid, revision: (existing?.revision || 0) + 1,
        corrections: existing ? [...(existing.corrections || []), {
          at: now, by: uid, previous: Object.fromEntries(Object.entries(existing).filter(([key]) => key !== 'corrections')),
        }] : [],
      };
      transaction.set(ref, next);
      return next;
    });
    return { event };
  }
  throw new HttpsError('invalid-argument', 'Unsupported parts operation');
});
