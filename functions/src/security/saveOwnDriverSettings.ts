import {onCall, HttpsError} from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import {requireSecureDriver} from './requireDriverAuth';
import {writeSecurityAudit} from './audit';

// Settings only. No shift, permissions, account identifiers or sign-in aliases.
const limits = new Map<string,number>([['truckNumber',64],['trailerNumber',64],['phone',40],
  ['cdl',64],['legalName',140],['language',2],['signature',500000]]);
export function settingsPatch(value:unknown) {
  if(!value || typeof value!=='object' || Array.isArray(value) || !Object.keys(value).length)
    throw new HttpsError('invalid-argument','settings_required');
  const patch:Record<string,string|number>={};
  for(const [field,input] of Object.entries(value)){
    const limit=limits.get(field);
    if(!limit || typeof input!=='string' || input.length>limit || /[\u0000-\u001f]/.test(input))
      throw new HttpsError('invalid-argument','invalid_setting');
    const v=input.trim();
    if((field==='language' && !['en','es'].includes(v)) || (field==='legalName' && !v)
      || (field==='signature' && v && !/^(?:data:image\/png;base64,)?[A-Za-z0-9+/]+=*$/.test(v)))
      throw new HttpsError('invalid-argument','invalid_value');
    // Existing readers prefer root fields and fall back to profile. Clear both too.
    patch[field]=patch['profile/'+field]=v;
    if(field==='language')patch.preferredLanguage=patch['profile/preferredLanguage']=v;
  }
  return patch;
}
export const saveOwnDriverSettings=onCall({timeoutSeconds:20,memory:'256MiB'},async req=>{
  const driver=await requireSecureDriver(req,{allowLegacyHash:false});
  if(!driver.companyId || req.data?.driverId!==driver.driverId || req.data?.companyId!==driver.companyId)
    throw new HttpsError('permission-denied','driver_changed');
  const patch=settingsPatch(req.data.changes);
  const ref=admin.database().ref('drivers/profiles/'+driver.driverId);
  const profile=(await ref.once('value')).val();
  if(!profile || profile.active===false || (profile.companyId && profile.companyId!==driver.companyId))
    throw new HttpsError('permission-denied','profile_unavailable');
  await ref.update({...patch,'profile/updatedAt':admin.database.ServerValue.TIMESTAMP});
  await writeSecurityAudit({action:'saveOwnDriverSettings',actorUid:driver.uid,driverId:driver.driverId,
    detail:{fields:Object.keys(req.data.changes)}});
  return {ok:true};
});
