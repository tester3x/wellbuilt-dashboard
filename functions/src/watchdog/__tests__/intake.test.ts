import {createHmac,createHash,randomBytes} from 'crypto';
const documents=new Map<string,any>();const database=new Map<string,any>();
const snap=(value:any)=>({val:()=>value,exists:()=>value!==undefined});
const doc=(key:string)=>({key,get:async()=>({exists:documents.has(key),data:()=>documents.get(key)})});
jest.mock('firebase-functions/v2/https',()=>({onRequest:(_opts:any,fn:any)=>fn}));
jest.mock('firebase-admin',()=>({
 firestore:()=>({
  doc,
  collection:(path:string)=>({
   doc:(id:string)=>doc(path+'/'+id),
   where:(field:string,_operator:string,value:any)=>({
    get:async()=>({docs:[...documents].filter(([key,entry])=>key.startsWith(path+'/')&&entry[field]===value).map(([key,entry])=>({id:key.split('/').pop(),data:()=>entry}))})
   })
  }),
  runTransaction:async(fn:any)=>fn({
   get:(ref:any)=>ref.get(),
   set:(ref:any,value:any)=>documents.set(ref.key,value),
   create:(ref:any,value:any)=>{if(documents.has(ref.key))throw Error('exists');documents.set(ref.key,value);}
  })
 }),
 database:()=>({ref:(key:string)=>({once:async()=>snap(database.get(key)),set:async(value:any)=>{database.set(key,value);},update:async(values:any)=>{const data=database.get(key)||{};for(const [path,value]of Object.entries(values)){const parts=path.split('/');let parent=data;for(const name of parts.slice(0,-1))parent=parent[name]??={};parent[parts[parts.length-1]]=value;}database.set(key,data);},orderByChild:()=>({equalTo:(well:string)=>({once:async()=>snap(Object.fromEntries([...database].filter(([k,v])=>k.startsWith(key+'/')&&v.wellName===well).map(([k,v])=>[k.split('/').pop(),v])))})}),transaction:async(fn:any)=>{const next=fn(database.get(key)||null);if(next===undefined)return {committed:false};database.set(key,next);return {committed:true};}})})
}));
import {ingestWatchdogPullV2,getWatchdogPullReceiptV2,stopWatchdogWellV2,getWatchdogWellLifecycleV2,reviewWatchdogDeliveredPullV2,setWatchdogBarrelPolicyV2} from '../intake';
import {evaluateIncomingPull} from '../../packetGuards';
async function call(endpoint:any,name:string,body:any,tampered=false){const rawBody=Buffer.from(JSON.stringify(body)),timestamp=String(Date.now()),nonce=randomBytes(16).toString('hex');const signature=createHmac('sha256','synthetic-only-key').update(`v1:${name}:POST:${timestamp}:${nonce}:${createHash('sha256').update(rawBody).digest('hex')}`).digest('hex');const req={method:'POST',body,rawBody,headers:{'x-watchdog-key-id':'V1','x-watchdog-timestamp':timestamp,'x-watchdog-nonce':nonce,'x-watchdog-signature':tampered?'0'.repeat(64):signature}};let code=200,result:any;const res={status:(n:number)=>{code=n;return res;},json:(v:any)=>{result=v;return res;}};await (endpoint as any)(req,res);return {code,result};}
beforeEach(()=>{documents.clear();database.clear();process.env.WATCHDOG_HMAC_KEY_V1='synthetic-only-key';documents.set('watchdog_v2_config/laptop',{enabled:true,enabledAt:Date.now()-3600000,channels:{group:{wells:['Kahuna 5']}}});database.set('well_config',{'Kahuna 5':{bblPerFoot:120,tankHeight:25,companyId:'liquid-gold'}});database.set('packets/outgoing/response_existing',{wellName:'Kahuna 5',wellDown:false,currentLevel:'12',lastPullPacketId:'actual-pull',flowRate:'1:00:00'});});
const observation=()=>{const d=new Date();const f=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});const p=Object.fromEntries(f.formatToParts(d).map(x=>[x.type,x.value]));return {chatId:'group',messageId:'message',rowIndex:0,chat:`[${p.month}/${p.day}/${p.year}, ${p.hour}:${p.minute}:${p.second}] Driver: Kahuna 5\nTop 12.5\nBottom 11.125\n165 bbl`};};

function photoObservation(caption:string){
 documents.get('watchdog_v2_config/laptop').channels.group.wells=['Dwyer'];
 database.set('well_config',{Dwyer:{activeTanks:4,bblPerFoot:102,tankHeight:20,companyId:'liquid-gold',route:'Tallgrass',equalizedTanks:true,pullBbls:140}});
 const request=observation();
 return {...request,chat:request.chat.replace(/Driver:[\s\S]*/,'Driver: '+caption),
  dwyerPhoto:{imageDigest:'a'.repeat(64),tagVerified:true,bottomFeet:6.4}};
}

test('Dwyer photo creates one governed packet and retains measurement provenance on retry',async()=>{
 const request=photoObservation('Bottom\nHauled 140 barrels\nStart: 7.8 ft');
 const first=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',request)).result;
 expect(first.status).toBe('queued');
 const packet=database.get('packets/incoming/'+first.packetId);
 expect(packet).toMatchObject({wellName:'Dwyer',tankLevelFeet:6.4+140/102,bblsTaken:140,
  watchdogProvenance:{reportedBottomFeet:6.4,dwyerPhoto:{gauge:'WTR 3 / LT-5103',bankBblPerFoot:102,
   barrelSource:'driver_caption',topSource:'bottom_plus_actual_haul',measurementTimeSource:'whatsapp_post',driverReportedStartFeet:7.8}}});
 expect(packet.bottomLevelFeet).toBeCloseTo(6.4);
 const replay=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...request,messageId:'forwarded'})).result;
 expect(replay.packetId).toBe(first.packetId);
 database.set('packets/processed/'+first.packetId,{...packet,tankAfterInches:76.8,canonicalProcessingBottomInches:76.8,canonicalProcessingComplete:true});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.identity})).result.status).toBe('complete');
});

test('Dwyer photo without a stated haul uses the owner standard as provenance',async()=>{
 const request=photoObservation('Bottom');
 const result=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',request)).result;
 expect(result.status).toBe('queued');
 expect(database.get('packets/incoming/'+result.packetId)).toMatchObject({bblsTaken:140,
  watchdogProvenance:{dwyerPhoto:{barrelSource:'owner_standard',topSource:'bottom_plus_standard_haul'}}});
});

test('same photo message cannot create another load after a changed gauge and image digest', async()=>{
 const request=photoObservation('Hauled 140 bbl');
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',request);
 expect(first.result.status).toBe('queued');
 const changed=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{
  ...request,dwyerPhoto:{...request.dwyerPhoto,imageDigest:'b'.repeat(64),bottomFeet:8},
 });
 expect(changed.result.error).toBe('message_already_reserved_for_another_delivery');
 expect([...database.keys()].filter(key=>key.startsWith('packets/incoming/'))).toHaveLength(1);
});

test('Dwyer photo holds conflicting or above-cap volume and requires a verified review to send',async()=>{
 for(const caption of ['130 bbl','Hauled 141 bbl']){
  const held=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',photoObservation(caption))).result;
  expect(held.status).toBe('review');
 }
 const request=photoObservation('130 bbl');
 const review={confirmed:true,reason:'Driver confirmed the haul and gauge',bottomLevelFeet:6.4,bblsTaken:140};
 const result=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...request,review})).result;
 expect(result.status).toBe('queued');
 expect(database.get('packets/incoming/'+result.packetId).watchdogProvenance.dwyerPhoto.barrelSource).toBe('office_confirmed');
});

test('Dwyer photo holds a matching text report already in the canonical queue',async()=>{
 const request=photoObservation('Hauled 140 bbl');
 const previous=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),
  chat:request.chat.replace(/Driver:[\s\S]*/, 'Driver: Dwyer\nTop 7\'9"\nBottom 6\'5"\n140 bbl')})).result;
 expect(previous.status).toBe('queued');
 const photo=(await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',request)).result;
 expect(photo).toMatchObject({status:'review',issues:[expect.stringContaining('matching Dwyer')]});
});

test('one WhatsApp message cannot issue another packet after its parsed top changes', async () => {
 const body=observation();
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(first.result.status).toBe('queued');
 const retry=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,chat:body.chat.replace('Top 12.5','Top 12.6')});
 expect(retry.code).toBe(400);
 expect(retry.result.error).toBe('message_already_reserved_for_another_delivery');
 expect([...database.keys()].filter(key=>key.startsWith('packets/incoming/'))).toHaveLength(1);
});

test('a second message matched to an existing packet cannot later create a changed load', async () => {
 const body=observation();
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 const alias={...body,messageId:'second-report-same-load'};
 const matched=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',alias);
 expect(matched.result.packetId).toBe(first.result.packetId);
 const changed=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...alias,chat:alias.chat.replace('Top 12.5','Top 12.6')});
 expect(changed.result.error).toBe('message_already_reserved_for_another_delivery');
 expect([...database.keys()].filter(key=>key.startsWith('packets/incoming/'))).toHaveLength(1);
});

test.each(['Drone','Drone 1','Drone1'])('Drone regression: signed intake consumes whole %s heading and keeps calculated bottom',async heading=>{
 documents.get('watchdog_v2_config/laptop').channels.group.wells=['Drone'];
 database.set('well_config',{Drone:{numTanks:2,activeTanks:2,bblPerFoot:40,tankHeight:20,companyId:'liquid-gold'}});
 const request={...observation(),chat:observation().chat.replace(/Driver:[\s\S]*/,`Driver: ${heading}\n11'0"\n6'9"\n170 bbls`)};
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',request);
 expect(answer.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+answer.result.packetId);
 expect(packet).toMatchObject({wellName:'Drone',tankLevelFeet:11,bblsTaken:170,bottomLevelFeet:6.75,watchdogProvenance:{reportedBottomFeet:6.75,barrelSource:'written'}});
 database.set('packets/processed/'+answer.result.packetId,{...packet,tankAfterInches:81,canonicalProcessingBottomInches:81,canonicalProcessingComplete:true});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:answer.result.identity})).result.status).toBe('complete');
});

test('armed hold resumes through signed intake once, preserves first report and rejects old backlog',async()=>{
 const policy=documents.get('watchdog_v2_config/laptop'),channel=policy.channels.group;
 policy.heldWells={'Kahuna 5':{state:'on_hold',effectiveAt:new Date(Date.now()-86400000).toISOString(),channels:{group:channel},autoResume:{mode:'next_load_or_level',armedAt:new Date(Date.now()-600000).toISOString()}}};
 delete policy.channels.group;
 database.set('well_config/Kahuna 5',database.get('well_config')['Kahuna 5']);
 const configBefore=JSON.stringify(database.get('well_config'));
 expect((await call(getWatchdogWellLifecycleV2,'getWatchdogWellLifecycleV2',{})).result.wells).toMatchObject([{wellName:'Kahuna 5',state:'held'}]);
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),chat:observation().chat.replace(/Driver:[\s\S]*/,'Driver: Just checking in')})).result.error).toBe('channel_not_allowed');
 expect(documents.get('watchdog_v2_config/laptop').heldWells['Kahuna 5'].state).toBe('on_hold');
 const body={...observation(),chat:observation().chat.replace(/Top[\s\S]*$/,'Top 12\u2032 0\u2033\nBottom 10\u2032 0\u2033\n165 bbl')};
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(first.result.status).toBe('queued');
 const resumed=documents.get('watchdog_v2_config/laptop');
 expect(resumed.heldWells['Kahuna 5'].state).toBe('resumed');
 expect(resumed.channels.group.wells).toEqual(channel.wells);
 const retry=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(retry.result).toMatchObject({identity:first.result.identity,packetId:first.result.packetId,status:'queued'});
 expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
 const old={...body,messageId:'old',chat:body.chat.replace(/^\[[^\]]+\]/,'[10/01/2026, 12:00:00]')};
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',old)).result.status).toBe('ignored');
 expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
 expect(JSON.stringify(database.get('well_config'))).toBe(configBefore);
});

test('confirmed fixed-load intake preserves reported bottom provenance and calibrated removal',async()=>{
 const c=documents.get('watchdog_v2_config/laptop').channels.group;
 c.driverDefaultBbls={'123456789@lid':165};c.driverDefaultModes={'123456789@lid':'confirmed_fixed_load'};
 const body={...observation(),senderId:'123456789@lid',chat:observation().chat.replace(/Top[\s\S]*$/,'Top 12\u2032 0\u2033\nBottom 10\u2032 0\u2033')};
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(answer.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+answer.result.packetId);
 expect(packet).toMatchObject({bblsTaken:165,bottomLevelFeet:10.625,watchdogProvenance:{reportedBottomFeet:10,barrels:{status:'confirmed',source:'owner_fixed_load'}}});
 database.delete('packets/incoming/'+answer.result.packetId);
 c.driverDefaultModes['123456789@lid']='fixed_load';
 const ordinary=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,messageId:'legacy'});
 expect(database.get('packets/incoming/'+ordinary.result.packetId).watchdogProvenance.barrels.status).toBe('provisional');
});

test('office may confirm a routine provisional load without changing its measurements or estimated time',async()=>{
 const c=documents.get('watchdog_v2_config/laptop').channels.group;
 c.driverDefaultBbls={Driver:165};c.driverDefaultModes={Driver:'fixed_load'};
 const body={...observation(),chat:observation().chat.replace(/Top[\s\S]*$/,'Top 12\u2032 0\u2033\nBottom 10\u2032 0\u2033')};
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body),packet=database.get('packets/incoming/'+first.result.packetId);
 expect(packet.watchdogProvenance.barrels.needsReview).toBe(false);
 const path='packets/processed/'+first.result.packetId;
 const timeEstimate={status:'estimated',reason:'separate timing uncertainty'};
 database.set(path,{...packet,watchdogProvenance:{...packet.watchdogProvenance,timeEstimate},tankAfterInches:120,canonicalProcessingComplete:true});
 database.delete('packets/incoming/'+first.result.packetId);
 database.set('well_config/Kahuna 5',database.get('well_config')['Kahuna 5']);
 const review={confirmed:true,dateTimeUTC:packet.dateTimeUTC,tankLevelFeet:12,bottomLevelFeet:10,bblsTaken:165,reason:'Owner confirmed fixed load quantity'};
 const answer=await call(reviewWatchdogDeliveredPullV2,'reviewWatchdogDeliveredPullV2',{identity:first.result.identity,decision:'confirm',review});
 expect(answer.result.status).toBe('queued');
 const event=documents.get('watchdog_v2_deliveries/'+first.result.identity).pendingReview.eventId;
 database.delete('packets/incoming/'+event);
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.result.identity})).result.status).toBe('complete');
 expect(database.get(path).watchdogProvenance.barrels.status).toBe('confirmed');
 expect(database.get(path).watchdogProvenance.timeEstimate).toEqual(timeEstimate);
 expect(database.get(path).dateTimeUTC).toBe(packet.dateTimeUTC);
});

test('five-load catch-up real handlers retain pending receipts and deduplicate retries before and after commit',async()=>{
 documents.get('watchdog_v2_config/laptop').enabledAt=0;
 const bodies:any[]=[],ids:string[]=[],times:string[]=[];
 let watermark:string|undefined;
 for(let i=0;i<5;i++){
  const date=new Date(Date.now()-(8-i)*3600000);
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
  const body={chatId:'group',messageId:'isolated-backlog-'+i,rowIndex:0,chat:`[${parts.month}/${parts.day}/${parts.year}, ${parts.hour}:${parts.minute}:${parts.second}] Test Driver: Kahuna 5\nTop 12' 0"\nBottom 10' 0"\n${140+i} bbl`};
  bodies.push(body);
  const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
  expect(first.code).toBe(200);expect(first.result.status).toBe('queued');
  const {identity,packetId}=first.result;ids.push(packetId);
  // Lost intake response: retry the actual signed handler, not a receipt stub.
  const retry=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
  expect(retry.result).toMatchObject({identity,packetId,status:'queued'});
  expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
  expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity})).result.status).toBe('queued');
  const packet=database.get('packets/incoming/'+packetId);
  expect(evaluateIncomingPull({incomingDateTimeUTC:packet.dateTimeUTC,hasOutgoingResponse:!!watermark,watermarkDateTimeUTC:watermark,nowMs:Date.now()}).action).toBe('process');
  // A partial processor write is not a successful delivery acknowledgment.
  database.set('packets/processed/'+packetId,{...packet,tankAfterInches:packet.bottomLevelFeet*12});
  expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity})).result.status).toBe('incomplete');
  database.set('packets/processed/'+packetId,{...packet,tankAfterInches:packet.bottomLevelFeet*12,canonicalProcessingComplete:true});
  database.delete('packets/incoming/'+packetId);
  expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity})).result.status).toBe('complete');
  watermark=packet.dateTimeUTC;times.push(packet.dateTimeUTC);
 }
 // Replay all original WhatsApp messages after every watermark has advanced.
 for(const body of bodies.reverse()){
  const replay=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
  expect(replay.code).toBe(200);expect(ids).toContain(replay.result.packetId);
  expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:replay.result.identity})).result.status).toBe('complete');
 }
 expect(new Set(ids).size).toBe(5);expect(times).toEqual([...times].sort());
 expect([...database.keys()].filter(k=>k.startsWith('packets/processed/'))).toHaveLength(5);
 expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/')||k.startsWith('packets/rejected/'))).toHaveLength(0);
});
test('missing reserved packet becomes review without replaying a historical load',async()=>{
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());
 expect(first.result.status).toBe('queued');
 const {identity,packetId}=first.result;
 const entry=documents.get('watchdog_v2_deliveries/'+identity);
 entry.createdAt=Date.now()-11*60*1000;
 database.delete('packets/incoming/'+packetId);
 const receipt=await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity});
 expect(receipt.result).toMatchObject({identity,packetId,status:'review',needsReview:true});
 expect(receipt.result.issues[0]).toMatch(/no incoming, processed, or rejected packet/);
 expect(database.has('packets/incoming/'+packetId)).toBe(false);
 expect(database.has('packets/processed/'+packetId)).toBe(false);
});
test('top-only requires an explicitly enabled canonical sender and keeps zero removal',async()=>{
 const body={...observation(),senderId:'123456789@lid',chat:observation().chat.replace('Top 12.5\nBottom 11.125\n165 bbl', '@ 6\u2032 5\u2033 off')};
 const {watchdogSenderKey}=require('../senderOwnership');const policy=documents.get('watchdog_v2_config/laptop');
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body)).result.status).toBe('ignored');
 policy.senderBindings={[watchdogSenderKey(body.senderId)]:{enabled:true,companyId:'liquid-gold',driverId:'driver-test-123'}};
 database.set('drivers/profiles/driver-test-123',{active:true,companyId:'liquid-gold',displayName:'Driver',assignedWells:['Kahuna 5']});
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body)).result.status).toBe('ignored');
 policy.topOnlyDriverStarts={'driver-test-123':new Date(Date.now()+86400000).toISOString()};
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body)).result.status).toBe('ignored');
 policy.topOnlyDriverStarts['driver-test-123']=new Date(Date.now()-3600000).toISOString();
 const response=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);expect(response.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+response.result.packetId);
 expect(packet).toMatchObject({requestType:'pull',bblsTaken:0,tankLevelFeet:6+5/12,bottomLevelFeet:6+5/12,driverId:'driver-test-123',wellDown:true,wellDownIsAuthoritative:true});
 expect(packet.watchdogProvenance).toMatchObject({reportedBottomFeet:null,observationKind:'top_only',measurementTimeSource:'posted'});
 database.set('packets/processed/'+response.result.packetId,{...packet,tankAfterInches:77,canonicalProcessingComplete:true});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:response.result.identity})).result.status).toBe('complete');
});
test('explicit channel reporter records a timed gauge without a driver account or invented load',async()=>{
 const original=observation();const time=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date());
 const body={...original,senderId:'123456789@lid',chat:original.chat.replace('Top 12.5\nBottom 11.125\n165 bbl',`levels 5-6 @${time}\nAdditional field note`)};
 const {watchdogSenderKey}=require('../senderOwnership');const key=watchdogSenderKey(body.senderId);
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body)).result.status).toBe('ignored');
 documents.get('watchdog_v2_config/laptop').channels.group.timedLevelReporters={[key]:{enabled:true,startAt:new Date(Date.now()-3600000).toISOString()}};
 const response=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(response.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+response.result.packetId);
 expect(packet).toMatchObject({bblsTaken:0,tankLevelFeet:5.5,bottomLevelFeet:5.5,driverId:null,driverName:null});
 expect(packet.watchdogProvenance).toMatchObject({observationKind:'top_only',measurementTimeSource:'stated',timedLevelReporter:{senderKey:key}});
 expect(packet.watchdogProvenance.ownershipSource).toBeUndefined();expect(packet.wellDown).toBeUndefined();
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,chat:body.chat.replace(` @${time}`,'')})).result.status).toBe('ignored');
});
test('admin multiwell top-only batch is ignored without creating pulls or timing reviews',async()=>{
 const wells=['Matilda 2','Renn 1','Blackdog','Bootleg 4','Ironbank 5','Coopers'];
 documents.get('watchdog_v2_config/laptop').channels.group.wells=wells;
 const chat=observation().chat.split('Driver:')[0]+"ClintJ: Matilda 2 12'1\n\nRenn 1 8ft\n\nBlackdog 12'7\n\nBootleg 4 10'5\n\nIronbank 5 7'8\n\nCoopers 11'0";
 const {parsePullChat}=require('../../imports/pullParser');const rows=parsePullChat(chat,{wellNames:wells,levelNotation:'feet_inches'});
 expect(rows).toHaveLength(6);expect(rows.every((r:any)=>r.levelOnly&&r.bblsTaken===0)).toBe(true);
 for(let rowIndex=0;rowIndex<rows.length;rowIndex++)expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),chat,rowIndex,senderId:'987654321@lid'})).result.status).toBe('ignored');
 expect([...database.keys()].some(k=>k.startsWith('packets/incoming/'))).toBe(false);
});
test('rejects invalid signature and unconfigured channel',async()=>{expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation(),true)).code).toBe(400);expect(database.size).toBe(2);expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),chatId:'other'})).result.error).toBe('channel_not_allowed');});
test('queues once, retries preserve packet, and receipt requires exact bottom and completion',async()=>{const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());expect(first.result.status).toBe('queued');const packet=database.get('packets/incoming/'+first.result.packetId);expect(packet.driverId).toBeNull();const again=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());expect(again.result.packetId).toBe(first.result.packetId);const receipt={identity:first.result.identity};database.set('packets/processed/'+first.result.packetId,{...packet,tankAfterInches:(12+5/12-165/120)*12});expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',receipt)).result.status).toBe('incomplete');database.set('packets/processed/'+first.result.packetId,{...packet,tankAfterInches:(12+5/12-165/120)*12,canonicalProcessingComplete:true});expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',receipt)).result.status).toBe('complete');database.set('packets/processed/'+first.result.packetId,{...packet,tankAfterInches:140,canonicalProcessingComplete:true});expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',receipt)).result.status).toBe('incomplete');});
test('accepts missing bottom and suppresses activation history',async()=>{expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),chat:observation().chat.replace('Bottom 11.125\n','')})).result.status).toBe('queued');documents.get('watchdog_v2_config/laptop').enabledAt=Date.now()+1000;expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation())).result.status).toBe('before_activation');});

test('reported bottom is validated and calibrated removal remains authoritative',async()=>{
 const body=observation();
 const invalidBottom=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,chat:body.chat.replace('Bottom 11.125','Bottom 20')});
 expect(invalidBottom.result.status).toBe('review');
 const valid=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,chat:body.chat.replace('Bottom 11.125','Bottom 10')});
 expect(valid.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+valid.result.packetId);
 expect(packet.bottomLevelFeet).toBeCloseTo(12+5/12-165/120,10);
 expect(packet.watchdogProvenance.reportedBottomFeet).toBe(10);
 const impossible=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,messageId:'other',chat:body.chat.replace('Top 12.5','Top 1').replace('Bottom 11.125\n','')});
 expect(impossible.result.status).toBe('review');
 expect(impossible.result.issues).toContain('Load exceeds water below the reported top');
});
test('review retains corrected time and audit but cannot bypass invalid top or future time',async()=>{
 const body=observation();const corrected=new Date(Date.now()-600000).toISOString();const review={confirmed:true,dateTimeUTC:corrected,reason:'Driver confirmed actual measurement'};
 const accepted=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,review});expect(accepted.result.status).toBe('queued');const packet=database.get('packets/incoming/'+accepted.result.packetId);expect(packet.dateTimeUTC).toBe(corrected);expect(packet.watchdogProvenance.review.correctedTime).toBe(corrected);expect(packet.watchdogProvenance.review.originalTime).not.toBe(corrected);
 const invalid=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,chat:body.chat.replace('Top 12.5','Top 30'),review});expect(invalid.result.status).toBe('review');
 const future=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,review:{...review,dateTimeUTC:new Date(Date.now()+3600000).toISOString()}});expect(future.result.status).toBe('review');
});
test('explicit review clears only nearby-pull warning, never exact duplicates',async()=>{
 const body=observation();const now=Date.now();database.set('packets/processed/previous',{packetId:'previous',wellName:'Kahuna 5',dateTimeUTC:new Date(now-600000).toISOString(),tankLevelFeet:12+5/12,bblsTaken:165});
 const held=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);expect(held.result.status).toBe('review');
 const review={confirmed:true,dateTimeUTC:new Date(now).toISOString(),reason:'Confirmed separate load'};
 const accepted=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,review});expect(accepted.result.status).toBe('queued');
 const duplicate=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,review:{...review,dateTimeUTC:new Date(now-600000).toISOString()}});expect(duplicate.result.status).toBe('duplicate');
});

test('stop archives only the selected well, queues an idempotent authoritative command and waits for down confirmation',async()=>{
 database.set('well_config/Kahuna 5',{companyId:'liquid-gold'});
 const body={wellName:'Kahuna 5',reason:'Temporary hauling ended'};
 const first=await call(stopWatchdogWellV2,'stopWatchdogWellV2',body);expect(first.code).toBe(200);
 const packet=database.get('packets/incoming/'+first.result.archive.packetId);expect(packet.wellDownIsAuthoritative).toBe(true);expect(packet.wellDown).toBe(true);expect(packet.tankLevelFeet).toBe(0);expect(packet.bblsTaken).toBe(0);expect(database.get('wells/Kahuna 5/status/isDown')).toBe(true);expect(database.get('packets/outgoing/response_existing')).toMatchObject({wellDown:true,currentLevel:'Down',lastPullPacketId:'actual-pull',flowRate:'1:00:00'});
 expect((await call(stopWatchdogWellV2,'stopWatchdogWellV2',body)).result.archive.packetId).toBe(packet.packetId);
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation())).result.status).toBe('archived');
 expect((await call(getWatchdogWellLifecycleV2,'getWatchdogWellLifecycleV2',{})).result.wells[0].state).toBe('stopping');
 database.set('packets/processed/'+packet.packetId,{...packet,noLevel:true});database.set('wells/Kahuna 5/status/isDown',true);
 expect((await call(getWatchdogWellLifecycleV2,'getWatchdogWellLifecycleV2',{})).result.wells[0].state).toBe('archived');
 expect((await call(stopWatchdogWellV2,'stopWatchdogWellV2',{wellName:'Other',reason:body.reason})).code).toBe(400);
});
test('stop uses explicit well allowlist for legacy configs without company, but rejects another company',async()=>{database.set('well_config/Kahuna 5',{tanks:3});expect((await call(stopWatchdogWellV2,'stopWatchdogWellV2',{wellName:'Kahuna 5',reason:'Hauling ended'})).code).toBe(200);database.set('well_config/Kahuna 5',{companyId:'another-company'});expect((await call(stopWatchdogWellV2,'stopWatchdogWellV2',{wellName:'Kahuna 5',reason:'Hauling ended'})).code).toBe(400);});

test('sender binding stamps canonical driver ownership and preserves source provenance',async()=>{
 const {watchdogSenderKey}=require('../senderOwnership');const senderId='123456789@lid';const policy=documents.get('watchdog_v2_config/laptop');policy.senderBindings={[watchdogSenderKey(senderId)]:{enabled:true,companyId:'liquid-gold',driverId:'driver-test-123'}};
 database.set('drivers/profiles/driver-test-123',{active:true,companyId:'liquid-gold',displayName:'Test Driver',assignedWells:['Kahuna 5']});
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),senderId});expect(first.code).toBe(200);const packet=database.get('packets/incoming/'+first.result.packetId);expect(packet.driverId).toBe('driver-test-123');expect(packet.driverName).toBe('Test Driver');expect(packet.source).toBe('whatsapp_watchdog');expect(packet.watchdogProvenance.ownershipSource).toBe('verified_sender_binding');
 expect((await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),driverId:'forged'})).result.error).toBe('invalid_observation');
});

test('manual aggregate containment blocks an individual load even after ordinary time review',async()=>{
 const body=observation();const rowTime=new Date(Date.now()-600000).toISOString();
 database.set('packets/processed/combined',{packetId:'combined',wellName:'Kahuna 5',dateTimeUTC:rowTime,tankLevelFeet:12.5,tankAfterInches:117,bblsTaken:330});
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,review:{confirmed:true,dateTimeUTC:new Date().toISOString(),reason:'Confirmed posted time'}});
 expect(answer.result.status).toBe('review');expect(answer.result.aggregatePacketIds).toEqual(['combined']);
 expect([...database.keys()].some(k=>k.startsWith('packets/incoming/'))).toBe(false);
});
test('queued observations include shadow diagnostics without changing canonical measurement fields',async()=>{
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());
 const packet=database.get('packets/incoming/'+answer.result.packetId);
 expect(packet.watchdogProvenance.flowDiagnostic.mode).toBe('shadow');
 expect(packet.watchdogProvenance.flowDiagnostic.minimumRecoveryInches).toBe(6);
 expect(packet.flowRateDays).toBeUndefined();expect(packet.bottomLevelFeet).toBeCloseTo(12+5/12-165/120,10);
});
test('enabled well compares reported bottom and receipt recognizes calibrated removal',async()=>{
 database.get('well_config')['Kahuna 5'].flowWindowMinimumRecoveryInches=6;
 const body={...observation(),chat:observation().chat.replace('Bottom 11.125','Bottom 11.2')};
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);const packet=database.get('packets/incoming/'+answer.result.packetId);
 expect(packet.bottomLevelFeet).toBeCloseTo(12+5/12-165/120,10);
 database.set('packets/processed/'+answer.result.packetId,{...packet,tankAfterInches:(12+5/12-165/120)*12,canonicalProcessingComplete:true});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:answer.result.identity})).result.status).toBe('complete');
});
test('enabled well holds an uncorroborated bottom instead of changing tank math',async()=>{
 database.get('well_config')['Kahuna 5'].flowWindowMinimumRecoveryInches=6;
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),chat:observation().chat.replace('Bottom 11.125','Bottom 10')});expect(answer.result.status).toBe('review');
});

test('receipt validates the committed canonical bottom when calibration differs from intake',async()=>{
 const answer=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());
 const packet=database.get('packets/incoming/'+answer.result.packetId);
 const path='packets/processed/'+answer.result.packetId;
 const receipt={identity:answer.result.identity};
 database.set(path,{...packet,tankAfterInches:120,canonicalProcessingBottomInches:120,canonicalProcessingComplete:true});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',receipt)).result.status).toBe('complete');
 database.get(path).tankAfterInches=121;
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',receipt)).result.status).toBe('incomplete');
 database.get(path).tankAfterInches=120;database.get(path).watchdogProvenance.observationDigest='wrong-observation';
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',receipt)).result.status).toBe('incomplete');
});

test('same verified owner later report never creates another app pull',async()=>{
 const {watchdogSenderKey}=require('../senderOwnership');const senderId='123456789@lid';
 documents.get('watchdog_v2_config/laptop').senderBindings={[watchdogSenderKey(senderId)]:{enabled:true,companyId:'liquid-gold',driverId:'driver-test-123'}};
 database.set('drivers/profiles/driver-test-123',{active:true,companyId:'liquid-gold',displayName:'Test Driver',assignedWells:['Kahuna 5']});
 database.set('packets/processed/app',{canonicalProcessingComplete:true,packetId:'app',requestType:'pull',wellName:'Kahuna 5',dateTimeUTC:new Date(Date.now()-32*60000).toISOString(),tankLevelFeet:12.5,bblsTaken:165,tankAfterInches:133.5,driverId:'driver-test-123'});
 const result=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...observation(),senderId});
 expect(result.result).toMatchObject({status:'duplicate',alreadyRecorded:true,matchedPacketId:'app'});
 expect([...database.keys()].some(k=>k.startsWith('packets/incoming/'))).toBe(false);
});

test('separator candidate passes only corroborated historical recovery, otherwise stays reviewable',async()=>{
 const body={...observation(),chat:observation().chat.replace('Top 12.5\nBottom 11.125','12.5.11.2')};
 const prior={wellDown:false,packetId:'previous',requestType:'pull',wellName:'Kahuna 5',dateTimeUTC:new Date(Date.now()-30*60000).toISOString(),tankLevelFeet:14,bblsTaken:240,tankAfterInches:144,flowRateDays:60/1440,canonicalProcessingComplete:true};
 database.set('packets/processed/previous',prior);
 const result=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);expect(result.result.status).toBe('queued');
 expect(database.get('packets/incoming/'+result.result.packetId).watchdogProvenance.parserInference.historicallyCorroborated).toBe(true);
 database.set('packets/processed/previous',{...prior,tankAfterInches:12});database.delete('packets/incoming/'+result.result.packetId);
 const held=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',{...body,messageId:'other'});expect(held.result.status).toBe('review');
});

test('missing barrels send a provisional estimate immediately, retain bottom, and remain reviewable',async()=>{
 const channel=documents.get('watchdog_v2_config/laptop').channels.group;channel.maxLoadBbls=185;channel.wellLoadLimits={'Kahuna 5':140};
 database.set('wells/Kahuna 5/status',{isDown:false,calculated:{flowRateMinutes:120},lastPull:{dateTimeUTC:new Date(Date.now()-3600000).toISOString()}});
 const body={...observation(),chat:observation().chat.replace('165 bbl','')};
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(first.result).toMatchObject({status:'queued',needsReview:true,barrelSource:'estimated'});
 const packet=database.get('packets/incoming/'+first.result.packetId);expect(packet.bblsTaken).toBe(140);expect(packet.bottomLevelFeet).toBe(11.125);expect(packet.watchdogProvenance.barrels.status).toBe('provisional');
 database.set('packets/processed/'+first.result.packetId,{...packet,tankAfterInches:133.5,canonicalProcessingBottomInches:133.5,canonicalProcessingComplete:true});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.result.identity})).result).toMatchObject({status:'complete',needsReview:true});
 // Changing AFR must not re-identify and duplicate this already delivered observation.
 database.get('wells/Kahuna 5/status').calculated.flowRateMinutes=60;
 const again=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);expect(again.result.packetId).toBe(first.result.packetId);
});
test('review creates an edit of the same provisional packet, and receipt finalizes only completed corrections',async()=>{
 const body={...observation(),chat:observation().chat.replace('165 bbl','')};
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body),packet=database.get('packets/incoming/'+first.result.packetId);
 const path='packets/processed/'+first.result.packetId;database.set(path,{...packet,tankAfterInches:133.5,canonicalProcessingComplete:true});
 database.set('well_config/Kahuna 5',database.get('well_config')['Kahuna 5']);
 const review={confirmed:true,dateTimeUTC:packet.dateTimeUTC,tankLevelFeet:12.5,bottomLevelFeet:11.125,bblsTaken:140,reason:'Driver confirmed partial load'};
 const result=await call(reviewWatchdogDeliveredPullV2,'reviewWatchdogDeliveredPullV2',{identity:first.result.identity,decision:'confirm',review});expect(result.result.correctionPending).toBe(true);
 const entry=documents.get('watchdog_v2_deliveries/'+first.result.identity),event=entry.pendingReview.eventId,edit=database.get('packets/incoming/'+event);
 expect(edit.requestType).toBe('edit');expect(edit.originalPacketId).toBe(first.result.packetId);expect(edit.bblsTaken).toBe(140);
 // Retry the same correction after a lost response, without another pull or edit.
 expect((await call(reviewWatchdogDeliveredPullV2,'reviewWatchdogDeliveredPullV2',{identity:first.result.identity,decision:'confirm',review})).result.packetId).toBe(first.result.packetId);
 database.set('packets/editOutbox/'+event,{completed:true,originalPacketId:first.result.packetId});
 database.set(path,{...packet,tankLevelFeet:review.tankLevelFeet,bblsTaken:140,tankAfterInches:(review.tankLevelFeet-140/120)*12,canonicalProcessingComplete:true,outgoingCommittedEventId:event});
 const final=await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.result.identity});expect(final.result).toMatchObject({status:'complete',needsReview:false});expect(database.get(path).watchdogProvenance.barrels.status).toBe('confirmed');
});
test('load policy cannot escape watched wells or accept invalid capacities',async()=>{
 const policy={channel:'group',maxLoadBbls:185,driverCapacities:{Driver:165},wellLoadLimits:{'Kahuna 5':120}};
 expect((await call(setWatchdogBarrelPolicyV2,'setWatchdogBarrelPolicyV2',policy)).code).toBe(200);
 expect((await call(setWatchdogBarrelPolicyV2,'setWatchdogBarrelPolicyV2',{...policy,wellLoadLimits:{Other:120}})).code).toBe(400);
 expect((await call(setWatchdogBarrelPolicyV2,'setWatchdogBarrelPolicyV2',{...policy,driverCapacities:{Driver:0}})).code).toBe(400);
});

test('unchanged confirmation completes after processor consumes no-op, without another pull',async()=>{
 const body={...observation(),chat:observation().chat.replace('165 bbl','')};
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body),packet=database.get('packets/incoming/'+first.result.packetId);
 const path='packets/processed/'+first.result.packetId;database.set(path,{...packet,tankAfterInches:133.5,canonicalProcessingComplete:true});
 database.set('well_config/Kahuna 5',database.get('well_config')['Kahuna 5']);
 const entry=documents.get('watchdog_v2_deliveries/'+first.result.identity);
 const review={confirmed:true,dateTimeUTC:entry.dateTimeUTC,tankLevelFeet:entry.top,bottomLevelFeet:entry.reportedBottomFeet??entry.bottom,bblsTaken:entry.bbl,reason:''};
 await call(reviewWatchdogDeliveredPullV2,'reviewWatchdogDeliveredPullV2',{identity:first.result.identity,decision:'confirm',review});
 expect((await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.result.identity})).result.correctionPending).toBe(true);
 const event=documents.get('watchdog_v2_deliveries/'+first.result.identity).pendingReview.eventId;
 database.delete('packets/incoming/'+event);
 const final=await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.result.identity});
 expect(final.result).toMatchObject({status:'complete',needsReview:false,correctionPending:false,packetId:first.result.packetId});
});
test('owned processor rejection is review rather than queued and never resubmitted',async()=>{const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());const id=first.result.packetId;const packet=database.get('packets/incoming/'+id);database.delete('packets/incoming/'+id);database.set('packets/rejected/'+id,{packetId:id,packet,reason:'STALE_PULL_TIME'});const r=await call(getWatchdogPullReceiptV2,'getWatchdogPullReceiptV2',{identity:first.result.identity});expect(r.result).toMatchObject({status:'review',needsReview:true,packetId:id});expect(r.result.issues[0]).toContain('STALE_PULL_TIME');expect(database.has('packets/incoming/'+id)).toBe(false);});
test('pumper multi-well top-only list is ignored without packets or review',async()=>{const body=observation();body.chat=body.chat.slice(0,body.chat.indexOf('Kahuna 5'))+"Kahuna 5 8'1\nGunslinger 3 7'2\nGunslinger 5 6'3";const before=database.size;const r=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);expect(r.result).toMatchObject({status:'ignored',reason:'pumper_gauge_list'});expect(database.size).toBe(before);});


test('explicit fixed driver default reaches intake without re-estimating a gauge-only post',async()=>{
 const policy=documents.get('watchdog_v2_config/laptop');
 policy.channels.group.driverDefaultBbls={Driver:185};
 policy.channels.group.driverDefaultModes={Driver:'fixed_load'};
 policy.channels.group.driverCapacities={Driver:185};
 const body={...observation(),chat:observation().chat.replace('Top 12.5\nBottom 11.125\n165 bbl','Top 12-6\nBottom 11-0')};
 const result=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(result.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+result.result.packetId);
 expect(packet.bblsTaken).toBe(185);
 expect(packet.bottomLevelFeet).toBe(11);
 expect(packet.watchdogProvenance.barrels).toMatchObject({source:'default',needsReview:false,status:'provisional',selectedBbls:185});
});

test('accepted observation saves WhatsApp display metadata without changing load or ownership',async()=>{
 const channel=documents.get('watchdog_v2_config/laptop').channels.group;channel.name='North Area';
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());expect(first.code).toBe(200);expect(first.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+first.result.packetId);expect(packet.watchdogProvenance).toMatchObject({author:'Driver',channelName:'North Area'});expect(packet.driverId).toBeNull();
 const again=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',observation());expect(again.result.packetId).toBe(first.result.packetId);expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
});

test.each(['ICEMAN FED CTB','MAVERICK FED CTB'])('single-well channel %s accepts unnamed written loads without a driver account exactly once',async(wellName)=>{
 const policy=documents.get('watchdog_v2_config/laptop');
 policy.channels.group={name:wellName+' (Chord)',wells:[wellName],defaultWell:wellName,requireWrittenBarrels:true};
 database.set('well_config',{[wellName]:{bblPerFoot:60,tankHeight:30,companyId:'liquid-gold',tankInfoStatus:'unverified'}});
 const base=observation(),body={...base,chat:base.chat.replace(/Driver:[\s\S]*/,'Driver: 12.0/9.0\n185 bbls')};
 const first=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(first.result.status).toBe('queued');
 const packet=database.get('packets/incoming/'+first.result.packetId);
 expect(packet).toMatchObject({wellName,bblsTaken:185,driverId:null,driverName:null});
 expect(packet.watchdogProvenance.reportedBottomFeet).toBe(9);
 const again=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',body);
 expect(again.result.packetId).toBe(first.result.packetId);
 expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
 const foreign={...body,messageId:'foreign',chat:base.chat.replace(/Driver:[\s\S]*/,'Driver: 15.5\n13.5\nOther Pad\n150 bbls')};
 const rejected=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',foreign);
 expect(rejected.result.status).toBe('review');
 expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
 const missing={...body,messageId:'missing',chat:body.chat.replace('185 bbls','')};
 const held=await call(ingestWatchdogPullV2,'ingestWatchdogPullV2',missing);
 expect(held.result).toMatchObject({status:'review',issues:['Written barrels required for this channel; no load estimated']});
 expect([...database.keys()].filter(k=>k.startsWith('packets/incoming/'))).toHaveLength(1);
});
