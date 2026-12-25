const assert=require('node:assert/strict');
const {responseFor}=require('../functions/lib/security/staffPhotoReviewReplies');
const p={invoiceId:'i',photoId:'p'},inv={driverId:'d',companyId:'a'};
const row={...p,companyId:'a',status:'rejected',reviewedAtMs:1,driverResponse:{text:'driver note',owner:'d',atMs:2,reviewedAtMs:1}};
for(const status of ['rejected','addressed'])assert.equal(responseFor('a',p,{...row,status},inv).text,'driver note');
for(const wrong of [{companyId:'b'},{reviewedAtMs:3},{photoId:'other'},{status:'approved'}])assert.equal(responseFor('a',p,{...row,...wrong},inv),null);
assert.equal(responseFor('a',p,row,{...inv,driverId:'other'}),null);
console.log('PASS response scope, resolution and re-rejection');
