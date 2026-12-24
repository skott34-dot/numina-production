import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {PROVIDER_TREASURY_ROUTE,TREASURY_PROVIDER_ROUTES,NUSD_PROVIDER_ROUTING,providerTreasuryJson,readProviderTreasury,readProviderRoutes} from '../src/provider-treasury.js';
test('provider treasury is a disabled provider-neutral boundary',()=>{
 assert.equal(PROVIDER_TREASURY_ROUTE,'/api/control/v1/provider-treasury');
 assert.equal(TREASURY_PROVIDER_ROUTES,'/api/control/v2/treasury/provider-routes');
 assert.equal(NUSD_PROVIDER_ROUTING.mode,'disabled');
 assert.equal(NUSD_PROVIDER_ROUTING.provider,'NUMINA');
 assert.equal(NUSD_PROVIDER_ROUTING.connection,'disabled');
 assert.equal(NUSD_PROVIDER_ROUTING.route,TREASURY_PROVIDER_ROUTES);
 assert.equal(NUSD_PROVIDER_ROUTING.providerTreasuryRoute,PROVIDER_TREASURY_ROUTE);
 assert.equal(NUSD_PROVIDER_ROUTING.locationRail,'Provider USDC disabled');
 assert.equal(NUSD_PROVIDER_ROUTING.nusdAcceptanceVerified,false);
 assert.equal(NUSD_PROVIDER_ROUTING.settlementPerformed,false);
 assert.equal(NUSD_PROVIDER_ROUTING.submissionPerformed,false);
 assert.equal(NUSD_PROVIDER_ROUTING.transferExecution,false);
 assert.equal(NUSD_PROVIDER_ROUTING.receipt,null);
 const text=JSON.stringify(NUSD_PROVIDER_ROUTING);
 assert.doesNotMatch(text,/acct_|fa_|plink_|rk_live|sk_live|whsec_|api\.stripe|dashboard\.stripe|checkout\.stripe|book\.stripe/i);
});
test('provider reads reject as not connected without any fetch',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider request');});
 for(const read of [readProviderTreasury,readProviderRoutes])
  await assert.rejects(read({}),error=>error.code==='PROVIDER_TREASURY_NOT_CONNECTED'&&error.status===503);
 assert.equal(calls,0);
});
test('generic lossless JSON preserves unsafe integers and rejects invalid bodies',async()=>{
 const value=await providerTreasuryJson(new Response('{"amount":50000000000000000,"small":7,"label":"50000000000000000"}'));
 assert.equal(value.amount,50000000000000000n);assert.equal(value.small,7);assert.equal(value.label,'50000000000000000');
 for(const body of ['{','x'.repeat(65537),'{"amount":1.5}'])
  await assert.rejects(providerTreasuryJson(new Response(body)),error=>error.code==='PROVIDER_TREASURY_INVALID_RESPONSE'&&error.status===502);
 await assert.rejects(providerTreasuryJson(new Response(new Uint8Array([0xff,0xfe]))),error=>error.code==='PROVIDER_TREASURY_INVALID_RESPONSE');
});
test('deleted provider modules stay deleted and source holds no provider credential surface',()=>{
 assert.equal(existsSync(new URL('../src/stripe-treasury.js',import.meta.url)),false);
 assert.equal(existsSync(new URL('../public/stripe-treasury.js',import.meta.url)),false);
 const source=readFileSync(new URL('../src/provider-treasury.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,/fetch\(|Authorization|api\.stripe|dashboard\.stripe|NUMINA_STRIPE/i);
});
