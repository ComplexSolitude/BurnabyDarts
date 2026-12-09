const {test}=require('node:test');
const a=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const source=fs.readFileSync('functions/index.js','utf8');
function simulate({pendingAllocation, outstanding, amountPence=250, verifiedAmount=2.5}){
  const docs=new Map([
    ['pending_fine_payments/checkout',{playerId:'p1',amountPence,reference:'fixture-paid',amountsBySeason:pendingAllocation}],
    ['players/p1',{stats:{season:{singles:{outstandingFines:outstanding}}}}]
  ]);
  const collection=name=>({doc:(id='audit')=>name+'/'+id});
  const update=(ref,data)=>{const original=docs.get(ref);
    for(const [key,value] of Object.entries(data)){
      const path=key.split('.'), leaf=path.pop();
      const obj=path.reduce((o,k)=>o[k]??={},original);obj[leaf]=value;
    }
  };
  const db={collection,runTransaction:async cb=>cb({
    get:async ref=>({exists:docs.has(ref),data:()=>structuredClone(docs.get(ref))}),
    update,set:(ref,data)=>docs.set(ref,data),delete:ref=>docs.delete(ref)
  })};
  const admin={initializeApp(){},firestore:Object.assign(()=>db,{FieldValue:{serverTimestamp:()=>null}})};
  const context={exports:{},console:{log(){},error(){}},
    require(name){if(name==='firebase-admin')return admin;if(name.endsWith('/params'))return {defineSecret:()=>({value:()=>''})};
      return {onCall:(_opts,f)=>f,onRequest:(_opts,f)=>f};},
    fetch:async()=>({ok:true,json:async()=>({status:'PAID',amount:verifiedAmount,currency:'GBP',checkout_reference:'fixture-paid'})})
  };
  vm.runInNewContext(source,context);
  const webhook=async()=>{let code,body;const res={status(c){code=c;return this},send(b){body=b}};await context.exports.sumupWebhook({body:{id:'checkout'}},res);return [code,body];};
  return {webhook,docs,outstanding:()=>docs.get('players/p1').stats.season.singles.outstandingFines};
}
test('payment clears its own amount and repeated delivery does not touch a new fine',async()=>{
  const t=simulate({pendingAllocation:{season:250},outstanding:300});a.equal((await t.webhook())[0],200);a.equal(t.outstanding(),50);
  await t.webhook();a.equal(t.outstanding(),50);
});
test('a verified payment that does not match the pending amount is not applied',async()=>{
  const t=simulate({pendingAllocation:{season:250},outstanding:300,verifiedAmount:1});
  a.equal((await t.webhook())[0],500);a.equal(t.outstanding(),300);
});
test('legacy payments with a changed balance are flagged rather than guessing',async()=>{
  const t=simulate({outstanding:300});a.equal((await t.webhook())[0],200);a.equal(t.outstanding(),300);
  a.equal(t.docs.get('pending_fine_payments/checkout').needsReconciliation,true);
});
