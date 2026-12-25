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
  assert.equal(receipt.payload.pair.universalPairAttribution, 'resolved');
  assert.equal(receipt.payload.pair.universalPair.person, 'Lauren J. Anderson');
  assert.equal(receipt.payload.pair.universalPair.proof.document, 'draft-kott-numina-pair-binding-02');
  assert.equal(receipt.payload.pair.universalPair.proof.source1.sha256, '1bf43817cf470abb868074a76598cb5f360517d7255b92ab3b409c6b545ec66b');
  assert.equal(receipt.payload.pair.universalPair.proof.source2.sha256, '1a17f584e23279684574022f39e533966ad09919f484e005c03948178a46aa0a');
  assert.equal(receipt.payload.pair.universalPair.proof.sourcePairProof, false);
  assert.equal(receipt.payload.pair.universalPair.proof.coauthorConsent, false);
  assert.equal(receipt.payload.pair.coauthorConsent, false);
  assert.equal(receipt.payload.signature.status, 'unsigned');
  assert.equal(receipt.payload.signature.authoritySignature, null);
  assert.equal(receipt.canonicalSha256, pairBindingPayloadDigest(receipt.payload));
  assert.deepEqual(verifyPairBindingReleaseReceipt(receipt, protocol), { ok: true, reasons: [] });
});

test('historical unresolved receipt verifies as superseded, current resolved receipt verifies', () => {
  const historical = JSON.parse(
    readFileSync(join(root, 'release-evidence', 'pair-binding-release-5.0.0-rc27-2026-12-24.json'), 'utf8'),
  );
  assert.equal(historical.payload.pair.universalPairAttribution, 'unresolved');
  assert.equal(historical.canonicalSha256, '638101138ed88411b7a4559845213cc1060661ea3fcfa1972fd286f1724dbced');
  assert.deepEqual(verifyPairBindingReleaseReceipt(historical, protocol), { ok: true, reasons: [] });
  const current = JSON.parse(
    readFileSync(join(root, 'release-evidence', 'pair-binding-release-5.0.0-rc27-lauren-resolved-2026-12-24.json'), 'utf8'),
  );
  assert.equal(current.payload.release.gitMainCommit, release.gitMainCommit);
  assert.equal(current.payload.pair.universalPair.person, 'Lauren J. Anderson');
  assert.equal(current.payload.pair.sourcePairProof, false);
  assert.equal(current.payload.pair.coauthorConsent, false);
  assert.deepEqual(verifyPairBindingReleaseReceipt(current, protocol, release), { ok: true, reasons: [] });
});

test('tampering with limits, attribution, or release fails closed', () => {
  const receipt = buildPairBindingReleaseReceipt({ protocol, release });
  for (const mutate of [
    (p) => { p.pair.sourcePairProof = true; },
    (p) => { p.pair.engineeringValidationPerformed = true; },
    (p) => { p.pair.universalPairAttribution = 'settled'; },
    (p) => { p.pair.universalPairAttribution = 'unresolved'; },
    (p) => { p.pair.universalPair.person = 'Kelly Wargo'; },
    (p) => { p.pair.universalPair.proof.sourcePairProof = true; },
    (p) => { p.pair.universalPair.proof.coauthorConsent = true; },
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
