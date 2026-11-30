import {hash,header} from './core.mjs';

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
