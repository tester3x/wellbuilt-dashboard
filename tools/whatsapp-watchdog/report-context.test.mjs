import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Queue,header} from './core.mjs';
import {illustrative} from './report-context.mjs';
import {Transport} from './transport.mjs';
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'context-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const q=new Queue(dir),at=Date.now()-240000,opt={defaultWell:'Demo',wellNames:['Demo']};
 function add(id,s,body,extra={}){q.ingest({id,channel:'one',unsafeContext:false,senderId:'s',chat:header(at+s*1000,'Reporter',body),options:opt,...extra});}
 const parse=()=>{q.reparseChannels({one:opt});return Object.values(q.data.messages)[0]};
 return {q,add,parse,opt,dir};
}
test('example anywhere, templates and ordinary measurements',()=>{
 for(const text of ['Top 12 Bottom 10 150 bbl Level Example','FOR EXAMPLE: 13-2','sample post','post like this','not a real pull'])assert.ok(illustrative(text));
 assert.ok(!illustrative('Top 13-2 Bottom 11-3 170 bbl'));
});
test('partial is held before defaults, then joins exactly once preserving raw input',t=>{
 const {q,add,parse,dir}=fixture(t);
 add('a',0,'Top 15/6\nBottom 13/1');const m=parse(),id=m.rows[0].id;
 assert.ok(q.data.deliveries[id].contextPending);
 add('b',78,'165 bbls');parse();parse();
 assert.equal(q.data.deliveries[id],undefined);assert.equal(m.rows[0].bblsTaken,165);
 assert.equal(m.rows[0].tankLevelFeet,15.5);assert.equal(m.rows[0].id,id);
 assert.ok(m.contextPartner);assert.ok(m.chat.endsWith('Bottom 13/1'));
 assert.equal(new Queue(dir).data.messages[m.key].contextPartner,m.contextPartner);
 q.data.deliveries[id]={status:'complete',identity:'recorded'};parse();assert.equal(m.rows[0].bblsTaken,165);
});
test('hold a small drop and signed follow-up for verification',t=>{
 const {q,add,parse}=fixture(t);add('a',0,'Top 22/8\nBottom 22/3');add('b',78,'165 bbls \nOther person');
 const m=parse();assert.equal(m.rows[0].bblsTaken,165);assert.equal(q.data.deliveries[m.rows[0].id].status,'review');
});
for(const [name,extra,sec,body] of [['forward',{unsafeContext:true}],['other sender',{senderId:'two'}],['other chat',{channel:'two'}],['late',{},181],['edited',{deleted:true}],['example',{},75,'165 bbl example'],['conflict',{},75,'165 or 145 bbl'],['missing sender',{senderId:null}]]){
 test('never join '+name,t=>{
  const {add,parse}=fixture(t);add('a',0,'Top 15-02\nBottom 12-03');add('b',sec??90,body||'165 bbl',extra);assert.ok(!parse().contextChat);
 });
}
test('unique Typhoon expansion',t=>{
 const {add,parse,opt}=fixture(t);opt.wellNames=['Typhoon Federal 1','Other'];delete opt.defaultWell;
 add('a',0,'Typhoon \n14.7/5.6\n185');const m=parse();assert.equal(m.rows[0].wellName,'Typhoon Federal 1');
});
test('transport cannot deliver instructional sample',async t=>{
 const {q,add,dir,opt}=fixture(t);add('a',0,'Top 17\nBottom 15.3\n170 bbls\nLevel Example');
 const tr=new Transport({directory:dir,queue:q});Object.assign(tr,{queue:q,secret:'test',config:{enabled:true,enabledAt:1},wells:[{wellName:'Demo',channels:['one']}],channelOptions:{one:opt},lifecycle:async()=>{},request:async()=>assert.fail('unexpected write')});
 await tr.tick(false);assert.equal(Object.values(q.data.deliveries)[0]?.status,'ignored');
});

test('no join across intervening post or conflicting quantity',t=>{
 for(const [sec,body] of [[30,'interruption'],[100,'160 bbl']]){
  const {add,parse}=fixture(t);add('a',0,'Top 15/6\nBottom 13/1');add('b',78,'165 bbl');add('c',sec,body);
  assert.ok(!parse().contextChat);
 }
});
test('no upgrade of historical messages, no pairing after an edit',t=>{
 const {q,add,parse}=fixture(t);add('a',0,'Top 15/6\nBottom 13/1');add('b',78,'165 bbl');
 const m=Object.values(q.data.messages)[0];delete m.contextEligible;assert.ok(!parse().contextChat);
 m.contextEligible=true;add('b',78,'155 bbl');assert.ok(!parse().contextChat);
});
test('one actual transport request for a split report across ticks and restart',async t=>{
 const {q,add,dir,opt}=fixture(t),calls=[];
 const tr=new Transport({directory:dir,queue:q});Object.assign(tr,{queue:q,secret:'test',config:{enabled:true,enabledAt:1},wells:[{wellName:'Demo',channels:['one']}],channelOptions:{one:opt},lifecycle:async()=>{},request:async(name,payload)=>{calls.push([name,payload]);return {status:'complete',packetId:'one-load'}}});
 add('a',0,'15.6\n13.1');await tr.tick(false);assert.equal(calls.length,0);
 add('b',78,'165 bbl');await tr.tick(false);tr.queue=new Queue(dir);await tr.tick(false);
 assert.equal(calls.length,1);assert.equal(calls[0][1].messageId,'a');assert.ok(calls[0][1].chat.endsWith('T 15-06\nB 13-01\n165 bbl'));
});
