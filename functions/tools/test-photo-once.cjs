// Run after npm run build. No Firebase transport or AI SDK client.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const Module=require('node:module');
const rows=new Map(), audits=[], calls=[];
let version=1,answer={},fail=false;
const db={
  collection(name){return {doc(id){
    if(name==='photo_requirements')return {
      get:async()=>({exists:true,data:()=>({version,requirements:[{id:'a'},{id:'b'}]})}),
      collection:()=>({add:async data=>audits.push(data)})};
    assert.equal(name,'photo_validation_cache');
    return {get:async()=>({data:()=>rows.get(id)}),
      set:data=>rows.set(id,{...data,expiresAt:{toMillis:()=>Number(data.expiresAt)}}),
      update:async data=>Object.assign(rows.get(id),data)};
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
      const prompt=body.messages[0].content[0].text;
      assert.match(prompt,/directConfidence/);
      assert.match(prompt,/direct capture ONLY on the CANDIDATE/);
      assert.match(prompt,/concernLevel/);
      calls.push('combined');
      if(fail)throw Error('synthetic failure');
      const result={direct:true,directConfidence:99,accepted:true,score:92,reason:'ok',...answer};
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
  assert.deepEqual(calls,['combined']);
  assert.equal(audits.length,1);
  assert.equal(audits[0].estimatedCostUsd,0.00045);
  assert.equal(first.estimatedCostUsd+other.estimatedCostUsd,0.00045);
  assert(first.pass&&other.pass);
  assert.equal(first.photoTiming.modelCalls,1);
  assert.equal(first.photoTiming.combined,true);
  assert.equal(other.photoTiming.reused,true);
  assert.equal(other.photoTiming.modelCalls,0);
  const b=await run({requirementId:'b'});
  assert.equal(b.estimatedCostUsd,0.00045);
  assert.equal(calls.length,2);
  version++;
  await run();
  await run({photoBase64:'retake'});
  await run({invoiceId:'different'});
  assert.equal(calls.length,5);
  answer={direct:false,directConfidence:80};
  const bad=await run({photoBase64:'screen'});
  assert.equal(bad.pass,false);
  assert.equal(bad.failType,'non_direct_photo');
  assert.equal(bad.score,0);
  assert.equal(bad.estimatedCostUsd,0.00045);
  assert.equal((await run({photoBase64:'screen'})).estimatedCostUsd,0);
  assert.equal(calls.length,6);
  answer={direct:false,directConfidence:79,concernLevel:'high'};
  const wet=await run({photoBase64:'wet'});
  assert.equal(wet.pass,true);
  assert.equal(wet.redFlag,true);
  assert.equal(wet.outcome,'review');
  answer={score:55};
  assert.equal((await run({photoBase64:'blur'})).pass,false);
  answer={direct:undefined};
  await assert.rejects(run({photoBase64:'malformed'}),/parse validation/);
  assert.equal(audits.at(-1).estimatedCostUsd,0.00045);
  assert.equal(calls.length,9);
  fail=true;
  await assert.rejects(run({photoBase64:'failure'}));
  await assert.rejects(run({photoBase64:'failure'}));
  assert.equal(calls.length,10);
  assert(!JSON.stringify([...rows.values()]).includes('synthetic'));
});
