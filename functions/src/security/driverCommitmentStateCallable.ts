import * as httpsV2 from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireSecureDriver } from './requireDriverAuth';
import { commitmentDocumentId } from './operational/driverCommitment';
import { currentDispatchStatuses, projectDriverCommitmentState } from './operational/driverCommitmentState';

import {syncDriverRouteBook} from './driverRouteBook';

/** Owner-authenticated read with optional queued driver edits; queue entries are planning state until promotion exists. */
export const readDriverCommitmentState = httpsV2.onCall(
  { timeoutSeconds: 30, memory: '256MiB', enforceAppCheck: false },
  async request => {
    if (request.data && Object.keys(request.data as Record<string, unknown>).some(key=>key!=="drawer")) {
      throw new httpsV2.HttpsError('invalid-argument', 'No caller-supplied identity accepted');
    }
    const driver = await requireSecureDriver(request, { allowLegacyHash: false });
    if (!driver.companyId) throw new httpsV2.HttpsError('failed-precondition', 'unscoped_driver');
    const drawer=request.data?.drawer ? await syncDriverRouteBook.run({...request,data:request.data.drawer}) : undefined;
    const fs = admin.firestore();
    const [guard, jobs] = await Promise.all([
      fs.collection('driver_commitments').doc(commitmentDocumentId(driver.companyId, driver.driverId)).get(),
      // Limit open commitments only. A driver's completed history grows without bound.
      fs.collection('dispatches').where('driverId', '==', driver.driverId)
        .where('companyId', '==', driver.companyId).where('status', 'in', currentDispatchStatuses)
        .limit(501).get(),
    ]);
    if (jobs.size > 500) throw new httpsV2.HttpsError('resource-exhausted', 'driver_dispatch_scan_limit');
    try {
      return { ok: true, ...(drawer ? {drawer} : {}), ...projectDriverCommitmentState({ companyId: driver.companyId, driverId: driver.driverId,
        guard: guard.exists ? guard.data() || null : null,
        jobs: jobs.docs.map(doc => ({ id: doc.id, ...doc.data() })) }) };
    } catch {
      throw new httpsV2.HttpsError('failed-precondition', 'commitment_scope_mismatch');
    }
  },
);
