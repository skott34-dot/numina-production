import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Exact artifact bytes, including formatting. Do not regenerate or relabel.
// NuminaNUM (utility + honesty-stake) contract candidate, compiled Dec 12,
// 2026 with pinned solcjs 0.8.37 (optimizer 200, london, ipfs metadata),
// same settings as the NUSD artifacts. NOT deployed; no chain interaction,
// no reserves/redemption/backing/value claimed.
export const NUM_TOKEN_DECIMALS = 18;
export const NUM_TOKEN_ARTIFACT_SHA256 = '9f1cfb202470722d64f4d15ec2d5899d3512857d56fa553f11bf10d904181376';
export const NUM_TOKEN_SOURCE_SHA256 = '928db4517713564b5a9d273c722f3aa71fb0d0be26590f693bd4aba8a2511ed6';
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

/** Validate the pinned artifact and exact source without compiling anything. */
export function validateNumTokenArtifact(artifactBytes, sourceBytes) {
  if (!(artifactBytes instanceof Uint8Array) || !(sourceBytes instanceof Uint8Array) ||
      sha256(artifactBytes) !== NUM_TOKEN_ARTIFACT_SHA256 || sha256(sourceBytes) !== NUM_TOKEN_SOURCE_SHA256) {
    throw new Error('NUM_TOKEN_ARTIFACT_MISMATCH: the pinned artifact or its exact source bytes changed');
  }
  const artifact = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(artifactBytes));
  if (artifact.schema !== 'numina.num-token.contract-candidate.v1' || artifact.contractName !== 'NuminaNUM' ||
      artifact.sourceName !== 'contracts/NuminaNUM.sol' || artifact.sourceSha256 !== NUM_TOKEN_SOURCE_SHA256 ||
      artifact.compiler !== '0.8.37+commit.f401782d.Emscripten.clang' ||
      artifact.compilerSettings?.evmVersion !== 'london' || !Array.isArray(artifact.abi) ||
      !/^0x(?:[0-9a-f]{2})+$/.test(artifact.bytecode) ||
      !/^0x(?:[0-9a-f]{2})+$/.test(artifact.deployedBytecode)) {
    throw new Error('NUM_TOKEN_ARTIFACT_INVALID: the pinned artifact has unsupported metadata');
  }
  return artifact;
}

export function loadNumTokenArtifact() {
  return validateNumTokenArtifact(fs.readFileSync(path.join(ROOT, 'artifacts/NuminaNUM.json')),
    fs.readFileSync(path.join(ROOT, 'contracts/NuminaNUM.sol')));
}
