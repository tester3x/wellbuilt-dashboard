import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const fixture = `
window.stats={scope:0,threads:0,stops:0,messages:0,reads:0,sounds:0};
let publish;
window.deliver=(count,stamp,sender='driver:fixture')=>publish([{id:'dispatch_fixture',title:'Fixture Dispatch',type:'direct',audience:'dispatch_team',status:'active',participants:['driver:fixture','user:staff'],participantNames:{},lastRead:{},unreadCount:count,lastMessage:{senderId:sender,senderName:'Fixture',text:'Test',timestamp:stamp,type:'text'},...(count?{lastUnreadMessage:{senderId:'driver:fixture',senderName:'Fixture',text:'Test',timestamp:stamp,type:'text'}}:{})}]);
export function watchStaffChatCompany(cb){window.stats.scope++;let t=setTimeout(()=>cb('fixture-company'),0);return()=>clearTimeout(t);}
export function watchStaffChat(data,cb){if(data.action==='threads'){window.stats.threads++;publish=cb;return()=>{window.stats.stops++;publish=undefined;};}window.stats.messages++;return()=>{};}
export async function staffChatCall(data){if(data.action==='read')window.stats.reads++;return {ok:true};}
export async function sendStaffChat(){}
`;
const bundle=await build({stdin:{contents:`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {ChatSidebar} from './src/components/chat/ChatSidebar';import {ChatIcon} from './src/components/chat/ChatIcon';
function App(){const [open,setOpen]=useState(false),[count,setCount]=useState(0),[uid,setUid]=useState('staff');return <><button id="toggle" onClick={()=>setOpen(v=>!v)}>Toggle drawer</button><button id="account" onClick={()=>setUid('other')}>Switch account</button><ChatIcon unreadCount={count} onClick={()=>setOpen(v=>!v)}/><ChatSidebar visible={open} onClose={()=>setOpen(false)} userId={uid} companyId="fixture-company" onUnreadChange={setCount}/></>;}
createRoot(document.getElementById('root')).render(<App/>);
`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(b){
b.onResolve({filter:/^@\/(contexts\/AuthContext|lib\/(auth|staffChatClient|notifications))$/},args=>({path:args.path,namespace:'fixture'}));
b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path.endsWith('AuthContext')?'export const useAuth=()=>({user:{uid:"staff"},userCompany:{}});':args.path.endsWith('/auth')?'export const hasCapability=()=>true;':args.path.endsWith('/notifications')?'export const playNotificationSound=()=>window.stats.sounds++;':fixture,loader:'js'}));
}}]});
const server=http.createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].contents:'<div id="root"></div><script src="/bundle.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try{
browser=await chromium.launch();const page=await browser.newPage();
await page.goto('http://127.0.0.1:'+server.address().port);
await page.waitForFunction(()=>window.stats?.threads===1);
const send=(count,stamp,sender)=>page.evaluate(([c,s,u])=>window.deliver(c,s,u),[count,stamp,sender]);
const badge=n=>page.getByRole('status',{name:n+' unread messages',exact:true});
await send(2,'2026-12-09T18:00:00Z');await badge(2).waitFor();assert.equal(await page.evaluate(()=>window.stats.sounds),0);
await send(3,'2026-12-09T18:01:00Z');await badge(3).waitFor();assert.equal(await page.evaluate(()=>window.stats.sounds),1);
await send(3,'2026-12-09T18:01:00Z');assert.equal(await page.evaluate(()=>window.stats.sounds),1);
await page.getByTitle('Messages').click();await page.getByText('Fixture Dispatch',{exact:false}).first().waitFor();
await page.keyboard.press('Escape');await page.getByText('Fixture Dispatch',{exact:false}).first().waitFor({state:'hidden'});
assert.equal(await page.evaluate(()=>window.stats.threads),1);
await page.evaluate(()=>localStorage.setItem('wb_notification_sound','false'));
await send(4,'2026-12-09T18:02:00Z');await badge(4).waitFor();assert.equal(await page.evaluate(()=>window.stats.sounds),1);
await send(0,'2026-12-09T18:03:00Z','user:staff');await badge(4).waitFor({state:'hidden'});
assert.equal(await page.evaluate(()=>window.stats.reads),0);
await page.getByRole('button',{name:'Switch account'}).click();await page.waitForFunction(()=>window.stats.threads===2);
await send(5,'2026-12-09T18:04:00Z');await badge(5).waitFor();
assert.equal(await page.evaluate(()=>window.stats.sounds),1);
assert.equal(await page.evaluate(()=>window.stats.messages),0);
console.log('PASS Dashboard closed-drawer unread badge, one thread watcher across open/close, fresh-only chime, muted chime, own message, no hidden read and account reset.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
