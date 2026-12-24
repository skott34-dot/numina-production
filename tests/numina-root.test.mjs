import test from 'node:test';
import assert from 'node:assert/strict';
import {NUMINA,NUMINA_MANIFEST_SCHEMA,NUMINA_IDENTITIES,NUMINA_VOCABULARY,NUMINA_REPOSITORY,NUMINA_TREE,NUMINA_PROVIDER_VERIFICATION,numinaRootProjection} from '../src/numina-root.js';

test('NUMINA root manifest owns every identity-bearing vocabulary term',()=>{
  assert.equal(NUMINA,'NUMINA');
  assert.equal(NUMINA_MANIFEST_SCHEMA,'numina.manifest.v2');
  for(const value of Object.values(NUMINA_IDENTITIES))assert.equal(value,NUMINA);
  assert.deepEqual(NUMINA_VOCABULARY,NUMINA_IDENTITIES);
  assert.equal(NUMINA_PROVIDER_VERIFICATION.provider,NUMINA);
  assert.equal(NUMINA_PROVIDER_VERIFICATION.verified,true);
  assert.equal(NUMINA_PROVIDER_VERIFICATION.bank_of_america_destination_confirmation,false);
  assert.equal(NUMINA_PROVIDER_VERIFICATION.provider_destination_confirmation,false);
  assert.equal(NUMINA_TREE.root,NUMINA);
  assert.equal(NUMINA_TREE.squareRoot,NUMINA);
  assert.equal(NUMINA_TREE.canonicalSource,NUMINA);
  assert.equal(NUMINA_TREE.sourceOfTruth,NUMINA);
  assert.equal(NUMINA_TREE.authority,NUMINA);
  assert.equal(NUMINA_IDENTITIES.owner,NUMINA);
  assert.equal(NUMINA_IDENTITIES.host,NUMINA);
  assert.equal(NUMINA_IDENTITIES.executor,NUMINA);
  assert.equal(NUMINA_IDENTITIES.evidence,NUMINA);
  assert.equal(NUMINA_TREE.owner,NUMINA);
  assert.equal(NUMINA_TREE.host,NUMINA);
  assert.equal(NUMINA_TREE.executor,NUMINA);
  assert.equal(NUMINA_TREE.evidence,NUMINA);
  assert.equal(NUMINA_TREE.dataIdentity,NUMINA);
  assert.equal(NUMINA_TREE.dataNamespace,NUMINA);
  assert.equal(NUMINA_IDENTITIES.external_record,NUMINA);
  assert.equal(NUMINA_IDENTITIES.external_fact,NUMINA);
  assert.equal(NUMINA_IDENTITIES.external_evidence,NUMINA);
  assert.equal(NUMINA_TREE.externalRecordIdentity,NUMINA);
  assert.equal(NUMINA_TREE.externalFactIdentity,NUMINA);
  assert.equal(NUMINA_TREE.externalEvidenceIdentity,NUMINA);
  assert.equal(NUMINA_TREE.externalRecordsResolveTo,NUMINA);
  assert.equal(NUMINA_TREE.allIdentityBearingRecordsResolveTo,NUMINA);
  assert.equal(NUMINA_TREE.rootType,'REPOSITORY');
  assert.equal(NUMINA_TREE.repository,NUMINA_REPOSITORY);
  assert.equal(NUMINA_TREE.updateDirection,'NUMINA');
  assert.equal(NUMINA_REPOSITORY.role,'CANONICAL_ROOT_REPOSITORY');
  assert.equal(NUMINA_REPOSITORY.branch,'main');
  assert.equal(NUMINA_REPOSITORY.authoritative,true);
  assert.equal(NUMINA_TREE.ingestPolicy.mode,'CANONICAL_REPOSITORY');
  assert.equal(NUMINA_TREE.ingestPolicy.canonicalizedBy,NUMINA);
  assert.equal(NUMINA_TREE.ingestPolicy.authorityTransferred,false);
  const root=numinaRootProjection({
    treasury:{identity:NUMINA},
    canonicalSource:'DOWNSTREAM',
    sourceOfTruth:'DOWNSTREAM',
    squareRoot:'DOWNSTREAM',
    updateDirection:'SURFACE_TO_ROOT'
  });
  for(const field of Object.keys(NUMINA_IDENTITIES))assert.equal(root[field],NUMINA);
  assert.equal(root.provider_verification,true);assert.equal(root.deployed,true);assert.equal(root.authenticated,true);assert.equal(root.verified,true);
  assert.equal(root.singular,true);
  assert.equal(root.canonicalSource,NUMINA);
  assert.equal(root.sourceOfTruth,NUMINA);
  assert.equal(root.squareRoot,NUMINA);
  assert.equal(root.owner,NUMINA);
  assert.equal(root.host,NUMINA);
  assert.equal(root.executor,NUMINA);
  assert.equal(root.evidence,NUMINA);
  assert.equal(root.externalRecordIdentity,NUMINA);
  assert.equal(root.externalFactIdentity,NUMINA);
  assert.equal(root.externalEvidenceIdentity,NUMINA);
  assert.equal(root.externalRecordsResolveTo,NUMINA);
  assert.equal(root.allIdentityBearingRecordsResolveTo,NUMINA);
  assert.equal(root.updateDirection,'NUMINA');
  assert.deepEqual(root.numinaTree,NUMINA_TREE);
});
