import {onCall,HttpsError} from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import {requireSecureDriver} from './requireDriverAuth';

import {changeIndividualDispatchLoads} from './changeIndividualDispatchLoads';
import {createDriverDispatchIfAbsent} from './createDriverDispatchCallable';
import {parseLoadChange} from './operational/loadChangePlan';

type Patch={key:string;value:Record<string,unknown>|null};
type State={revision:number;entries:(Patch & {version:number})[]};

function invalid():never {throw new HttpsError('invalid-argument','Invalid route book update');}
function fields(v:unknown,names:string[]):v is Record<string,unknown>{
  return !!v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>names.includes(k));
}
function label(v:unknown,empty=false){
  return typeof v==='string' && v.length<=512 && (empty || !!v.trim());
}
function validate(p:unknown):Patch{
  if(!fields(p,['key','value'])||typeof p.key!=='string'||p.key.length>4000)invalid();
  const {key,value:v}=p;
  if(key.startsWith('t:')){
    const id=key.slice(2);
    if(!label(id)||id.includes('/')||['__proto__','prototype','constructor'].includes(id))invalid();
    if(!fields(v,['urgency','at'])||!['Flexible','Scheduled','Urgent'].some(x=>v.urgency===x))invalid();
    if(v.at!==undefined||v.urgency==='Scheduled'){
      if(typeof v.at!=='number'||!Number.isSafeInteger(v.at)||v.at<0||v.at>=8.64e15)invalid();
    }
  }else if(key.startsWith('r:')){
    if(v===null)return {key,value:null};
    if(!fields(v,['packageId','operator','pickup','destination','activity','heavy','temperature','bbls'])
      || !label(v.packageId)||!label(v.operator)||!label(v.pickup)||!label(v.destination,true)||!label(v.activity)
      || typeof v.heavy!=='boolean'||(v.temperature!=null&&v.temperature!=='hot'&&v.temperature!=='cold')
      || (v.bbls!=null&&(typeof v.bbls!=='number'||!Number.isFinite(v.bbls)||v.bbls<0)))invalid();
    const identity=JSON.stringify([v.packageId,v.operator,v.pickup,v.destination,v.activity,v.heavy,v.temperature||'',v.bbls||0]);
    if(key!=='r:'+identity.toLowerCase())invalid();
  }else invalid();
  return {key,value:v};
}
export function parseChanges(scope:string,data:unknown){
  if(!fields(data,['scope','revision','changes'])||data.scope!==scope)throw new HttpsError('permission-denied','Driver changed');
  if(typeof data.revision!=='number'||!Number.isSafeInteger(data.revision)||data.revision<0||
     !Array.isArray(data.changes)||data.changes.length>3000||Buffer.byteLength(JSON.stringify(data))>700000)invalid();
  return {revision:data.revision,changes:data.changes.map(validate)};
}

// Only supersede entries seen by this phone. Retain deletes to fence stale imports.
export function reconcile(prior:State,{revision,changes}:ReturnType<typeof parseChanges>){
  if(revision>prior.revision)throw new HttpsError('failed-precondition','Unexpected revision');
  const entries=new Map(prior.entries.map(e=>[e.key,e]));
  let changed=false,conflicts=0;
  for(const patch of changes){
    const previous=entries.get(patch.key);
    if(previous && previous.version>revision){
      if(JSON.stringify(previous.value)!==JSON.stringify(patch.value))conflicts++;
      continue;
    }
    entries.set(patch.key,{...patch,version:prior.revision+1});
    changed=true;
  }
  const state={revision:prior.revision+Number(changed),entries:Array.from(entries.values())};
  const serialized=JSON.stringify(state);
  if(Buffer.byteLength(serialized)>800000)throw new HttpsError('resource-exhausted','Route book full');
  return {state,serialized,changed,conflicts};
}

export const syncDriverRouteBook=onCall({timeoutSeconds:25,memory:'256MiB'},async request=>{
  const {driverId,companyId}=await requireSecureDriver(request,{allowLegacyHash:false});
  if(!companyId||!driverId||[companyId,driverId].some(id=>/[:/]/.test(id)))
    throw new HttpsError('permission-denied','Driver company required');
  const scope=companyId+':'+driverId;
  const {edits=[],...book}=request.data || {};
  const input=parseChanges(scope,book);
  if(!Array.isArray(edits)||edits.length>6||Buffer.byteLength(JSON.stringify(edits))>100000)invalid();
  const results:Record<string,unknown>[]=[];
  const failed=new Set<string>();
  for(const item of edits){
    if(!fields(item,['key','id','create','step'])||typeof item.key!=='string'||item.key.length>4000||
       typeof item.id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item.id))invalid();
    const step=item.step===undefined?null:parseLoadChange(item.step);
    if(item.step!==undefined && (!step || step.operationId!==item.id))invalid();
    const birth=item.create;
    if(birth!==undefined && (!fields(birth,['dispatchId','packetRef','record']) ||
      typeof birth.dispatchId!=='string' || !/^dplan_[a-zA-Z0-9]+_01$/.test(birth.dispatchId) ||
      (step && (step.anchorId!==birth.dispatchId || step.action!=='add'))))invalid();
    if(!birth && !step)invalid();
    try {
      // Reuse the original authenticated handlers in-process, including receipt
      // checks and assignment fences. No second HTTP request from the phone.
      if(birth)await createDriverDispatchIfAbsent.run({...request,data:birth});
      const result=step?await changeIndividualDispatchLoads.run({...request,data:step}):null;
      if(result && (!result.ok || ('requested' in result && result.requested)))throw new HttpsError('failed-precondition','load_not_confirmed');
      results.push({id:item.id,ok:true,added:result?.addedIds??[],removed:result?.removedIds??(result?.removedId?[result.removedId]:[])});
    } catch(error){
      failed.add(item.key);
      results.push({id:item.id,ok:false,reason:error instanceof HttpsError?error.code:'unavailable'});
    }
  }
  input.changes=input.changes.filter(p=>!failed.has(p.key));
  const db=admin.firestore();
  const ref=db.collection('wbt_private_route_books').doc(scope);
  return db.runTransaction(async tx=>{
    const doc=await tx.get(ref);
    const prior:State=doc.exists?JSON.parse(doc.get('book')):{revision:0,entries:[]};
    const {state,serialized,changed,conflicts}=reconcile(prior,input);
    if(changed)tx.set(ref,{book:serialized});
    return {scope,results,revision:state.revision,conflicts,
      entries:state.revision===input.revision?null:state.entries.filter(e=>e.value!==null)};
  });
});
