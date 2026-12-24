import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../scripts/sqlite.mjs';
import {bootstrapControl,readControl} from '../src/control-store.js';
import {controlHash} from '../src/control.js';
import {readProviderRoutes,TREASURY_PROVIDER_ROUTES,NUSD_PROVIDER_ROUTING} from '../src/provider-treasury.js';
import worker from '../src/worker.js';
// Isolated SQLite only. No payment provider is connected or contacted.
const owner='email:owner@example.test',ownerKey='local-provider-routes-owner-key';
const identity=email=>({'oai-authenticated-user-id':'fixture-user','oai-authenticated-user-email':email});
async function fixture(){const DB=database();await bootstrapControl(DB,owner,Math.floor(Date.now()/1000));return {DB,NUMINA_CONTROL_OWNER:owner,NUMINA_CONTROL_API_KEY_SHA256:await controlHash(ownerKey),NUMINA_TELEMETRY_LOGS:'false'};}
const request=({method='GET',headers={Authorization:'Bearer '+ownerKey},query=''}={})=>new Request('https://numina.test'+TREASURY_PROVIDER_ROUTES+query,{method,headers});
test('readProviderRoutes rejects disabled without fetch',async t=>{
 let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider request');});
 await assert.rejects(readProviderRoutes({}),error=>error.code==='PROVIDER_TREASURY_NOT_CONNECTED'&&error.status===503);
 assert.equal(calls,0);
});
test('HTTP authentication, owner, origin, query and method rejection occurs before disabled provider access',async t=>{
 const env=await fixture();let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider request');});
 try{
  const before=await readControl(env.DB);
  const invalid=[[{headers:{}},401],[{headers:{Authorization:'Bearer <redacted>'}},401],[{headers:identity('delegate@example.test')},403],[{headers:{Authorization:'Bearer '+ownerKey,Origin:'https://other.test'}},403],[{headers:{...identity('owner@example.test'),Origin:'https://other.test'}},403],[{query:'?accepted=true'},400],[{query:'?url=https://evil.test'},400],...['POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].map(method=>[{method},405])];
  for(const [options,status] of invalid){const result=await worker.fetch(request(options),env);assert.equal(result.status,status,JSON.stringify(options));assert.equal(result.headers.get('Cache-Control'),'private, no-store');}
  assert.equal(calls,0);
  const after=await readControl(env.DB);assert.equal(after.state_hash,before.state_hash);assert.equal(after.head_hash,before.head_hash);assert.equal(after.revision,before.revision);assert.equal(after.eventCount,before.eventCount);
 }finally{env.DB.close();}
});
test('owner HTTP read returns disabled provider error and never mutates the journal',async t=>{
 const env=await fixture();let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider request');});
 try{
  const before=await readControl(env.DB);
  for(const headers of [{Authorization:'Bearer '+ownerKey},identity('owner@example.test'),{...identity('owner@example.test'),Origin:'https://numina.test'}]){
   const result=await worker.fetch(request({headers}),env);
   assert.equal(result.status,503);assert.equal(result.headers.get('Cache-Control'),'private, no-store');
   assert.equal((await result.json()).error,'PROVIDER_TREASURY_NOT_CONNECTED');
  }
  assert.equal(calls,0);
  const after=await readControl(env.DB);assert.equal(after.state_hash,before.state_hash);assert.equal(after.head_hash,before.head_hash);assert.equal(after.revision,before.revision);assert.equal(after.eventCount,before.eventCount);
 }finally{env.DB.close();}
});
test('public routing descriptor is disabled and owner MCP returns the disabled error',async t=>{
 const env=await fixture();let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider request');});
 try{
  const publicResponse=await worker.fetch(new Request('https://numina.test/api/nusd/v1/provider-routing'),env);
  assert.equal(publicResponse.status,200);const descriptor=await publicResponse.json();
  assert.equal(descriptor.route,TREASURY_PROVIDER_ROUTES);assert.equal(descriptor.mode,'disabled');assert.equal(descriptor.provider,'NUMINA');
  assert.equal(descriptor.nusdAcceptanceVerified,false);assert.equal(descriptor.transferExecution,false);
  assert.doesNotMatch(JSON.stringify(descriptor),/acct_|fa_|rk_live|sk_live/i);
  assert.equal(NUSD_PROVIDER_ROUTING.mode,'disabled');
  const rpc=async args=>worker.fetch(new Request('https://numina.test/api/control/v2/mcp',{method:'POST',headers:{Authorization:'Bearer '+ownerKey,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'numina_provider_routes',arguments:args}})}),env);
  let result=await (await rpc({})).json();
  assert.equal(result.result.isError,true);
  assert.equal(JSON.parse(result.result.content[0].text).error,'PROVIDER_TREASURY_NOT_CONNECTED');
  result=await (await rpc({verified:true})).json();assert.equal(result.result.isError,true);
  assert.equal(calls,0);
 }finally{env.DB.close();}
});
