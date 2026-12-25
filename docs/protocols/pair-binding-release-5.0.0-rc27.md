# Pair binding executed on the 5.0.0 / rc27 release

Date: 2026-12-24. Direction: Samuel J. Kott, "execute the Numina pair
binding on this release."

## What was executed

The pair-binding verification ceremony in
`src/numina-pair-binding-release.js`, run through
`scripts/pair-binding-release.mjs`:

1. Read the pinned pair commitments from `numina-protocol.json`:
   1A final manifest `1a17f584...aa0a`, 1B final build
   `1bf43817...6b`.
2. Re-verified the pinned Authority (`SKOTT34-Ed25519`) and Guardian
   (`numina-guardian-ed25519`) public keys against their SPKI
   SHA-256 keypins. Public material only.
3. Bound both frozen commitments to this release in one RFC 8785
   canonical payload: git main
   `7affea29a6ccc5a9d5c128fcd1ce3473a5ea41d4`, Worker v328
   (`9dc3d866-369b-4d0d-ae36-d89d20ee492f`, deployment
   `33298f5e-9c2b-4cbd-9e68-472e9a91ca1a`), production version
   5.0.0, runtime 2.0.0-rc27.
4. Hashed the canonical payload. Receipt:
   `release-evidence/pair-binding-release-5.0.0-rc27-2026-12-24.json`,
   canonical SHA-256
   `638101138ed88411b7a4559845213cc1060661ea3fcfa1972fd286f1724dbced`.
   Anyone can re-verify with
   `node scripts/pair-binding-release.mjs verify`.

The receipt commit lands after the bound main commit by necessity;
the receipt binds the deployed release, not its own commit.

## Honest limits, carried in the payload itself

- `sourcePairProof=false`
- `engineeringValidationPerformed=false`
- Universal-pair attribution: unresolved. This receipt does not
  settle Lauren versus Kelly.
- Coauthor consent: false. Draft rev 02 is published and frozen;
  rev 03 is a working copy. Datatracker submission remains the
  author's own act.
- Signature status: unsigned. No private key was used or held.
  Signing the canonical payload is the Authority holder's act
  alone, and a Guardian countersignature plus the Murph check
  remain the path to a signed record. Until then this is a
  hash-bound receipt, not a signed record and not a certification.
