# Numina release attestation: what the signatures cover

Files: `release-evidence/numina-<version>-release.statement.json` (in-toto Statement v1),
`release-evidence/numina-<version>-release.dsse.json` (DSSE envelope, payloadType
`application/vnd.in-toto+json`), and role-specific public keys under
`release-evidence/pubkeys/` including `SKOTT34-Ed25519.pub.pem` and
`numina-guardian-ed25519.pub.pem`.

## What every signature covers
Each signature (Ed25519, ML-DSA, SLH-DSA, FN-DSA) signs the DSSE pre-authentication encoding of
the exact statement bytes. The statement records:
- **Subjects**: the sha256 of every file in `dist/client` (the published static assets) and
  `dist/server` (the Worker bundle) produced by `npm run build`, sorted by path.
- **Source tree**: sha256 over `git ls-tree -r --full-tree HEAD`, excluding the statement,
  envelope and `release-evidence/pubkeys/`, plus the commit and git tree ids for reference.
- Version, builder identity and invocation metadata (GitHub Actions run URL and workflow/source
  identity when produced in Actions; otherwise explicitly `local`), timestamp and key label.

All schemes cover the same bytes; the post-quantum signatures add resistance to a future
quantum attack on Ed25519. FN-DSA (Falcon) is pre-standard (FIPS 206 not final) and optional.

## What it does NOT cover
- Runtime behavior of the deployed Worker, or anything that happens after deploy.
- Cloudflare-side configuration (routes, custom domains, DNS, workers.dev/preview URLs,
  environment variables, bindings), GitHub settings or any other hosting configuration.
- Secrets (the Cloudflare token, Worker secrets) and their handling.
- `dist/private-downloads/` (not published) and anything outside `dist/client` and `dist/server`.
- The identity of the key holder beyond possession of the private key. The key label is a label.
- Treasury, reserves, balances or any financial backing; any financial, payment or token claim.
- Legal or regulatory compliance (including KYC/AML, MSB or money transmission questions).
- Post-deploy changes, rollbacks or edits made in the Cloudflare dashboard.

## How to verify
1. Check out the exact commit, `npm ci`, and `npm run build`.
2. Obtain the release trust policy from the independently controlled key-custody record, outside
   the checkout. Verify with `node scripts/release-verify.mjs --trust-policy /secure/path/policy.json`.
3. The verifier requires both independently pinned Authority and Guardian Ed25519 signatures,
   verifies every committed optional PQ signature, and recomputes every artifact and source-tree
   digest. Missing policy, missing signer, pin mismatch, or digest drift fails closed.
4. Signature-only verification uses the same external policy:
   `node scripts/release-verify.mjs --signatures-only --trust-policy /secure/path/policy.json`.
5. The CI deployment workflow obtains the protected `NUMINA_RELEASE_TRUST_POLICY_JSON` secret
   and holds deployment if it is absent.
