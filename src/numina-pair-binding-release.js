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
//      universal pair resolved by Samuel J. Kott to Lauren J. Anderson
//      (2026-12-24, "It's Lauren"), no coauthor consent,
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

// Samuel resolved the universal pair on 2026-12-24: "It's Lauren."
// The proof basis is draft-kott-numina-pair-binding-02, cited exactly
// below. That document's attribution is descriptive: Section 14 and
// Appendix B.1 state it does not establish coauthor consent, and
// Appendix P.2 records sourcePairProof=false and
// engineeringValidationPerformed=false. Resolution is Samuel's
// attribution decision, not a proof claim.
export const UNIVERSAL_PAIR_RESOLUTION = Object.freeze({
  status: 'resolved',
  resolvedBy: 'Samuel J. Kott',
  resolvedAtUtc: '2026-12-25T00:11:35Z',
  statement: "It's Lauren",
  person: 'Lauren J. Anderson',
  label: '1B',
  sourceId: 'source_1',
  alias: 'UNIVERSAL_PAIR_1',
  counterpart: Object.freeze({
    person: 'Samuel J. Kott',
    label: '1A',
    sourceId: 'source_2',
    alias: 'UNIVERSAL_PAIR_2',
  }),
  proof: Object.freeze({
    document: 'draft-kott-numina-pair-binding-02',
    title: 'Singularity: Skott34-Ed25519, Universal Companion Model',
    published: '2026-10-18',
    sections: Object.freeze(['3', '14', 'Appendix B.1', 'Appendix P.2']),
    source1: Object.freeze({
      sourceId: 'source_1',
      alias: 'UNIVERSAL_PAIR_1',
      label: '1B',
      attributedTo: 'Lauren J. Anderson',
      artifact: 'public/final-build.json',
      commitment: 'final-build normalized SHA-256',
      sha256: '1bf43817cf470abb868074a76598cb5f360517d7255b92ab3b409c6b545ec66b',
    }),
    source2: Object.freeze({
      sourceId: 'source_2',
      alias: 'UNIVERSAL_PAIR_2',
      label: '1A',
      attributedTo: 'Samuel J. Kott',
      artifact: 'public/final-manifest.json',
      commitment: 'final-manifest SHA-256',
      sha256: '1a17f584e23279684574022f39e533966ad09919f484e005c03948178a46aa0a',
    }),
    canonicalV155CommitClaimed: '17cc00cb87647a531f116f0894741005909c359c',
    sourcePairProof: false,
    engineeringValidationPerformed: false,
    coauthorConsent: false,
    note: 'Descriptive attribution only. Rev 02 does not establish discovery priority, signing authority, or coauthor consent, and source-pair records are attribution inputs, not a proved mechanism.',
  }),
  supersedes: Object.freeze({
    receipt: 'release-evidence/pair-binding-release-5.0.0-rc27-2026-12-24.json',
    canonicalSha256: '638101138ed88411b7a4559845213cc1060661ea3fcfa1972fd286f1724dbced',
    universalPairAttribution: 'unresolved',
    status: 'historical-superseded',
  }),
});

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
      universalPairAttribution: 'resolved',
      universalPair: JSON.parse(JSON.stringify(UNIVERSAL_PAIR_RESOLUTION)),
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
    // Current receipts must carry Samuel's exact Lauren resolution and
    // the exact rev-02 proof citation. The one historical receipt with
    // attribution 'unresolved' (canonical digest pinned in
    // UNIVERSAL_PAIR_RESOLUTION.supersedes) remains verifiable as a
    // superseded record; any other unresolved or altered claim fails.
    const isHistoricalSuperseded =
      payload.pair?.universalPairAttribution === 'unresolved' &&
      payload.pair?.universalPair === undefined &&
      receipt.canonicalSha256 === UNIVERSAL_PAIR_RESOLUTION.supersedes.canonicalSha256;
    if (!isHistoricalSuperseded) {
      if (payload.pair?.universalPairAttribution !== 'resolved') {
        reasons.push('universal-pair attribution is not resolved');
      }
      if (JSON.stringify(payload.pair?.universalPair) !== JSON.stringify(UNIVERSAL_PAIR_RESOLUTION)) {
        reasons.push('universal-pair resolution does not match Samuel Lauren resolution and rev-02 proof citation');
      }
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
