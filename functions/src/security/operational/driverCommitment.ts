import { createHash } from 'node:crypto';
import { FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';

/** Staff and driver births must contend on the same document. The dispatch
 * query also checks pre-existing jobs that predate this guard. */
export const DRIVER_COMMITMENTS_COLLECTION = 'driver_commitments';
const ACTIVE_STATUSES = new Set(['pending', 'pending_approval', 'accepted', 'in_progress', 'paused']);

export interface CommitmentJob {
  id: string;
  companyId?: unknown;
  driverId?: unknown;
  status?: unknown;
  splitGroupId?: unknown;
  source?: unknown;
  builderOwnership?: unknown;
  driverCreateAssignedAt?: unknown;
}

export function commitmentDocumentId(companyId: string, driverId: string): string {
  return createHash('sha256').update(`${companyId.length}:${companyId}${driverId.length}:${driverId}`).digest('hex');
}

export function conflictingCommitment(
  jobs: CommitmentJob[], input: { companyId: string; driverId: string; dispatchId: string; splitGroupId?: string; source: 'staff' | 'driver' },
): string | null {
  const group = input.splitGroupId?.trim() || '';
  for (const job of jobs) {
    if (job.companyId !== input.companyId || job.driverId !== input.driverId || job.id === input.dispatchId
      || !ACTIVE_STATUSES.has(String(job.status || ''))) continue;
    // Planned split stops are one job family. A different independent job is
    // never silently made current or queued behind it.
    if (group && job.splitGroupId === group) continue;
    // Existing Dashboard multi-well and service batching intentionally creates
    // several staff dispatch documents for one driver. Preserve that contract
    // until an explicit ordered-queue migration replaces it. Driver self-birth
    // may not race or overlap either side of that staff batch.
    const ownership = job.builderOwnership as { kind?: unknown } | undefined;
    const driverCreated = ownership?.kind === 'driver' || job.driverCreateAssignedAt != null || job.source === 'driver';
    if (input.source === 'staff' && !driverCreated) continue;
    return job.id;
  }
  return null;
}

export async function reserveDriverCommitment(
  tx: Transaction, fs: Firestore,
  input: { companyId: string; driverId: string; dispatchId: string; splitGroupId?: string; source: 'staff' | 'driver' },
): Promise<string | null> {
  const guard = fs.collection(DRIVER_COMMITMENTS_COLLECTION).doc(commitmentDocumentId(input.companyId, input.driverId));
  await tx.get(guard);
  // A single-field query needs no new index. Filter company and terminal state
  // in the decision function; the server's canonical driverId is authoritative.
  const snapshot = await tx.get(fs.collection('dispatches').where('driverId', '==', input.driverId));
  const jobs = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  const conflict = conflictingCommitment(jobs, input);
  if (conflict) return conflict;
  tx.set(guard, {
    companyId: input.companyId,
    driverId: input.driverId,
    lastDispatchId: input.dispatchId,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return null;
}
