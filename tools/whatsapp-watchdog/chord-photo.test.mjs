import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureChordPhoto,ChordPhotoIntake} from './chord-photo.mjs';
import {Queue} from './core.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';import path from 'node:path';
import {PhotoInbox} from './photo-inbox.mjs';
const channel='120363431192807295@g.us';
const message={id:'photo-1',channel,image:true,timestamp:2000,author:'Test Adam',body:'',senderId:'111111@lid'};
test('missing barrels stays unknown, exact channel supplies well, no auto load',()=>{
  let captured;const q={data:{chordPhotoStartedAt:1000000,messages:{}},ingest:x=>captured=x};
  assert.equal(captureChordPhoto(q,message),true);
  assert.equal(captured.photoEvidence.wellName,'ICEMAN FED CTB');
  assert.equal(captured.photoEvidence.bblsTaken,null);
  assert.equal(captured.photoEvidence.photo.standardBarrels,null);
  assert.equal(captured.photoEvidence.photo.autoSend,false);
  assert.equal(captured.photoEvidence.photo.observationOnly,true);
});
test('wrong channel, historical and deleted photos do not replay',()=>{
  const q={data:{chordPhotoStartedAt:3000000,messages:{}},ingest:()=>assert.fail('no ingestion')};
  assert.equal(captureChordPhoto(q,message),false);
  assert.equal(captureChordPhoto(q,{...message,timestamp:4000,deleted:true}),false);
  assert.equal(captureChordPhoto(q,{...message,timestamp:4000,channel:'other'}),false);
});
test('observation photo is uploaded once without recurring load-receipt polling',async()=>{
  const row={photo:{observationOnly:true,autoSend:false}};
  const post={channel,id:'photo-1',rows:[row],postedAt:'2026-11-30T12:00:00Z',digest:'d',body:''};
  const crypto=await import('node:crypto');const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
  const revision=hash(JSON.stringify([post.digest,post.rows,post.body,post.chat]));
  const q={data:{messages:{p:post},photoInbox:{[hash(channel+':'+post.id)]:{complete:true,revision,receiptCheckedAt:0}}},save(){}};
  const transport={secret:'test',request:()=>assert.fail('no receipt poll')};
  await new PhotoInbox(q,transport,()=>assert.fail('no download')).tick([{id:channel}]);
});
test('per-tank readings persist once, with unknown volume and no bank-level projection',async()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'chord-photo-test-'));
  try{
    const q=new Queue(dir);q.data.chordPhotoStartedAt=1000000;
    let calls=0;const reading={status:'read',unit:'decimal_feet',tanks:[{tankId:'SW1',totalFeet:19.5,oilFeet:.7,saltwaterFeet:18.8}]};
    const intake=new ChordPhotoIntake(q,async()=>{calls++;return reading;});
    const download=async()=>({mimetype:'image/jpeg',data:Buffer.from('test fixture').toString('base64')});
    await intake.receive(message,download);await intake.receive(message,download);
    const post=Object.values(q.data.messages)[0],row=post.rows[0];
    assert.equal(calls,1);assert.equal(row.bblsTaken,null);assert.equal(row.tankLevelFeet,null);
    assert.equal(row.photo.autoSend,false);assert.deepEqual(row.photo.reading,reading);assert.equal(post.photoPending,false);
    const reopened=new Queue(dir);assert.deepEqual(Object.values(reopened.data.messages)[0].rows[0].photo.reading,reading);
    assert.equal(Object.values(q.data.deliveries)[0].status,'review');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('unreadable photo is held without repeated OCR attempts',async()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'chord-photo-test-'));
  try{
    const q=new Queue(dir);q.data.chordPhotoStartedAt=1000000;let calls=0;
    const intake=new ChordPhotoIntake(q,async()=>{calls++;throw Error('glare');});
    const download=async()=>({mimetype:'image/jpeg',data:'dGVzdA=='});
    await intake.receive(message,download);await intake.receive(message,download);
    assert.equal(calls,1);const p=Object.values(q.data.messages)[0];
    assert.equal(p.rows[0].photo.reading.status,'needs_review');assert.equal(p.rows[0].bblsTaken,null);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
