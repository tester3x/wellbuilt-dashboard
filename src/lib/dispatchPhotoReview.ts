import { httpsCallable } from 'firebase/functions';
import {doc, getDoc} from 'firebase/firestore';
import {finalReviewRows, type Evidence} from './photoReviewStats';
import { getFirestoreDb, getFirebaseFunctions } from './firebase';

export type PhotoReviewListItem = Evidence & {
  invoiceId: string;
  photoId: string;
  companyId: string;
  driverId: string;
  driverName: string;
  invoiceNumber: string;
  ticketNumber: string;
  pickup: string;
  dropoff: string;
  photoType: string;
  location: string;
  takenAt: string | null;
  createdAtMs: number | null;
  displayUrl: string | null;
  deliveryPending: boolean;
  reviewStatus: 'unreviewed' | 'approved' | 'rejected' | 'addressed';
  driverReply?: {text:string; atMs:number};
  replyUnavailable?: boolean;
  rejectReason: string | null;
  supervisorNote: string | null;
  addressedNote: string | null;
  reviewedByLabel: string | null;
  reviewedAtMs: number | null;
  addressedByLabel: string | null;
  addressedAtMs: number | null;
  dispatchHref: string;
};

export async function listDispatchPhotoReviews(filters: Record<string, unknown>) {
  const fn = httpsCallable(getFirebaseFunctions(), 'listDispatchPhotoReviews');
  const res = await fn(filters);
  const data = res.data as { ok: true; companyId: string; count: number; items: PhotoReviewListItem[] };
  if (!data.companyId || data.companyId !== filters.companyId) throw Error('Photo company could not be verified.');
  const db = getFirestoreDb();
  const items = await finalReviewRows(data.items, data.companyId, async id =>
    (await getDoc(doc(db,'invoices',id))).data(), async customer =>
    (await getDoc(doc(db,'photo_requirements',customer))).data()?.requirements || []);
  const reviews=items.filter(p=>p.reviewStatus==='rejected'||p.reviewStatus==='addressed');
  const getReplies=httpsCallable(getFirebaseFunctions(),'staffPhotoReviewReplies');
  for(let offset=0;offset<reviews.length;offset+=100){
    const batch=reviews.slice(offset,offset+100);
    try{
      const result=await getReplies({companyId:data.companyId,pairs:batch.map(({invoiceId,photoId})=>({invoiceId,photoId}))});
      const {replies}=result.data as {replies:{invoiceId:string;photoId:string;reviewedAtMs:number;text:string;atMs:number}[]};
      for(const item of batch){
        const reply=replies.find(r=>r.invoiceId===item.invoiceId && r.photoId===item.photoId && r.reviewedAtMs===item.reviewedAtMs);
        if(reply)item.driverReply={text:reply.text,atMs:reply.atMs};
      }
    }catch{for(const item of batch)item.replyUnavailable=true;}
  }
  return {...data,items,unfilteredCount:data.items.length};
}

export async function reviewDispatchPhoto(input: {
  companyId?: string;
  invoiceId: string;
  photoId: string;
  action: 'approve' | 'reject' | 'address';
  rejectReason?: string;
  supervisorNote?: string;
  addressedNote?: string;
}) {
  const fn = httpsCallable(getFirebaseFunctions(), 'reviewDispatchPhoto');
  const res = await fn(input);
  return res.data as { ok: true; invoiceId: string; photoId: string; status: string; reviewedAtMs: number | null; addressedAtMs: number | null };
}
