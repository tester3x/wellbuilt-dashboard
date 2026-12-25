import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachEvidence, classify, matches, summarize, type Evidence} from '../photoReviewStats';

const row=(compliance:Evidence['compliance'],driverId='a',reviewStatus='unreviewed')=>
  ({driverId,reviewStatus,requirementId:'slot',compliance});
const passed=row({status:'pass'});
const override=row({status:'fail',overrideUsed:true,score:0});
const offline=row({status:'fail',overrideUsed:true,reason:'Offline — accepted manually without verification'});
const concern=row({status:'pass',redFlag:true});
const late=row({status:'fail',reason:'failed after departure'});
const unknown=row({status:'fail',overrideUsed:true,reason:'Accepted manually'});
const reviewed={...override,reviewStatus:'approved'};

test('default exception queue is distinct from admin status and includes passed photos with concerns',()=>{
  const rows=[passed,override,offline,concern,reviewed,late,unknown];
  assert.deepEqual(rows.filter(p=>matches(p,'All results',true)),[override,offline,concern,late,unknown]);
  assert.equal(rows.filter(p=>matches(p,'All results',false)).length,7);
  assert.deepEqual(rows.filter(p=>matches(p,'Use anyway',false)),[override,reviewed]);
  assert.deepEqual(rows.filter(p=>matches(p,'Recognition unavailable',false)),[offline]);
  assert.deepEqual(rows.filter(p=>matches(p,'AI concerns',false)),[concern]);
  assert.deepEqual(rows.filter(p=>matches(p,'Failed checks',false)),[late]);
  assert.equal(classify(row({status:'fail',overrideUsed:true,reason:"Couldn't verify (timeout)"})).unavailable,true);
});
test('rates separate drivers, ignore nonrequired photos, exclude unknown, pending and unavailable checks',()=>{
  const stats=summarize([passed,override,reviewed,late,offline,unknown,row({status:'pending'}),
    {...offline,driverId:'b'}, {...passed,requirementId:''}]);
  assert.deepEqual(stats,[
    {id:'a',required:7,checked:4,overrides:2,rate:0.5,concerns:0,unavailable:1},
    {id:'b',required:1,checked:0,overrides:0,rate:null,concerns:0,unavailable:1}
  ]);
});
test('only same company, exact invoice/photo matches enrich the bounded list; duplicates count once',async()=>{
  const a={companyId:'w',invoiceId:'1',photoId:'a'};
  const b={...a,photoId:'b'};
  const rows=[a,b,a,{...a,invoiceId:'2'},{...a,invoiceId:'3'}];
  let reads=0;
  const result=await attachEvidence(rows,'w',async id=>{
    reads++;
    if(id==='3')throw Error('denied');
    return {companyId:id==='1'?'w':'other',photos:[{photoId:'b',...override},{photoId:'a',...passed}]};
  });
  assert.equal(reads,3);
  assert.equal(result.length,4);
  assert.equal(result[0].compliance?.status,'pass');
  assert.equal(result[1].compliance?.overrideUsed,true);
  assert.equal(result[2].readFailed,true);
  assert.equal(result[3].readFailed,true);
  await assert.rejects(attachEvidence(rows,'other',async()=>{throw Error('should not read');}),/company/);
});

test('a driver reply returns to Needs Review until resolved, remaining visible in history',()=>{
  const r={...override,reviewStatus:'rejected'};
  assert.equal(matches(r,'All results',true),false);
  const answered={...r,driverReply:{text:'Trailer hid the gauge'}};
  assert.equal(matches(answered,'Driver replies',true),true);
  assert.equal(matches({...answered,reviewStatus:'addressed'},'Driver replies',true),false);
  assert.equal(matches({...answered,reviewStatus:'addressed'},'Driver replies',false),true);
});
