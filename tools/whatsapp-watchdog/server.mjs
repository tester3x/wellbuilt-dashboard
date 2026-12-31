import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {unzipSync,strFromU8} from 'fflate';
import QRCode from 'qrcode';
import {Queue,header,hash,newestReceiverMessages} from './core.mjs';
import {Transport} from './transport.mjs';
import {CodexBridge} from './codex-bridge.mjs';
import {OverlordCommands} from './commands.mjs';
import {ReviewAlerts} from './alerts.mjs';
import {isIgnoredSender,loadSenderIgnoreRules} from './sender-ignore.mjs';
import {RemoteReviews} from './remote-review.mjs';
import {PhotoInbox} from './photo-inbox.mjs';
import {WorkerCoordinator,loadWorkerConfig} from './worker-coordinator.mjs';
import {AdaptiveMonitoring} from './adaptive-monitoring.mjs';
import {dismissReview} from './dismiss-review.mjs';
import {createProfileAuth,closeRestoredReceiverTabs} from './profile-auth.mjs';
import {ReceiverRecovery,restartClosedReceiver} from './recovery.mjs';
import {collectReceiver} from './receiver-history.mjs';
import {finishSyncedLogin} from './receiver-ready.mjs';
import {DwyerPhotoIntake,downloadDwyerMedia,isTallgrassChannel} from './dwyer-photo.mjs';
import {ChordPhotoIntake,isChordPhotoChannel} from './chord-photo.mjs';
const require=createRequire(import.meta.url);
const {splitChat,parsePullChat,chatTimestamp}=require('../../functions/lib/imports/pullParser.js');
const root=path.dirname(fileURLToPath(import.meta.url));
const directory=process.env.WBC_WATCHDOG_DATA||path.join(process.env.LOCALAPPDATA||process.cwd(),'WellBuilt','WhatsAppWatchdog');
const queue=new Queue(directory);const transport=new Transport(queue);transport.configure();
queue.data.chordPhotoStartedAt ??= Date.now();
const chordPhotos=new ChordPhotoIntake(queue);
const workerConfig=loadWorkerConfig(directory);
const monitoring=new AdaptiveMonitoring(queue,workerConfig?.monitoring||{});
transport.monitoring=monitoring;
const workerCoordinator=workerConfig?new WorkerCoordinator(queue,workerConfig,transport.request.bind(transport),monitoring):null;
if(workerCoordinator)transport.request=workerCoordinator.route.bind(workerCoordinator);
const dwyerPhotos=new DwyerPhotoIntake(queue);
const senderIgnoreRules=loadSenderIgnoreRules(directory);
const deliveryTimer=setInterval(()=>void transport.tick(paused),10000);deliveryTimer.unref();
const token=randomBytes(32).toString('hex');
const configFile=path.join(directory,'channels.json');
let channels=existsSync(configFile)?JSON.parse(readFileSync(configFile,'utf8')):[];
monitoring.channelIds=channels.map(c=>c.id);
queue.save();
queue.data.receiverControl ??= {connect:channels.length>0, watching:channels.length>0};
const control=queue.data.receiverControl;queue.save();
let client=null,qr='',state='Stopped',paused=!control.watching,error='',chats=[],loadingGroups=false,restartingReceiver=false;
function saveControl(connect,watching){Object.assign(control,{connect,watching});queue.save();}
async function loadGroups(){if(loadingGroups||!client||!['Connected','Syncing WhatsApp'].includes(state))throw Error('WhatsApp is not connected yet. Current state: '+state);loadingGroups=true;try{let available;try{available=await Promise.race([client.getChats(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Chat list timed out')),8000))]);}catch{available=await client.pupPage.evaluate(()=>window.require('WAWebCollections').Chat.getModelsArray().filter(c=>c.id?.server==='g.us').map(c=>({id:{_serialized:c.id._serialized},name:c.name||c.formattedTitle||c.id._serialized,isGroup:true})));}chats=available.filter(c=>c.isGroup||c.id?._serialized?.endsWith('@g.us')).map(c=>({id:c.id._serialized,name:c.name||c.id._serialized}));error=chats.length?'':'WhatsApp is syncing groups; retrying shortly.';}catch(e){error='Group list is not ready; retrying shortly. '+String(e?.message||e);}finally{loadingGroups=false;}}
const groupRetry=setInterval(()=>{if(['Connected','Syncing WhatsApp'].includes(state)&&!chats.length)void loadGroups().catch(e=>{error=e.message;});},10000);groupRetry.unref();
const codexBridge=new CodexBridge(queue,undefined,()=>({state,paused,error,lastReceiverCheck,receiverMode,transportStatus:transport.status,channels:channels.map(c=>({id:c.id,name:c.name})),wellLifecycle:transport.wells||[]}));
const commands=new OverlordCommands(queue,codexBridge);
const codexTimer=setInterval(()=>{if(client&&state==='Connected')void codexBridge.tick((id,body)=>client.sendMessage(id,body)).catch(e=>{error=e.message;});},5000);codexTimer.unref();
let polling=false,lastReceiverCheck='',receiverMode='Starting',receiverGroups=[];
async function pollReceiver(){
 monitoring.channelIds=channels.map(c=>c.id);
 transport.channelOptions=Object.fromEntries(channels.map(c=>[c.id,c.options]));
 if(polling||!client?.pupPage||!['Connecting','Syncing WhatsApp','Connected'].includes(state))return;
 const pollClient=client;polling=true;
 try{
 const activeClient=client;
 const checkpoints={...queue.data.receiverCheckpoints};
 for(const id of channels.map(c=>c.id))if(!checkpoints[id]){
  const times=Object.values(queue.data.messages).filter(m=>m.channel===id&&!m.id.startsWith('export:')).map(m=>Date.parse(m.postedAt)/1000).filter(Number.isFinite);
  if(times.length)checkpoints[id]=Math.max(...times);
 }
 const ids=[...new Set([...(paused?[]:channels.map(c=>c.id)),queue.data.reviewAlerts?.groupId].filter(Boolean))];
 const result=await activeClient.pupPage.evaluate(collectReceiver,{ids,checkpoints,now:Math.floor(Date.now()/1000),pairedPhotoChannels:channels.filter(c=>isTallgrassChannel(c)||isChordPhotoChannel(c)).map(c=>c.id)});
 if(client!==activeClient)return;
 chats=result.groups;receiverGroups=result.diagnostics;lastReceiverCheck=new Date().toISOString();receiverMode='Polling synced messages';state='Connected';error='';
 for(const m of result.messages)await commands.receive(m,(id,body)=>client.sendMessage(id,body),{state,paused,transportStatus:transport.status});
 if(!paused)for(const m of newestReceiverMessages(result.messages,Infinity)){const selected=channels.find(c=>c.id===m.channel);if(!selected||isIgnoredSender(senderIgnoreRules,m.channel,m.senderId))continue;
 if(m.image&&isChordPhotoChannel(selected)){
   const id=m.photoMediaId||m.id;
   void chordPhotos.receive(m,()=>downloadDwyerMedia(activeClient,m.channel,id,async()=>(await activeClient.getMessageById(id))?.downloadMedia()));
   continue;
 }
 if(m.image&&isTallgrassChannel(selected)){
   const download=id=>downloadDwyerMedia(activeClient,m.channel,id,async()=>(await activeClient.getMessageById(id))?.downloadMedia());
   dwyerPhotos.receive(m,async()=>m.photoMediaId
    ? Promise.all([m.photoMediaId,m.id].map(id=>download(id).catch(()=>undefined)))
    : download(m.id))?.catch(e=>{error=e.message;});
   continue;
  }
  queue.ingest({unsafeContext:m.unsafeContext,id:m.id,channel:m.channel,chat:header(m.timestamp*1000,m.author,m.body),options:{...selected.options,wellNames:(transport.wells||[]).filter(w=>w.channels?.includes(selected.id)).map(w=>w.wellName)},deleted:m.deleted,senderId:m.senderId});}
 if(!paused){queue.data.receiverCheckpoints={...queue.data.receiverCheckpoints,...result.covered};queue.save();}
 }catch(e){if(client===pollClient){error='Receiver not ready: '+String(e?.message||e);if(state==='Connected')state='Syncing WhatsApp';}}
 finally{if(client===pollClient)polling=false;}
}
const remoteReviews=new RemoteReviews(queue,transport);
const photoInbox = new PhotoInbox(queue, transport, async post => {
 const activeClient = client;
 if (!activeClient || state !== 'Connected') throw Error('WhatsApp is not connected');
 // Photo-enabled HP installs have the synced-message downloader. Keep this
 // integration compatible with text-only workers until their photo lane lands.
 let downloader;
 try { downloader = await import('./dwyer-photo.mjs'); }
 catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
 const mediaId=post.photoMediaId||post.id;
 const legacy = async () => (await activeClient.getMessageById(mediaId))?.downloadMedia();
 return downloader ? downloader.downloadDwyerMedia(activeClient, post.channel, mediaId, legacy) : legacy();
});
const photoInboxTimer=setInterval(()=>{if(!paused&&queue.data.remotePhotoInboxEnabled===true)void photoInbox.tick(channels);},30000);photoInboxTimer.unref();
const remoteReviewTimer=setInterval(()=>{if(!paused&&queue.data.remoteReviewsEnabled===true)void remoteReviews.tick(channels);},30000);remoteReviewTimer.unref();
const alerts=new ReviewAlerts(queue);
const alertTimer=setInterval(()=>{if(client&&state==='Connected'&&!paused)void alerts.tick((id,body)=>client.sendMessage(id,body),Object.fromEntries(channels.map(c=>[c.id,c.name])));},10000);alertTimer.unref();
const receiverTimer=setInterval(()=>void pollReceiver(),4000);receiverTimer.unref();
const workerReportTimer=setInterval(()=>{if(workerCoordinator&&transport.secret)void workerCoordinator.tick({
 state,paused,channels,lastReceiverCheck,error:[error,photoInbox.error,remoteReviews.error].filter(Boolean).join('; ')
});},30000);workerReportTimer.unref();
function status(){return {reviewCorrectionsEnabled:true,receiverControl:control,remoteReviewError:remoteReviews.error,remotePhotoInboxError:photoInbox.error,remotePhotoInboxEnabled:queue.data.remotePhotoInboxEnabled===true,reviewAlerts:{enabled:!!queue.data.reviewAlerts?.enabled,groupId:queue.data.reviewAlerts?.groupId||'',lastSentAt:queue.data.reviewAlerts?.lastSentAt||null,error:alerts.error},state,paused,error,qr,channels,chats,receiverMode,lastReceiverCheck,receiverGroups,transportStatus:transport.status,wellLifecycle:transport.wells||[],enabledAt:transport.config?.enabledAt,deliveries:queue.data.deliveries||{},livePosts:queue.liveFeed(channels.map(c=>c.id)),...queue.snapshot()};}
function respond(res,code,value,type='application/json'){res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'"});res.end(type==='application/json'?JSON.stringify(value):value);}
async function capture(m,deleted=false,edited=false){const channelId=m.fromMe?m.to:m.from;if(await commands.receive({id:m.id._serialized||m.id.id,channel:channelId,body:m.body,timestamp:m.timestamp,fromMe:m.fromMe,senderId:m.id?.participant?._serialized||m.author||null,deleted},(id,body)=>client.sendMessage(id,body),{state,paused,transportStatus:transport.status}))return;if(paused)return;const configured=channels.find(c=>c.id===channelId);if(!configured)return;const senderId=m.id?.participant?._serialized||m.author||null;if(isIgnoredSender(senderIgnoreRules,channelId,senderId))return;
 if(!deleted&&m.type==='image'&&(isTallgrassChannel(configured)||isChordPhotoChannel(configured))){
  // History polling resolves linked SD and HD media before enqueueing the post.
  return;
 }
 queue.ingest({unsafeContext:!!(edited||m.isForwarded||m.forwardingScore||m.hasQuotedMsg||m.type!=="chat"),id:m.id._serialized||m.id.id,channel:configured.id,chat:header(m.timestamp*1000,m.author||m.from,m.body||''),options:configured.options,deleted,senderId});}
async function connect(){if(client||restartingReceiver)return;const {Client,LocalAuth}=require('whatsapp-web.js');
 client=new Client({userAgent:false,authStrategy:createProfileAuth(LocalAuth,{dataPath:path.join(directory,'session')},()=>console.log('[receiver-auth] WhatsApp logged out; preserving live browser profile for QR relinking.')),puppeteer:{headless:true,timeout:120000,executablePath:process.env.WBC_CHROME_PATH||'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'}});
 const current=client;let authenticated=false;state='Connecting';error='';
 // Startup stages contain no messages or credentials; distinguish a browser
 // launch stall from authentication or WhatsApp injection when recovering.
 for(const [target,method,label] of [[client.authStrategy,'beforeBrowserInitialized','profile'],[client.authStrategy,'afterBrowserInitialized','browser'],[client,'initWebVersionCache','web-cache'],[client,'inject','injection']]){
  const original=target[method];target[method]=async function(...args){console.log('[receiver-startup] '+label+' start');const result=await original.apply(this,args);if(label==='browser')await closeRestoredReceiverTabs(current);if(label==='injection'&&!authenticated)await current.pupPage.evaluate(finishSyncedLogin);console.log('[receiver-startup] '+label+' ready');return result;};
 }
 client.on('qr',async code=>{const value=await QRCode.toDataURL(code);if(client!==current)return;qr=value;state='Scan QR';});
 client.on('authenticated',()=>{if(client!==current)return;authenticated=true;state='Syncing WhatsApp';setTimeout(()=>{if(client===current&&state==='Syncing WhatsApp')error='Signed in, but the WhatsApp receiver has not finished starting. Live capture is unavailable.';},60000).unref();});
 client.on('ready',()=>{if(client!==current)return;qr='';state='Connected';paused=!control.watching;void loadGroups().catch(e=>{error=e.message;});});
 client.on('auth_failure',()=>{if(client!==current)return;state='Authentication failed';error='Relink WhatsApp using QR.';});
 client.on('disconnected',reason=>{if(client!==current)return;state=reason==='LOGOUT'?'Authentication failed':'Disconnected';error=reason==='LOGOUT'?'WhatsApp revoked this link. Scan QR to relink.':'';qr='';});
 const receive=m=>{if(client!==current)return;void capture(m).catch(e=>{error=e.message;});};
 client.on('message_create',receive);client.on('message_edit',m=>{if(client===current)void capture(m,false,true).catch(e=>{error=e.message;});});
 client.on('message_revoke_everyone',(after,before)=>{if(client===current)void capture(before||after,true).catch(e=>{error=e.message;});});
 client.initialize().catch(e=>{if(client===current){error=String(e?.message||e);state='Connection failed';}});
}
async function restartReceiver(){
 if(restartingReceiver)return;
 restartingReceiver=true;
 const old=client;client=null;polling=false;loadingGroups=false;
 try{
  await restartClosedReceiver(old,{
   connect:async()=>{restartingReceiver=false;if(control.connect)await connect();},
   restartWorker:()=>{console.log('[receiver-recovery] browser close unconfirmed; exiting for supervisor profile cleanup');process.exit(1);}
  });
 }finally{restartingReceiver=false;}
}
const recovery=new ReceiverRecovery({snapshot:()=>({state,lastReceiverCheck,connect:control.connect}),
 online:async()=>{try{const response=await fetch('https://web.whatsapp.com/',{method:'HEAD',signal:AbortSignal.timeout(8000)});return response.ok;}catch{return false;}},
 restart:restartReceiver});
const recoveryTimer=setInterval(()=>void recovery.tick().catch(e=>{error='Reconnect pending: '+String(e?.message||e);}),10000);recoveryTimer.unref();
const server=http.createServer(async(req,res)=>{try{
 if(!['127.0.0.1:8791','localhost:8791'].includes(req.headers.host))return respond(res,403,{error:'Invalid host'});
 const url=new URL(req.url,'http://127.0.0.1:8791');
 if(req.method==='GET'&&url.pathname==='/health')return respond(res,200,{ok:true});
 if(req.method==='GET'&&url.pathname==='/')return respond(res,200,readFileSync(path.join(root,'index.html'),'utf8'),'text/html');
 if(req.method==='GET'&&url.pathname==='/app.js')return respond(res,200,readFileSync(path.join(root,'app.js'),'utf8').replace('__TOKEN__',token),'text/javascript');
 if(req.method==='GET'&&url.pathname==='/style.css')return respond(res,200,readFileSync(path.join(root,'style.css'),'utf8'),'text/css');
 if(req.headers['x-watchdog-token']!==token)return respond(res,403,{error:'Unauthorized'});
 if(req.method==='GET'&&url.pathname==='/status')return respond(res,200,status());
 if(req.method==='GET'&&url.pathname==='/review-alert-history'){const group=queue.data.reviewAlerts?.groupId;if(!client||state!=='Connected'||!group)throw Error('Alert history unavailable');const messages=await client.pupPage.evaluate(id=>{const collections=window.require('WAWebCollections');const chat=collections.Chat.getModelsArray().find(c=>c.id?._serialized===id);const all=[...(chat?.msgs?.getModelsArray?.()||[]),...collections.Msg.getModelsArray().filter(m=>m.id?.remote?._serialized===id)];return Array.from(new Map(all.map(m=>[m.id._serialized,m])).values()).sort((a,b)=>Number(a.t)-Number(b.t)).slice(-100).map(m=>({id:m.id._serialized,at:new Date(Number(m.t)*1000).toISOString(),fromMe:!!m.id.fromMe,body:typeof m.body==='string'?m.body:''}));},group);return respond(res,200,{messages,scope:'currently_synced'});}
 if(req.method==='GET'&&url.pathname==='/export')return respond(res,200,queue.export(url.searchParams.get('channel')),'text/plain; charset=utf-8');
 if(req.method!=='POST')return respond(res,404,{error:'Not found'});
 if(req.headers.origin&&req.headers.origin!=='http://127.0.0.1:8791'&&req.headers.origin!=='http://localhost:8791')return respond(res,403,{error:'Invalid origin'});
 let chunks=[],length=0;for await(const chunk of req){length+=chunk.length;if(length>10000000)return respond(res,413,{error:'File exceeds 10 MB'});chunks.push(chunk);}const bytes=Buffer.concat(chunks);
 if(url.pathname==='/stop-well'){const value=JSON.parse(bytes);if(typeof value.wellName!=='string'||typeof value.reason!=='string')throw Error('Choose a well and enter a reason');const result=await transport.stopWell(value.wellName,value.reason);return respond(res,200,result);}
 if(url.pathname==='/well-lifecycle'){return respond(res,200,await transport.lifecycle());}
 if(url.pathname==='/refresh-receipts'){if(Object.keys(JSON.parse(bytes.toString('utf8')||'{}')).length)throw Error('Invalid receipt refresh request');return respond(res,200,await transport.reconcileReceipts());}
 if(url.pathname==='/retry-pending'){if(Object.keys(JSON.parse(bytes.toString('utf8')||'{}')).length)throw Error('Invalid retry request');if(paused)throw Error('Watchdog is paused; resume watching first');if(transport.busy)throw Error('Delivery is already running; refresh health shortly');await transport.tick(false);if(transport.status.startsWith('Retry pending:'))throw Error(transport.status);return respond(res,200,{ok:true});}
 if(url.pathname==='/remote-photo-inbox'){const value=JSON.parse(bytes);if(typeof value.enabled!=='boolean')throw Error('Invalid photo inbox setting');queue.data.remotePhotoInboxEnabled=value.enabled;queue.save();return respond(res,200,{ok:true});}
 if(url.pathname==='/remote-reviews'){const value=JSON.parse(bytes);if(typeof value.enabled!=='boolean')throw Error('Invalid remote review setting');queue.data.remoteReviewsEnabled=value.enabled;queue.save();return respond(res,200,{ok:true});}
 if(url.pathname==='/overlord-message'){const value=JSON.parse(bytes),group=queue.data.reviewAlerts?.groupId;if(!client||state!=='Connected'||!group||typeof value.text!=='string'||value.text.length<1||value.text.length>3000)throw Error('Alert destination unavailable or invalid message');await client.sendMessage(group,value.text);return respond(res,200,{ok:true});}
 if(url.pathname==='/review-alerts'){const value=JSON.parse(bytes);if(typeof value.enabled!=='boolean'||(value.enabled&&!chats.some(c=>c.id===value.groupId)))throw Error('Choose an available alert group');if(value.enabled&&channels.some(c=>c.id===value.groupId))throw Error('Choose an alert-only group, not a watched route');queue.data.reviewAlerts={...queue.data.reviewAlerts,enabled:value.enabled,groupId:value.groupId||queue.data.reviewAlerts?.groupId||''};queue.save();return respond(res,200,{ok:true});}
 if(url.pathname==='/dismiss-review')return respond(res,200,dismissReview(queue,JSON.parse(bytes)));
 if(url.pathname==='/retry-dwyer-photo'){
  const {rowId,expectedBottomFeet,reviewImageDigest}=JSON.parse(bytes);
  const post=typeof rowId==='string'&&rowId.endsWith(':photo')?queue.data.messages[rowId.slice(0,-6)]:null;
  const activeClient=client;
  if(!activeClient||state!=='Connected'||paused||post?.rows?.[0]?.id!==rowId||
     isIgnoredSender(senderIgnoreRules,post?.channel,post?.senderId)||
     !channels.some(channel=>channel.id===post?.channel&&isTallgrassChannel(channel))){
    throw Error('Choose an existing photo in a watched Tallgrass group');
  }
  await dwyerPhotos.retryHeldPhoto(post,expectedBottomFeet,
    ()=>downloadDwyerMedia(activeClient,post.channel,post.id,async()=>(await activeClient.getMessageById(post.id))?.downloadMedia()),reviewImageDigest);
  return respond(res,200,{status:queue.data.deliveries[rowId]?.status});
 }
 if(url.pathname==='/review'){const value=JSON.parse(bytes);if(typeof value.rowId!=='string'||!['confirm','exclude'].includes(value.decision)||typeof value.reason!=='string'||(value.decision==='exclude'&&value.reason.trim().length<3)||value.reason.length>300)throw Error('Enter a review reason');let at;if(value.decision==='confirm'&&!value.rowId.endsWith(':photo')){if(typeof value.time!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value.time))throw Error('Choose a valid measurement time');const [date,time]=value.time.split('T');const [y,m,d]=date.split('-');at=chatTimestamp(m+'/'+d+'/'+y,time);}await transport.review(value.rowId,value.decision,at,value.reason.trim(),value.corrections||{});return respond(res,200,{ok:true});}
 if(url.pathname==='/refresh-groups'){await loadGroups();return respond(res,200,{ok:true});}
 if(url.pathname==='/connect'){saveControl(true,control.watching);if(client&&['Authentication failed','Connection failed','Disconnected'].includes(state))await restartReceiver();else await connect();return respond(res,200,{ok:true});}
 if(url.pathname==='/stop'){saveControl(false,false);paused=true;state='Stopped';if(client){const old=client;client=null;await old.destroy();}return respond(res,200,{ok:true});}
 if(url.pathname==='/pause'){saveControl(control.connect,false);paused=true;return respond(res,200,{ok:true});}
 if(url.pathname==='/resume'){if(!client||state!=='Connected')throw Error('Connect WhatsApp first');if(!channels.length)throw Error('Choose channels first');saveControl(true,true);paused=false;await pollReceiver();if(paused)throw Error(error||'Receiver not ready');return respond(res,200,{ok:true});}
 if(url.pathname==='/barrel-policy'){
 const value=JSON.parse(bytes);const selected=channels.find(c=>c.id===value.channel);if(!selected)throw Error('Choose a watched group');
 await transport.request('setWatchdogBarrelPolicyV2',value);
 selected.options={...selected.options,maxLoadBbls:value.maxLoadBbls,driverCapacities:value.driverCapacities,wellLoadLimits:value.wellLoadLimits};
 writeFileSync(configFile,JSON.stringify(channels),{mode:0o600});transport.channelOptions=Object.fromEntries(channels.map(c=>[c.id,c.options]));
 return respond(res,200,{ok:true});
 }
 if(url.pathname==='/channels'){const value=JSON.parse(bytes);if(!Array.isArray(value)||value.length>20)throw Error('Invalid channels');channels=value.map(c=>{if(!chats.some(chat=>chat.id===c.id))throw Error('Choose an available group');return {id:c.id,name:chats.find(chat=>chat.id===c.id).name,options:{...channels.find(saved=>saved.id===c.id)?.options,driverDefaultBbls:channels.find(saved=>saved.id===c.id)?.options?.driverDefaultBbls||{},defaultWell:typeof c.defaultWell==='string'?c.defaultWell:'',defaultBbls:c.defaultBbls===undefined?undefined:(Number.isFinite(c.defaultBbls)&&c.defaultBbls>0&&c.defaultBbls<=1000?c.defaultBbls:(()=>{throw Error('Missing barrels fallback must be greater than 0 and at most 1000');})())}};});writeFileSync(configFile,JSON.stringify(channels),{mode:0o600});transport.channelOptions=Object.fromEntries(channels.map(c=>[c.id,c.options]));queue.reparseChannels(Object.fromEntries(channels.map(c=>[c.id,{...c.options,wellNames:(transport.wells||[]).filter(w=>w.channels?.includes(c.id)).map(w=>w.wellName)}])));return respond(res,200,{ok:true});}
 if(url.pathname==='/replay'){let text;if(bytes[0]===80&&bytes[1]===75){let total=0,count=0;const entries=unzipSync(bytes,{filter:f=>{count++;total+=f.originalSize;if(count>1000||total>2000000)throw Error('Export exceeds 2 MB expanded size');return /\.txt$/i.test(f.name);}});const values=Object.values(entries);if(values.length!==1)throw Error('ZIP needs exactly one TXT chat');text=strFromU8(values[0]);}else text=bytes.toString('utf8');if(text.length>2000000)throw Error('Chat exceeds 2 MB');const channel=url.searchParams.get('channel')||'Sample';const options={defaultWell:url.searchParams.get('well')||'',defaultBbls:url.searchParams.get('default165')==='true'?165:undefined};let added=0,duplicates=0;for(const m of splitChat(text)){const chat=`[${m.date}, ${m.time}] ${m.author}: ${m.body}`;const result=queue.ingest({channel,id:'export:'+hash(chat),chat,options});result.duplicate?duplicates++:added++;}return respond(res,200,{added,duplicates});}
 return respond(res,404,{error:'Not found'});
 }catch(e){respond(res,400,{error:e.message});}});
server.listen(8791,'127.0.0.1',()=>console.log('WellBuilt Watchdog: http://127.0.0.1:8791 (capture/review only)'));
async function shutdown(){paused=true;if(client)await client.destroy();server.close(()=>process.exit(0));}process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
