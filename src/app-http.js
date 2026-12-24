import {NUMINA_LAYERS} from '../public/architecture-layers.js';
import {APP_VERSION,APP_OFFERS,appFail,appDigest,appText,appIntake,appPaymentSummary,appTransition} from './app-core.js';
import {clientSuppliedIdentityAccepted} from './client-identity.js';
function appResponse(value,status=200,headers={}){return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Cookie','X-Numina-App-Version':APP_VERSION,...headers}});}
async function appReadRaw(req,max=16384){
 if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||req.headers.has('content-encoding'))appFail('JSON_REQUIRED',415);
 if(Number(req.headers.get('content-length'))>max)appFail('BODY_TOO_LARGE',413);
 const reader=req.body?.getReader();if(!reader)appFail('EMPTY_BODY');const chunks=[];let size=0;const deadline=Date.now()+5000;
 try{for(;;){let timer;const chunk=await Promise.race([reader.read(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('BODY_TIMEOUT'),{code:'BODY_TIMEOUT',status:408})),Math.max(1,deadline-Date.now()));})]).finally(()=>clearTimeout(timer));if(chunk.done)break;size+=chunk.value.length;if(size>max)appFail('BODY_TOO_LARGE',413);chunks.push(chunk.value);}const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch(e){void reader.cancel().catch(()=>{});throw e;}
}
async function appBody(req){try{return JSON.parse(await appReadRaw(req));}catch(e){if(e.code)throw e;appFail('INVALID_JSON');}}
async function appActor(req,env){
 const id=req.headers.get('oai-authenticated-user-id'),email=req.headers.get('oai-authenticated-user-email');
 if(!clientSuppliedIdentityAccepted(req,env)||!id||!email||id.length>250||email.length>320)appFail('SIGN_IN_REQUIRED',401);
 return {id,email:email.trim().toLowerCase(),operator:env.NUMINA_REVIEW_SESSION!==true&&env.NUMINA_CONTROL_OWNER==='email:'+email.trim().toLowerCase(),reviewer:env.NUMINA_REVIEW_SESSION===true};
}
async function appRate(db,key,max,now){await db.prepare('DELETE FROM numina_app_rate WHERE window<?').bind(Math.floor(now/60)-2).run();const row=await db.prepare('INSERT INTO numina_app_rate (bucket,window,count) VALUES (?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET count=count+1 WHERE count<? RETURNING count').bind(key,Math.floor(now/60),max).first();if(!row)appFail('RATE_LIMITED',429);}
async function appOrder(db,id,actor){const row=await db.prepare('SELECT * FROM numina_service_orders WHERE id=?').bind(id).first();if(!row||(!actor.operator&&row.owner_subject!==actor.id))appFail('NOT_FOUND',404);return row;}
async function appOrderPayment(db,id){const payments=(await db.prepare('SELECT * FROM numina_app_payments WHERE order_id=? ORDER BY session_id').bind(id).all()).results;const facts=(await db.prepare('SELECT f.* FROM numina_app_payment_facts f JOIN numina_app_payments p ON p.payment_intent=f.payment_intent WHERE p.order_id=?').bind(id).all()).results;return appPaymentSummary(payments,facts);}
async function appOrderView(db,row,actor){return {isOwner:row.owner_subject===actor.id,id:row.id,title:row.title,service:row.service,requestOnly:!!APP_OFFERS[row.service]?.requestOnly,brief:row.brief,successCriteria:row.success_criteria,country:row.country,status:row.status,revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at,customerEmail:row.owner_email,payment:APP_OFFERS[row.service]?.requestOnly?{status:'not_available',gross:null,refunded:null,netBeforeFees:null,currency:'nusd',duplicatePayment:false,disputed:false,confirmedBy:null}:await appOrderPayment(db,row.id)};}
export async function appHttp(req,env){
 const url=new URL(req.url),path=url.pathname,now=Math.floor(Date.now()/1000);
 try{
  if(!['GET','POST'].includes(req.method))return appResponse({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, POST'});
  if(path==='/api/app/v1/health'&&req.method==='GET'){const row=await env.DB.prepare('SELECT COUNT(*) AS n FROM numina_service_orders WHERE id=?').bind('__readiness__').first();return appResponse({status:row?'ready':'unavailable',storage:'D1',version:APP_VERSION,paymentConfirmation:'disabled',stablecoinExecution:false});}
  if(path==='/api/app/v1/catalog'&&req.method==='GET')return appResponse({denomination_policy:NUMINA_LAYERS.denomination_policy,procurement_usage:NUMINA_LAYERS.procurement_usage,procurement:NUMINA_LAYERS.procurement,offers:Object.fromEntries(Object.entries(APP_OFFERS).filter(([,offer])=>!offer.retired)),operator:'SK Consulting LLC',initialCheckoutCountry:null,internationalRequests:'review_only',scopeTerms:'Online payment is not available; no payment provider is connected. Scope, scheduling, authorized access and confidentiality must be confirmed before work begins. Production implementation and third-party costs are excluded unless separately agreed.'});
  const actor=await appActor(req,env);
  if(path==='/api/app/v1/session'&&req.method==='GET')return appResponse({email:actor.email,operator:actor.operator,...(actor.reviewer?{reviewer:true,scope:'production-own-records'}:{})});
  await appRate(env.DB,await appDigest(actor.id+':'+req.method),req.method==='POST'?40:120,now);
  if(req.method==='POST'&&req.headers.get('origin')!==url.origin)appFail('ORIGIN_REQUIRED',403);
  if(path==='/api/app/v1/orders'&&req.method==='POST'){
   const body=appIntake(await appBody(req)),payloadHash=await appDigest(JSON.stringify(body));
   const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM numina_service_orders WHERE owner_subject=? AND status NOT IN ('complete','cancelled','declined')").bind(actor.id).first();
   const old=await env.DB.prepare('SELECT * FROM numina_service_orders WHERE owner_subject=? AND mutation_id=?').bind(actor.id,body.idempotencyKey).first();if(old){if(old.payload_hash!==payloadHash)appFail('IDEMPOTENCY_CONFLICT',409);return appResponse({order:await appOrderView(env.DB,old,actor),replayed:true});}
   if(count.n>=50)appFail('OPEN_REQUEST_LIMIT',429);
   const id='n_'+crypto.randomUUID();await env.DB.batch([
    env.DB.prepare("INSERT INTO numina_service_orders (id,owner_subject,owner_email,service,title,brief,success_criteria,country,status,revision,created_at,updated_at,mutation_id,payload_hash,consent_version) SELECT ?,?,?,?,?,?,?,?,'submitted',0,?,?,?,?,? WHERE (SELECT COUNT(*) FROM numina_service_orders WHERE owner_subject=? AND status NOT IN ('complete','cancelled','declined'))<50 ON CONFLICT(owner_subject,mutation_id) DO NOTHING").bind(id,actor.id,actor.email,body.service,body.title,body.brief,body.successCriteria,body.country,now,now,body.idempotencyKey,payloadHash,APP_VERSION,actor.id),
    env.DB.prepare("INSERT INTO numina_service_order_events (id,order_id,actor,action,note,revision,created_at,mutation_id,command_hash) SELECT ?,id,?,'submitted','Request submitted for scope review.',0,?,?,? FROM numina_service_orders WHERE id=? ON CONFLICT(order_id,revision) DO NOTHING").bind(crypto.randomUUID(),actor.id,now,body.idempotencyKey,payloadHash,id)
   ]);const row=await env.DB.prepare('SELECT * FROM numina_service_orders WHERE owner_subject=? AND mutation_id=?').bind(actor.id,body.idempotencyKey).first();if(!row)appFail('OPEN_REQUEST_LIMIT',429);if(row.payload_hash!==payloadHash)appFail('IDEMPOTENCY_CONFLICT',409);return appResponse({order:await appOrderView(env.DB,row,actor)},201);
  }
  if(path==='/api/app/v1/orders'&&req.method==='GET'){
   const after=url.searchParams.get('after')||'';if(after.length>100)appFail('INVALID_CURSOR');
   const all=actor.operator&&url.searchParams.get('scope')==='team';const rows=(await env.DB.prepare(all?'SELECT * FROM numina_service_orders WHERE id>? ORDER BY id LIMIT 26':'SELECT * FROM numina_service_orders WHERE owner_subject=? AND id>? ORDER BY id LIMIT 26').bind(...(all?[after]:[actor.id,after])).all()).results;
   return appResponse({orders:await Promise.all(rows.slice(0,25).map(r=>appOrderView(env.DB,r,actor))),next:rows.length>25?rows[24].id:null,scope:all?'team':'mine'});
  }
  const match=path.match(/^\/api\/app\/v1\/orders\/(n_[a-f0-9-]{36})(?:\/(events|actions|checkout))?$/);if(!match)appFail('NOT_FOUND',404);
  const row=await appOrder(env.DB,match[1],actor),operation=match[2];
  if(!operation&&req.method==='GET')return appResponse({order:await appOrderView(env.DB,row,actor)});
  if(operation==='events'&&req.method==='GET'){const events=(await env.DB.prepare('SELECT id,action,note,revision,created_at FROM numina_service_order_events WHERE order_id=? ORDER BY revision LIMIT 200').bind(row.id).all()).results;return appResponse({events});}
  if(operation==='checkout'&&req.method==='POST'){
   if(actor.id!==row.owner_subject)appFail('CUSTOMER_CHECKOUT_ONLY',403);
   if(APP_OFFERS[row.service]?.requestOnly)appFail('NUSD_NOT_ACTIVATED',409);
   appFail('PAYMENT_PROVIDER_UNAVAILABLE',503);
  }
  if(operation==='actions'&&req.method==='POST'){
   const body=await appBody(req),hash=await appDigest(JSON.stringify(body));const old=await env.DB.prepare('SELECT command_hash FROM numina_service_order_events WHERE order_id=? AND actor=? AND mutation_id=?').bind(row.id,actor.id,body?.idempotencyKey||'').first();if(old){if(old.command_hash!==hash)appFail('IDEMPOTENCY_CONFLICT',409);return appResponse({order:await appOrderView(env.DB,row,actor),replayed:true});}
   // Operators can administer their own requests; customer acceptance always belongs to the requester.
   const customerAction=['accept','request_changes','cancel'].includes(body.action);if(customerAction&&actor.id!==row.owner_subject)appFail('CUSTOMER_ACTION_ONLY',403);
   if(!customerAction&&!actor.operator)appFail('OPERATOR_REQUIRED',403);
   const change=appTransition(row,body,!customerAction,await appOrderPayment(env.DB,row.id));if(row.revision>=199)appFail('HISTORY_REVIEW_REQUIRED',409);
   const mutation=crypto.randomUUID();await env.DB.batch([
    env.DB.prepare('UPDATE numina_service_orders SET status=?,revision=revision+1,updated_at=?,last_mutation=? WHERE id=? AND revision=? AND payment_revision=?').bind(change.status,now,mutation,row.id,row.revision,row.payment_revision),
    env.DB.prepare('INSERT INTO numina_service_order_events (id,order_id,actor,action,note,revision,created_at,mutation_id,command_hash) SELECT ?,id,?,?,?,?,?,?,? FROM numina_service_orders WHERE id=? AND last_mutation=?').bind(crypto.randomUUID(),actor.id,change.action,change.note,row.revision+1,now,body.idempotencyKey,hash,row.id,mutation)
   ]);const updated=await appOrder(env.DB,row.id,actor);if(updated.last_mutation!==mutation)appFail('REVISION_CONFLICT',409);return appResponse({order:await appOrderView(env.DB,updated,actor)});
  }
  return appResponse({error:'METHOD_NOT_ALLOWED'},405);
 }catch(error){const code=error.code||'SERVICE_UNAVAILABLE';return appResponse({error:code},error.status||503,code==='RATE_LIMITED'?{'Retry-After':'60'}:{});}
}
