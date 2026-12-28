# Release-assurance gap analysis and implementation sequence

**Audit date:** 2026-12-28  
**Repository:** `skott34-dot/numina-production`  
**Scope:** Read-only inspection of the existing release-attestation and manifest-verifier paths. This document does not change trust anchors, release artifacts, signing keys, or deployment behavior.

## Executive finding

Numina already has substantial provenance machinery: an in-toto Statement v1 carried in DSSE, artifact and source-tree digests, Ed25519 and PQ signature support, a separate Authority/Guardian manifest verifier, pinned role fingerprints, and pre-deployment verification.

The important weakness is that these controls are split across different verification paths. The deployment workflow currently invokes `scripts/release-verify.mjs`; that verifier is not the same verifier as `manifest-verifier/verify_manifest.py`. The latter contains the Authority/Guardian role policy, but its current policy and canonicalization behavior have fail-open or conformance gaps that must be closed before treating it as a production release gate.

**No production gate should be switched or weakened as part of this preparatory work.**

## Confirmed findings

### F-01 — Deployment DSSE verifier does not enforce Authority + Guardian 2-of-2

Files:
- `scripts/release-verify.mjs`
- `scripts/release-sign.mjs`
- `scripts/release-statement.mjs`
- `.github/workflows/deploy-cloudflare.yml`
- `tests/release-signing.test.mjs`

Observed behavior:
- The signer requires one `SKOTT34-Ed25519` signature.
- The verifier requires the Ed25519 signature and verifies every signature corresponding to a committed public-key file.
- It does not require two distinct signer identities, the roles `authority` and `guardian`, or out-of-band SPKI fingerprints for those roles.
- The current test suite exercises algorithms and tampering, but does not test a two-role 2-of-2 policy in this deployment DSSE path.

Risk: the deployment gate can accept a release signed by the Authority key alone, even though a separate Numina governance policy specifies two distinct pinned roles.

### F-02 — Legacy Python canonicalization is not RFC 8785 JCS

File: `manifest-verifier/verify_manifest.py`

The `canonical()` function uses Python `json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)`. This is deterministic for a limited subset, but it is not a conformant RFC 8785 implementation. In particular, ECMAScript number serialization and edge cases can differ.

The repository already uses the `canonicalize` package in `src/numina-protocol-verify.js`, alongside strict JSON parsing and key-pin validation. The Python verifier should use a maintained, pinned JCS implementation and shared cross-language test vectors rather than describing its current serializer as RFC 8785-like.

Risk: different implementations can derive different bytes and therefore different roots or signatures.

### F-03 — Legacy Python verifier can pass without a trust-anchor file

File: `manifest-verifier/verify_manifest.py`

The CLI makes `--trusted-keys` optional. When no trusted map is supplied, `check_signatures()` records a warning but treats the signer as pinned for threshold counting. A threshold can therefore pass with unpinned keys.

Risk: possession of a self-declared key can be mistaken for trusted authority.

Required behavior: production mode must require a separately supplied trust-anchor file; missing, malformed, empty, or incomplete trust configuration must fail before signature acceptance. A clearly labeled diagnostic-only mode may inspect unpinned signatures, but must always exit nonzero and must never produce a release-eligible result.

### F-04 — Missing gate evidence can currently be treated as acceptable

Files:
- `manifest-verifier/signature_policy.json`
- `manifest-verifier/verify_manifest.py`

The checked-in policy sets `allowPendingGateEvidence: true`. The verifier can report missing gate evidence as PASS when this setting is enabled, even though the evidence is not present and hash-verified.

Risk: a status assertion can substitute for the underlying report.

Required behavior: production acceptance must require every mandatory gate report to exist and match its declared SHA-256 and byte length. Pending evidence must be a non-accepting state. If a development workflow needs pending evidence, it must be a separate non-release mode that exits nonzero.

### F-05 — Committed public keys are not equivalent to independent key pinning

The DSSE verifier loads public keys from `release-evidence/pubkeys/` and verifies signatures against them. It does not compare their fingerprints with a separate trust-anchor source. The repository also contains role-specific Authority/Guardian SPKI fingerprints in the manifest-verifier trust configuration.

Required behavior: bind signer identity and role to fingerprints supplied independently of the manifest and the release artifact being checked. A manifest or envelope must never be able to nominate or replace its own trust roots.

### F-06 — Builder identity and provenance claims need stronger semantics

File: `scripts/release-statement.mjs`

The release statement currently records `builder.id: "local"`. This identifies a broad execution mode, not a verifiable builder identity. The statement's key label is explicitly described as a label only.

Required behavior: production attestations should identify the repository, immutable source commit, workflow identity, builder identity, invocation/configuration digest, and artifact subjects. A local build must remain distinguishable from a hosted, identity-bound CI build.

## Implementation sequence

### Phase 0 — Preserve the existing trust model

- Keep RFC 8785 JCS as the required canonicalization standard.
- Keep Authority and Guardian as separate roles with a 2-of-2 threshold.
- Keep trust anchors outside the signed manifest and envelope.
- Keep all required release gates fail-closed.
- Do not regenerate, replace, or publish private keys.
- Do not rewrite historical signed manifests or envelopes.

### Phase 1 — Harden the legacy manifest verifier

Acceptance criteria:
1. Use a pinned, maintained RFC 8785 implementation.
2. Pass RFC 8785 number, Unicode, key-order, escaping, and invalid-input vectors.
3. Require an external trust-anchor file in release mode.
4. Reject missing, empty, malformed, or incomplete trust anchors.
5. Require two distinct pinned fingerprints covering exactly the required Authority and Guardian roles.
6. Reject duplicate signer identities, duplicate roles, role/key mismatches, and invalid signatures.
7. Require all mandatory gate evidence files and verify both SHA-256 and byte length.
8. Ensure pending or diagnostic modes always exit nonzero and cannot produce release-eligible output.
9. Cross-check the same fixtures with an independent verifier implementation.

### Phase 2 — Add an independent verifier for the deployment DSSE path

Acceptance criteria:
1. Define a versioned role-to-key-id policy for the DSSE release envelope.
2. Verify each public key against independently provisioned Authority and Guardian fingerprints.
3. Require both roles to sign the exact same DSSE PAE bytes.
4. Reject missing, duplicate, untrusted, revoked, or role-mismatched signatures.
5. Preserve optional PQ signatures as additive evidence; never let optional PQ signatures substitute for either required human authority.
6. Add negative tests for Authority-only, Guardian-only, duplicate-key, same-key/two-role, tampered payload, tampered artifact, missing pin, changed pin, revoked key, and malformed envelope.
7. Keep the current deployment gate unchanged until a release is signed by both authorized key holders and the new verifier passes on that exact release.

### Phase 3 — Strengthen build and agent provenance

- Bind repository full name, immutable commit SHA, workflow path/ref, workflow identity, builder identity, and invocation/configuration digest.
- Bind every artifact subject by digest and verify against the actual build output.
- Record agent/tool identity, tool version, policy/configuration digest, authorization decision, and action outcome.
- Distinguish attempted effects from independently observed effects.
- Treat trace/span correlation as supporting telemetry, not independent proof.

### Phase 4 — PQC and transparency interoperability

- Keep ML-DSA-65 as a candidate for an explicit, versioned hybrid profile.
- Record algorithm identifiers, key identifiers, public-key fingerprints, signature encoding, and lifecycle metadata.
- Require every policy-mandated signature; no silent fallback to classical-only verification.
- Evaluate SCITT receipt verification as an optional, independently pinned transparency layer.
- Keep pre-standard FN-DSA/Falcon out of mandatory production policy until final standard and implementation conformance are established.

## Release-blocking conditions

A release must remain blocked if any of the following is true:
- canonicalization implementation or test vectors are unavailable;
- the external trust-anchor file is absent or does not match expected fingerprints;
- either Authority or Guardian signature is missing or invalid;
- both role claims resolve to the same key;
- a mandatory gate report is missing, stale, or hash-mismatched;
- the artifact digest differs from the signed subject;
- source, workflow, builder, or policy identity cannot be verified;
- a required verifier is unavailable or returns an indeterminate result.

## Change-control boundary

This audit is preparatory. It intentionally does not:
- change or replace any public/private key;
- sign or regenerate a release statement or DSSE envelope;
- alter the production deployment workflow;
- change branch protection, repository permissions, or secrets;
- merge a pull request or deploy an artifact.

The Authority and Guardian key holders must complete the signing/custody handoff before Phase 2 can become a mandatory deployment gate.
