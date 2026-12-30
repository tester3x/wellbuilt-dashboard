import * as admin from 'firebase-admin';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {createHash} from 'node:crypto';
import {requireSecureDriver} from './requireDriverAuth';
import {requireTrustedCompanyCapability} from './trustedStaffAuthority';

const db=()=>admin.firestore();
const events=()=>db().collection('wbt_dispatch_notices_v1');
const hash=(...keys:string[])=>createHash('sha256').update(JSON.stringify(keys)).digest('hex');
export const noticeRef=(company:string,driver:string,key:string)=>events().doc(hash(company,driver,key));
const stamp=()=>admin.firestore.FieldValue.serverTimestamp();
const valid=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(v);
export function notice(companyId:string,driverId:string,kind:string,text:string,priority:string,revision:number,jobId=''){
 const required=priority!=='normal'||kind==='service'||kind==='redirect';
 return {companyId,driverId,kind,text,priority,revision,jobId,required,sentAt:stamp(),
   followUpMinutes:required?(priority==='urgent'?5:15):null,pendingFor:hash(companyId,driverId),active:true,openCompany:companyId,day:hash(companyId,new Date().toISOString().slice(0,10))};
}
export async function voiceWake(company:string,driver:string,id:string,redirect:boolean){
 const devices=await db().collection('communication_devices').where('driverKeys','array-contains',driver).limit(30).get();
 const tokens=Array.from(new Set(devices.docs.filter(d=>d.get('companyId')===company&&d.get('expiresAtMs')>Date.now()&&d.get('driverId')===driver)
   .map(d=>d.get('token')).filter(t=>typeof t==='string')));
 if(tokens.length)await admin.messaging().sendEachForMulticast({tokens,data:{kind:'wb_communication',reason:'dispatch_voice',nonce:id,topic:redirect?'route':'message'},android:{priority:'high',ttl:60000}});
}
const live=(j:any)=>j&&['pending','accepted','in_progress','paused'].includes(j.status);
const route=(j:any)=>String(j?.hauledTo||j?.disposal||j?.destination||'').trim();
const owner=(j:any)=>j?.driverId||j?.driverHash;
export const captureDispatchNotice=onDocumentWritten({document:'dispatches/{job}',retry:true},async event=>{
 const change=event.data;if(!change)return;
 const before=change.before.data(),after=change.after.data(),id=event.params.job;
 const same=owner(before)===owner(after)&&before?.companyId===after?.companyId;
 if(same&&live(before)===live(after)&&route(before)===route(after))return;
 await db().runTransaction(async tx=>{
   const current=await tx.get(change.after.ref);
   const row=current.data();
   const retire:FirebaseFirestore.DocumentReference[]=[];
   for(const j of [before,after]){
     if(!j||!valid(j.companyId)||!valid(owner(j)))continue;
     if(live(row)&&row?.companyId===j.companyId&&owner(row)===owner(j))continue;
     for(const prefix of ['assignment:','redirect:']){
       const ref=noticeRef(j.companyId,owner(j),prefix+id);
       retire.push(ref);
     }
   }
   const cleanup=()=>retire.forEach(ref=>tx.set(ref,{active:false,openCompany:null,pendingFor:null,retiredAt:stamp()},{merge:true}));
   if(!after||!row||!live(row)||!valid(row.companyId)||!valid(owner(row))||
      row.companyId!==after.companyId||owner(row)!==owner(after)||route(row)!==route(after)||
      row.source==='driver'||row.builderOwnership?.kind==='driver'||row.type==='transfer')return cleanup();
   const redirect=same&&live(before)&&route(before)!==route(after);
   const kind=redirect?'redirect':row.jobType==='service'?'service':'pw';
   const ref=noticeRef(row.companyId,owner(row),(redirect?'redirect:':'assignment:')+id);
   const old=await tx.get(ref);
   cleanup();
   const version=change.after.updateTime!.toMillis();
   if((old.get('revision')||0)>=version)return;
   const text=[row.ndicWellName||row.wellName,route(row),row.serviceType,row.notes].filter(Boolean).join(' · ').slice(0,4000);
   tx.set(ref,notice(row.companyId,owner(row),kind,text||'Review the job drawer',redirect?'ack':'normal',version,id));
 });
});

export function receiptPatch(row:any,request:any,company:string,driver:string){
 if(!row?.active||row.companyId!==company||row.driverId!==driver||row.revision!==request.revision)return null;
 const patch:Record<string,unknown>={};
 if(!row.deliveredAt)patch.deliveredAt=stamp();
 if(request.opened===true&&!row.openedAt)patch.openedAt=stamp();
 if(request.done===true&&(request.opened===true||row.openedAt)&&(!row.required||request.ack===true)){
   if(row.required&&!row.ackAt)patch.ackAt=stamp();
   if(row.pendingFor){patch.pendingFor=null;patch.openCompany=null;}
 }
 if(!row.audio&&['finished','failed','muted','unavailable','interrupted','quiet','permission_denied'].includes(request.audio))patch.audio=request.audio;
 return patch;
}
function present(d:FirebaseFirestore.DocumentSnapshot,staff:boolean){
 const r=d.data()!;
 const sent=r.sentAt.toMillis();
 return {id:d.id,revision:r.revision,driverId:r.driverId,jobId:r.jobId,kind:r.kind,priority:r.priority,
  text:r.text,required:r.required,sent,due:r.followUpMinutes?sent+60000*r.followUpMinutes:null,
  delivered:r.deliveredAt?.toMillis()||null,opened:r.openedAt?.toMillis()||null,ack:r.ackAt?.toMillis()||null,
  audioId:r.audioId||d.id,audio:r.audio||null,...(staff?{resolved:!r.pendingFor}:{})};
}
export const driverDispatchNotices=onCall({timeoutSeconds:25},async request=>{
 const {driverId,companyId}=await requireSecureDriver(request,{allowLegacyHash:false});
 if(!companyId||!valid(driverId)||request.data?.scope!==companyId+':'+driverId)throw new HttpsError('permission-denied','Driver scope changed');
 const profile=(await admin.database().ref('drivers/profiles/'+driverId).get()).val();
 if(!profile||profile.companyId!==companyId||profile.active===false)throw new HttpsError('permission-denied','Profile changed');
 const receipts=request.data.receipts||[];
 if(!Array.isArray(receipts)||receipts.length>60||receipts.some(x=>!x||!/^[a-f0-9]{64}$/.test(x.id)))throw new HttpsError('invalid-argument','Invalid receipts');
 if(receipts.length)await db().runTransaction(async tx=>{
   const docs=await Promise.all(receipts.map(x=>tx.get(events().doc(x.id))));
   docs.forEach((doc,i)=>{
     const patch=receiptPatch(doc.data(),receipts[i],companyId,driverId);
     if(patch&&Object.keys(patch).length)tx.update(doc.ref,patch as any);
   });
 });
 const rows=await events().where('pendingFor','==',hash(companyId,driverId)).get();
 return {rows:rows.docs.filter(d=>d.get('active')&&d.get('companyId')===companyId&&d.get('driverId')===driverId).map(d=>present(d,false))};
});
export const staffDispatchNotices=onCall({timeoutSeconds:25},async request=>{
 const staff=await requireTrustedCompanyCapability(request.auth?.uid,'viewDispatch');
 const chat=await requireTrustedCompanyCapability(request.auth?.uid,'viewChat');
 if(staff.companyId!==request.data?.companyId||chat.companyId!==staff.companyId)throw new HttpsError('permission-denied','Company changed');
 const [pending,recent]=await Promise.all([events().where('openCompany','==',staff.companyId).get(),events().where('day','in',[0,1].map(i=>hash(staff.companyId,new Date(Date.now()-i*86400000).toISOString().slice(0,10)))).get()]);
 const docs=Array.from(new Map([...recent.docs,...pending.docs].map(d=>[d.id,d])).values());
 const rows=docs.filter(d=>d.get('companyId')===staff.companyId&&d.get('active')&&(!d.get('privateUid')||d.get('privateUid')===staff.uid))
   .map(d=>present(d,true)).sort((a,b)=>b.sent-a.sent);
 return {rows:[...rows.filter(r=>!r.resolved),...rows.filter(r=>r.resolved).slice(0,30)],now:Date.now()};
});
