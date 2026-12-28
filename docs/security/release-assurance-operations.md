# Release Assurance Operations — 2-of-2 and External Trust

**Implementation branch:** `work/release-assurance-hardening-2026-12-28`  
**Status:** verifier and CI policy hardened; production release remains held pending a fresh dual-signed envelope and protected trust-policy secret.

## Deployment release trust policy

Configure the protected GitHub Actions environment secret `NUMINA_RELEASE_TRUST_POLICY_JSON`. The value is compact JSON with this shape (fingerprints must be confirmed against the independent custody record before configuring):

```json
{"version":1,"requiredRoles":["authority","guardian"],"keys":{"SKOTT34-Ed25519":{"role":"authority","spkiSha256":"46b301f039fcf3fdfa7eeda9cacd9a8614c3c9e9e4e88a47f53c12fc859be8ce"},"numina-guardian-ed25519":{"role":"guardian","spkiSha256":"465d10c9e7e1ff1ba2e740773c8de67b349ec6b8ffbb9fe2e584d902c6c19b6c"}}}
```

This secret contains public fingerprints only, never private keys. It must be compact JSON (one line, no formatting whitespace); the verifier rejects non-canonical or duplicate-member representations. The workflow writes it to the runner's temporary directory and passes the path to the verifier. Missing or malformed trust policy holds the deployment.

## Signing a release

Both key holders must sign the exact same release statement bytes. The Guardian private key must remain in Guardian custody; do not copy it into the repository or CI.

Example on the authorized signing machines:

```sh
node scripts/release-sign.mjs \
  --key "$AUTHORITY_PRIVATE_KEY_PATH" --keyid SKOTT34-Ed25519 --role authority \
  --key "$GUARDIAN_PRIVATE_KEY_PATH" --keyid numina-guardian-ed25519 --role guardian \
  --key-dir "$PQ_PRIVATE_KEY_DIR" --write-pubkeys
```

The PQ key directory must contain only supplemental `SKOTT34-*.key.pem` / `.key.json` keys, not another Authority or Guardian Ed25519 key. The signer refuses to create an envelope unless both required Ed25519 roles are present. Private key paths are read only; private material is not printed or written by the tool.

Verify locally using an independently provisioned trust policy outside the repository:

```sh
node scripts/release-verify.mjs --trust-policy /secure/out-of-repo/numina-release-trust-policy.json
```

## Manifest verifier

Install the pinned JCS dependency and Python crypto dependency:

```sh
python -m pip install -r manifest-verifier/requirements.txt
python -m unittest discover -s manifest-verifier -p 'test_*.py'
python manifest-verifier/verify_manifest.py /path/to/manifest.json \
  --repo-root . \
  --trusted-keys /secure/out-of-repo/trusted.json \
  --policy /secure/out-of-repo/signature_policy.json
```

The trusted store and policy must be supplied from outside the checkout. The committed `manifest-verifier/trusted.json` and `signature_policy.json` are reference material, not proof of independent custody. Obtain/confirm fingerprints through the separately controlled key-custody record before copying them to the protected verifier host.

The verifier now:
- uses RFC 8785 JCS via pinned `rfc8785==0.1.4`, with no serializer fallback;
- rejects duplicate JSON members and UTF-8 BOM;
- requires an external trust store and policy outside the checkout;
- binds external policy exactly to the policy inside the signed manifest;
- requires exactly two distinct pinned signer identities with roles Authority and Guardian;
- rejects role substitution, duplicate keys/roles, missing pins, and wrong signature transcripts;
- requires every gate report to exist, stay inside the repository root, and match both SHA-256 and byte length;
- rejects pending-evidence overrides and missing mandatory evidence.

## Current release evidence discrepancy

The previously committed `release-evidence/pubkeys/SKOTT34-Ed25519.pub.pem` had SPKI SHA-256 `819fb3f474bdd9ebdd5796ea22d055fa64f0255f21c2d31fd1178829a57c202d`, which does not match the Authority pin `46b301f039fcf3fdfa7eeda9cacd9a8614c3c9e9e4e88a47f53c12fc859be8ce`. The repository's canonical `numina-protocol.json` identifies the correct Authority public key; the release-evidence public key file has been aligned to that public material. The pinned Guardian public key is also now present in the release-evidence directory.

This correction does **not** make the existing envelope valid. The prior envelope must be regenerated and signed by both authorized key holders over the exact final statement. No private keys were accessed, no signature was fabricated, and no production deployment was performed.

## Acceptance criteria

- [ ] Protected environment secret provisioned from independently confirmed key-custody records.
- [ ] Fresh statement generated after final source commit and build.
- [ ] Authority signs the exact statement.
- [ ] Guardian independently signs the same statement.
- [ ] Public keys in `release-evidence/pubkeys/` match external SPKI pins.
- [ ] Optional PQ signatures verify; pre-standard FN-DSA remains supplemental.
- [ ] Node release tests pass, Python verifier tests pass, and full CI passes.
- [ ] Deployment gate succeeds on the exact release commit before any deployment is authorized.
