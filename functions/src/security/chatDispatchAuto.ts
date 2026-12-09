import * as admin from 'firebase-admin';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { writeDispatchWithVerifiedAccess } from './staffWriteDispatchCallable';
import { autoModeApplies, autoWellCapacity, autoWellNameMatches, exactChatLoadCount } from './operational/chatDispatchAssignment';
import { evaluateWbtWellLookup } from './operational/wbtWellConfigAuthorize';
import { projectWellStatus, LEGACY_WELL_POOL_COMPANY_ID } from './dashboardCatalogProjection';

/** Trigger only on durable authenticated request birth, not ordinary messages.
 * No backfill on mode changes; rejected requests remain Available Work. */
export async function processChatAutoAssignment(requestId: string): Promise<void> {
  if (!/^chat_[a-f0-9]{64}$/.test(requestId)) return;
  const db = admin.firestore();
  const ref = db.collection('chat_dispatch_requests').doc(requestId);
  const row = (await ref.get()).data();
  if (!row || row.status !== 'needs_resolution') return;
  const {companyId, requestedByDriverId: driverId, threadId, messageId} = row;
  if (typeof companyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(companyId) ||
      typeof driverId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(driverId) ||
      typeof threadId !== 'string' || typeof messageId !== 'string' ||
      'chat_' + createHash('sha256').update(JSON.stringify([companyId, driverId, threadId, messageId])).digest('hex') !== requestId) return;
  const settings = (await db.collection('chat_dispatch_assignment_settings').doc(companyId).get()).data();
  if (!autoModeApplies(companyId, settings, row)) return;

  const hold = async (reason: string) => db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('status') === 'needs_resolution') tx.update(ref, {
      autoReviewReason: reason, autoCheckedAt: FieldValue.serverTimestamp(),
    });
  });
  const count = exactChatLoadCount(row);
  if (row.requestedType !== 'Production Water' || count === null) { await hold('type_or_quantity_needs_review'); return; }
  const rt = admin.database();
  const [companySnap, profileSnap, configSnap, outgoingSnap] = await Promise.all([
    db.collection('companies').doc(companyId).get(), rt.ref('drivers/profiles/' + driverId).once('value'),
    rt.ref('well_config').once('value'), rt.ref('packets/outgoing').once('value'),
  ]);
  const profile = profileSnap.val();
  const company = companySnap.data();
  if (!company || !profile || profile.active === false || profile.companyId !== companyId) { await hold('driver_or_company_unavailable'); return; }
  const catalog = (configSnap.val() || {}) as Record<string, unknown>;
  const selected = evaluateWbtWellLookup({companyId, wellName: row.requestedWell, wellConfig: catalog});
  if (!selected.ok) { await hold('well_identity_needs_review'); return; }
  const config = catalog[selected.wellConfigKey] as Record<string, unknown>;
  const wellName = selected.wellConfigKey;
  const ndicWellName = typeof config.ndicName === 'string' ? config.ndicName.trim() : '';
  if (![wellName, ndicWellName].some(name => autoWellNameMatches(name, row.requestedWell))) { await hold('well_identity_needs_review'); return; }
  // Tenant-filter before selecting the latest outgoing packet; a same-name
  // foreign well must never supply inventory for this dispatch.
  const outgoing = Object.fromEntries(Object.entries(outgoingSnap.val() || {}).filter(([, raw]) => {
    const item = raw as Record<string, unknown> | null;
    return !!item && item.isDemo !== true && (item.companyId === companyId ||
      (!item.companyId && companyId === LEGACY_WELL_POOL_COMPANY_ID));
  }));
  const status = projectWellStatus(outgoing)[wellName];
  const capacity = status && autoWellCapacity({config, status,
    planningLoadBbls: company.dispatchPlanningLoadBbls, nowMs: Date.now()});
  const operator = typeof config.operator === 'string' ? config.operator.trim() : '';
  if (!capacity || capacity.availableLoads < count || !operator) { await hold('well_capacity_or_operator_unverified'); return; }
  try {
    await writeDispatchWithVerifiedAccess({op: 'create', dispatchId: requestId,
      record: {driverId, wellName, ndicWellName, operator,
        route: typeof config.route === 'string' ? config.route : '',
        jobTypeId: 'pw', jobType: 'pw', packageId: 'water-hauling', status: 'pending', loadCount: count}},
      {ok: true, uid: 'system:chat_auto', companyId, isPlatformAdmin: false}, 'chat_auto', capacity.basisMs);
  } catch (error) {
    if (error instanceof HttpsError && ['failed-precondition','permission-denied','already-exists','invalid-argument'].includes(error.code)) {
      await hold(error.message.slice(0, 160));
      return;
    }
    throw error;
  }
}

export const onChatDispatchRequestCreated = onDocumentCreated({
  document: 'chat_dispatch_requests/{requestId}', timeoutSeconds: 60, memory: '256MiB', retry: true,
}, async event => { await processChatAutoAssignment(event.params.requestId); });
