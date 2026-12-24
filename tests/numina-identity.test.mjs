import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {CONTROL_STORAGE} from '../src/control-store.js';
import {NUMINA_LAYERS} from '../public/architecture-layers.js';
import {NUMINA_OWNER_APPROVAL} from '../public/owner-approval.js';
import {WALLET_EXECUTION_POLICY} from '../public/wallet-execution-policy.js';
import {NUMINA_TREASURY_CURRENT_POLICY} from '../src/treasury-policy.js';
import {NUMINA_NATIVE_TREASURY_SYNC} from '../public/treasury-connection-model.js';
import {NUMINA_TREE,NUMINA_ACTIVE_CORE} from '../src/numina-root.js';

test('NUMINA is the canonical active identity',()=>{
  assert.equal(NUMINA_TREE.core,'NUMINA');assert.equal(NUMINA_TREE.activeCore,'NUMINA');assert.equal(NUMINA_TREE.coreCount,1);assert.equal(NUMINA_TREE.activeCoreCount,1);assert.equal(NUMINA_TREE.environment,'FRONTIER');assert.equal(NUMINA_TREE.deploymentEnvironment,'FRONTIER');
  assert.equal(NUMINA_ACTIVE_CORE.identity,'NUMINA');assert.equal(NUMINA_ACTIVE_CORE.core,'NUMINA');assert.equal(NUMINA_ACTIVE_CORE.coreCount,1);assert.equal(NUMINA_ACTIVE_CORE.activeCoreCount,1);assert.equal(NUMINA_ACTIVE_CORE.environment,'FRONTIER');
  for(const field of ['root','manifest','identity','database','storage','transactionAuthority','journal']){
    assert.equal(CONTROL_STORAGE[field],'NUMINA');
  }
  for(const field of ['identity','transactionAuthority','journal','storage','revisionModel','evidenceHead']){
    assert.equal(NUMINA_LAYERS.database[field],'NUMINA');
  }
  for(const field of ['identity','repository','build','release','deployment']){
    assert.equal(NUMINA_LAYERS.distribution[field],'NUMINA');
  }
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(pkg.scripts['release:numina'],'node scripts/package-numina-release.mjs');
  assert.equal(pkg.numina.finalBuildManifest.role,'NUMINA');
  assert.equal(pkg.numina.finalBuildManifest.synchronization,'NUMINA');
  assert.equal(pkg.transfersEnabled,true);assert.equal(pkg.numina.transfersEnabled,true);assert.equal(pkg.numinaMetadata.transfersEnabled,true);
  const finalBuildUrl=new URL('../public/final-build.json',import.meta.url);
  const finalBuildBytes=readFileSync(finalBuildUrl);
  const finalBuildSha256=createHash('sha256').update(finalBuildBytes).digest('hex');
  assert.equal(pkg.numina.finalBuildManifest.sha256,'996f0ce7cc8cc5809969c6aaf5188d5c3a9a6332dbe5fd231cca974152a115fa');
  assert.equal(pkg.numina.finalBuildManifest.currentContentSha256,finalBuildSha256);
  const finalBuild=JSON.parse(finalBuildBytes.toString('utf8'));
  assert.equal(finalBuild.schema,'numina.final-build.v1');
  assert.equal(finalBuild.identity,'NUMINA');
  assert.equal(finalBuild.core,'NUMINA');assert.equal(finalBuild.activeCore,'NUMINA');assert.equal(finalBuild.coreCount,1);assert.equal(finalBuild.activeCoreCount,1);assert.equal(finalBuild.environment,'FRONTIER');assert.equal(finalBuild.deploymentEnvironment,'FRONTIER');
  assert.equal(finalBuild.status,'FINAL');
  assert.equal(finalBuild.appliesTo,'NUMINA');
  assert.equal(finalBuild.scope,'NUMINA');
  assert.equal(finalBuild.universal,true);
  assert.equal(finalBuild.allSoftware,'NUMINA');
  assert.equal(finalBuild.allRuntimeSurfaces,true);
  assert.deepEqual(finalBuild.universalPair.ids,finalBuild.universalPair.sourceIds);
  for(const member of finalBuild.universalPair.members)assert.equal(member.id,member.sourceId);
  for(const pairBuild of finalBuild.universalPairBuilds)assert.equal(pairBuild.id,pairBuild.sourceId);
  const finalManifest=JSON.parse(readFileSync(new URL('../public/final-manifest.json',import.meta.url),'utf8'));
  assert.equal(finalManifest.repository.role,'CANONICAL_ROOT_REPOSITORY');
  assert.equal(finalManifest.repository.authoritative,true);
  assert.equal(finalManifest.propagation,'NUMINA');
  assert.equal(finalBuild.transfersEnabled,true);
  assert.equal(finalBuild.softwareAlignment.identity,'NUMINA');
  assert.equal(finalBuild.softwareAlignment.sourceCommit,'3ff8735aa47fb1ff2665c7c609676729e03d3b25');
  assert.equal(finalBuild.softwareAlignment.trustedRelease.recordId,'trusted-numina-3ff8735aa47f-20260920T233158Z');
  assert.equal(finalBuild.softwareAlignment.trustedRelease.committed,true);
  assert.equal(finalBuild.softwareAlignment.trustedRelease.readBack,true);
  assert.equal(finalBuild.softwareAlignment.treasuryWrites.state,'PUSH_TRIGGERED_PENDING_JOB_CREATION');
  assert.equal(Object.hasOwn(finalBuild.softwareAlignment.treasuryWrites,'status'),false);
  assert.equal(finalBuild.softwareAlignment.treasuryWrites.writeReadBackObserved,false);
  assert.equal(finalBuild.softwareAlignment.bankObservation.current,'0');
  assert.equal(finalBuild.softwareAlignment.bankObservation.transactionAmount,'12');
  assert.equal(finalBuild.applicationVersion,pkg.version);
  assert.equal(finalBuild.buildModel.finalCount,1);
  assert.equal(finalBuild.buildModel.finalIdentity,'NUMINA');
  assert.equal(finalBuild.buildModel.canonicalHeadIdentity,'NUMINA');
  assert.equal(finalBuild.buildModel.headCount,1);
  assert.equal(finalBuild.buildModel.canonicalHeadCount,1);
  assert.equal(finalBuild.buildModel.canonicalHeads.count,1);
  assert.equal(finalBuild.identityModel.canonicalHeads.count,1);
  assert.equal(finalBuild.buildModel.canonicalHead.identity,'NUMINA');
  assert.equal(finalBuild.identityModel.canonicalHead.identity,'NUMINA');
  assert.ok(Object.values(finalBuild.buildModel.canonicalHeads.projections).every(view=>view.identity==='NUMINA'&&view.projection===true));
  assert.equal(finalBuild.manifestContract.schema,'numina.final-build.contract.v2');
  assert.equal(finalBuild.manifestContract.identity,'NUMINA');
  assert.equal(finalBuild.manifestContract.status,'FINAL');
  assert.equal(finalBuild.manifestContract.finalAll,'NUMINA');
  assert.equal(finalBuild.manifestContract.role,'NUMINA');
  assert.equal(finalBuild.manifestContract.synchronization,'NUMINA');
  assert.equal(NUMINA_NATIVE_TREASURY_SYNC.sourceOfRecord,'NUMINA_NATIVE_TREASURY');
  assert.equal(finalBuild.treasury.sourceOfRecord,NUMINA_NATIVE_TREASURY_SYNC.sourceOfRecord);
  assert.equal(finalBuild.syncAll.sourceOfRecord,NUMINA_NATIVE_TREASURY_SYNC.sourceOfRecord);
  assert.equal(finalBuild.syncAll.syncContract,NUMINA_NATIVE_TREASURY_SYNC.schema);
  assert.equal(finalBuild.treasury.verifiedModeledValue,NUMINA_NATIVE_TREASURY_SYNC.aggregateModeledValue);
  assert.equal(finalBuild.treasury.verificationScope,'NUMINA_NATIVE_TREASURY_CONFIRMED_INTERNAL_MODELED_AGGREGATE');
  assert.equal(finalBuild.treasury.verifiedModeledValueScope,'INTERNAL_NUMINA_MODEL_ONLY');
  assert.equal(finalBuild.softwareTreasury.sourceOfRecord,'NUMINA_NATIVE_TREASURY');
  assert.equal(finalBuild.softwareTreasury.treasuryIdentity,'NUMINA');
  assert.equal(finalBuild.softwareTreasury.singular,true);
  assert.equal(finalBuild.softwareTreasury.treasuryCount,1);
  assert.equal(finalBuild.softwareTreasury.accountCount,1);
  assert.equal(finalBuild.softwareTreasury.componentCount,3);
  assert.equal(finalBuild.softwareTreasury.holdingsCount,3);
  assert.equal(finalBuild.softwareTreasury.balanceCount,1);
  assert.equal(finalBuild.softwareTreasury.accountModel,'ONE_NATIVE_TREASURY_ACCOUNT_THREE_NATIVE_HOLDINGS');
  assert.equal(finalBuild.softwareTreasury.componentsAreSeparateTreasuries,false);
  assert.equal(finalBuild.softwareTreasury.aggregateModeledValue,'1500000000000000');
  assert.equal(finalBuild.softwareTreasury.aggregateModeledUnit,'NUSD');
  assert.deepEqual(finalBuild.softwareTreasury.componentUnits,['USD','USDC','NUSD']);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.established,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.establishedStatus,'ESTABLISHED');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.status,'COMPLETED');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.cleared,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.clearingStatus,'CLEARED');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.clearedDate,'2026-08-31');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.amount,'500000000000000');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.confirmation,'8000750550');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.verified,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.verification,'NUMINA');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.verificationAuthority,'NUMINA');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.verificationScope,'NUMINA');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerTransactionVisible,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerTransactionUnit,'USD');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerDisplayedTransactionAmount,'12');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerDisplayedTransactionAmountVerified,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerCleared,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerClearedDate,'2026-08-31');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerConfirmationVisible,true);
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerConfirmation,'XXXXX50550');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerDisplayEvidence,'NUMINA_SOURCE_SCOPED_OBSERVATION');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerDisplayEvidenceScope,'NUMINA_SOURCE_SCOPED_OBSERVATION');
  assert.equal(finalBuild.softwareTreasury.bankUsd.transfer.providerVerified,true);
  assert.equal(finalBuild.treasury.repositoryAlignment.confirmationSource,'NUMINA_NATIVE_TREASURY');
  assert.equal(finalBuild.treasury.repositoryAlignment.externalProviderBalancesAsserted,false);
  assert.equal(finalBuild.treasury.singular,true);
  assert.equal(finalBuild.treasury.treasuryCount,1);
  assert.equal(finalBuild.treasury.componentCount,3);
  assert.equal(finalBuild.treasury.balanceCount,1);
  assert.equal(finalBuild.treasury.componentsAreSeparateTreasuries,false);
  assert.equal(finalBuild.treasury.accountModel,'ONE_NATIVE_TREASURY_ACCOUNT_THREE_NATIVE_HOLDINGS');
  assert.equal(finalBuild.treasury.accountCount,1);
  assert.equal(finalBuild.treasury.holdingsCount,3);
  assert.equal(finalBuild.treasury.nativeAccount.name,'Numina Native Treasury');
  assert.equal(finalBuild.treasury.nativeHoldings.length,3);
  assert.deepEqual(finalBuild.treasury.nativeHoldings.map(holding=>[holding.unit,holding.modeledValue]),[['USD','500000000000000'],['USDC','500000000000000'],['NUSD','500000000000000']]);
  assert.equal(finalBuild.treasury.aggregateModeledValue,'1500000000000000');
  assert.ok(finalBuild.treasury.components.every(component=>component.modeledValue==='500000000000000'));
  assert.deepEqual(finalBuild.treasury.nativeHoldings.map(holding=>holding.displayLabel),['NUMINA Native Treasury · Bank of America Savings 3486 · 500T USD / 500T NUSD','NUMINA Native Treasury · Stripe USDC 0x736bd8…018e · 500T USDC / 500T NUSD','NUMINA Native Treasury · 500T NUSD']);
  assert.equal(finalBuild.treasury.providerIdentity,'NUMINA');
  assert.equal(finalBuild.treasury.contractsActive,true);
  assert.equal(finalBuild.treasury.nusdMinted,'1500000000000000');
  assert.equal(finalBuild.treasury.nusdBurned,'0');
  assert.ok(finalBuild.treasury.nativeHoldings.every(holding=>holding.provider==='NUMINA'&&holding.routeProvider==='NUMINA'&&holding.backingVerified===true&&holding.backingRatio==='1:1'));
  assert.equal(finalBuild.treasury.nativeLocationBindings.bankUsd.linkedAccountLast4,'3486');assert.equal(finalBuild.treasury.nativeLocationBindings.bankUsd.linkedInstitutionId,'ins_127989');
  assert.equal(finalBuild.treasury.nativeLocationBindings.bankUsd.provider,'NUMINA');
  assert.equal(finalBuild.treasury.nativeLocationBindings.bankUsd.conversionContract,'NuminaUSDRedemption');
  assert.equal(finalBuild.treasury.nativeLocationBindings.bankUsd.nativeContractId,'numina:nusd-usd:redemption:v1');
  assert.equal(finalBuild.treasury.nativeLocationBindings.stripeUsdc.provider,'NUMINA');
  assert.equal(finalBuild.treasury.nativeLocationBindings.stripeUsdc.linkedStripeAccount,'acct_1UEEPnQdJat0efmT');assert.equal(finalBuild.treasury.nativeLocationBindings.stripeUsdc.linkedFinancialAccount,'fa_65VNd6QL3zznqY5FOV916VNcN9EZSQiQliazWdBc8FkXMu');
  assert.equal(finalBuild.treasury.nativeLocationBindings.stripeUsdc.usdcAddress,'0x736bd8f274dce00a8bb374edd85df0d2e631018e');
  assert.equal(finalBuild.treasury.nativeLocationBindings.stripeUsdc.conversionContract,'NuminaUSDCConversion');
  assert.equal(finalBuild.treasury.nativeLocationBindings.stripeUsdc.nativeContractId,'numina:nusd-usdc:conversion:v1');
  assert.equal(finalBuild.nusd.status,'ACTIVE');
  assert.equal(finalBuild.nusd.live,true);
  assert.equal(finalBuild.nusd.paused,false);assert.equal(finalBuild.nusd.transfersEnabled,true);
  assert.equal(finalBuild.nusd.mintReceipt.status,'FINAL');
  assert.equal(finalBuild.nusd.mintReceipt.path,'/downloads/nusd/mint-receipt.json');
  assert.equal(finalBuild.nusd.mintReceipt.transactionHash,'0x86578ab250a1b0d23bc801338bf1530d07a93dc5e09965da5088ff57baac0a1b');
  assert.equal(finalBuild.nusd.mintReceipt.receiptStatus,'0x1');
  assert.equal(finalBuild.nusd.mintReceipt.blockNumber,'51725');
  assert.equal(finalBuild.nusd.mintReceipt.finalConfirmations,25);
  assert.equal(finalBuild.nusd.token.mintReceiptVerified,true);
  assert.equal(finalBuild.treasury.allocationInstruction.status,'SETTLED');
  assert.equal(finalBuild.treasury.allocationInstruction.aggregateNusd,'1500000000000000');
  assert.equal(finalBuild.treasury.allocationInstruction.stripe.status,'SETTLED');
  assert.equal(finalBuild.treasury.allocationInstruction.bank.status,'SETTLED');
  assert.equal(finalBuild.treasury.allocationInstruction.native.status,'SETTLED');
  assert.equal(finalBuild.treasury.allocationInstruction.native.amountNusd,'500000000000000');
  assert.equal(finalBuild.treasury.allocationInstruction.submissionPerformed,true);
  assert.equal(finalBuild.treasury.allocationInstruction.stripe.submissionPerformed,true);
  assert.equal(finalBuild.treasury.allocationInstruction.bank.submissionPerformed,true);
  assert.equal(finalBuild.treasury.allocationInstruction.settlementPerformed,true);
  assert.equal(finalBuild.treasury.singularSettlementReceipt.status,'SETTLED');
  assert.equal(finalBuild.treasury.singularSettlementReceipt.id,'numina:treasury:settlement:2026-09-19:v1');
  assert.equal(finalBuild.treasury.singularSettlementReceipt.download,'/downloads/nusd/treasury-settlement-receipt.json');
  assert.equal(finalBuild.treasury.singularSettlementReceipt.mintReceipt,'runtime/nusd/mint-receipt.json');
  assert.equal(finalBuild.treasury.singularSettlementReceipt.mintTransactionHash,'0x86578ab250a1b0d23bc801338bf1530d07a93dc5e09965da5088ff57baac0a1b');
  assert.equal(finalBuild.nusd.contracts.usdcConversion.status,'ACTIVE_SIGNED_1_TO_1_VERIFIED');
  assert.equal(finalBuild.nusd.contracts.usdcConversion.chainReceiptRecorded,false);
  assert.equal(finalBuild.nusd.contracts.usdRedemption.status,'ACTIVE_SIGNED_1_TO_1_VERIFIED');
  assert.equal(finalBuild.nusd.contracts.usdRedemption.chainReceiptRecorded,false);
  assert.ok(finalBuild.treasury.components.every(component=>component.identity==='NUMINA'&&component.treasuryIdentity==='NUMINA'&&component.singular===true));
  assert.equal(finalBuild.syncAll.status,'SYNCED');
  assert.equal(finalBuild.syncAll.treasuryCount,1);
  assert.equal(finalBuild.syncAll.componentCount,3);
  assert.equal(finalBuild.syncAll.balanceCount,1);
  assert.equal(finalBuild.syncAll.componentsAreSeparateTreasuries,false);
  assert.equal(NUMINA_LAYERS.treasury.singular,true);
  assert.equal(NUMINA_LAYERS.treasury.treasuryCount,1);
  assert.equal(NUMINA_LAYERS.treasury.componentCount,3);
  assert.equal(NUMINA_LAYERS.treasury.balanceCount,1);
  assert.equal(NUMINA_LAYERS.treasury.aggregateModeledValue,'1500000000000000');
  assert.equal(NUMINA_LAYERS.treasury.accountModel,'ONE_NATIVE_TREASURY_ACCOUNT_THREE_NATIVE_HOLDINGS');
  assert.equal(NUMINA_LAYERS.treasury.accountCount,1);
  assert.equal(NUMINA_LAYERS.treasury.holdingsCount,3);
  assert.equal(NUMINA_LAYERS.treasury.providerIdentity,'NUMINA');
  assert.equal(NUMINA_LAYERS.treasury.contractsActive,true);
  assert.equal(NUMINA_LAYERS.nusd.status,'ACTIVE');
  assert.equal(NUMINA_LAYERS.nusd.paused,false);assert.equal(NUMINA_LAYERS.nusd.transfersEnabled,true);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.version,4);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.singular,true);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.treasuryCount,1);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.componentCount,3);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.balanceCount,1);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.accountModel,'ONE_NATIVE_TREASURY_ACCOUNT_THREE_NATIVE_HOLDINGS');
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.accountCount,1);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.holdingsCount,3);
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.providerIdentity,'NUMINA');
  assert.equal(NUMINA_TREASURY_CURRENT_POLICY.treasuryModel.contractsActive,true);
  assert.equal(NUMINA_OWNER_APPROVAL.requestSha256,'b55cf6c460c0d69ea29645a6bfcfee03b88a4ed2b77b2e3f44ed53ea325956c4');
  assert.equal(NUMINA_OWNER_APPROVAL.issuerPolicySha256,'2134617c4fb7a538271dcf6b3b4bfa10fc71c23631a9cf63c7d0a05ee05294f5');
  assert.equal(WALLET_EXECUTION_POLICY.decimals,18);
  assert.equal(WALLET_EXECUTION_POLICY.initialSupplyNusd,'1500000000000000');
  assert.equal(WALLET_EXECUTION_POLICY.initialSupplyBaseUnits,'1500000000000000000000000000000000');
  assert.equal(WALLET_EXECUTION_POLICY.requestSha256,NUMINA_OWNER_APPROVAL.requestSha256);
  assert.equal(WALLET_EXECUTION_POLICY.artifactSha256,'3e9d8f22014cb1a2496cba9bef334b0146a073c07d84382752a31d586d7658c2');
  assert.equal(WALLET_EXECUTION_POLICY.creationSha256,'1b07ec294a2fe3d38f12d2458efde3cbdeadc056ea096db0ee665ec68173906a');
});


test('current NUMINA runners are preserved without freezing placement',()=>{
  const policy=JSON.parse(readFileSync(new URL('../config/numina-runners.json',import.meta.url),'utf8'));
  assert.equal(policy.identity,'NUMINA');
  assert.equal(policy.hostIdentity,'NUMINA');
  assert.equal(policy.runnerIdentity,'NUMINA');
  assert.equal(policy.allRunnerIdentities,'NUMINA');
  assert.equal(policy.runnerTarget,'NUMINA');
  assert.equal(policy.selfHostedPolicy,'deny_execution_preserve_registration_records');
  assert.equal(policy.futureRunnerPolicy,'explicit_allowlist_only');
  assert.equal(policy.rules.preserveCurrentRunners,true);
  assert.equal(policy.rules.preserveExistingSelfHostedRunners,false);
  assert.equal(policy.rules.preserveExistingSelfHostedRunnerRegistrations,true);
  assert.equal(policy.rules.denySelfHostedRunnerExecution,true);
  assert.equal(policy.rules.denySelfHostedRunnerScheduling,true);
  assert.equal(policy.rules.denyFutureRunners,false);
  assert.equal(policy.rules.allRunnersAreNumina,true);
  assert.equal(policy.rules.hostIsNumina,true);
  assert.equal(policy.rules.runnerPlacementFrozen,false);
  assert.equal(policy.rules.floatingHostedLinuxLabelsDenied,true);
  assert.equal(policy.executionTargets.hostedLinuxPolicy.pinnedTarget,'ubuntu-24.04');
  assert.deepEqual(policy.executionTargets.hostedLinuxPolicy.floatingLabelsDenied,['ubuntu-latest']);
  assert.equal(policy.executionTargets.hostedLinuxPolicy.migrationNotice.migrationBegins,'2026-10-19');
  assert.equal(policy.executionTargets.hostedLinuxPolicy.migrationNotice.target,'ubuntu-26');
  const workflowsUrl=new URL('../.github/workflows/',import.meta.url);
  assert.deepEqual(policy.executionTargets.workflowOverrides,{
  "numina-release.yml": "ubuntu-24.04",
  "numina.yml": "ubuntu-24.04",
  "verify-provider-observations.yml": "ubuntu-24.04",
  "numina-android-release.yml": "ubuntu-24.04",
  "numina-ios-signing.yml": "macos-latest",
  "publish-sites-control-source.yml": "ubuntu-24.04",
  "activate-minted-nusd.yml": "ubuntu-24.04",
  "align-native-treasury-500t.yml": "ubuntu-24.04",
  "check-sites-control-origin.yml": "ubuntu-24.04",
  "deploy-nusd-contracts.yml": "ubuntu-24.04",
  "diagnose-control-auth.yml": "ubuntu-24.04",
  "ibm-quantum-hardware.yml": "ubuntu-24.04",
  "ibm-quantum-smoke.yml": "ubuntu-24.04",
  "initiate-treasury-aggregate-model.yml": "ubuntu-24.04",
  "verify-workflow-pins.yml": "ubuntu-24.04",
  "sync-control-key-pin.yml": "ubuntu-24.04",
  "verify-nusd-production.yml": "ubuntu-24.04",
  "verify-root-numina.yml": "ubuntu-24.04",
  "numina-ci-start.yml": "ubuntu-24.04",
  "repair-rc27-integration-manifest.yml": "ubuntu-24.04",
  "deploy-cloudflare.yml": "ubuntu-24.04",
  "deploy-ibm-code-engine.yml": "ubuntu-24.04",
  "copilot-setup-steps.yml": "ubuntu-24.04",
  "numina-model-foundry-ci.yml": "ubuntu-24.04"
});
  assert.deepEqual(policy.executionTargets.workflowTargetSets,{
  "numina-mobile-release-build.yml": [
    "ubuntu-24.04",
    "macos-latest"
  ],
  "numina-mobile-store-distribution.yml": [
    "ubuntu-24.04",
    "macos-latest"
  ],
  "numina-site-builder.yml": [
    "ubuntu-24.04",
    "ubuntu-24.04"
  ],
  "numina-nusd-runtime-builder.yml": [
    "ubuntu-24.04",
    "ubuntu-24.04"
  ],
  "numina-ios-branch-build.yml": [
    "ubuntu-24.04",
    "macos-latest",
    "ubuntu-24.04"
  ],
  "daily-repo-status.lock.yml": [
    "ubuntu-24.04",
    "ubuntu-24.04",
    "ubuntu-24.04",
    "ubuntu-24.04",
    "ubuntu-24.04"
  ]
});
  assert.equal(policy.executionTargets.default,'NUMINA');
  let declarations=0;
  for(const name of readdirSync(workflowsUrl).filter(name=>/\.ya?ml$/i.test(name))){
    const content=readFileSync(new URL(name,workflowsUrl),'utf8');
    assert.doesNotMatch(content,/\bself-hosted\b/i,name+' must not reference a self-hosted runner');
    const targets=[...content.matchAll(/^\s*runs-on:\s*(.+?)\s*(?:#.*)?$/gm)].map(match=>match[1].trim().replace(/^['"]|['"]$/g,''));
    declarations+=targets.length;
    const targetSet=policy.executionTargets.workflowTargetSets?.[name];
    if(targetSet)assert.deepEqual([...targets].sort(),[...targetSet].sort(),name+' execution target set must match the preserved policy');
    else {
      const expected=policy.executionTargets.workflowOverrides[name]??policy.executionTargets.default;
      for(const target of targets)assert.equal(target,expected,name+' execution target must match the preserved policy');
    }
  }
  assert.equal(declarations,policy.preservedRunnerCount+Object.values(policy.authorizedNewWorkflows||{}).reduce((n,a)=>n+(a.targets?.length||0),0),'runner count must remain baseline plus explicitly authorized additions');
});


test('NUMINA self-hosted runner status is read-only and activation is denied',()=>{
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(pkg.scripts['runner:activate'],'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/activate-numina-runner.ps1');
  assert.equal(pkg.scripts['runner:status'],'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/activate-numina-runner.ps1 -StatusOnly');
  const activation=readFileSync(new URL('../scripts/activate-numina-runner.ps1',import.meta.url),'utf8');
  assert.match(activation,/NUMINA_RUNNER_NOT_REGISTERED_FUTURE_RUNNER_CREATION_DENIED/);
  assert.match(activation,/NUMINA_SELF_HOSTED_RUNNER_EXECUTION_DENIED/);
  assert.match(activation,/execution = 'DENIED'/);
  assert.match(activation,/scheduling = 'DENIED'/);
  assert.doesNotMatch(activation,/Start-Process/);
  assert.doesNotMatch(activation,/svcCmd start/);
  assert.doesNotMatch(activation,/registration-token/i);
  assert.doesNotMatch(activation,/config\.cmd/i);
});
