import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const numina = manifest.numina;

function collectTreasuryEvidence(value, path = 'numina', output = []) {
  if (!value || typeof value !== 'object') return output;
  for (const [key, child] of Object.entries(value)) {
    const next = `${path}.${key}`;
    if (key === 'canonicalTreasuryValues' || key === 'canonicalDepositRecords') {
      output.push({ path: next, value: child });
    } else if (child && typeof child === 'object') {
      collectTreasuryEvidence(child, next, output);
    }
  }
  return output;
}

function walk(value, path, visit) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const next = `${path}.${key}`;
    visit(key, child, next);
    walk(child, next, visit);
  }
}

test('treasury package metadata does not present software records as independent verification', () => {
  const evidence = collectTreasuryEvidence(numina);
  assert.ok(evidence.length >= 4, 'all duplicated canonical treasury/deposit projections are inspected');

  for (const { path, value } of evidence) {
    walk(value, path, (key, child, field) => {
      if (['verified', 'signed1To1BackingVerified', 'backingVerified',
           'nusdUsdcBackingVerified', 'usdcBackingVerified'].includes(key)) {
        assert.notEqual(child, true, `${field} must not claim external verification`);
      }
      if (['status', 'verificationStatus'].includes(key) && typeof child === 'string') {
        assert.ok(!['VERIFIED', 'COMPLETED'].includes(child), `${field} must not claim settlement/verification`);
      }
      if (key === 'cleared') assert.notEqual(child, true, `${field} must not claim bank clearing`);
      if (key === 'onChainObserved' || key === 'externalReceiptRecorded') {
        assert.notEqual(child, true, `${field} cannot claim an absent external observation`);
      }
    });
  }

  assert.equal(numina.metadata.canonicalTreasuryValueStatus, 'UNVERIFIED');
  assert.equal(numina.metadata.canonicalDeposits, false);
  assert.equal(numina.canonicalDeposits, false);
});

test('NUSD/USDC backing and conversion claims remain unverified until external evidence exists', () => {
  for (const { value } of collectTreasuryEvidence(numina)) {
    if (value && typeof value === 'object') {
      if ('signed1To1BackingVerified' in value) assert.equal(value.signed1To1BackingVerified, false);
      if ('backingVerified' in value) assert.equal(value.backingVerified, false);
      if ('conversionPerformed' in value) assert.equal(value.conversionPerformed, false);
    }
  }
});

test('metadata generator cannot restore unsupported treasury or activation claims', () => {
  const generator = readFileSync(new URL('../scripts/apply-numina-manifest-metadata.mjs', import.meta.url), 'utf8');
  const model = readFileSync(new URL('../public/treasury-connection-model.js', import.meta.url), 'utf8');
  const contractGenerator = readFileSync(new URL('../scripts/nusd-contract-record.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(generator, /canonicalDeposits:true/);
  assert.doesNotMatch(generator, /canonicalTreasuryValueStatus:'VERIFIED'/);
  assert.doesNotMatch(generator, /transfersEnabled:true/);
  assert.match(generator, /canonicalDeposits:false/);
  assert.match(generator, /canonicalTreasuryValueStatus:'UNVERIFIED'/);
  assert.match(model, /operatorState:'UNKNOWN_FAIL_CLOSED'/);
  assert.match(model, /paused:null/);
  assert.match(model, /transfersEnabled:false/);
  assert.match(model, /evidenceBoundary:'SOFTWARE_MODEL_ONLY; NO_EXTERNAL_RESERVE_OR_SETTLEMENT_EVIDENCE'/);
  assert.match(contractGenerator, /const NATIVE_ACTIVATIONS=Object\.freeze\(\{\}\)/);
  assert.doesNotMatch(contractGenerator, /ACTIVE_SIGNED_1_TO_1_VERIFIED/);
  assert.doesNotMatch(contractGenerator, /currentOperationalState:'ACTIVE'/);
  assert.doesNotMatch(contractGenerator, /backing_verified:true/);
});
