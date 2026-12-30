const assert=require('node:assert/strict')
const {receiptPatch,notice,assignmentSummary}=require('../functions/lib/security/dispatchNotices')
const job={wellName:'Example well',hauledTo:'Previous destination',notes:'Old instruction'}
assert.doesNotMatch(assignmentSummary(job,false),/Previous destination|Old instruction/)
assert.match(assignmentSummary({...job,hauledTo:'New destination'},true),/New destination/)
for (const [kind,priority,minutes] of [['service','normal',15],['chat','normal',null],['redirect','urgent',5],['pw','normal',null],['chat','ack',15]]){
 const row=notice('one','driver',kind,'test',priority,2)
 assert.equal(row.followUpMinutes,minutes)
 const op={revision:2,opened:true,done:true,ack:true}
 const apply=(o)=>receiptPatch(row,o,'one','driver')
 for(const bad of [['other','driver'],['one','other']])assert.equal(receiptPatch(row,op,...bad),null)
 assert.equal(apply({...op,revision:1}),null)
 assert.equal(apply({revision:2,audio:'finished'}).ackAt,undefined)
 assert.equal(apply({...op,opened:false}).pendingFor,undefined)
 if(row.required)assert.equal(apply({...op,ack:false}).pendingFor,undefined)
 Object.assign(row,apply(op))
 assert.equal(row.pendingFor,null)
 assert.equal(!!row.ackAt,row.required)
 assert.deepEqual(apply(op),{})
 assert.equal(row.status,undefined)
}
console.log('PASS tenant, recipient, revision, audio, 5/15, explicit confirmation, idempotence')
