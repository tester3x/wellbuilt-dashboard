import * as https from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import {authorizeAdminCall} from '../admin/authority';
import {requireTrustedCompanyCapability} from './trustedStaffAuthority';

export type RecurringCard={pickup:string;destination:string;activity:string;operator:string};

// Never return service timing, deleted entries, replica metadata or dispatch IDs.
export function recurringCards(raw:unknown):RecurringCard[]{
  if(typeof raw!=='string')return [];
  let book;
  try{book=JSON.parse(raw);}catch{return [];}
  if(!Array.isArray(book?.entries))return [];
  const cards:RecurringCard[]=[];
  for(const row of book.entries){
    if(typeof row?.key!=='string'||!row.key.startsWith('r:')||!row.value)continue;
    const {pickup,destination,activity,operator}=row.value;
    if(![pickup,activity,operator].every(s=>typeof s==='string' && s.trim() && s.length<=512)||
      typeof destination!=='string'||destination.length>512)continue;
    cards.push({pickup,destination,activity,operator});
  }
  return cards.sort((a,b)=>a.pickup.localeCompare(b.pickup,undefined,{numeric:true}));
}

export const staffListRecurringRoutes=https.onCall({region:'us-central1',timeoutSeconds:30},async request=>{
  if(!request.auth)throw new https.HttpsError('unauthenticated','Sign in required');
  const data=request.data;
  if(!data||Object.keys(data).some(k=>k!=='companyId'&&k!=='driverIds')||
    typeof data.companyId!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(data.companyId)||
    !Array.isArray(data.driverIds)||data.driverIds.length>50||
    data.driverIds.some((id:unknown)=>typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))
    throw new https.HttpsError('invalid-argument','Select a company and canonical drivers');
  const db=admin.firestore(),companyId:string=data.companyId;
  const platform=await db.doc('platform_admins/'+request.auth.uid).get();
  if(!authorizeAdminCall(request.auth,platform.data()).ok){
    const staff=await requireTrustedCompanyCapability(request.auth.uid,'viewDispatch');
    if(staff.companyId!==companyId)throw new https.HttpsError('permission-denied','Company scope mismatch');
  }
  const company=await db.doc('companies/'+companyId).get();
  const routes:Record<string,RecurringCard[]>={};
  if(company.data()?.liveDispatchSync!==true)return {companyId,routes};
  const ids=[...new Set<string>(data.driverIds)];
  await Promise.all(ids.map(async id=>{
    const profile=(await admin.database().ref('drivers/profiles/'+id).once('value')).val();
    if(!profile||profile.companyId!==companyId||profile.active===false)return;
    const doc=await db.collection('wbt_private_route_books').doc(companyId+':'+id).get();
    const cards=recurringCards(doc.data()?.book);
    if(cards.length)routes[id]=cards;
  }));
  return {companyId,routes};
});
