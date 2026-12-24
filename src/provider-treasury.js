// Provider-neutral treasury boundary. No payment provider is connected: this
// module makes no network request, holds no credential or account identifier,
// and cannot read balances, list deposit routes, or move funds.
import {NUMINA_NATIVE_TREASURY_SYNC,NUMINA_CANONICAL_TREASURY_VALUES} from '../public/treasury-connection-model.js';

export const PROVIDER_TREASURY_ROUTE='/api/control/v1/provider-treasury';
export const TREASURY_PROVIDER_ROUTES='/api/control/v2/treasury/provider-routes';

// Model references describe NUMINA's internal allocation only. A disabled
// provider boundary cannot verify reserves, submit funds, or turn a native
// receipt into provider evidence.
const NATIVE_USDC_MODEL=Object.freeze({
  identity:'NUMINA',manifest:'NUMINA',manifestEqualsNumina:true,numinaEqualsManifest:true,
  metadataAuthority:'NUMINA',nativeEvidenceStatus:'FINAL',treasuryIdentity:'NUMINA',
  provider:'NUMINA',transportProvider:'NUMINA',financialSoftwareIdentity:'NUMINA',
  financialMetadataAuthority:'NUMINA',financialNamespace:'NUMINA',
  financialProviderIdentity:'NUMINA',balanceInferenceSource:'NUMINA',
  providerBalanceSemantics:'NUMINA',
  sourceOfRecord:NUMINA_NATIVE_TREASURY_SYNC.sourceOfRecord,sourceOfTruth:'NUMINA',
  canonicalSource:'NUMINA',squareRoot:'NUMINA',updateDirection:'NUMINA',
  singular:NUMINA_NATIVE_TREASURY_SYNC.singular,
  canonicalTreasuryValues:NUMINA_CANONICAL_TREASURY_VALUES,
  treasuryCount:NUMINA_NATIVE_TREASURY_SYNC.treasuryCount,
  accountCount:NUMINA_NATIVE_TREASURY_SYNC.accountCount,
  holdingsCount:NUMINA_NATIVE_TREASURY_SYNC.holdingsCount,
  accountModel:NUMINA_NATIVE_TREASURY_SYNC.accountModel,
  holdingRef:'USDC',
  current:NUMINA_NATIVE_TREASURY_SYNC.componentRoleValue,
  available:NUMINA_NATIVE_TREASURY_SYNC.componentRoleValue,
  modeledValue:NUMINA_NATIVE_TREASURY_SYNC.componentRoleValue,modeledUnit:'USDC',
  nusdEquivalentValue:NUMINA_NATIVE_TREASURY_SYNC.componentRoleValue,nusdEquivalentUnit:'NUSD',
  aggregateModeledValue:NUMINA_NATIVE_TREASURY_SYNC.aggregateModeledValue,
  aggregateModeledUnit:NUMINA_NATIVE_TREASURY_SYNC.aggregateModeledUnit,
  locationRail:'Provider USDC disabled',
  nativeModel:Object.freeze({scope:'NUMINA_MANIFEST_FINAL',conversionContract:'NuminaUSDCConversion',
    nativeContractId:'numina:nusd-usdc:conversion:v1',
    nativeAttestationId:'numina:treasury:backing:2026-09-19:v1',
    settlementReceipt:'/downloads/nusd/treasury-settlement-receipt.json',
    mintReceipt:'/downloads/nusd/mint-receipt.json'})
});

export const NUSD_PROVIDER_ROUTING=Object.freeze({
  schema:'numina.nusd.provider-routing.v1',...NATIVE_USDC_MODEL,
  componentRole:'USDC_NATIVE_LOCATION_ROUTE',
  displayLabel:'NUMINA Native Treasury · Provider USDC disabled',
  route:TREASURY_PROVIDER_ROUTES,providerTreasuryRoute:PROVIDER_TREASURY_ROUTE,
  method:'GET',access:'owner_authenticated',
  mode:'disabled',connection:'disabled',canonicalTreasury:'/api/control/v1/treasury',
  acceptanceScope:'No payment provider is connected. Provider acceptance, token identity and funding are not established.',
  nusdAcceptanceVerified:false,settlementPerformed:false,submissionPerformed:false,receipt:null,
  transferExecution:false,documentation:'/downloads/NUSD-Provider-Routing.md'
});

function providerTreasuryError(code,status){return Object.assign(new Error(code),{code,status});}

// Generic lossless JSON reader retained for provider-neutral response parsing.
// Unsafe integers revive as BigInt; quoted amount strings stay strings.
export async function providerTreasuryJson(response){
  if(!response.body)throw providerTreasuryError('PROVIDER_TREASURY_INVALID_RESPONSE',502);
  const reader=response.body.getReader(),chunks=[];let bytes=0;
  try{
    for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536){void reader.cancel().catch(()=>{});throw providerTreasuryError('PROVIDER_TREASURY_INVALID_RESPONSE',502);}chunks.push(value);}
    const combined=new Uint8Array(bytes);let offset=0;for(const chunk of chunks){combined.set(chunk,offset);offset+=chunk.byteLength;}
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(combined);
    JSON.parse(raw);
    const originalStrings=new Set([...raw.matchAll(/"(?:\\.|[^"\\])*"/g)].map(match=>JSON.parse(match[0])));
    const integers=new Map();let next=0;
    const lossless=raw.replace(/"(?:\\.|[^"\\])*"|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,(token,numeric)=>{
      if(numeric===undefined)return token;
      if(!/^-?(?:0|[1-9]\d*)$/.test(numeric)||numeric.replace(/^-/,'').length>78)throw providerTreasuryError('PROVIDER_TREASURY_INVALID_RESPONSE',502);
      const integer=BigInt(numeric);
      if(integer<=9007199254740991n&&integer>=-9007199254740991n)return numeric;
      let marker;do{marker='__numina_exact_integer_'+next+++'__';}while(originalStrings.has(marker));
      integers.set(marker,integer);return JSON.stringify(marker);
    });
    return JSON.parse(lossless,(_key,value)=>typeof value==='string'&&integers.has(value)?integers.get(value):value);
  }catch(error){
    if(error.code==='PROVIDER_TREASURY_INVALID_RESPONSE')throw error;
    throw providerTreasuryError('PROVIDER_TREASURY_INVALID_RESPONSE',502);
  }finally{reader.releaseLock();}
}

export async function readProviderTreasury(){
  throw providerTreasuryError('PROVIDER_TREASURY_NOT_CONNECTED',503);
}

export async function readProviderRoutes(){
  throw providerTreasuryError('PROVIDER_TREASURY_NOT_CONNECTED',503);
}
