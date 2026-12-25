#!/usr/bin/env node
// Generate or verify the unsigned release pair-binding receipt.
// Usage:
//   node scripts/pair-binding-release.mjs generate
//   node scripts/pair-binding-release.mjs verify
// No private key is read, held, or needed. Signing is the Authority
// holder's act alone and is not performed here.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPairBindingReleaseReceipt,
  verifyPairBindingReleaseReceipt,
} from '../src/numina-pair-binding-release.js';
import { loadProtocol } from '../src/numina-protocol-verify.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const receiptPath = join(root, 'release-evidence', 'pair-binding-release-5.0.0-rc27-lauren-resolved-2026-12-24.json');

const RELEASE = {
  gitMainCommit: '7affea29a6ccc5a9d5c128fcd1ce3473a5ea41d4',
  workerVersion: 'v328',
  workerVersionId: '9dc3d866-369b-4d0d-ae36-d89d20ee492f',
  workerDeploymentId: '33298f5e-9c2b-4cbd-9e68-472e9a91ca1a',
  productionVersion: '5.0.0',
  runtime: '2.0.0-rc27',
  executedAtUtc: '2026-12-24T18:09:00Z',
};

const mode = process.argv[2] ?? 'verify';
const protocol = loadProtocol(join(root, 'numina-protocol.json'));

if (mode === 'generate') {
  const receipt = buildPairBindingReleaseReceipt({ protocol, release: RELEASE });
  const check = verifyPairBindingReleaseReceipt(receipt, protocol, RELEASE);
  if (!check.ok) {
    console.error('generated receipt does not verify:', check.reasons.join('; '));
    process.exit(1);
  }
  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`wrote ${receiptPath}`);
  console.log(`canonicalSha256 ${receipt.canonicalSha256}`);
} else if (mode === 'verify') {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
  const check = verifyPairBindingReleaseReceipt(receipt, protocol, RELEASE);
  if (!check.ok) {
    console.error('receipt verification failed:', check.reasons.join('; '));
    process.exit(1);
  }
  console.log(`receipt verifies: canonicalSha256 ${receipt.canonicalSha256}`);
  console.log('status: unsigned hash-bound receipt; universal pair resolved by Samuel to Lauren J. Anderson; sourcePairProof=false; engineeringValidationPerformed=false; coauthorConsent=false');
} else {
  console.error(`unknown mode: ${mode}`);
  process.exit(2);
}
