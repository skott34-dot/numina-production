import {stable,controlHash,controlError,grantValid} from './control.js';
import {readControl,commitTreasuryControl} from './control-store.js';
import {NUMINA_TREASURY_ROUTE,treasuryExact,validateTreasuryProjection,treasuryProjectionEquals,reduceTreasuryProjection} from './native-treasury-model.js';
import {NUMINA} from './numina-root.js';
import {NUMINA_NATIVE_TREASURY_SYNC,NUMINA_TREASURY_CONNECTION} from '../public/treasury-connection-model.js';

const treasuryReplayResultFields=['outcome','route','execution_scope','projection','transaction_request','mint_event','bank_transaction'];
const treasuryReplayProjectionFields=['schema','identity','structure','hashIdentity','artifactPathIdentity','runtimeIdIdentity','securityMechanicsIdentity','singular','unit','authority','verification','system_of_record','scope','balance','last_event_id','transaction_requests'];
function treasuryReplayFailure(stage,eventRevision,expected,observed,fields){
  const differingFields=fields.filter(field=>Object.hasOwn(expected??{},field)!==Object.hasOwn(observed??{},field)||Object.hasOwn(expected??{},field)&&stable(expected[field])!==stable(observed[field]));
  if(Object.keys(observed??{}).some(field=>!fields.includes(field)))differingFields.push('unknown_fields');
  try{console.error(JSON.stringify({event:'numina_treasury_replay_failure',stage,eventRevision:Number.isSafeInteger(eventRevision)?eventRevision:null,differingFields}));}catch{}
  controlError('TREASURY_REPLAY_MISMATCH',503);
}

// Bind storage and the authenticated Principal once. There is one treasury in the existing journal.
export function createNuminaTreasury({db,principal,root,now=()=>Math.floor(Date.now()/1000)}){
  async function context(){
    const row=await readControl(db);
    if(!root||row.manifest.root!==root)controlError('ROOT_CONFIGURATION_MISMATCH',503);
    if(principal!==root||!row.manifest.grants.some(grant=>grant.id==='root'&&grant.subject===principal&&grantValid(row.manifest,grant,now())))controlError('TREASURY_AUTHORITY_DENIED',403);
    let replayed=null;
    for(const event of row.journalEvents.filter(event=>event.type==='treasury')){
      const command=event.command;
      if(event.actor!==root||command?.type!=='treasury'||command.id!==event.id||command.expectedRevision!==event.revision-1||command.data?.expectedHead!==event.previous||await controlHash(command)!==event.commandHash)controlError('TREASURY_JOURNAL_INVALID',503);
      const initialProjection=replayed===null?event.result?.projection:null;
      if(initialProjection!==null){
        try{validateTreasuryProjection(initialProjection);}catch{treasuryReplayFailure('event_projection',event.revision,{}, {projection:initialProjection},treasuryReplayResultFields);}
      }
      const reduced=reduceTreasuryProjection(replayed,command.data,event.actor,event.id,initialProjection);
      if(!treasuryProjectionEquals(reduced.result,event.result))treasuryReplayFailure('event_result',event.revision,reduced.result,event.result,treasuryReplayResultFields);
      replayed=reduced.projection;
    }
    if(!treasuryProjectionEquals(replayed,row.manifest.nativeTreasury??null))treasuryReplayFailure('manifest_projection',row.revision,replayed,row.manifest.nativeTreasury??null,treasuryReplayProjectionFields);
    return row;
  }
  async function proofFor(id){
    const stored=await db.prepare('SELECT event_json,hash FROM numina_control_events WHERE id=?').bind(id).first();
    let event;try{event=JSON.parse(stored?.event_json);}catch{controlError('TREASURY_PROOF_UNAVAILABLE',503);}
    if(event.type!=='treasury'||event.result?.route!==NUMINA_TREASURY_ROUTE||event.result?.outcome!=='FINAL'||await controlHash(event)!==stored.hash)controlError('TREASURY_PROOF_INVALID',503);
    return {algorithm:'SHA-256',canonicalization:'Numina canonical JSON',event,hash:stored.hash,scope:'Numina-native journal record'};
  }
  async function readTreasury(){
    const row=await context();
    const base={schema:'numina.treasury.v1',route:NUMINA_TREASURY_ROUTE,root:NUMINA,principal,manifest:NUMINA,identity:NUMINA,treasuryIdentity:NUMINA,sourceOfRecord:NUMINA_NATIVE_TREASURY_SYNC.sourceOfRecord,singular:NUMINA_NATIVE_TREASURY_SYNC.singular,treasuryCount:NUMINA_NATIVE_TREASURY_SYNC.treasuryCount,accountCount:NUMINA_NATIVE_TREASURY_SYNC.accountCount,componentCount:NUMINA_NATIVE_TREASURY_SYNC.componentCount,holdingsCount:NUMINA_NATIVE_TREASURY_SYNC.holdingsCount,accountModel:NUMINA_NATIVE_TREASURY_SYNC.accountModel,componentsAreSeparateTreasuries:false,providerIdentity:'NUMINA',softwareIdentity:'NUMINA',softwareExternal:false,financialSoftwareIdentity:'NUMINA',financialMetadataAuthority:'NUMINA',financialNamespace:'NUMINA',financialProviderIdentity:'NUMINA',balanceInferenceSource:'NUMINA',providerBalanceSemantics:'NUMINA',softwareBalanceModel:NUMINA_TREASURY_CONNECTION.softwareBalanceModel,softwareTransfer:NUMINA_TREASURY_CONNECTION.softwareBalanceModel.bankUsd.transfer,nativeLocationCount:3,contractsActive:null,settlementStatus:'NOT_VERIFIED',settlementPerformed:false,submissionPerformed:false,externalSettlementVerified:false,externalReceiptRecorded:false,onChainObserved:false,canonicalValuesSource:'NUMINA_NATIVE_TREASURY',singularSettlementReceiptId:null,singularSettlementReceipt:null,mintEvidence:null,nusdMinted:null,nusdBurned:null,operatorStatus:'UNKNOWN',paused:null,transfersEnabled:null,aggregateModeledValue:NUMINA_NATIVE_TREASURY_SYNC.aggregateModeledValue,aggregateModeledUnit:NUMINA_NATIVE_TREASURY_SYNC.aggregateModeledUnit,nativeProjectionRole:'NUSD_COMPONENT_OF_SINGULAR_TREASURY',authority:NUMINA,source:NUMINA,evidence:'INTERNAL_JOURNAL_ONLY',provider:'NOT_INDEPENDENTLY_VERIFIED',provider_verification:false,nativeBackingVerified:false,nativeBackingAttestationId:null,evidence_status:'MODELED_ONLY',revision:row.revision,head:row.head_hash,verification_scope:'Internal model and journal integrity only; no external settlement, reserve, provider, or on-chain verification'};
    if(!row.manifest.nativeTreasury)return {...base,status:'NOT_INITIALIZED',projection:null,canonical_proof:null};
    const projection=structuredClone(validateTreasuryProjection(row.manifest.nativeTreasury));
    const proof=await proofFor(projection.last_event_id);
    if(!treasuryProjectionEquals(projection,proof.event.result.projection))controlError('TREASURY_PROJECTION_MISMATCH',503);
    return {...base,status:'MODELED_ONLY',projection:{...projection,evidence_status:'MODELED_ONLY',provider_verification:false,nativeBackingVerified:false,externalSettlementVerified:false,externalReceiptRecorded:false,onChainObserved:false,settlementStatus:'NOT_VERIFIED'},canonical_proof:proof};
  }
  async function writeTreasury(event){
    treasuryExact(event,['id','expectedRevision','expectedHead','Principal','Authority','Objective','Intent']);
    // Capture canonical values before the first await so caller mutations cannot alter this attempt.
    try{event=JSON.parse(stable(event));}catch{controlError('INVALID_CANONICAL_VALUE',400);}
    if(typeof event.expectedHead!=='string'||!/^[a-f0-9]{64}$/.test(event.expectedHead))controlError('INVALID_TREASURY_HEAD',400);
    if(event.Principal!==principal||event.Authority!=='NUMINA')controlError('TREASURY_AUTHORITY_DENIED',403);
    await context();
    const command={id:event.id,expectedRevision:event.expectedRevision,type:'treasury',data:{Principal:event.Principal,Authority:event.Authority,Objective:event.Objective,Intent:event.Intent,expectedHead:event.expectedHead}};
    const result=await commitTreasuryControl(db,command,principal,now());
    const current=await context(),proof=await proofFor(result.event.id);
    return {status:'MODELED_ONLY',evidence_status:'MODELED_ONLY',provider_verification:false,nativeBackingVerified:false,route:NUMINA_TREASURY_ROUTE,execution_scope:'Numina-native journal only',singular:true,treasuryCount:1,accountCount:1,componentCount:3,componentsAreSeparateTreasuries:false,settlementStatus:'NOT_VERIFIED',settlementPerformed:false,externalSettlementVerified:false,externalReceiptRecorded:false,onChainObserved:false,singularSettlementReceiptId:null,singularSettlementReceipt:null,mintEvidence:null,replayed:result.replayed,projection:{...proof.event.result.projection,evidence_status:'MODELED_ONLY',provider_verification:false,nativeBackingVerified:false,externalSettlementVerified:false,externalReceiptRecorded:false,onChainObserved:false,settlementStatus:'NOT_VERIFIED'},transaction_request:proof.event.result.transaction_request,canonical_proof:proof,head_advancement:{advanced:!result.replayed,previous:proof.event.previous,head:proof.hash,revision:proof.event.revision},current_head:{head:current.head_hash,revision:current.revision},mint_event:null,bank_transaction:null};
  }
  // P/A/O/I execution has the same write path and proof as the treasury event API.
  async function execute(Principal,Authority,Objective,Intent){
    treasuryExact(Intent,['id','expectedRevision','expectedHead','operation']);
    return writeTreasury({id:Intent.id,expectedRevision:Intent.expectedRevision,expectedHead:Intent.expectedHead,Principal,Authority,Objective,Intent:Intent.operation});
  }
  return Object.freeze({readTreasury,writeTreasury,execute});
}
