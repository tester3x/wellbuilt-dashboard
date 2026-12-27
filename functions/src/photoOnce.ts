import {createHash, randomUUID} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import type {Firestore} from 'firebase-admin/firestore';

export function photoKey(...parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

// Only the transaction owner may invoke a model. Never run paid work inside
// Firestore's retryable callback. A crashed worker outlives the callable timeout
// for a short cooldown. There is no automatic replay or retry of a paid call.
export async function photoOnce<T>(db: Firestore, key: string, work: () => Promise<T>) {
  const ref = db.collection('photo_validation_cache').doc(key);
  const owner = randomUUID();
  const claim = await db.runTransaction(async tx => {
    const row = (await tx.get(ref)).data();
    if (row && row.expiresAt.toMillis() > Date.now()) return row;
    tx.set(ref, {owner, expiresAt: new Date(Date.now() + 120_000)});
    return null;
  });
  if (claim) {
    let row = claim;
    const deadline = Date.now() + 20_000;
    let delay = 250;
    while (!row.result && !row.failed && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, delay));
      delay = Math.min(1500, delay * 2);
      row = (await ref.get()).data() || {failed: true};
    }
    if (!row.result) throw new HttpsError('unavailable', 'Photo check already attempted. Please review.');
    return {value: row.result as T, reused: true};
  }
  try {
    const [value] = await Promise.all([work(), key.startsWith("0") && sweepExpired(db).catch(() => undefined)]);
    await ref.set({owner, result: value, expiresAt: new Date(Date.now() + 24*60*60*1000)});
    return {value, reused: false};
  } catch (err) {
    await ref.update({failed: true}).catch(() => undefined);
    throw err;
  }
}

// Bounded housekeeping for only this new cache. Expiry is checked on every
// claim regardless of cleanup. A fresh reservation changes the update time,
// so stale cleanup cannot delete a new owner's entry.
async function sweepExpired(db: Firestore) {
  const stale = await db.collection('photo_validation_cache')
    .where('expiresAt', '<', new Date()).limit(32).get();
  if (stale.empty) return;
  const batch = db.batch();
  for (const doc of stale.docs) batch.delete(doc.ref, {lastUpdateTime: doc.updateTime});
  await batch.commit();
}
