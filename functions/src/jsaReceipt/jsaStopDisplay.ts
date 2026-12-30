import {decideInvoiceJobFields} from './jsaReceiptCore';
type Row=Record<string,any>;

// Acknowledgment records describe the plan at sign-off. Resolve a reroute
// for display only, without modifying the signed read or its original stops.
export async function displayStops(stops:Row[],owner:{companyId:string;driverId:string},load?:(id:string)=>Promise<Row|null>){
 if(!load)return stops;
 const result:Row[]=[];
 for(let i=0;i<stops.length;i+=10){
  result.push(...await Promise.all(stops.slice(i,i+10).map(async stop=>{
   if(!stop.offlineGrantId || typeof stop.jobRef!=='string'||!/^[A-Za-z0-9._-]{1,128}$/.test(stop.jobRef))return stop;
   const invoice=await load(stop.jobRef);
   if(!invoice||invoice.status!=='closed'||typeof invoice.hauledTo!=='string'||!invoice.hauledTo.trim())return stop;
   if(!decideInvoiceJobFields({expectedCompanyId:owner.companyId,expectedDriverId:owner.driverId,invoice:{...invoice,exists:true}}).ok)throw Error('scope_or_size');
   return {...stop,job:{...stop.job,dropOff:invoice.hauledTo.trim().slice(0,300)}};
  })));
 }
 return result;
}
