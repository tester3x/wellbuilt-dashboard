// Original chats remain immutable. Only the delivery view can join fragments.
export const illustrative = body => /\b(?:examples?|sample (?:post|report|load|format)|test (?:post|report|load|message)|training only|for illustration|how to (?:post|report)|post (?:it )?like this|do not (?:log|record|submit)|not a (?:real )?(?:pull|load))\b|\be\.?\s?g\.(?=\s|$)/i.test(body||'');
const levels=/^(?:(?<well>[A-Za-z][A-Za-z0-9 .()-]{0,55})[ \t]*\r?\n)?(?:top|t)[: \t]+(\d{1,2})[./'-](\d{1,2})"?\s+(?:bottom|b)[: \t]+(\d{1,2})[./'-](\d{1,2})"?$/i;
const pair=/^()(\d{1,2})[.'-](\d{1,2})"?[ \t]*\r?\n(\d{1,2})[.'-](\d{1,2})"?$/;
const quantity=/^(\d{2,3})\s*(?:bbls?|barrels?)(?:[ \t]*\r?\n([a-z]+ [a-z]+))?$/i;
const clean=m=>m?.contextEligible&&!m.unsafeContext&&!m.edited&&!m.deleted&&!m.photoOnly&&m.senderId&&!m.id.startsWith('export:')&&!m.notices?.length&&!illustrative(m.body);
function standalone(m,options){
 const names=options?.wellNames||[];
 if(/^Typhoon[ \t]*\r?\n/i.test(m.body)&&names.filter(n=>/^typhoon\b/i.test(n)).length===1&&names.includes('Typhoon Federal 1'))
  return {chat:m.chat.slice(0,-m.body.length)+m.body.replace(/^Typhoon/i,'Typhoon Federal 1')};
}
export function contextViews(messages,options,deliveries,now=Date.now()){
 const result=new Map(),groups=new Map();
 for(const m of Object.values(messages)){
  if(!groups.has(m.channel))groups.set(m.channel,[]);
  groups.get(m.channel).push(m);
 }
 for(const [channel,list] of groups){
  const opt=options[channel];if(!opt)continue;
  list.sort((a,b)=>Date.parse(a.postedAt)-Date.parse(b.postedAt));
  for(const [i,m] of list.entries()){
   if(!m.contextEligible||m.photoOnly||m.deleted||m.edited||!m.chat.endsWith(m.body)||m.rows.length!==1)continue;
   const row=m.rows[0],d=deliveries?.[row.id];
   if(d?.identity||d?.review||d?.packetId||d&&!d.contextPending)continue;
   const alias=clean(m)&&standalone(m,opt);
   if(alias){result.set(m.key,alias);continue;}
   const a=levels.exec(m.body.trim())||pair.exec(m.body.trim());if(!a||illustrative(m.body))continue;
   // A labelled pair may otherwise trigger a default load before the next post.
   const hold=issue=>result.set(m.key,{issue});
   hold('Waiting for an unambiguous barrel count');
   const b=list[i+1],dt=Date.parse(b?.postedAt)-Date.parse(m.postedAt);
   if(!clean(m)||!clean(b)||b.senderId!==m.senderId||!(dt>0&&dt<=180000)||b.rows.length||list[i-1]?.postedAt===m.postedAt)continue;
   const q=quantity.exec(b.body.trim());if(!q)continue;
   const prior=list[i-1];
   if(prior?.senderId===m.senderId&&Date.parse(m.postedAt)-Date.parse(prior.postedAt)<180000&&
      (levels.test(prior.body?.trim())||pair.test(prior.body?.trim())))continue;
   const age=now-Date.parse(m.postedAt);
   if(!(age>=dt&&age<900000)||Date.parse(list[i+2]?.postedAt)-Date.parse(b.postedAt)<=180000&&quantity.test(list[i+2]?.body?.trim()))continue;
   const well=a[1]?.trim()||opt.defaultWell||(opt.wellNames?.length===1?opt.wellNames[0]:'');
   const names=opt.wellNames?.filter(n=>n.toLowerCase()===well?.toLowerCase())||[];
   const top=+a[2]*12 + +a[3],bottom=+a[4]*12 + +a[5];
   if(names.length!==1||+a[3]>11||+a[5]>11||top>480||top<=bottom||+q[1]<1||+q[1]>250)continue;
   const gauge=n=>Math.floor(n/12)+'-'+String(n%12).padStart(2,'0');
   const chat=m.chat.slice(0,-m.body.length)+(opt.defaultWell===names[0]?'':names[0]+'\n')+'T '+gauge(top)+'\nB '+gauge(bottom)+'\n'+q[1]+' bbl';
   const issue=+q[1]<10?'Verify barrel count':q[2]&&q[2].toLowerCase()!==m.author?.trim().toLowerCase()?'Verify text after barrel count':
     top-bottom<12&&+q[1]>=100?'Verify small drop against reported barrels':null;
   result.set(m.key,{chat,issue,partner:b.key,well:names[0],top,bottom,qty:+q[1]});
  }
 }
 return result;
}
