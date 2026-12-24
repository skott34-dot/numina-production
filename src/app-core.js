export const APP_VERSION='5.0.0';
export const APP_OFFERS={
 diagnostic_enterprise:{name:'Operational Agent Diagnostic',amount:500000,currency:'usd',paymentLink:null,url:null,description:'60–90 minutes focused on one authorized workflow, an opportunity map, dependencies, risks and a recommended next step.'},
 audit_enterprise:{name:'Agentic Systems & Operations Audit',amount:2500000,currency:'usd',paymentLink:null,url:null,description:'A fixed-scope assessment, prioritized opportunities, control requirements and implementation roadmap.'},
 diagnostic:{retired:true,name:'Operational Agent Diagnostic',amount:150000,currency:'usd',paymentLink:null,url:null,description:'60–90 minutes focused on one authorized workflow, an opportunity map, dependencies, risks and a recommended next step.'},
 audit:{retired:true,name:'Agentic Systems & Operations Audit',amount:750000,currency:'usd',paymentLink:null,url:null,description:'A fixed-scope assessment, prioritized opportunities, control requirements and implementation roadmap.'},
 authorization_check:{name:'Authorization check',amount:null,currency:'nusd',paymentLink:null,url:null,requestOnly:true,description:'Submit the proposed agent action, authorized systems and acceptance criteria for scope review. Intended pricing: NUSD per accepted verification result; price and payment are not activated.'},
 result_access:{name:'Numina Result Access',amount:null,currency:'nusd',paymentLink:null,url:null,requestOnly:true,description:'Describe the API result, its intended use and the access you need. Scope and intended NUSD pricing are reviewed before any paid entitlement. Payment and result unlocking are not activated.'},
 workflow_delivery:{name:'Verified workflow delivery',amount:null,currency:'nusd',paymentLink:null,url:null,requestOnly:true,description:'Define the workflow, measurable outcome and delivery evidence for scope review. Intended pricing: NUSD per accepted outcome; payment and execution are not activated.'}
};
export function appFail(code,status=400){throw Object.assign(new Error(code),{code,status});}
export async function appDigest(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('');}
export function appText(value,min,max){if(typeof value!=='string'||value.trim().length<min||value.trim().length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))appFail('INVALID_INPUT');return value.trim();}
export function appIntake(input){
 if(!input||Array.isArray(input)||Object.keys(input).some(k=>!['idempotencyKey','service','title','brief','successCriteria','country','consent'].includes(k)))appFail('INVALID_INPUT');
 if(!/^[a-f0-9-]{36}$/.test(input.idempotencyKey)||(!Object.hasOwn(APP_OFFERS,input.service)||APP_OFFERS[input.service].retired)||!/^[A-Z]{2}$/.test(input.country)||input.consent!==true)appFail('INVALID_INPUT');
 return {idempotencyKey:input.idempotencyKey,service:input.service,title:appText(input.title,3,120),brief:appText(input.brief,20,4000),successCriteria:appText(input.successCriteria,10,1500),country:input.country,consent:true};
}
export function appPaymentSummary(payments,facts){
 const paid=payments.filter(p=>p.status==='paid');let gross=0,refunded=0,disputed=false;
 for(const p of paid){
  gross+=p.amount;const related=facts.filter(f=>f.payment_intent===p.payment_intent);
  refunded+=Math.min(p.amount,Math.max(0,...related.filter(f=>f.kind==='refund').map(f=>f.amount)));
  const disputes=new Map();
  for(const fact of related.filter(f=>f.kind==='dispute')){
   const latest=disputes.get(fact.object_id);
   if(!latest||fact.event_created>latest.at)disputes.set(fact.object_id,{at:fact.event_created,statuses:new Set([fact.status])});
   else if(fact.event_created===latest.at)latest.statuses.add(fact.status);
  }
  // IDs do not order events created in the same second. Ambiguous facts require review.
  if([...disputes.values()].some(d=>[...d.statuses].some(s=>!['won','warning_closed'].includes(s))))disputed=true;
 }
 return {status:disputed?'disputed':paid.length&&refunded>=gross?'refunded':refunded?'partially_refunded':paid.length?'paid':payments.some(p=>p.status==='pending')?'pending':'unconfirmed',gross,refunded,netBeforeFees:gross-refunded,currency:'usd',duplicatePayment:paid.length>1,disputed,confirmedBy:'No payment provider connected'};
}
export function appTransition(order,input,isOperator,payment){
 if(!input||Object.keys(input).some(k=>!['action','note','revision','idempotencyKey'].includes(k)))appFail('INVALID_INPUT');
 if(!Number.isInteger(input.revision)||input.revision!==order.revision)appFail('REVISION_CONFLICT',409);
 if(!/^[a-f0-9-]{36}$/.test(input.idempotencyKey))appFail('INVALID_INPUT');
 const note=appText(input.note,5,4000),action=input.action;
 const transitions=isOperator?{scope:['submitted','scoped'],start:['scoped','in_progress'],deliver:['in_progress','delivered'],decline:['submitted','declined']}:{accept:['delivered','complete'],request_changes:['delivered','in_progress'],cancel:['submitted','cancelled']};
 if(APP_OFFERS[order.service]?.requestOnly&&order.status==='scoped'){if(isOperator)transitions.decline=['scoped','declined'];else transitions.cancel=['scoped','cancelled'];}
 const pair=transitions[action];if(!pair||order.status!==pair[0])appFail('TRANSITION_NOT_ALLOWED',409);
 if(APP_OFFERS[order.service]?.requestOnly&&['start','deliver','accept','request_changes'].includes(action))appFail('NUSD_NOT_ACTIVATED',409);
 if(action==='start'&&(payment.status!=='paid'||payment.duplicatePayment))appFail('CONFIRMED_PAYMENT_REQUIRED',409);
 if(action==='deliver'&&(payment.status!=='paid'||payment.duplicatePayment))appFail('PAYMENT_REVIEW_REQUIRED',409);
 return {status:pair[1],note,action};
}
