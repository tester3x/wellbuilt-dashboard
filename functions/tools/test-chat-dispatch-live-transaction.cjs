// Run only inside local Firestore and RTDB emulators. No production writes.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const loopback=v=>/^(127\.0\.0\.1|localhost):\d+$/.test(v||'');
assert.ok(loopback(process.env.FIRESTORE_EMULATOR_HOST)&&loopback(process.env.FIREBASE_DATABASE_EMULATOR_HOST),'Local emulators required');
const admin=require('firebase-admin');
const {Timestamp}=require('firebase-admin/firestore');
const projectId='demo-chat-dispatch';
admin.initializeApp({projectId,databaseURL:'http://'+process.env.FIREBASE_DATABASE_EMULATOR_HOST+'?ns='+projectId+'-default-rtdb'});
const db=admin.firestore(),rt=admin.database();
const {validatePublishInput,revisionDocId}=require('../lib/security/operational/jobPacketRevisionStore');
const {staffAvailableWork}=require('../lib/security/staffAvailableWork');
const {staffWriteDispatch}=require('../lib/security/staffWriteDispatchCallable');
const {processChatAutoAssignment}=require('../lib/security/chatDispatchAuto');
const {executeIndividualLoadChange}=require('../lib/security/changeIndividualDispatchLoads');
const companyId='fixture-company',driverId='11111111-1111-4111-8111-111111111111',staffId='fixture-staff',threadId='fixture-thread';
const key=m=>'chat_'+createHash('sha256').update(JSON.stringify([companyId,driverId,threadId,m])).digest('hex');
const ts=ms=>Timestamp.fromMillis(ms);
const now=Date.now();
const mode=async m=>db.doc('chat_dispatch_assignment_settings/'+companyId).set({schemaVersion:1,companyId,mode:m,enabledBy:staffId,updatedAt:ts(now-2000)});
const request=async (m,well,extra={})=>{const id=key(m);await db.doc('chat_dispatch_requests/'+id).set({companyId,requestedByDriverId:driverId,requestedByName:'Fixture Driver',threadId,messageId:m,requestedWell:well,requestedType:'Production Water',status:'needs_resolution',createdAt:ts(now),...extra});return id;};
(async()=>{
  const built=validatePublishInput({packageId:'water-hauling',revision:1,displayVersion:'1.0.0',industryId:'oil-gas',segmentId:'produced-water',capabilities:[{capabilityId:'lifecycle',moduleVersion:1,configuration:{}},{capabilityId:'pickup',moduleVersion:1,configuration:{unit:'bbl'}}],jobTypes:[{jobTypeId:'pw',label:'Production Water',capabilities:['lifecycle','pickup']},{jobTypeId:'service-work',label:'Service Work',capabilities:['lifecycle','pickup']}],policyRefs:[],definition:{schemaVersion:1,packetId:'water-hauling',industryId:'oil-gas',segmentId:'produced-water',label:'Water Hauling'},supersedes:null},{companyId,publishedByUid:staffId});
  assert.ok(built.ok,JSON.stringify(built));
  await db.doc('job_packet_revisions/'+revisionDocId(companyId,'water-hauling',1)).set({...built.envelope,contentHash:built.contentHash,publishedAt:new Date(now-10000).toISOString()});
  await db.doc('companies/'+companyId).set({dispatchPlanningLoadBbls:180});
  await db.doc('trusted_staff_authority/'+staffId).set({schemaVersion:1,uid:staffId,companyId,active:true,capabilities:['viewDispatch','manageCompany','manageDrivers','viewChat']});
  await rt.ref('drivers/profiles/'+driverId).set({companyId,active:true,legalName:'Fixture Driver'});
  const config={companyId,operator:'Fixture Operator',route:'Fixture route',bottomLevel:3,tankHeight:20,bblPerFoot:120};
  const status={companyId,currentLevel:"12'0",lastPullBottomLevel:"12'0",lastPullDateTimeUTC:new Date(now-60000).toISOString(),flowRate:'2:00:00',timestampUTC:new Date(now).toISOString()};
  await rt.ref('well_config').set({'Gabriel 6':config,'Gabriel 7':config,'Down Well':{...config,isDown:true,ndicName:'Down Well Legal'}});
  await rt.ref('packets/outgoing').set({response_a:{...status,wellName:'Gabriel 6'},response_b:{...status,wellName:'Gabriel 7'},response_c:{...status,wellName:'Down Well'}});
  const manual=await request('manual','Gabriel 6');await mode('manual');await processChatAutoAssignment(manual);assert.equal((await db.doc('chat_dispatch_requests/'+manual).get()).get('status'),'needs_resolution');
  await mode('auto');
  const unverified=await request('no-shift','Gabriel 7');await processChatAutoAssignment(unverified);assert.equal((await db.doc('chat_dispatch_requests/'+unverified).get()).get('autoReviewReason'),'automatic_shift_unverified');
  const day=new Date(now).toISOString().slice(0,10);
  await db.doc('driver_shift_authority/'+driverId).set({driverId,companyId,initialized:true,openPeriodId:day+'_010000',originLocalDate:day,version:1});
  const down=await request('down','Down Well');await processChatAutoAssignment(down);assert.equal((await db.doc('chat_dispatch_requests/'+down).get()).get('status'),'needs_resolution');
  const id=await request('auto','Gabriel 6',{requestedLoadCount:2,quantityIntent:'exact'});
  await processChatAutoAssignment(id);
  const assigned=(await db.doc('chat_dispatch_requests/'+id).get()).data();
  assert.equal(assigned.status,'assigned',JSON.stringify(assigned));assert.equal(assigned.dispatchIds.length,2);
  await processChatAutoAssignment(id);assert.equal((await db.collection('dispatches').get()).size,2);
  const a=(await db.doc('dispatches/'+id).get()).data();assert.equal(a.driverId,driverId);assert.equal(a.loadCount,1);assert.equal(a.status,'pending');assert.equal(a.packetRevision,1);
  const competing=await request('competing','Gabriel 6');await processChatAutoAssignment(competing);assert.equal((await db.doc('chat_dispatch_requests/'+competing).get()).get('autoReviewReason'),'automatic_well_already_committed');
  const staff={kind:'staff',uid:staffId,companyId};
  const add={anchorId:id,operationId:'add-1',action:'add',count:1};
  const added=await executeIndividualLoadChange(db,staff,add);assert.equal(added.addedIds.length,1);assert.deepEqual(await executeIndividualLoadChange(db,staff,add),added);assert.equal((await db.collection('dispatches').get()).size,3);
  const removed=await executeIndividualLoadChange(db,staff,{anchorId:id,operationId:'remove-1',action:'remove',count:1});assert.ok(removed.removedId);assert.equal((await db.doc('dispatches/'+removed.removedId).get()).get('status'),'cancelled');
  await mode('manual');
  const original=await request('manual-one','Down Well');
  const repeat=await request('manual-repeat','Down Well Legal');
  const separate=await request('manual-separate','Down Well',{requestedType:'Service Work'});
  const record={driverId,wellName:'Down Well',ndicWellName:'Down Well Legal',jobType:'pw',loadCount:2};
  const dispatch=(dispatchId,loadCount=2)=>staffWriteDispatch.run({
    auth:{uid:staffId,token:{}},data:{op:'create',dispatchId,record:{...record,loadCount},
      packetRef:{packageId:'water-hauling',revision:1}},
  });
  const attempts=await Promise.allSettled([dispatch(original),dispatch(repeat)]);
  const successes=attempts.filter(attempt=>attempt.status==='fulfilled');
  assert.equal(successes.length,1,JSON.stringify(attempts));
  const winner=successes[0].value.dispatchId;
  const loser=winner===original?repeat:original;
  const issued=(await db.doc('chat_dispatch_requests/'+winner).get()).data();
  assert.equal(issued.assignedLoadCount,2);
  assert.equal(issued.dispatchIds.length,2);
  const duplicate=(await db.doc('chat_dispatch_requests/'+loser).get()).data();
  assert.equal(duplicate.status,'superseded');
  assert.equal(duplicate.supersededBy,winner);
  assert.equal(duplicate.createdAt.toMillis(),now);
  assert.equal((await db.doc('chat_dispatch_requests/'+separate).get()).get('status'),'needs_resolution');
  assert.equal((await db.doc('chat_dispatch_requests/'+competing).get()).get('status'),'needs_resolution');
  await assert.rejects(dispatch(loser));
  await assert.rejects(dispatch(winner,1));
  assert.equal((await dispatch(winner)).result,'already_exists');
  assert.equal((await db.collection('dispatches').get()).size,5);
  const available=(data,uid=staffId)=>staffAvailableWork.run({auth:{uid,token:{}},data:{companyId,...data}});
  const cancelOne=await request('to-cancel','Down Well');
  const cancelRepeat=await request('repeat-to-cancel','Down Well Legal');
  const cancelForeign=await request('foreign-company','Down Well',{companyId:'other-company'});
  const cancelPayload={action:'cancelChatRequest',requestId:cancelOne,wellKey:'Down Well',reason:'Already pulled'};
  await assert.rejects(available(cancelPayload,'unknown-user'));
  await assert.rejects(available({...cancelPayload,companyId:'other-company'}));
  await assert.rejects(available({...cancelPayload,requestId:winner}));
  const cancelled=await available(cancelPayload);
  assert.deepEqual(new Set(cancelled.cancelledIds),new Set([cancelOne,cancelRepeat]));
  for (const cancelledId of cancelled.cancelledIds) {
    const row=(await db.doc('chat_dispatch_requests/'+cancelledId).get()).data();
    assert.equal(row.status,'cancelled');assert.equal(row.cancelReason,'Already pulled');
    assert.equal(row.createdAt.toMillis(),now);assert.ok(row.messageId);
    await assert.rejects(dispatch(cancelledId));
  }
  assert.equal((await db.doc('chat_dispatch_requests/'+cancelForeign).get()).get('status'),'needs_resolution');
  assert.equal((await db.doc('chat_dispatch_requests/'+separate).get()).get('status'),'needs_resolution');
  await available(cancelPayload);
  assert.equal((await db.collection('dispatches').get()).size,5);
  const pause={action:'pauseWell',wellKey:'Gabriel 6'};
  const resume={action:'resumeWell',wellKey:'Gabriel 6'};
  await assert.rejects(available(pause,'unknown-user'));
  await assert.rejects(available({...pause,companyId:'other-company'}));
  await assert.rejects(available({...pause,wellKey:'invalid/key'}));
  assert.equal((await available(pause)).paused,true);
  assert.equal((await available(pause)).paused,true);
  assert.deepEqual((await available({action:'listPausedWells'})).wells,['Gabriel 6']);
  assert.equal((await available(resume)).paused,false);
  assert.equal((await available(resume)).paused,false);
  assert.deepEqual((await available({action:'listPausedWells'})).wells,[]);
  assert.deepEqual((await rt.ref('well_config/Gabriel 6').get()).val(),config);
  assert.equal((await db.collection('dispatches').get()).size,5);
  await rt.ref('well_config/Partial Well').set({...config,bblPerFoot:20});
  await rt.ref('packets/outgoing/response_partial').set({...status,wellName:'Partial Well',
    currentLevel:"9'0",lastPullBottomLevel:"9'0"});
  await mode('auto');
  const partialId=await request('partial','Partial Well');
  await processChatAutoAssignment(partialId);
  const partialRef=db.doc('chat_dispatch_requests/'+partialId);
  const partialDispatchRef=db.doc('dispatches/'+partialId);
  assert.equal((await partialRef.get()).get('autoReviewReason'),'well_capacity_or_operator_unverified');
  assert.equal((await partialDispatchRef.get()).exists,false);
  const approvePartial=()=>staffWriteDispatch.run({auth:{uid:staffId,token:{}},data:{
    op:'create',dispatchId:partialId,record:{driverId,wellName:'Partial Well',jobType:'pw'},
    packetRef:{packageId:'water-hauling',revision:1},
  }});
  assert.equal((await approvePartial()).result,'created');
  assert.equal((await approvePartial()).result,'already_exists');
  assert.equal((await partialRef.get()).get('assignmentMode'),'manual');
  assert.equal((await partialRef.get()).get('assignedLoadCount'),1);
  assert.equal((await partialDispatchRef.get()).get('bbls'),undefined);
  assert.equal((await partialDispatchRef.get()).get('status'),'pending');
  assert.equal((await db.collection('dispatches').get()).size,6);
  const unspecified=await request('type-to-confirm','Example 4',{requestedType:null});
  const hot=await request('hot-oiler','Example 1',{requestedType:'Service Work',
    requestedServiceType:'Hot Oiler',requestedBbls:60,requestedLoadCount:1,quantityIntent:'exact'});
  for (const draftId of [unspecified,hot]) {
    await processChatAutoAssignment(draftId);
    assert.equal((await db.doc('chat_dispatch_requests/'+draftId).get()).get('status'),'needs_resolution');
    assert.equal((await db.doc('dispatches/'+draftId).get()).exists,false);
  }
  const approve=(dispatchId,record)=>staffWriteDispatch.run({auth:{uid:staffId,token:{}},data:{
    op:'create',dispatchId,record:{driverId,...record},packetRef:{packageId:'water-hauling',revision:1},
  }});
  assert.equal((await approve(unspecified,{wellName:'Example 4',jobType:'pw'})).result,'created');
  const service={wellName:'Example 1',jobType:'service',jobTypeId:'service-work',serviceType:'Hot Oiler',bbls:60};
  await assert.rejects(approve(hot,{...service,bbls:61}),/chat_request_mismatch_or_unresolved/);
  await assert.rejects(approve(hot,{...service,loadCount:2}),/chat_request_mismatch_or_unresolved/);
  await assert.rejects(approve(hot,service),/driver_commitment_conflict/);
  const completedFixtures=db.batch();
  for (const job of (await db.collection('dispatches').where('driverId','==',driverId).get()).docs) {
    if (job.get('status')==='pending') completedFixtures.update(job.ref,{status:'completed'});
  }
  await completedFixtures.commit();
  assert.equal((await approve(hot,service)).result,'created');
  assert.equal((await approve(hot,service)).result,'already_exists');
  const hotJob=(await db.doc('dispatches/'+hot).get()).data();
  assert.equal(hotJob.bbls,60);
  assert.equal(hotJob.serviceType,'Hot Oiler');
  assert.equal(hotJob.status,'pending');
  assert.equal((await db.doc('chat_dispatch_requests/'+hot).get()).get('assignmentMode'),'manual');
  await db.doc('dispatches/'+hot).update({status:'completed'});
  const chooseService=await request('choose-service-type','Example 3',{requestedType:null});
  await processChatAutoAssignment(chooseService);
  assert.equal((await db.doc('dispatches/'+chooseService).get()).exists,false);
  assert.equal((await approve(chooseService,{wellName:'Example 3',jobType:'service',jobTypeId:'service-work',serviceType:'Maintenance'})).result,'created');
  const chosenJob=(await db.doc('dispatches/'+chooseService).get()).data();
  assert.equal(chosenJob.serviceType,'Maintenance');
  assert.equal(chosenJob.bbls,undefined);
  const driverActor={kind:'driver',uid:'fixture-driver-user',driverId,companyId};
  const assignedAnchor=(await db.doc('dispatches/'+unspecified).get()).data();
  const planRef=db.doc('dispatches/single-driver-plan-fixture');
  const {dispatchLoadGroupId:_oldGroup,chatDispatchRequestId:_oldRequest,...singlePlan}=assignedAnchor;
  await planRef.set({...singlePlan,driverPlanId:'fixture-plan',status:'pending',source:'driver',
    builderOwnership:{kind:'driver',actorId:driverId}});
  for (const anchorId of [unspecified,planRef.id]) {
    if (anchorId===unspecified) await db.doc('dispatches/'+anchorId).update({status:'in_progress',invoiceDocId:'fixture-current-invoice'});
    const addRequest={anchorId,operationId:'driver-extra-'+anchorId.slice(-10),action:'add',count:1};
    const extra=await executeIndividualLoadChange(db,driverActor,addRequest);
    assert.deepEqual(await executeIndividualLoadChange(db,driverActor,addRequest),extra);
    const extraRef=db.doc('dispatches/'+extra.addedIds[0]);
    assert.equal((await extraRef.get()).get('invoiceDocId'),undefined);
    const removed=await executeIndividualLoadChange(db,driverActor,{anchorId,operationId:'driver-minus-'+anchorId.slice(-10),action:'remove',count:1});
    assert.equal(removed.removedId,extraRef.id);
    assert.notEqual((await db.doc('dispatches/'+anchorId).get()).get('status'),'cancelled');
  }
  const refs=['hybrid-first','hybrid-middle','hybrid-last'].map(id=>db.doc('dispatches/'+id));
  const expectedPendingIds=refs.map(ref=>ref.id).sort();
  const ownership=[{kind:'driver',actorId:driverId},{kind:'staff',actorId:staffId},null];
  for (const [index,ref] of refs.entries()) {
    // Separate pending plans, as on the Fold. No fixture records use production data.
    const {builderOwnership:_builder,...definition}=singlePlan;
    await ref.set({...definition,wellName:'Isolated Hybrid SWD',ndicWellName:'Isolated Hybrid SWD',
      driverPlanId:'isolated-plan-'+index,assignedAt:ts(now+index),status:'pending',
      ...(ownership[index] ? {builderOwnership:ownership[index]} : {})});
  }
  const companyRef=db.doc('companies/'+companyId);
  const hybridAdd={anchorId:refs[0].id,operationId:'hybrid-stack-add',action:'add',count:1,expectedPendingIds};
  await companyRef.update({liveDispatchSync:false});
  await assert.rejects(executeIndividualLoadChange(db,driverActor,hybridAdd),/dispatch_authority_required/);
  await companyRef.update({liveDispatchSync:true});
  await assert.rejects(executeIndividualLoadChange(db,{...driverActor,driverId:'different'},hybridAdd),/load_scope_mismatch/);
  const linkedInvoice=db.doc('invoices/hybrid-invoice');
  await linkedInvoice.set({dispatchId:refs[1].id});
  const hybridRemove={...hybridAdd,operationId:'hybrid-stack-remove',action:'remove',count:2};
  await assert.rejects(executeIndividualLoadChange(db,driverActor,hybridRemove),/load_has_invoice_history/);
  assert.equal((await refs[2].get()).get('status'),'pending','multi-removal is atomic');
  await linkedInvoice.delete();
  const addedToHybrid=await executeIndividualLoadChange(db,driverActor,hybridAdd);
  assert.equal(addedToHybrid.addedIds.length,1);
  assert.deepEqual(await executeIndividualLoadChange(db,driverActor,hybridAdd),addedToHybrid);
  assert.equal((await refs[0].get()).get('dispatchLoadGroupId'),addedToHybrid.groupId);
  await assert.rejects(executeIndividualLoadChange(db,driverActor,hybridRemove),/load_stack_changed/);
  const currentRemove={...hybridRemove,expectedPendingIds:[...expectedPendingIds,...addedToHybrid.addedIds]};
  const removedFromHybrid=await executeIndividualLoadChange(db,driverActor,currentRemove);
  assert.deepEqual(removedFromHybrid.removedIds,[addedToHybrid.addedIds[0],refs[2].id]);
  assert.deepEqual(await executeIndividualLoadChange(db,driverActor,currentRemove),removedFromHybrid);
  assert.equal((await refs[0].get()).get('status'),'pending');
  assert.deepEqual((await refs[1].get()).get('builderOwnership'),ownership[1]);
  assert.equal((await refs[2].get()).get('builderOwnership'),undefined);
  console.log('PASS Hybrid independent stack: add, atomic minus, legacy and mixed creator, retries, stale members, invoice protection and Dispatch Only/cross-driver denials.');

  console.log('PASS both a staff-assigned PW family and a single driver plan accept + and − without touching the original job.');
  console.log('PASS requests missing a type and 60 BBL Hot Oiler stay in Review under Auto; staff assignment preserves 60 BBL and retries do not duplicate.');
  console.log('PASS partial capacity held in Auto and assigned exactly once by dispatch without setting volume or a reason.');
  console.log('PASS tenant-scoped pause and resume persisted without touching well or dispatch records.');
  console.log('PASS chat cancellation: matching aliases cancelled together, exact next action refused, chat references and unrelated requests preserved.');
  console.log('PASS manual correction: two simultaneous one-load chat requests became one dispatch of two loads, with timestamps and unrelated requests preserved.');
  console.log('PASS actual automatic assignment transaction: manual and unverified requests held, down well held, two individual jobs, replay, same-well conflict, idempotent plus and minus.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>admin.app().delete());
