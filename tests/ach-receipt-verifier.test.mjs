import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyAchReceipt} from '../src/ach-receipt-verifier.js';
// Entirely synthetic fixtures. No live payments or live transaction references.
const evidence={rail:'ACH',amount:'500000000000000',provider:'provider',providerReference:'provider-fixture-123',destinationReference:'payout_method_fixture123'};
test('provider ACH evidence is unavailable with no provider connected and no fetch',async()=>{
 let calls=0;
 const result=await verifyAchReceipt(evidence,{},{fetcher:async()=>{calls++;throw Error('Must not request');}});
 assert.equal(calls,0);assert.equal(result.status,'UNAVAILABLE');assert.equal(result.verified,false);
 assert.equal(result.reason,'PROVIDER_NOT_CONNECTED');assert.equal(result.source.provider,'provider');
 assert.equal(result.source.providerReference,evidence.providerReference);assert.equal(result.settled,undefined);
});
test('legacy stored-evidence label is never contacted or verified',async()=>{
 const result=await verifyAchReceipt({...evidence,provider:'stripe'},{},{fetcher:async()=>{throw Error('Must not request');}});
 assert.equal(result.status,'UNAVAILABLE');assert.equal(result.verified,false);assert.equal(result.source.provider,'provider');
});
test('invalid evidence and bank documents stay unverified without a request',async()=>{
 const options={fetcher:async()=>{throw Error('Must not request');}};
 for(const data of [{...evidence,providerReference:'https://attacker.invalid'},{...evidence,amount:500000000000000},{...evidence,provider:'other'},{...evidence,rail:'WIRE'}])
  assert.equal((await verifyAchReceipt(data,{},options)).reason,'EVIDENCE_INVALID');
 const doc=await verifyAchReceipt({rail:'ACH',provider:'bank_document',documentId:'a'.repeat(64)},{},options);
 assert.equal(doc.status,'NOT_VERIFIED');assert.equal(doc.verified,false);assert.equal(doc.reason,'BANK_ISSUER_VERIFIER_NOT_CONFIGURED');
});
