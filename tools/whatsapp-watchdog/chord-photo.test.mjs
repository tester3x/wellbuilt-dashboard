import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureChordPhoto} from './chord-photo.mjs';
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
