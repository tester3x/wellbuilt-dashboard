import {hash,header} from './core.mjs';
import {readChordScreen} from './chord-screen-reader.mjs';

const wells = new Map([
  ['120363431192807295@g.us', 'ICEMAN FED CTB'],
  ['120363431810882840@g.us', 'MAVERICK FED CTB'],
]);
export const isChordPhotoChannel = channel => wells.has(channel.id);

// Preserve the original for observation review. No Dwyer OCR, fixed-load
// default, equalized-bank conversion or automatic load submission.
export function captureChordPhoto(queue, message) {
  if (!wells.has(message.channel) || !message.image || message.deleted) return false;
  queue.data.chordPhotoStartedAt ??= Date.now();
  if (!Number.isFinite(message.timestamp) || message.timestamp * 1000 < queue.data.chordPhotoStartedAt) return false;
  const prior = queue.data.messages[hash(message.channel+'\0'+message.id)];
  if (prior?.photoOnly) return false;
  queue.ingest({...message, chat: header(message.timestamp*1000,message.author,message.body || ''),
    photoEvidence: {wellName:wells.get(message.channel),tankLevelFeet:null,bottomLevelFeet:null,bblsTaken:null,
      issues:['Screen photo: retain individual tank IDs and decimal-foot units; verify readings',
        'Barrels unknown: do not apply driver defaults or create a load'],
      photo:{autoSend:false,canSend:false,observationOnly:true,layout:'chord_screen_unverified',
        observedBottom:null,confirmedBarrels:null,standardBarrels:null,bank:null}},photoPending:false});
  return true;
}

export class ChordPhotoIntake {
  constructor(queue,recognize=readChordScreen){this.queue=queue;this.recognize=recognize;this.pending=new Set();this.tail=Promise.resolve();}
  receive(message,download){
    const key=hash(message.channel+'\0'+message.id);
    const fresh=captureChordPhoto(this.queue,message),post=this.queue.data.messages[key];
    if(!post||post.deleted||!post.photoOnly||(!fresh&&!post.photoPending)||this.pending.has(key))return;
    if(message.photoMediaId)post.photoMediaId=message.photoMediaId;
    this.pending.add(key);post.photoPending=true;this.queue.save();
    this.tail=this.tail.then(async()=>{
      let reading;
      try{
        const media=await download();
        if(!media?.data||!['image/jpeg','image/png','image/webp'].includes(media.mimetype))throw Error('Original screen photo unavailable');
        const bytes=Buffer.from(media.data,'base64');if(bytes.length>12*1024*1024)throw Error('Photo exceeds limit');
        reading=await this.recognize(bytes);
        post.rows[0].photo.imageDigest=hash(bytes);
      }catch(error){reading={status:'needs_review',tanks:[],issues:[String(error.message||error).slice(0,200)]};}
      finally{this.pending.delete(key);}
      if(post.deleted||this.queue.data.messages[key]!==post)return;
      Object.assign(post.rows[0].photo,{reading,readingComplete:true});
      // Leave bbls, bank level and autoSend untouched: individual observations
      // must never become a synthetic pickup or a single equalized level.
      post.photoPending=false;this.queue.save();
    }).catch(()=>{this.pending.delete(key);post.photoPending=false;this.queue.save();});
    return this.tail;
  }
}
