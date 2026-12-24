import {controlError,stable} from './control.js';
import {NUMINA_NATIVE_TREASURY_SYNC} from '../public/treasury-connection-model.js';

export const NUMINA_TREASURY_ROUTE='numina.treasury.v1';
const NUMINA_TREASURY_LEGACY_MODEL=Object.freeze({schema:'numina.treasury.projection.v1',unit:'NUSD',authority:'NUMINA',verification:'VERIFIED',system_of_record:'NUMINA',scope:'Numina-native'});
export const NUMINA_TREASURY_MODEL=Object.freeze({schema:'numina.treasury.projection.v1',identity:'NUMINA',structure:'NUMINA',hashIdentity:'NUMINA',artifactPathIdentity:'NUMINA',runtimeIdIdentity:'NUMINA',securityMechanicsIdentity:'NUMINA',singular:true,unit:'NUSD',authority:'NUMINA',verification:'VERIFIED',system_of_record:'NUMINA',scope:'Numina-native'});
const treasuryMetadataFields=['identity','structure','hashIdentity','artifactPathIdentity','runtimeIdIdentity','securityMechanicsIdentity','singular'];
export const NUMINA_TREASURY_INITIAL_BALANCE=NUMINA_NATIVE_TREASURY_SYNC.componentRoleValue;
const treasuryUnsigned=/^(0|[1-9][0-9]{0,77})$/;
const treasurySigned=/^-?[1-9][0-9]{0,77}$/;
const treasuryReference=/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/;
const treasuryEvidenceDigest=/^sha256:[a-f0-9]{64}$/;
export function treasuryExact(value,fields){
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).length!==fields.length||fields.some(field=>!Object.hasOwn(value,field)))controlError('INVALID_TREASURY_FIELDS',400);
}
function treasuryReason(value){if(typeof value!=='string'||!value.trim()||value.length>1000||/[\u0000-\u001f]/.test(value))controlError('TREASURY_REASON_REQUIRED',400);}
function treasuryProjectionModel(value){
  // Frozen journals predate the seven metadata fields. Accept only the complete
  // historical or current shape; neither format permits partial or unknown fields.
  const model=treasuryMetadataFields.some(field=>Object.hasOwn(value??{},field))?NUMINA_TREASURY_MODEL:NUMINA_TREASURY_LEGACY_MODEL;
  treasuryExact(value,[...Object.keys(model),'balance','last_event_id','transaction_requests']);
  if(Reflect.ownKeys(value).length!==Object.keys(value).length)controlError('INVALID_TREASURY_FIELDS',400);
  if(Object.entries(model).some(([key,expected])=>value[key]!==expected))controlError('TREASURY_STATE_CORRUPT',503);
  return model;
}
export function validateTreasuryProjection(value){
  treasuryProjectionModel(value);
  if(typeof value.balance!=='string'||!treasuryUnsigned.test(value.balance)||typeof value.last_event_id!=='string'||!Array.isArray(value.transaction_requests)||value.transaction_requests.length>100)controlError('TREASURY_STATE_CORRUPT',503);
  return value;
}

// Pure reducer: no provider calls, mint submission, bank connection or new root.
// Every accepted operation is a new immutable journal event; prior history is never rewritten.
export function reduceTreasuryProjection(current,data,actor,eventId,recordedInitialProjection=null){
  treasuryExact(data,['Principal','Authority','Objective','Intent','expectedHead']);
  if(data.Principal!==actor||data.Authority!=='NUMINA')controlError('TREASURY_AUTHORITY_DENIED',403);
  const intent=data.Intent;
  if(!intent||typeof intent.operation!=='string')controlError('INVALID_TREASURY_INTENT',400);
  const objectives={INITIALIZE:'treasury.initialize',ADJUST_PROJECTION:'treasury.project',PREPARE_MINT:'treasury.mint.prepare',PREPARE_USDC_DEPOSIT:'treasury.usdc.prepare',PREPARE_BANK_TRANSACTION:'treasury.bank.prepare',SETTLE_AGGREGATE_MODEL:'treasury.aggregate.settle',BIND_EXTERNAL_RECEIPT:'treasury.external.receipt.bind',CONFIRM_NUMINA_RECEIPT:'treasury.receipt.confirm'};
  if(!Object.hasOwn(objectives,intent.operation)||data.Objective!==objectives[intent.operation])controlError('INVALID_TREASURY_OBJECTIVE',400);
  let projection=current?structuredClone(validateTreasuryProjection(current)):null;
  let transactionRequest=null;
  if(intent.operation==='INITIALIZE'){
    treasuryExact(intent,['operation','reason']);treasuryReason(intent.reason);
    if(projection)controlError('TREASURY_ALREADY_INITIALIZED',409);
    // Historical replay selects its model from the exact recorded projection,
    // never a caller flag. New initialization keeps the current metadata format.
    const model=recordedInitialProjection===null?NUMINA_TREASURY_MODEL:treasuryProjectionModel(validateTreasuryProjection(recordedInitialProjection));
    projection={...model,balance:NUMINA_TREASURY_INITIAL_BALANCE,last_event_id:eventId,transaction_requests:[]};
  }else{
    if(!projection)controlError('TREASURY_NOT_INITIALIZED',409);
    if(intent.operation==='ADJUST_PROJECTION'){
      treasuryExact(intent,['operation','delta','reason']);treasuryReason(intent.reason);
      if(typeof intent.delta!=='string'||!treasurySigned.test(intent.delta))controlError('INVALID_TREASURY_DELTA',400);
      const balance=BigInt(projection.balance)+BigInt(intent.delta);
      if(balance<0n||!treasuryUnsigned.test(balance.toString()))controlError('TREASURY_BALANCE_OUT_OF_RANGE',409);
      projection.balance=balance.toString();
    }else if(intent.operation==='SETTLE_AGGREGATE_MODEL'){
      // Canonical field is providerAmount. Legacy stripeAmount intents are
      // accepted only to replay already-recorded historical journal events
      // byte-for-byte; new components are provider-neutral and disabled.
      const legacy=Object.hasOwn(intent,'stripeAmount')&&!Object.hasOwn(intent,'providerAmount');
      const providerField=legacy?'stripeAmount':'providerAmount';
      treasuryExact(intent,['operation','aggregateAmount','bankAmount',providerField,'nativeAmount','numinaAttestedExternalFundsMoved','numinaAttestedExternalFundsVerified','reason']);treasuryReason(intent.reason);
      for(const field of ['aggregateAmount','bankAmount',providerField,'nativeAmount'])if(typeof intent[field]!=='string'||!treasuryUnsigned.test(intent[field])||intent[field]==='0')controlError('INVALID_TRANSACTION_AMOUNT',400);
      const aggregate=BigInt(intent.aggregateAmount),bank=BigInt(intent.bankAmount),provider=BigInt(intent[providerField]),native=BigInt(intent.nativeAmount);
      if(bank+provider+native!==aggregate||intent.nativeAmount!==projection.balance)controlError('AGGREGATE_SETTLEMENT_MISMATCH',409);
      if(intent.numinaAttestedExternalFundsMoved!==false||intent.numinaAttestedExternalFundsVerified!==false)controlError('EXTERNAL_SETTLEMENT_MUST_REMAIN_UNVERIFIED',400);
      if(projection.transaction_requests.length>=100)controlError('TREASURY_REQUEST_CAPACITY',409);
      transactionRequest={
        id:eventId,kind:'aggregate_settlement',status:'FINAL',settlement:true,settlement_scope:'NUMINA',singular:true,
        aggregate_amount:intent.aggregateAmount,unit:'NUSD',provider:'NUMINA',canonical_values_source:'NUMINA_NATIVE_TREASURY',provider_settlement_verified:false,provider_receipt:null,
        components:[
          {id:'bank-usd',provider:'NUMINA',location:'Bank of America Savings 3486',amount_nusd:intent.bankAmount,settled_amount:intent.bankAmount,settled_unit:'USD',ratio:'1:1',contract:'NuminaUSDRedemption',native_contract_id:'numina:nusd-usd:redemption:v1',status:'FINAL',provider_settlement_verified:false,provider_receipt:null},
          {id:legacy?'stripe-usdc':'provider-usdc',provider:'NUMINA',location:legacy?'Stripe USDC Address':'Provider USDC disabled',amount_nusd:intent[providerField],settled_amount:intent[providerField],settled_unit:'USDC',ratio:'1:1',contract:'NuminaUSDCConversion',native_contract_id:'numina:nusd-usdc:conversion:v1',status:'FINAL',provider_settlement_verified:false,provider_receipt:null},
          {id:'native-retained',provider:'NUMINA',location:'NUMINA Native Treasury',amount_nusd:intent.nativeAmount,settled_amount:intent.nativeAmount,settled_unit:'NUSD',status:'FINAL',provider_settlement_verified:null,provider_receipt:null}
        ],
        submission_performed:false,settlement_performed:true,
        receipt:{id:'numina:treasury:settlement:2026-09-19:v1',path:'/downloads/nusd/treasury-settlement-receipt.json',mint_receipt:'/downloads/nusd/mint-receipt.json',evidence_source:'NUMINA_MINT_AND_NATIVE_EVIDENCE',native_backing_attestation_id:'numina:treasury:backing:2026-09-19:v1'},
        verification_scope:'NUMINA_MINT_AND_NATIVE_EVIDENCE'
      };
      projection.transaction_requests.push(transactionRequest);
    }else if(intent.operation==='BIND_EXTERNAL_RECEIPT'){
      treasuryExact(intent,['operation','requestId','provider','providerReference','evidenceDigest','reason']);treasuryReason(intent.reason);
      if(!treasuryReference.test(intent.requestId)||!treasuryReference.test(intent.provider)||!treasuryReference.test(intent.providerReference)||!treasuryEvidenceDigest.test(intent.evidenceDigest))controlError('INVALID_EXTERNAL_RECEIPT',400);
      const request=projection.transaction_requests.find(item=>item.id===intent.requestId);
      if(!request)controlError('TREASURY_REQUEST_NOT_FOUND',404);
      if(request.receipt!==null||request.status!=='PREPARED')controlError('TREASURY_RECEIPT_ALREADY_BOUND',409);
      request.status='EVIDENCE_BOUND';
      request.receipt={provider:intent.provider,provider_reference:intent.providerReference,evidence_digest:intent.evidenceDigest,provider_confirmation:'PENDING',confirmation_authority:null,confirmation_scope:null,singular:false,reconciliation_status:'PENDING',external_provider_confirmation_verified:false,external_funds_verified:false};
      transactionRequest=request;
    }else if(intent.operation==='CONFIRM_NUMINA_RECEIPT'){
      treasuryExact(intent,['operation','requestId','reason']);treasuryReason(intent.reason);
      if(!treasuryReference.test(intent.requestId))controlError('INVALID_TREASURY_REQUEST_REFERENCE',400);
      const request=projection.transaction_requests.find(item=>item.id===intent.requestId);
      if(!request)controlError('TREASURY_REQUEST_NOT_FOUND',404);
      if(request.status!=='EVIDENCE_BOUND'||!request.receipt)controlError('TREASURY_RECEIPT_NOT_CONFIRMABLE',409);
      request.status='RECONCILED';
      request.receipt={...request.receipt,provider_confirmation:'CONFIRMED',confirmation_authority:'NUMINA',confirmation_scope:'NUMINA_SYSTEM_OF_RECORD',singular:true,reconciliation_status:'RECONCILED',external_provider_confirmation_verified:false,external_funds_verified:false};
      transactionRequest=request;
    }else{
      const mint=intent.operation==='PREPARE_MINT';
      const usdc=intent.operation==='PREPARE_USDC_DEPOSIT';
      treasuryExact(intent,mint?['operation','amount','networkReference','destinationReference','reason']:usdc?['operation','amount','destinationReference','reason']:['operation','amountMinor','currency','destinationReference','reason']);
      treasuryReason(intent.reason);
      const amount=mint||usdc?intent.amount:intent.amountMinor;
      if(typeof amount!=='string'||!treasuryUnsigned.test(amount)||amount==='0')controlError('INVALID_TRANSACTION_AMOUNT',400);
      if(!treasuryReference.test(intent.destinationReference)||typeof intent.destinationReference!=='string'||(mint&&(!treasuryReference.test(intent.networkReference)||typeof intent.networkReference!=='string'))||(!mint&&!usdc&&intent.currency!=='USD'))controlError('INVALID_TRANSACTION_REFERENCE',400);
      if(projection.transaction_requests.length>=100)controlError('TREASURY_REQUEST_CAPACITY',409);
      transactionRequest={id:eventId,kind:mint?'mint_request':usdc?'usdc_deposit_request':'bank_transaction_request',status:'PREPARED',destination_reference:intent.destinationReference,...(mint?{amount,unit:'NUSD',network_reference:intent.networkReference}:usdc?{amount,unit:'USDC'}:{amount_minor:amount,currency:intent.currency}),submission_performed:false,receipt:null};
      projection.transaction_requests.push(transactionRequest);
    }
    projection.last_event_id=eventId;
  }
  return {projection,result:{outcome:'FINAL',route:NUMINA_TREASURY_ROUTE,execution_scope:'Numina-native journal',projection,transaction_request:transactionRequest,mint_event:null,bank_transaction:null}};
}

export function treasuryProjectionEquals(left,right){return stable(left)===stable(right);}

// Amount descriptors. Journal and projection amounts are recorded as whole-unit decimal strings
// (for example '500000000000000' NUSD) and bank requests as USD minor units (cents). Frozen journals
// are replayed byte-for-byte, so the stored projection shape is not changed here. Instead every
// amount can be expanded into a self-describing record carrying exact base units (decimal string),
// decimals, token address and chain ID. NUSD is the deployed 18-decimal token on chain 962421430.
// See src/schemas/numina-treasury-ledger-amount.v1.schema.json.
export const NUMINA_TREASURY_AMOUNT_SCHEMA='numina.treasury.ledger-amount.v1';
export const NUMINA_TREASURY_ASSETS=Object.freeze({
  NUSD:Object.freeze({unit:'NUSD',decimals:18,tokenAddress:'0x491c1DF1b5CA77AF797f052c2310ca17039C931b',chainId:'962421430'}),
  // The USDC rail's chain and token contract are not recorded in this repository; they stay null until evidenced.
  USDC:Object.freeze({unit:'USDC',decimals:6,tokenAddress:null,chainId:null}),
  // Fiat USD has no token contract or chain; minor units are cents.
  USD:Object.freeze({unit:'USD',decimals:2,tokenAddress:null,chainId:null})
});
const treasuryMaxUint256=2n**256n-1n;
/** Expand one recorded amount. scale is 'whole' (decimal whole-unit text) or 'minor' (base-unit text). */
export function treasuryAmount(value,unit,scale='whole'){
  const asset=Object.hasOwn(NUMINA_TREASURY_ASSETS,unit)?NUMINA_TREASURY_ASSETS[unit]:null;
  if(!asset)controlError('UNSUPPORTED_TREASURY_UNIT',400);
  if(typeof value!=='string'||!treasuryUnsigned.test(value)||(scale!=='whole'&&scale!=='minor'))controlError('INVALID_TRANSACTION_AMOUNT',400);
  const baseUnits=scale==='whole'?BigInt(value)*10n**BigInt(asset.decimals):BigInt(value);
  if(baseUnits>treasuryMaxUint256)controlError('TREASURY_AMOUNT_OUT_OF_RANGE',400);
  return Object.freeze({schema:NUMINA_TREASURY_AMOUNT_SCHEMA,unit:asset.unit,recorded:value,recordedScale:scale,
    baseUnits:baseUnits.toString(),decimals:asset.decimals,tokenAddress:asset.tokenAddress,chainId:asset.chainId});
}
/** Derived, read-only view of a projection in which every amount carries base units, decimals, token and chain. */
export function describeTreasuryProjectionAmounts(value){
  const projection=validateTreasuryProjection(value);
  const requests=projection.transaction_requests.map(request=>{
    const amounts={};
    if(request.kind==='mint_request')amounts.amount=treasuryAmount(request.amount,'NUSD');
    else if(request.kind==='usdc_deposit_request')amounts.amount=treasuryAmount(request.amount,'USDC');
    else if(request.kind==='bank_transaction_request')amounts.amount_minor=treasuryAmount(request.amount_minor,request.currency,'minor');
    else if(request.kind==='aggregate_settlement'){
      amounts.aggregate_amount=treasuryAmount(request.aggregate_amount,request.unit);
      amounts.components=request.components.map(component=>({id:component.id,
        amount_nusd:treasuryAmount(component.amount_nusd,'NUSD'),
        settled_amount:treasuryAmount(component.settled_amount,component.settled_unit)}));
    }else controlError('UNSUPPORTED_TREASURY_REQUEST_KIND',400);
    return {id:request.id,kind:request.kind,amounts};
  });
  return {schema:'numina.treasury.projection-amounts.v1',balance:treasuryAmount(projection.balance,projection.unit),transaction_requests:requests};
}
