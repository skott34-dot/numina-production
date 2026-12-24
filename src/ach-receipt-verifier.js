// Provider-neutral ACH receipt boundary. No payment provider is connected,
// so no provider lookup is performed and no receipt can be verified here.
// Stored bank documents keep document-integrity scope only.
const ACH_RECEIPT_SCOPE='No payment provider is connected, so provider ACH reports cannot be verified. This is not proof of bank settlement, ACH rail execution, account ownership, or NUSD backing/conversion.';
const PROVIDER_REFERENCE=/^[A-Za-z0-9][A-Za-z0-9._-]{7,199}$/;

export async function verifyAchReceipt(evidence,env={},options={}){
  void env;void options;
  const safeRef=typeof evidence?.providerReference==='string'&&PROVIDER_REFERENCE.test(evidence.providerReference)?evidence.providerReference:null;
  const result=(status,reason,extra={})=>({status,verified:false,reason,scope:ACH_RECEIPT_SCOPE,observedAt:new Date().toISOString(),source:{provider:'provider',providerReference:safeRef,...extra}});
  if(evidence?.rail==='ACH'&&evidence.provider==='bank_document'){
    return {...result('NOT_VERIFIED','BANK_ISSUER_VERIFIER_NOT_CONFIGURED'),
      scope:'Stored document integrity only. Document contents, bank issuer and settlement are not independently verified.',
      source:{provider:'owner_uploaded_document',documentId:evidence.documentId}};
  }
  // 'stripe' is accepted only as a legacy stored-evidence label so historical
  // receipt imports remain readable; it is never contacted or verified.
  const providerLabel=evidence?.provider==='provider'||evidence?.provider==='stripe';
  if(evidence?.rail!=='ACH'||!providerLabel||!safeRef||
     typeof evidence.amount!=='string'||!/^\d{1,30}$/.test(evidence.amount)||BigInt(evidence.amount)<=0n||
     typeof evidence.destinationReference!=='string'||!/^[A-Za-z][A-Za-z0-9_]{7,199}$/.test(evidence.destinationReference)){
    return result('NOT_VERIFIED','EVIDENCE_INVALID');
  }
  return result('UNAVAILABLE','PROVIDER_NOT_CONNECTED');
}
