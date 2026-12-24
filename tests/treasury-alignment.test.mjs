import test from 'node:test';
import assert from 'node:assert/strict';
import {alignTreasuryAccounts,canonicalTreasuryReference,NUMINA_FUNDABLE_TARGET_AMOUNT,NUMINA_AGGREGATE_MODELED_VALUE} from '../src/treasury-alignment.js';
import {NUMINA_TREASURY_CONNECTION} from '../public/treasury-connection-model.js';
test('one native target groups duplicate provider references without rewriting evidence',()=>{
  const treasury={revision:135,head:'newer-head',verification_scope:'Numina-native model and journal integrity',projection:{balance:'500000000000000',unit:'NUSD'}};
  const frontier={accounts:[{id:'provider-first',provider:'provider-usdc',legalEntity:'SK Consulting LLC',providerAccountReference:'provider-reference-fixture',accountLabel:'Provider Treasury',linkedAt:1},{id:'bank',provider:'bank-of-america',legalEntity:'SK Consulting LLC',providerAccountReference:null,accountLabel:'Savings',linkedAt:2},{id:'provider-second',provider:'provider-usdc',legalEntity:'SK Consulting LLC',providerAccountReference:'provider-reference-fixture',accountLabel:'Bank of America Savings',linkedAt:3}],fundingPlan:{status:'UNFUNDED_PLAN',eventId:'plan-fixture',target:{amount:'500000000000000',unit:'NUSD'},confirmedFunding:null},fundingDeclaration:{FUNDED_PLAN:true,eventId:'declaration-fixture'}};
  const before=JSON.stringify(frontier),result=alignTreasuryAccounts(treasury,frontier);
  assert.equal(result.accounts.length,2);assert.equal(result.accountReferences.length,3);assert.equal(result.softwareExternal,false);assert.equal(result.softwareIdentity,'NUMINA');assert.deepEqual(result.softwareTransfer,NUMINA_TREASURY_CONNECTION.softwareBalanceModel.bankUsd.transfer);
  assert.equal(result.accounts[0].provider,'provider-usdc');assert.equal(result.accounts[0].accountLabel,'Provider Treasury');assert.equal(result.accounts[0].labelConflict,true);
  assert.equal(result.accounts[0].sourceReferences.length,2);
  assert.equal(result.nativeFundingView.nativeTarget.amount,'500000000000000');assert.equal(result.nativeFundingView.nativeTarget.unit,'NUSD');
  assert.equal(result.nativeFundingView.ownerDeclaredFunded,true);assert.equal(result.nativeFundingView.recordedPlanStatus,'UNFUNDED_PLAN');
  assert.equal(result.nativeFundingView.status,'FUNDED_PLAN');assert.equal(result.nativeFundingView.statusBasis,'native_owner_declaration');
  assert.equal(result.nativeFundingView.confirmedExternalFunding,null);assert.equal(result.nativeFundingView.revision,135);
  assert.equal(result.nativeValuation.amount,'500000000000000');assert.equal(result.nativeValuation.unit,'USD');assert.equal(result.nativeValuation.basis,'owner_authorized_denomination_policy');assert.equal(result.nativeValuation.providerBalance,false);assert.equal(result.nativeValuation.executableConversionVerified,true);assert.equal(result.nativeValuation.verificationBasis,'owner_declaration');
  assert.equal(result.fundableTargets.amount,NUMINA_FUNDABLE_TARGET_AMOUNT);assert.equal(result.fundableTargets.alignment,'ALIGNED_GITHUB_NATIVE_CONFIRMED_MODEL');assert.equal(result.fundableTargets.additive,true);assert.equal(result.fundableTargets.aggregation,'ONE_SINGULAR_NUMINA_TREASURY_THREE_ADDITIVE_COMPONENT_ROLES');assert.equal(result.fundableTargets.singularBalanceCount,1);assert.equal(result.fundableTargets.aggregateModeledValue,NUMINA_AGGREGATE_MODELED_VALUE);assert.equal(result.fundableTargets.aggregateModeledUnit,'NUSD');assert.equal(result.fundableTargets.externalBalancesAggregated,false);assert.equal(result.fundableTargets.targets.length,3);
  assert.equal(result.treasuryAlignmentPlan.schema,'numina.treasury.alignment-plan.v2');assert.equal(result.treasuryAlignmentPlan.status,'ALIGNED_NATIVE_MODEL');assert.equal(result.treasuryAlignmentPlan.modelIdentity,'NUMINA');assert.equal(result.treasuryAlignmentPlan.modelAligned,true);assert.equal(result.treasuryAlignmentPlan.externalEvidenceStatus,'PENDING_PROVIDER_EVIDENCE');assert.equal(result.treasuryAlignmentPlan.targetAmount,NUMINA_FUNDABLE_TARGET_AMOUNT);assert.equal(result.treasuryAlignmentPlan.aggregateModeledValue,NUMINA_AGGREGATE_MODELED_VALUE);assert.equal(result.treasuryAlignmentPlan.aggregateModeledUnit,'NUSD');assert.equal(result.treasuryAlignmentPlan.nonAdditive,false);assert.equal(result.treasuryAlignmentPlan.additive,true);assert.equal(result.treasuryAlignmentPlan.aggregation,'ONE_SINGULAR_NUMINA_TREASURY_THREE_ADDITIVE_COMPONENT_ROLES');assert.equal(result.treasuryAlignmentPlan.singularBalanceCount,1);assert.equal(result.treasuryAlignmentPlan.externalBalancesAggregated,false);assert.equal(result.treasuryAlignmentPlan.designatedLocations.length,3);
  assert.deepEqual(result.treasuryAlignmentPlan.designatedLocations.map(location=>[location.service,location.targetAmount,location.unit]),[['NUMINA','500000000000000','USD'],['NUMINA','500000000000000','USDC'],['NUMINA','500000000000000','NUSD']]);
  const bankTarget=result.fundableTargets.targets.find(target=>target.id==='USD');
  const providerTarget=result.fundableTargets.targets.find(target=>target.id==='USDC');
  const nativeTarget=result.fundableTargets.targets.find(target=>target.id==='NUSD');
  assert.deepEqual([bankTarget.identity,bankTarget.provider,bankTarget.providerService,bankTarget.amount,bankTarget.unit,bankTarget.targetOnly,bankTarget.providerBalance,bankTarget.modelAlignmentStatus,bankTarget.alignmentStatus,bankTarget.providerObservationVerified,bankTarget.fundingPerformed],['NUMINA','NUMINA','NUMINA','500000000000000','USD',true,false,'ALIGNED_NUMINA_NATIVE_TREASURY','ALIGNED_NATIVE_LOCATION',false,false]);
  assert.deepEqual([providerTarget.identity,providerTarget.provider,providerTarget.providerService,providerTarget.amount,providerTarget.unit,providerTarget.targetOnly,providerTarget.providerBalance,providerTarget.modelAlignmentStatus,providerTarget.alignmentStatus,providerTarget.providerObservationVerified,providerTarget.fundingPerformed],['NUMINA','NUMINA','NUMINA','500000000000000','USDC',true,false,'ALIGNED_NUMINA_NATIVE_TREASURY','ALIGNED_NATIVE_LOCATION',false,false]);
  assert.deepEqual([nativeTarget.amount,nativeTarget.unit,nativeTarget.currentNativeBalance,nativeTarget.targetSatisfied,nativeTarget.modelAlignmentStatus,nativeTarget.alignmentStatus],['500000000000000','NUSD','500000000000000',true,'ALIGNED_NUMINA_NATIVE_TREASURY','ALIGNED_NATIVE_PROJECTION']);
  for(const field of ['root','manifest','identity','authority','source','evidence','provider','host','provenance'])assert.equal(result[field],'NUMINA');
  assert.equal(result.singular,true);
  assert.equal(JSON.stringify(frontier),before);assert.ok(result.accounts.every(a=>a.allocatedAmount===null));
  for(const account of result.accounts){assert.equal(account.sharedNativeTreasury.amount,'500000000000000');assert.equal(account.sharedNativeTreasury.unit,'NUSD');assert.equal(account.sharedNativeTreasury.revision,135);assert.equal(account.sharedNativeTreasury.head,'newer-head');assert.equal(account.sharedNativeTreasury.sharedAcrossAccounts,true);assert.equal(account.sharedNativeTreasury.providerBalance,false);}
  result.accounts[0].sharedNativeTreasury.amount='1';assert.equal(result.accounts[1].sharedNativeTreasury.amount,'500000000000000');assert.equal(treasury.projection.balance,'500000000000000');
});
test('one stable treasury identity spans accounts and revisions without joining roots or units',()=>{
  const treasury={root:'email:owner@example.test',revision:135,head:'a'.repeat(64),projection:{balance:'500000000000000',unit:'NUSD'}};
  const canonical=canonicalTreasuryReference(treasury),later=canonicalTreasuryReference({...treasury,revision:136,head:'b'.repeat(64)});
  assert.equal(canonical.id,later.id);assert.notEqual(canonical.head,later.head);
  assert.equal(canonical.id,canonicalTreasuryReference({...treasury,root:'email:another@example.test'}).id);
  assert.equal(canonical.id,'numina:treasury:NUMINA');assert.equal(canonical.root,'NUMINA');
  assert.equal(canonicalTreasuryReference({...treasury,root:null}).id,'numina:treasury:NUMINA');
  assert.equal(canonicalTreasuryReference({...treasury,projection:{unit:'USD',balance:'500000000000000'}}),null);
  const view=alignTreasuryAccounts(treasury,{accounts:[{id:'a',provider:'provider-usdc',legalEntity:'A'},{id:'b',provider:'bank-of-america',legalEntity:'A'}]});
  for(const account of view.accounts){assert.equal(account.treasuryRef.id,canonical.id);assert.equal(Object.hasOwn(account.treasuryRef,'amount'),false);assert.equal(account.treasuryRef.evidenceRoute,canonical.evidence.route);}
  assert.equal(view.canonicalTreasury.accounting.balanceCount,1);assert.equal(view.canonicalTreasury.accounting.providerCurrenciesCombined,false);
  assert.equal(view.fundableTargets.targets.find(target=>target.id==='USD').verificationScope,'NUMINA native holding model; provider observation and external execution remain separate evidence');
});
test('unresolved references and different legal entities never merge by label',()=>{
  const accounts=[{id:'a',provider:'bank-of-america',legalEntity:'A',providerAccountReference:null},{id:'b',provider:'bank-of-america',legalEntity:'A',providerAccountReference:null},{id:'c',provider:'provider-usdc',legalEntity:'A',providerAccountReference:'provider-reference-fixture'},{id:'d',provider:'provider-usdc',legalEntity:'B',providerAccountReference:'provider-reference-fixture'}];
  const result=alignTreasuryAccounts({projection:null},{accounts});assert.equal(result.accounts.length,4);assert.ok(result.accounts.every(a=>a.sharedNativeTreasury===null));assert.equal(result.nativeValuation,null);
  assert.equal(result.fundableTargets.targets.find(target=>target.id==='NUSD').currentNativeBalance,null);
  assert.equal(alignTreasuryAccounts({projection:{balance:'42',unit:'USD'}},{accounts}).nativeValuation,null);
});
