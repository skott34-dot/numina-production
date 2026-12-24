import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {database} from '../scripts/sqlite.mjs';import {appHttp} from '../src/app-http.js';import {APP_OFFERS,appPaymentSummary,appTransition} from '../src/app-core.js';
const migration=['0001_useful_black_crow.sql','0002_chief_rachel_grey.sql'].flatMap(name=>readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8').split('--> statement-breakpoint').map(x=>x.trim()).filter(Boolean));
const owner={'oai-authenticated-user-id':'user-owner','oai-authenticated-user-email':'owner@example.test'},customer={'oai-authenticated-user-id':'user-customer','oai-authenticated-user-email':'customer@example.test'},other={'oai-authenticated-user-id':'user-other','oai-authenticated-user-email':'other@example.test'};
async function fixture(path){const db=database(path);for(const sql of migration)await db.prepare(sql).run();return {DB:db,NUMINA_CONTROL_OWNER:'email:owner@example.test'};}
function request(path,body,identity=customer,extra={}){return new Request('https://numina.test/api/app/v1/'+path,{method:body===undefined?'GET':'POST',headers:{...identity,...(body===undefined?{}:{Origin:'https://numina.test','Content-Type':'application/json'}),...extra},body:body===undefined?undefined:JSON.stringify(body)});}
const intake=()=>({idempotencyKey:crypto.randomUUID(),service:'diagnostic_enterprise',title:'Operations review',brief:'Review the authorized customer support triage workflow.',successCriteria:'A ranked set of supported automation opportunities.',country:'US',consent:true});
async function call(env,path,body,identity=customer,extra){const r=await appHttp(request(path,body,identity,extra),env);return {status:r.status,body:await r.json()};}
async function create(env,body=intake()){const r=await call(env,'orders',body);assert.equal(r.status,201,JSON.stringify(r.body));return r.body.order;}
test('offers have no payment link or checkout URL and health reports payment disabled',async()=>{
 for(const offer of Object.values(APP_OFFERS)){assert.equal(offer.paymentLink,null);assert.equal(offer.url,null);}
 const env=await fixture();try{
  const health=await call(env,'health',undefined,{});
  assert.equal(health.status,200);assert.equal(health.body.paymentConfirmation,'disabled');
  const catalog=await call(env,'catalog',undefined,{});
  assert.equal(catalog.status,200);
  for(const offer of Object.values(catalog.body.offers)){assert.equal(offer.paymentLink,null);assert.equal(offer.url,null);}
  assert.match(catalog.body.scopeTerms,/no payment provider is connected/);
 }finally{env.DB.close();}
});
test('NUSD scope requests persist without checkout, payment substitution or fulfillment',async()=>{
 const env=await fixture();try{for(const service of ['authorization_check','result_access','workflow_delivery']){
  const order=await create(env,{...intake(),service});
  assert.equal(order.payment.currency,'nusd');assert.equal(order.payment.status,'not_available');assert.equal(order.payment.gross,null);
  assert.equal((await call(env,'orders/'+order.id,undefined,other)).status,404);
  assert.equal((await call(env,'orders/'+order.id+'/checkout',{})).body.error,'NUSD_NOT_ACTIVATED');
  const command={action:'scope',note:'Recorded requirements and acceptance criteria; activation remains pending.',revision:0,idempotencyKey:crypto.randomUUID()};
  assert.equal((await call(env,'orders/'+order.id+'/actions',command,owner)).status,200);
  assert.equal((await call(env,'orders/'+order.id+'/actions',{...command,action:'start',revision:1,idempotencyKey:crypto.randomUUID()},owner)).body.error,'NUSD_NOT_ACTIVATED');
  assert.equal((await call(env,'orders/'+order.id)).body.order.status,'scoped');
  assert.equal((await call(env,'orders/'+order.id+'/events')).body.events.length,2);
  assert.equal((await call(env,'orders/'+order.id+'/actions',{...command,action:'cancel',revision:1,idempotencyKey:crypto.randomUUID()},customer)).status,200);
 }
 assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM numina_app_payments').first()).n,0);
 }finally{env.DB.close();}
});
test('a fabricated paid summary cannot activate an NUSD service',()=>{
 assert.throws(()=>appTransition({service:'result_access',status:'scoped',revision:1},{action:'start',revision:1,idempotencyKey:crypto.randomUUID(),note:'Operator requests execution.'},true,{status:'paid',duplicatePayment:false}),/NUSD_NOT_ACTIVATED/);
});
test('customer isolation, operator scope, same-origin writes and immutable payment fields',async()=>{const env=await fixture();try{assert.equal((await call(env,'orders',undefined,{})).status,401);assert.equal((await call(env,'orders',intake(),customer,{Origin:'https://evil.test'})).status,403);assert.equal((await call(env,'orders',{...intake(),payment_status:'paid'})).status,400);const order=await create(env);assert.equal(order.payment.status,'unconfirmed');assert.equal(order.payment.confirmedBy,'No payment provider connected');assert.equal((await call(env,'orders/'+order.id,undefined,other)).status,404);assert.deepEqual((await call(env,'orders',undefined,other)).body.orders,[]);assert.equal((await call(env,'orders?scope=team',undefined,other)).body.orders.length,0);assert.equal((await call(env,'orders?scope=team',undefined,owner)).body.orders.length,1);assert.equal((await call(env,'orders/'+order.id+'/actions',{action:'scope',note:'Authorized scope',revision:0,idempotencyKey:crypto.randomUUID()},customer)).status,403);}finally{env.DB.close();}});
test('request retry is idempotent and altered retries conflict',async()=>{const env=await fixture();try{const body=intake(),first=await create(env,body);const retry=await call(env,'orders',body);assert.equal(retry.body.order.id,first.id);assert.equal(retry.body.replayed,true);assert.equal((await call(env,'orders',{...body,title:'Changed title'})).status,409);assert.equal((await call(env,'orders/'+first.id+'/events')).body.events.length,1);}finally{env.DB.close();}});
test('checkout is unavailable, webhook route is gone, and work cannot start without confirmed payment',async()=>{
 const env=await fixture();try{
  const order=await create(env);
  const checkout=await call(env,'orders/'+order.id+'/checkout',{});
  assert.equal(checkout.status,503);assert.equal(checkout.body.error,'PAYMENT_PROVIDER_UNAVAILABLE');assert.equal(checkout.body.url,undefined);
  assert.equal((await call(env,'orders/'+order.id+'/checkout',{},owner)).status,403);
  assert.equal((await call(env,'orders/'+order.id+'/checkout',{},other)).status,404);
  const webhook=await appHttp(new Request('https://numina.test/api/app/v1/stripe-webhook',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://numina.test',...customer},body:JSON.stringify({type:'checkout.session.completed'})}),env);
  assert.equal(webhook.status,404);
  const action={action:'scope',note:'Scope, scheduling, access and country eligibility confirmed.',revision:0,idempotencyKey:crypto.randomUUID()};
  assert.equal((await call(env,'orders/'+order.id+'/actions',action,owner)).status,200);
  const start=await call(env,'orders/'+order.id+'/actions',{...action,action:'start',revision:1,idempotencyKey:crypto.randomUUID()},owner);
  assert.equal(start.status,409);assert.equal(start.body.error,'CONFIRMED_PAYMENT_REQUIRED');
  const view=(await call(env,'orders/'+order.id)).body.order;
  assert.equal(view.payment.status,'unconfirmed');assert.equal(view.status,'scoped');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM numina_app_payments').first()).n,0);
 }finally{env.DB.close();}
});
test('request persists across database reopen',async()=>{const dir=mkdtempSync(join(tmpdir(),'numina-app-')),path=join(dir,'records.sqlite');let env=await fixture(path);try{const order=await create(env);env.DB.close();env.DB=database(path);assert.equal((await call(env,'orders/'+order.id)).body.order.title,order.title);}finally{env.DB.close();rmSync(dir,{recursive:true});}});
test('historical payment facts stay separate from collected amounts and require review',()=>{
 const payments=[{status:'paid',amount:500000,payment_intent:'pi_1'}],facts=[{kind:'dispute',payment_intent:'pi_1',object_id:'dp_1',status:'needs_response',event_created:10,event_id:'evt_1'}];
 assert.equal(appPaymentSummary(payments,facts).status,'disputed');
 assert.equal(appPaymentSummary(payments,facts).confirmedBy,'No payment provider connected');
 facts.push({...facts[0],status:'won',event_created:11,event_id:'evt_2'});assert.equal(appPaymentSummary(payments,facts).status,'paid');
});
test('concurrent intake cannot exceed the open-request limit and rate windows expire',async()=>{const env=await fixture();try{for(let i=0;i<49;i++){await env.DB.prepare('DELETE FROM numina_app_rate').run();await create(env);}await env.DB.prepare('DELETE FROM numina_app_rate').run();const results=await Promise.all([call(env,'orders',intake()),call(env,'orders',intake())]);assert.deepEqual(results.map(r=>r.status).sort(),[201,429]);assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM numina_service_orders').first()).n,50);await env.DB.prepare('INSERT INTO numina_app_rate (bucket,window,count) VALUES (?,?,?)').bind('expired',1,1).run();await call(env,'orders');assert.equal(await env.DB.prepare('SELECT bucket FROM numina_app_rate WHERE bucket=?').bind('expired').first(),null);}finally{env.DB.close();}});
test('same-second conflicting disputes cannot permit work based on event-ID ordering',()=>{
 const payments=[{status:'paid',amount:500000,payment_intent:'pi_1'}];
 for(const ids of [['evt_a','evt_z'],['evt_z','evt_a']]){
  const facts=['needs_response','won'].map((status,i)=>({kind:'dispute',payment_intent:'pi_1',object_id:'dp_1',status,event_created:10,event_id:ids[i]}));
  for(const ordered of [facts,[...facts].reverse()]){
   const summary=appPaymentSummary(payments,ordered);assert.equal(summary.status,'disputed');
   assert.throws(()=>appTransition({status:'scoped',revision:1},{action:'start',revision:1,idempotencyKey:crypto.randomUUID(),note:'Review the payment before work.'},true,summary),/CONFIRMED_PAYMENT_REQUIRED/);
  }
  facts.push({...facts[0],status:'won',event_created:11,event_id:'evt_new'});assert.equal(appPaymentSummary(payments,facts).status,'paid');
 }
});
