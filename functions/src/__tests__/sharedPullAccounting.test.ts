import {sharedPullGroups,sharedPullPolicy,refreshSharedPullProjection} from '../sharedPullAccounting';
const well='ICEMAN FED CTB',epoch=Date.parse('2026-12-01T00:00:00Z');
const config={bblPerFoot:67.2149,tankHeight:30,sharedPullAccounting:{enabled:true,version:1,enabledAt:new Date(epoch).toISOString(),rateMinutesPerFoot:33.01}};
const row=(id:string,minute:number,top=15,bbl=140,bottom=13+7/12)=>({packetId:id,wellName:well,dateTimeUTC:new Date(epoch+minute*60000).toISOString(),requestType:'pull',source:'whatsapp_watchdog',tankLevelFeet:top,bblsTaken:bbl,tankAfterInches:(top-bbl/config.bblPerFoot)*12,watchdogProvenance:{principalId:'laptop-watchdog-v2',barrelSource:'written',reportedBottomFeet:bottom}});

test('prospective exact two-well opt-in; unrelated wells and pre-cutoff pulls untouched',()=>{
 expect(sharedPullPolicy('Gabriel 1',config)).toBeNull();expect(sharedPullPolicy(well,{})).toBeNull();
 expect(sharedPullGroups({old:row('old',-1)},well,config)).toEqual([]);
});
test('actual one-minute pair preserves 2 x 140, production once, shared bottom not copied twice',()=>{
 const history={a:row('a',60),b:row('b',61,15+2/12)};const before=JSON.stringify(history);
 const [g]=sharedPullGroups(history,well,config);expect(g.packetIds).toEqual(['a','b']);expect(g.totalBarrels).toBe(280);
 expect(g.productionMinutesRange).toEqual([13,16]);expect(g.possibleOverlap).toBe(true);
 expect(g.estimatedBottomFeet).toBeCloseTo(15-280/67.2149+14.5/33.01);
 expect(g.trainsFlowRate).toBe(false);expect(g.reportedBottomsVerified).toBe(false);expect(JSON.stringify(history)).toBe(before);
});
test('retry, reversed delivery and exact simultaneous timestamps preserve unique loads',()=>{
 const a=row('a',60),b=row('b',60,15+2/12);
 const normal=sharedPullGroups({a,b},well,config);expect(sharedPullGroups({b,a,retry:a},well,config)).toEqual(normal);
 expect(normal[0].totalBarrels).toBe(280);expect(normal[0].bottomFeetRange[1]-normal[0].bottomFeetRange[0]).toBeGreaterThan(2/12);
});
test('conflicting duplicate identity fails closed; uncertain quantities break the group',()=>{
 expect(sharedPullGroups({a:row('a',60),copy:row('a',60,16)},well,config)).toEqual([]);
 const groups=sharedPullGroups({a:row('a',60),unknown:{...row('u',61),bblsTaken:null},b:row('b',62)},well,config);
 expect(groups.map(g=>g.packetIds)).toEqual([['a'],['b']]);
});
test('quiet gap starts another event; estimated timing never becomes a flow sample',()=>{
 const groups=sharedPullGroups({a:row('a',60),b:row('b',61),c:row('c',151)},well,config);
 expect(groups.map(g=>g.totalBarrels)).toEqual([280,140]);expect(groups.every(g=>!g.trainsFlowRate)).toBe(true);
});
test('actual Maverick 32-minute pair is a conservative overlap candidate, not confirmed timing',()=>{
 const w='MAVERICK FED CTB',cfg={...config,bblPerFoot:100.8224};
 const [g]=sharedPullGroups({a:{...row('a',60,13+5/12,185,12),wellName:w},b:{...row('b',92,12+8/12,160,10+5/12),wellName:w}},w,cfg);
 expect(g.totalBarrels).toBe(345);expect(g.productionMinutesRange[0]).toBeCloseTo(32+12*185/140);
});
function mock(history:any){const values=new Map<string,any>(),writes:string[]=[];let cold=true;
 values.set('packets/processed',history);const last=history.b;
 values.set('packets/outgoing',{response:{}});values.set('packets/outgoing/response',{lastPullPacketId:last.packetId,lastPullDateTimeUTC:last.dateTimeUTC,lastPullBbls:'140',lastPullDriverId:'keep'});
 values.set('wells/'+well+'/status',{lastPull:{packetId:last.packetId,bblsTaken:140},current:{},calculated:{}});
 const refs=new Set<string>();const ref=(p:string):any=>({on:()=>refs.add(p),off:()=>refs.delete(p),once:async()=>({val:()=>values.get(p)}),orderByChild:()=>({equalTo:()=>ref(p)}),transaction:async(fn:any)=>{
  if(cold){cold=false;fn(null);}const value=fn(values.get(p));if(value===undefined)return {committed:false};values.set(p,value);writes.push(p);return {committed:true};
 }});return {db:{ref},values,writes,refs};
}
test('projection refresh writes only separate ledger/current estimate; repeats do not double-subtract',async()=>{
 const history={a:row('a',60),b:row('b',61)},before=JSON.stringify(history),m=mock(history);
 await refreshSharedPullProjection(m.db,well,config);const first=JSON.stringify(m.values.get('packets/outgoing/response'));
 await refreshSharedPullProjection(m.db,well,config);expect(JSON.stringify(m.values.get('packets/outgoing/response'))).toBe(first);
 expect(m.values.get('packets/outgoing/response').lastPullBbls).toBe('140');expect(m.values.get('packets/outgoing/response').lastPullDriverId).toBe('keep');
 expect(m.values.get('wells/'+well+'/status').lastPull.bblsTaken).toBe(140);expect(JSON.stringify(history)).toBe(before);
 expect(m.writes.every(p=>p.startsWith('shared_pull_accounting/')||p.startsWith('packets/outgoing/')||p.startsWith('wells/'))).toBe(true);
 expect(m.refs.size).toBe(0);
});
test('a newer projection is never replaced by a stale group refresh',async()=>{
 const m=mock({a:row('a',60),b:row('b',61)});m.values.set('packets/outgoing/response',{lastPullPacketId:'newer',lastPullDateTimeUTC:row('n',200).dateTimeUTC});
 await refreshSharedPullProjection(m.db,well,config);expect(m.values.get('packets/outgoing/response').lastPullPacketId).toBe('newer');
});
test('a late older load cannot be lost when a stale refresh races with expanded membership',async()=>{
 const m=mock({a:row('a',60),b:row('b',61)}),[g]=sharedPullGroups({a:row('a',60),b:row('b',61)},well,config);
 const expanded={...g,packetIds:['a','late-older','b'],totalBarrels:420};
 m.values.set('shared_pull_accounting/'+well+'/current',expanded);
 await refreshSharedPullProjection(m.db,well,config);
 expect(m.values.get('shared_pull_accounting/'+well+'/current').totalBarrels).toBe(420);
 expect(m.writes).toEqual([]);
});
