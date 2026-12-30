import * as admin from 'firebase-admin';
import {createHash} from 'node:crypto';
const db=()=>admin.firestore();
const events=()=>db().collection('wbt_dispatch_notices_v1');
export const hash=(...keys:string[])=>createHash('sha256').update(JSON.stringify(keys)).digest('hex');
export const noticeRef=(company:string,driver:string,key:string)=>events().doc(hash(company,driver,key));
const stamp=()=>admin.firestore.FieldValue.serverTimestamp();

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
