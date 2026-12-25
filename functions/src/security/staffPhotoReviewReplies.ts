import * as https from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import {authorizeAdminCall} from '../admin/authority';
import {requireTrustedCompanyCapability} from './trustedStaffAuthority';

type Pair={invoiceId:string;photoId:string};
const valid=(v:unknown)=>typeof v==='string' && /^[a-zA-Z0-9_.-]{1,160}$/.test(v) && v!=='.' && v!=='..';

export function responseFor(companyId:string,p:Pair,r?:FirebaseFirestore.DocumentData,invoice?:FirebaseFirestore.DocumentData){
  const reply=r?.driverResponse;
  if(!r || r.companyId!==companyId || invoice?.companyId!==companyId ||
    r.invoiceId!==p.invoiceId || r.photoId!==p.photoId || !['rejected','addressed'].includes(r.status) ||
    !reply || !Number.isSafeInteger(r.reviewedAtMs) || reply.reviewedAtMs!==r.reviewedAtMs ||
    !reply.owner || invoice.driverId!==reply.owner || typeof reply.text!=='string' ||
    !Number.isSafeInteger(reply.atMs))return null;
  return {...p,reviewedAtMs:r.reviewedAtMs,text:reply.text,atMs:reply.atMs};
}

export const staffPhotoReviewReplies=https.onCall({region:'us-central1',timeoutSeconds:30},async request=>{
  if(!request.auth)throw new https.HttpsError('unauthenticated','Sign in required');
  const data=request.data;
  if(!data || !valid(data.companyId) || !Array.isArray(data.pairs) || !data.pairs.length || data.pairs.length>100 ||
    data.pairs.some((p:Pair)=>!valid(p?.invoiceId)||!valid(p?.photoId)))throw new https.HttpsError('invalid-argument','Invalid review selection');
  const db=admin.firestore();
  const record=await db.doc('platform_admins/'+request.auth.uid).get();
  if(!authorizeAdminCall(request.auth,record.data()).ok){
    const scope=await requireTrustedCompanyCapability(request.auth.uid,'viewDispatch');
    if(scope.companyId!==data.companyId)throw new https.HttpsError('permission-denied','Company scope mismatch');
  }
  const pairs:Pair[]=data.pairs;
  const refs=pairs.map(p=>db.collection('dispatchPhotoReviews').doc(p.invoiceId+'_'+p.photoId));
  const docs=await db.getAll(...refs,{fieldMask:['driverResponse','reviewedAtMs','companyId','invoiceId','photoId','status']});
  const ids=Array.from(new Set(docs.filter(d=>d.get('companyId')===data.companyId && d.get('driverResponse') && valid(d.get('invoiceId'))).map(d=>String(d.get('invoiceId')))));
  if(!ids.length)return {replies:[]};
  const invoices=await db.getAll(...ids.map(id=>db.collection('invoices').doc(id)),{fieldMask:['driverId','companyId']});
  const byId=new Map(invoices.map(i=>[i.id,i.data()]));
  return {replies:pairs.map((p,i)=>responseFor(data.companyId,p,docs[i].data(),byId.get(p.invoiceId))).filter(Boolean)};
});
