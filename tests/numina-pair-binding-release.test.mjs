import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildPairBindingReleaseReceipt,
  pairBindingPayloadDigest,
  verifyPairBindingReleaseReceipt,
} from '../src/numina-pair-binding-release.js';
import { loadProtocol } from '../src/numina-protocol-verify.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const protocol = loadProtocol(join(root, 'numina-protocol.json'));
const release = {
  gitMainCommit: '7affea29a6ccc5a9d5c128fcd1ce3473a5ea41d4',
  workerVersion: 'v328',
  workerVersionId: '9dc3d866-369b-4d0d-ae36-d89d20ee492f',
  workerDeploymentId: '33298f5e-9c2b-4cbd-9e68-472e9a91ca1a',
  productionVersion: '5.0.0',
  runtime: '2.0.0-rc27',
  executedAtUtc: '2026-12-24T18:09:00Z',
};

test('release pair-binding receipt builds and verifies unsigned', () => {
  const receipt = buildPairBindingReleaseReceipt({ protocol, release });
  assert.equal(receipt.payload.pair.sourcePairProof, false);
  assert.equal(receipt.payload.pair.engineeringValidationPerformed, false);
  assert.equal(receipt.payload.pair.universalPairAttribution, 'unresolved');
  assert.equal(receipt.payload.pair.coauthorConsent, false);
  assert.equal(receipt.payload.signature.status, 'unsigned');
  assert.equal(receipt.payload.signature.authoritySignature, null);
  assert.equal(receipt.canonicalSha256, pairBindingPayloadDigest(receipt.payload));
  assert.deepEqual(verifyPairBindingReleaseReceipt(receipt, protocol), { ok: true, reasons: [] });
});

test('committed release receipt verifies against the pinned protocol', () => {
  const receipt = JSON.parse(
    readFileSync(join(root, 'release-evidence', 'pair-binding-release-5.0.0-rc27-2026-12-24.json'), 'utf8'),
  );
  assert.equal(receipt.payload.release.gitMainCommit, release.gitMainCommit);
  assert.equal(receipt.payload.release.workerVersion, 'v328');
  assert.deepEqual(verifyPairBindingReleaseReceipt(receipt, protocol), { ok: true, reasons: [] });
});

test('tampering with limits, attribution, or release fails closed', () => {
  const receipt = buildPairBindingReleaseReceipt({ protocol, release });
  for (const mutate of [
    (p) => { p.pair.sourcePairProof = true; },
    (p) => { p.pair.engineeringValidationPerformed = true; },
    (p) => { p.pair.universalPairAttribution = 'settled'; },
    (p) => { p.pair.coauthorConsent = true; },
    (p) => { p.release.gitMainCommit = '0'.repeat(40); },
    (p) => { p.signature.authoritySignature = '00'; },
  ]) {
    const copy = JSON.parse(JSON.stringify(receipt));
    mutate(copy.payload);
    copy.canonicalSha256 = pairBindingPayloadDigest(copy.payload);
    assert.equal(verifyPairBindingReleaseReceipt(copy, protocol, release).ok, false);
  }
});

test('ceremony refuses overstated protocol limits', () => {
  const overstated = JSON.parse(JSON.stringify(protocol));
  overstated.pair.sourcePairProof = true;
  assert.throws(() => buildPairBindingReleaseReceipt({ protocol: overstated, release }), /sourcePairProof/);
});
