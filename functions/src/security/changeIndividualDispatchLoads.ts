import * as admin from 'firebase-admin';
import * as https from 'firebase-functions/v2/https';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { requireSecureDriver } from './requireDriverAuth';
import { requireTrustedCompanyCapability, decideTrustedCompanyCapability } from './trustedStaffAuthority';
import { copyLoadDefinition, loadChangeReceiptId, loadChangeReceiptMatches, parseLoadChange, planLoadChange, type LoadChangeActor } from './operational/loadChangePlan';
import { commitmentDocumentId, DRIVER_COMMITMENTS_COLLECTION } from './operational/driverCommitment';
import { packetRefFromDispatch } from './operational/dispatchPinRuntime';
import { loadVerifiedRevisionFromData, verifyDispatchPinsAgainstEnvelope } from './operational/dispatchPacketPin';
import { revisionDocId, REVISION_COLLECTION } from './operational/jobPacketRevisionStore';
import { pinnedQueuedProjectSeries } from './operational/numberSeriesSelection';
import { ASSIGNMENT_OUTBOX } from './operational/assignmentChat';

const refuse=(reason:string):never=>{throw new https.HttpsError('failed-precondition',reason);};

/** Single atomic operation for explicit DDJD / Dashboard controls.
 * Callable enforces actor scope and preserves the original load family. */
export async function executeIndividualLoadChange(db:Firestore, actor:LoadChangeActor, raw:unknown) {
  const change=parseLoadChange(raw);
  if (!change) throw new https.HttpsError('invalid-argument','invalid_load_change');
  const receipt=db.collection('dispatch_load_change_receipts').doc(loadChangeReceiptId(actor,change.operationId));
  return db.runTransaction(async tx=>{
    if (actor.kind==='staff') {
      const authority=await tx.get(db.collection('trusted_staff_authority').doc(actor.uid));
      const decision=decideTrustedCompanyCapability(actor.uid,authority.data(),'manageDrivers');
      if (!decision.ok || decision.companyId!==actor.companyId) throw new https.HttpsError('permission-denied','load_change_authority_changed');
    }
    const old=await tx.get(receipt);
    if (old.exists) {
      if (!loadChangeReceiptMatches(old.data()||{},actor,change)) refuse('load_change_replay_conflict');
      return {ok:true,...old.data()!.result};
    }
    const anchorRef=db.collection('dispatches').doc(change.anchorId);
    const anchorSnap=await tx.get(anchorRef);
    const anchor=anchorSnap.data();
    if (!anchor || anchor.companyId!==actor.companyId || typeof anchor.driverId!=='string' ||
        (actor.kind==='driver' && anchor.driverId!==actor.driverId)) {
      throw new https.HttpsError('permission-denied','load_scope_mismatch');
    }
    const driverId=anchor.driverId;
    const guard=db.collection(DRIVER_COMMITMENTS_COLLECTION).doc(commitmentDocumentId(actor.companyId,driverId));
    const [,driverRows,companySnap]=await Promise.all([
      tx.get(guard),tx.get(db.collection('dispatches').where('driverId','==',driverId)),
      tx.get(db.collection('companies').doc(actor.companyId)),
    ]);
    const company=companySnap.data();
    if (!company) return refuse('company_unavailable');
    if (actor.kind==='driver' && company.liveDispatchSync===false) return refuse('dispatch_authority_required');
    // Independent drivers can resize their own exact pending stack only.
    // Preserve the hybrid assignment policy and all transaction fences.
    const independentStack=actor.kind==='driver' && !('liveDispatchSync' in company) &&
      !!change.expectedPendingIds?.every(id=>{
        const row=driverRows.docs.find(doc=>doc.id===id)?.data();
        return row?.source==='driver' && row.companyId===actor.companyId && row.driverId===actor.driverId &&
          row.builderOwnership?.kind==='driver' && row.builderOwnership.actorId===actor.driverId;
      });
    const plan=planLoadChange(driverRows.docs.map(doc=>({...doc.data(),id:doc.id})),actor,change,
      company.liveDispatchSync===true || independentStack);
    if (!plan.ok) return refuse(plan.reason);
    const selector=packetRefFromDispatch(plan.anchor);
    if (!selector.ok) return refuse(selector.reason);
    const revRef=db.collection(REVISION_COLLECTION).doc(revisionDocId(actor.companyId,selector.packetRef.packageId,selector.packetRef.revision));
    const rev=await tx.get(revRef);
    const loaded=await loadVerifiedRevisionFromData(rev.exists,rev.data(),actor.companyId,selector.packetRef);
    if (!loaded.ok) return refuse(loaded.reason);
    const verified=verifyDispatchPinsAgainstEnvelope(plan.anchor,loaded.envelope,actor.companyId,
      Array.isArray(company.customJobTypes)?company.customJobTypes:undefined);
    if (!verified.ok) return refuse(verified.reason);
    if (change.action==='add') {
      let series:ReturnType<typeof pinnedQueuedProjectSeries>;
      try {series=pinnedQueuedProjectSeries(plan.anchor,company);} catch (error) {return refuse(error instanceof Error?error.message:'series_unavailable');}
      for (const [field,kind] of [['ticketSeriesId','ticket'],['invoiceSeriesId','invoice']] as const) {
        const selected=series[field];
        if (!selected) continue;
        const snap=await tx.get(db.collection('numberSeries').doc(selected));
        if (!snap.exists || snap.get('companyId')!==actor.companyId || snap.get('kind')!==kind || snap.get('active')!==true) return refuse(field+'_unavailable');
      }
      const children=plan.children.map(row=>db.collection('dispatches').doc(row.id));
      const childSnaps=await tx.getAll(...children);
      if (childSnaps.some(doc=>doc.exists)) return refuse('load_child_exists_without_receipt');
      const profileFields=Object.fromEntries(['driverId','driverHash','driverName','driverFirstName'].filter(key=>plan.anchor[key]!==undefined).map(key=>[key,plan.anchor[key]]));
      for (const id of plan.bindIds ?? (plan.anchor.dispatchLoadGroupId ? [] : [plan.anchor.id])) {
        tx.update(db.collection('dispatches').doc(id),{dispatchLoadGroupId:plan.groupId});
      }
      for (const load of plan.children) {
        const {id,...fields}=load;
        tx.create(db.collection('dispatches').doc(id),{...copyLoadDefinition(plan.anchor),...profileFields,
          ...verified.binding,...series,...fields,companyId:actor.companyId,driverId,
          status:'pending',assignedAt:FieldValue.serverTimestamp(),
          assignedBy:actor.kind==='driver'?'driver':actor.uid,
          ...(actor.kind==='driver'?{source:'driver'}:{}),
          builderOwnership:{kind:actor.kind,actorId:actor.kind==='driver'?driverId:actor.uid},
          loadChangeOperationId:change.operationId});
      }
      if (actor.kind==='staff') {
        const first=plan.children[0].id;
        tx.create(db.collection(ASSIGNMENT_OUTBOX).doc(first),{dispatchId:first,companyId:actor.companyId,
          driverId,status:'pending',assignedLoadCount:plan.children.length,createdAt:FieldValue.serverTimestamp()});
      }
    } else {
      const removeIds=[plan.removeId!,...(plan.extraRemoveIds ?? [])];
      const invoiceRows=await Promise.all(removeIds.map(id=>tx.get(db.collection('invoices').where('dispatchId','==',id).limit(1))));
      if (invoiceRows.some(rows=>!rows.empty)) return refuse('load_has_invoice_history');
      const removed=new Set(removeIds);
      for (const id of plan.bindIds ?? []) {
        if (!removed.has(id)) tx.update(db.collection('dispatches').doc(id),{dispatchLoadGroupId:plan.groupId});
      }
      for (const id of removeIds) {
        // Preserve creator and job identity on the cancelled record.
        tx.update(db.collection('dispatches').doc(id),{status:'cancelled',cancelledAt:FieldValue.serverTimestamp(),
          cancelledBy:actor.uid,cancelReason:'Removed unstarted load',loadChangeOperationId:change.operationId});
      }
    }
    tx.set(guard,{companyId:actor.companyId,driverId,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    const result={groupId:plan.groupId,addedIds:plan.children.map(row=>row.id),removedId:plan.removeId||null,
      ...(change.expectedPendingIds ? {removedIds:plan.removeId ? [plan.removeId,...(plan.extraRemoveIds ?? [])] : []} : {})};
    tx.create(receipt,{companyId:actor.companyId,driverId,actorUid:actor.uid,actorKind:actor.kind,
      ...change,result,createdAt:FieldValue.serverTimestamp()});
    return {ok:true,...result};
  });
}
export const changeIndividualDispatchLoads=https.onCall({timeoutSeconds:30,memory:'256MiB',enforceAppCheck:false},async request=>{
  if (request.auth?.token?.kind==='driver') {
    const driver=await requireSecureDriver(request,{allowLegacyHash:false});
    if (!driver.companyId) throw new https.HttpsError('permission-denied','unscoped_driver');
    const profile=(await admin.database().ref('drivers/profiles/'+driver.driverId).once('value')).val();
    if (!profile || profile.active===false || profile.companyId!==driver.companyId) throw new https.HttpsError('permission-denied','driver_profile_scope_changed');
    return executeIndividualLoadChange(admin.firestore(),{kind:'driver',uid:driver.uid,companyId:driver.companyId,driverId:driver.driverId},request.data);
  }
  const staff=await requireTrustedCompanyCapability(request.auth?.uid,'manageDrivers');
  return executeIndividualLoadChange(admin.firestore(),{kind:'staff',uid:staff.uid,companyId:staff.companyId},request.data);
});
