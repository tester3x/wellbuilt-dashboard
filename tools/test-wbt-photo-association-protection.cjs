const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),ts=require('typescript'),{test}=require('node:test');
const e={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('functions/src/security/operational/correctionPhotoHandling.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:e});
test('stored correction prevents stale close/photo patch from reattaching and preserves enriched original',()=>{
 const original={photoId:'old',uri:'https://old',requirementId:'ticket'},previous={photos:[],pickupLocationCorrections:[{at:'at',from:'Wrong',to:'Correct',detachedPhotoRefs:[e.correctionPhotoRef(original)],detachedPhotos:[original]}]};
 const result=e.protectCorrectionPhotoAssociations(previous,{photos:[{photoId:'old',uri:'https://upload',storagePath:'owned/path'},{photoId:'new',uri:'https://new'}],pickupLocationCorrections:[]});
 assert.equal(result.photos.length,1);assert.equal(result.photos[0].photoId,'new');assert.equal(result.pickupLocationCorrections.length,1);assert.equal(result.pickupLocationCorrections[0].detachedPhotos[0].uri,'https://upload');assert.equal(previous.pickupLocationCorrections[0].detachedPhotos[0].uri,'https://old');
});
test('actual owned invoice transaction calls protection before write, after tenant/custody checks',async()=>{
 const source=fs.readFileSync('functions/src/security/operational/invoiceOps.ts','utf8'),ast=ts.createSourceFile('invoice.ts',source,ts.ScriptTarget.Latest,true);let callback;
 function walk(n){if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='upsertDriverInvoice')callback=n.initializer.arguments[1].getText(ast);ts.forEachChild(n,walk);}walk(ast);assert.ok(callback);
 const original={photoId:'old',uri:'https://old'},prev={driverId:'driver',companyId:'company',status:'open',photos:[],pickupLocationCorrections:[{detachedPhotoRefs:[e.correctionPhotoRef(original)],detachedPhotos:[original]}]};let write;
 const ref={id:'invoice'};const db={collection:()=>({doc:()=>ref}),runTransaction:async f=>f({get:async()=>({exists:true,data:()=>prev}),set:(_r,value)=>{write=value;}})};
 const ctx={exports:{},httpsV2:{HttpsError:Error},admin:{firestore:()=>db},MAX_JSON:400000,requireSecureDriver:async()=>({uid:'u',driverId:'driver',companyId:'company'}),stripPrivilege(){},FieldValue:{serverTimestamp:()=> 'stamp'},assertSameCompany(){},protectCorrectionPhotoAssociations:e.protectCorrectionPhotoAssociations,TERMINAL_STATUSES:new Set(['closed']),writeSecurityAudit:async()=>{}};
 vm.runInNewContext(ts.transpileModule('exports.invoke='+callback,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,ctx);
 await ctx.exports.invoke({data:{invoiceId:'invoice',invoice:{photos:[{photoId:'old',uri:'https://later'}]},merge:true}});
 assert.equal(write.photos.length,0);assert.equal(write.pickupLocationCorrections[0].detachedPhotos[0].uri,'https://later');
 write=undefined;prev.driverId='foreign';await assert.rejects(()=>ctx.exports.invoke({data:{invoiceId:'invoice',invoice:{photos:[]}}}));assert.equal(write,undefined);
});
