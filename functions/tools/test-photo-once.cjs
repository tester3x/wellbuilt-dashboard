// Run after npm run build. No Firebase transport or AI SDK client.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const Module=require('node:module');
const rows=new Map(), audits=[], calls=[];
let version=1,screen=false,fail=false;
const db={
  collection(name){return {doc(id){
    if(name==='photo_requirements')return {
      get:async()=>({exists:true,data:()=>({version,requirements:[{id:'a'},{id:'b'}]})}),
      collection:()=>({add:async data=>audits.push(data)})};
    assert.equal(name,'photo_validation_cache');
    return {get:async()=>({data:()=>rows.get(id)}),
      set:data=>rows.set(id,{...data,expiresAt:{toMillis:()=>Number(data.expiresAt)}}),
      update:data=>Object.assign(rows.get(id),data)};
  }}},
  lock:Promise.resolve(),
  runTransaction(fn){
    const job=this.lock.then(()=>fn({get:ref=>ref.get(),set:(ref,v)=>ref.set(v)}));
    this.lock=job.catch(()=>{});return job;
  }
};
const original=Module._load;
Module._load=function(name,...args){
  if(name==='firebase-admin')return {firestore:Object.assign(()=>db,{Timestamp:{now:()=>new Date()}})};
  if(name==='./ai/anthropicClient')return {createAnthropicClient:()=>({messages:{
    async create(body,opts){
      assert.equal(opts.maxRetries,0);
      const guard=body.max_tokens===400;
      calls.push(guard?'guard':'score');
      if(!guard&&fail)throw Error('synthetic failure');
      const result=guard?{direct:!screen,confidence:99}:{accepted:true,score:92,reason:'ok'};
      return {content:[{type:'text',text:JSON.stringify(result)}],usage:{input_tokens:100,output_tokens:10}};
    }
  }})};
  return original.call(this,name,...args);
};
const fn=require('../lib/photoCompliance').validatePhotoCompliance;
Module._load=original;
const run=(extra={})=>fn.run({data:{customerId:'example',invoiceId:'demo',requirementId:'a',photoBase64:'synthetic',...extra}});
test('single dispatch, complete cost, scope isolation, non-direct and failure handling',async()=>{
  const [first,other]=await Promise.all([run(),run({driverId:'driver',ticketId:'ticket'})]);
  assert.deepEqual(calls,['guard','score']);
  assert.equal(audits.length,1);
  assert.equal(audits[0].estimatedCostUsd,0.0009);
  assert.equal(first.estimatedCostUsd+other.estimatedCostUsd,0.0009);
  assert(first.pass&&other.pass);
  assert.equal(other.photoTiming.reused,true);
  const b=await run({requirementId:'b'});
  assert.equal(b.photoTiming.guardReused,true);
  assert.equal(b.estimatedCostUsd,0.00045);
  assert.equal(calls.length,3);
  version++;
  await run();
  assert.equal(calls.length,4);
  await run({photoBase64:'retake'});
  await run({invoiceId:'different'});
  assert.equal(calls.length,8);
  screen=true;
  const bad=await run({photoBase64:'screen'});
  assert.equal(bad.pass,false);
  assert.equal(bad.estimatedCostUsd,0.00045);
  assert.equal((await run({photoBase64:'screen',requirementId:'b'})).estimatedCostUsd,0);
  assert.equal(calls.length,9);
  screen=false;fail=true;
  await assert.rejects(run({photoBase64:'failure'}));
  await assert.rejects(run({photoBase64:'failure'}));
  assert.equal(calls.length,11);
  assert(!JSON.stringify([...rows.values()]).includes('synthetic'));
});
