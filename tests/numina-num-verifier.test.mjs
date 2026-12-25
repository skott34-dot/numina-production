// numina-num-verifier.test.mjs — offline verifier + tamper tests.
// Each tamper must fail the exact named check. Build-and-test ONLY.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyNumBundle, formatNumReport } from '../src/numina-num-verifier.js';
import {
  buildNumFixture,
  numBundleDigest,
  runNumSimulation,
} from '../src/numina-num-simulation.js';
import { computeRecordId } from '../src/numina-num-schema.js';

function freshBundle() {
  return JSON.parse(JSON.stringify(buildNumFixture()));
}

function failedChecks(bundle) {
  return verifyNumBundle(bundle).checks
    .filter((c) => c.status === 'fail')
    .map((c) => c.name);
}

// Re-bind recordId after tampering content, so the shape check
// passes and the targeted semantic check is what catches it.
function rebind(record) {
  const { signature, recordId, ...content } = record;
  record.recordId = computeRecordId(content);
  return record;
}

test('shipped fixture verifies PASS and matches the builder', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('../fixtures/num-token-verification-fixture.json', import.meta.url), 'utf8'),
  );
  const result = verifyNumBundle(fixture);
  assert.equal(result.ok, true, formatNumReport(result));
  assert.equal(result.checks.length, 13);
  assert.equal(numBundleDigest(fixture), numBundleDigest(buildNumFixture()));
});

test('simulation bundle verifies PASS', () => {
  const { bundle } = runNumSimulation({ seed: 'verifier-test', rounds: 18, actorCount: 8 });
  assert.equal(verifyNumBundle(bundle).ok, true);
});

test('tampered claimed totals fail conservation', () => {
  const bundle = freshBundle();
  bundle.claimedTotals.heldUnits = '1';
  assert.deepEqual(failedChecks(bundle), ['conservation']);
});

test('tampered fee amount fails fee-math (and signature)', () => {
  const bundle = freshBundle();
  const payment = bundle.records.find((r) => r.kind === 'utility-payment');
  payment.amountUnits = '999';
  rebind(payment);
  const failed = failedChecks(bundle);
  assert.ok(failed.includes('fee-math'), failed.join(','));
});

test('tampered burn split fails fee-math', () => {
  const bundle = freshBundle();
  const payment = bundle.records.find((r) => r.kind === 'utility-payment');
  payment.burnUnits = '0';
  payment.providerUnits = payment.amountUnits;
  rebind(payment);
  assert.ok(failedChecks(bundle).includes('fee-math'));
});

test('forged signature fails signatures', () => {
  const bundle = freshBundle();
  const record = bundle.records[0];
  record.signature = (record.signature.startsWith('0') ? '1' : '0') + record.signature.slice(1);
  assert.ok(failedChecks(bundle).includes('signatures'));
});

test('dropped record fails sequence-order', () => {
  const bundle = freshBundle();
  bundle.records.splice(3, 1);
  assert.ok(failedChecks(bundle).includes('sequence-order'));
});

test('duplicated slash proof fails bond-integrity', () => {
  const bundle = freshBundle();
  const slash = bundle.records.find((r) => r.kind === 'slash');
  assert.ok(slash, 'fixture must contain a slash');
  const copy = JSON.parse(JSON.stringify(slash));
  copy.sequence = bundle.records.length + 1;
  rebind(copy);
  bundle.records.push(copy);
  assert.ok(failedChecks(bundle).includes('bond-integrity'));
});

test('early release fails bond-integrity', () => {
  const bundle = freshBundle();
  const release = bundle.records.find((r) => r.kind === 'release');
  assert.ok(release, 'fixture must contain a release');
  release.releasedAt = '2026-12-12T00:00:01.000Z';
  rebind(release);
  assert.ok(failedChecks(bundle).includes('bond-integrity'));
});

test('definition tamper fails token-definition/canonical binding', () => {
  const bundle = freshBundle();
  bundle.definition.feeBurnBps = 0;
  const failed = failedChecks(bundle);
  assert.ok(
    failed.includes('canonical-bytes') || failed.includes('token-id') || failed.includes('token-definition'),
    failed.join(','),
  );
});

test('authority status tamper fails authority-status', () => {
  const bundle = freshBundle();
  bundle.records[0].authorityStatus = 'conferred';
  rebind(bundle.records[0]);
  assert.ok(failedChecks(bundle).includes('authority-status'));
});

test('structurally unusable bundle fails bundle-shape, never throws', () => {
  assert.equal(verifyNumBundle(null).ok, false);
  assert.equal(verifyNumBundle({}).ok, false);
  assert.equal(verifyNumBundle({ definition: {}, records: 'no' }).ok, false);
});
