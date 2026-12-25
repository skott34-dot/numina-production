// numina-pair-binding-release.js — execute the pair-binding verification
// ceremony for a named release, without private keys.
//
// What "execute" means here, exactly:
//   1. Read the pinned pair commitments and pinned Authority/Guardian
//      public keys from numina-protocol.json.
//   2. Re-verify the pinned public keys against their SPKI hashes
//      (verifyPinnedKeys) — public material only.
//   3. Bind the two frozen source commitments (1A final manifest,
//      1B final build) to one named release (git main commit, Worker
//      version/deployment, production version, runtime) in a single
//      RFC 8785 canonical payload and hash it (SHA-256). That digest
//      is the release pair-binding receipt identity.
//   4. State the honest limits in the payload itself:
//      sourcePairProof=false, engineeringValidationPerformed=false,
//      universal-pair attribution unresolved, no coauthor consent,
//      and no signature. Signing the canonical payload is the
//      Authority holder's act alone; this module never signs and
//      holds no private key. A receipt with signature.status
//      "unsigned" must never be presented as signed.
//
// The receipt is hash-bound, not signed. Verification recomputes the
// digest from the payload and re-checks every limit field; any drift
// (a flipped limit, a settled attribution, a claimed signature
// without one) fails closed.
import { createHash } from 'node:crypto';
import { canonicalBytes, loadProtocol, verifyPinnedKeys } from './numina-protocol-verify.js';

export const PAIR_BINDING_RELEASE_SCHEMA = 'numina.pair-binding.release-receipt.v1';

const HEX64 = /^[0-9a-f]{64}$/;
const GIT_SHA = /^[0-9a-f]{40}$/;

function requireHex64(value, field) {
  if (typeof value !== 'string' || !HEX64.test(value)) {
    throw new Error(`${field} must be a lowercase sha256 hex string`);
  }
  return value;
}

function requireGitSha(value, field) {
  if (typeof value !== 'string' || !GIT_SHA.test(value)) {
    throw new Error(`${field} must be a full 40-hex git commit sha`);
  }
  return value;
}

function requireText(value, field) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value;
}

/**
 * Build the unsigned release pair-binding receipt payload from the
 * pinned protocol and a named release. Throws if the pinned keys do
 * not verify, if either source commitment is missing, or if the
 * protocol limits are not exactly the honest ones — the ceremony
 * refuses to bind a release to overstated claims.
 */
export function buildPairBindingReleasePayload({ protocol = loadProtocol(), release } = {}) {
  if (!release || typeof release !== 'object') throw new Error('release is required');
  const pair = protocol?.pair;
  if (!pair?.source1A || !pair?.source1B) throw new Error('protocol pair commitments missing');
  if (pair.sourcePairProof !== false) {
    throw new Error('refusing: protocol sourcePairProof is not false');
  }
  if (pair.engineeringValidationPerformed !== false) {
    throw new Error('refusing: protocol engineeringValidationPerformed is not false');
  }
  const pinned = verifyPinnedKeys(protocol);
  if (!pinned.authority || !pinned.guardian) {
    throw new Error('refusing: pinned Authority/Guardian public keys do not verify');
  }
  return {
    schema: PAIR_BINDING_RELEASE_SCHEMA,
    draft: {
      id: requireText(protocol.draft?.id, 'draft.id'),
      publishedRevision: requireText(protocol.draft?.revision, 'draft.revision'),
      workingCopyRevision: requireText(protocol.draft?.workingCopyRevision, 'draft.workingCopyRevision'),
    },
    pair: {
      source1A: {
        label: '1A',
        attributedTo: requireText(pair.source1A.attributedTo, 'pair.source1A.attributedTo'),
        finalManifestSha256: requireHex64(pair.source1A.finalManifestSha256, 'pair.source1A.finalManifestSha256'),
      },
      source1B: {
        label: '1B',
        attributedTo: requireText(pair.source1B.attributedTo, 'pair.source1B.attributedTo'),
        finalBuildSha256: requireHex64(pair.source1B.finalBuildSha256, 'pair.source1B.finalBuildSha256'),
      },
      sourcePairProof: false,
      engineeringValidationPerformed: false,
      universalPairAttribution: 'unresolved',
      coauthorConsent: false,
    },
    pinnedKeys: {
      authority: {
        keyId: requireText(protocol.authority?.keyId, 'authority.keyId'),
        spkiSha256: requireHex64(protocol.authority?.spkiSha256, 'authority.spkiSha256'),
        pinnedKeyVerified: true,
      },
      guardian: {
        keyId: requireText(protocol.guardian?.keyId, 'guardian.keyId'),
        spkiSha256: requireHex64(protocol.guardian?.spkiSha256, 'guardian.spkiSha256'),
        pinnedKeyVerified: true,
      },
    },
    release: {
      gitMainCommit: requireGitSha(release.gitMainCommit, 'release.gitMainCommit'),
      workerVersion: requireText(release.workerVersion, 'release.workerVersion'),
      workerVersionId: requireText(release.workerVersionId, 'release.workerVersionId'),
      workerDeploymentId: requireText(release.workerDeploymentId, 'release.workerDeploymentId'),
      productionVersion: requireText(release.productionVersion, 'release.productionVersion'),
      runtime: requireText(release.runtime, 'release.runtime'),
      executedAtUtc: requireText(release.executedAtUtc, 'release.executedAtUtc'),
    },
    signature: {
      status: 'unsigned',
      authoritySignature: null,
      guardianSignature: null,
      note: 'Hash-bound receipt only. Signing the canonical payload is the Authority holder act alone; no private key was used or held.',
    },
  };
}

/** SHA-256 hex of the RFC 8785 canonical bytes of a payload. */
export function pairBindingPayloadDigest(payload) {
  return createHash('sha256').update(canonicalBytes(payload)).digest('hex');
}

/** Build the full receipt: payload plus its canonical digest. */
export function buildPairBindingReleaseReceipt(options = {}) {
  const payload = buildPairBindingReleasePayload(options);
  return { payload, canonicalSha256: pairBindingPayloadDigest(payload) };
}

/**
 * Verify a receipt against the pinned protocol. Fail-closed: digest
 * must recompute, pair commitments and pinned keys must match the
 * protocol exactly, limits must still be the honest ones, and an
 * unsigned receipt must carry no signature material.
 * Returns { ok, reasons } and never throws on malformed input.
 */
export function verifyPairBindingReleaseReceipt(receipt, protocol = loadProtocol(), expectedRelease = null) {
  const reasons = [];
  try {
    const payload = receipt?.payload;
    if (!payload || typeof payload !== 'object') return { ok: false, reasons: ['receipt payload missing'] };
    if (payload.schema !== PAIR_BINDING_RELEASE_SCHEMA) reasons.push('schema mismatch');
    if (receipt.canonicalSha256 !== pairBindingPayloadDigest(payload)) reasons.push('canonical digest mismatch');
    if (payload.pair?.source1A?.finalManifestSha256 !== protocol.pair?.source1A?.finalManifestSha256) {
      reasons.push('1A commitment does not match pinned protocol');
    }
    if (payload.pair?.source1B?.finalBuildSha256 !== protocol.pair?.source1B?.finalBuildSha256) {
      reasons.push('1B commitment does not match pinned protocol');
    }
    if (payload.pair?.sourcePairProof !== false) reasons.push('sourcePairProof is not false');
    if (payload.pair?.engineeringValidationPerformed !== false) {
      reasons.push('engineeringValidationPerformed is not false');
    }
    if (payload.pair?.universalPairAttribution !== 'unresolved') {
      reasons.push('universal-pair attribution is not unresolved');
    }
    if (payload.pair?.coauthorConsent !== false) reasons.push('coauthorConsent is not false');
    if (payload.pinnedKeys?.authority?.spkiSha256 !== protocol.authority?.spkiSha256) {
      reasons.push('authority keypin does not match pinned protocol');
    }
    if (payload.pinnedKeys?.guardian?.spkiSha256 !== protocol.guardian?.spkiSha256) {
      reasons.push('guardian keypin does not match pinned protocol');
    }
    const pinned = verifyPinnedKeys(protocol);
    if (!pinned.authority || !pinned.guardian) reasons.push('pinned public keys do not verify');
    if (payload.signature?.status === 'unsigned') {
      if (payload.signature.authoritySignature !== null || payload.signature.guardianSignature !== null) {
        reasons.push('unsigned receipt carries signature material');
      }
    } else {
      reasons.push('signature status is not unsigned; signed receipts need the Murph check, not this verifier');
    }
    requireGitSha(payload.release?.gitMainCommit, 'release.gitMainCommit');
    if (expectedRelease) {
      for (const field of ['gitMainCommit','workerVersion','workerVersionId','workerDeploymentId','productionVersion','runtime']) {
        if (payload.release?.[field] !== expectedRelease[field]) reasons.push(`release.${field} does not match expected release`);
      }
    }
  } catch (error) {
    reasons.push(error.message);
  }
  return { ok: reasons.length === 0, reasons };
}
