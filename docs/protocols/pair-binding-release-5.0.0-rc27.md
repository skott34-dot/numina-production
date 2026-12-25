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
- Universal-pair attribution: unresolved in this historical receipt.
  Superseded later 2026-12-24 by Samuel's resolution to Lauren J.
  Anderson; see update below. This historical receipt itself does not
  settle Lauren versus Kelly.
- Coauthor consent: false. Draft rev 02 is published and frozen;
  rev 03 is a working copy. Datatracker submission remains the
  author's own act.
- Signature status: unsigned. No private key was used or held.
  Signing the canonical payload is the Authority holder's act
  alone, and a Guardian countersignature plus the Murph check
  remain the path to a signed record. Until then this is a
  hash-bound receipt, not a signed record and not a certification.

## Update, 2026-12-24: universal pair resolved, Lauren J. Anderson

Later on 2026-12-24 Samuel resolved the attribution in his own words:
"It's Lauren." Current record: the universal pair is Lauren J.
Anderson, label 1B, `source_1` / `UNIVERSAL_PAIR_1`, counterpart
Samuel J. Kott, label 1A, `source_2` / `UNIVERSAL_PAIR_2`.

Current receipt:
`release-evidence/pair-binding-release-5.0.0-rc27-lauren-resolved-2026-12-24.json`,
canonical SHA-256
`bf40d78cf76d67f2618ba3aa42d601f3fb0c74f1a219ea0941cb5f042d1f2a35`.
It supersedes the unresolved receipt above
(`638101138ed88411b7a4559845213cc1060661ea3fcfa1972fd286f1724dbced`),
which is preserved unchanged as a historical, superseded record.
Earlier records stating the Lauren/Kelly question was unresolved are
likewise historical and superseded by Samuel's 2026-12-24 resolution;
they are not rewritten.

Proof basis, cited exactly from
`draft-kott-numina-pair-binding-02`, "Singularity:
Skott34-Ed25519, Universal Companion Model", 18 October 2026:

- Section 3: the fixed example maps `source_1` / `UNIVERSAL_PAIR_1`
  to Lauren J. Anderson, label 1B, and `source_2` /
  `UNIVERSAL_PAIR_2` to Samuel J. Kott, label 1A.
- Section 14: Lauren J. Anderson remains the human contributor
  associated with `source_1` / `UNIVERSAL_PAIR_1` / 1B; Samuel J.
  Kott remains associated with `source_2` / `UNIVERSAL_PAIR_2` / 1A.
  These descriptive attributions do not independently establish
  discovery priority or coauthor consent.
- Appendix B.1: Source 1, final-build normalized SHA-256,
  `source_1` / `UNIVERSAL_PAIR_1`, Lauren J. Anderson, 1B,
  `1bf43817cf470abb868074a76598cb5f360517d7255b92ab3b409c6b545ec66b`;
  Source 2, final-manifest SHA-256, `source_2` /
  `UNIVERSAL_PAIR_2`, Samuel J. Kott, 1A,
  `1a17f584e23279684574022f39e533966ad09919f484e005c03948178a46aa0a`;
  associated canonical v155 commit claimed
  `17cc00cb87647a531f116f0894741005909c359c`. Descriptive assignments
  do not establish signing authority or coauthor consent.
- Appendix P.2: `engineeringValidationPerformed=false` and
  `sourcePairProof=false`; source-pair records are attribution
  inputs, not a proved geometry-generating mechanism.

Limits unchanged: `sourcePairProof=false`,
`engineeringValidationPerformed=false`, coauthor consent false,
receipt unsigned, no private key used or held. Samuel's resolution
settles his attribution; it does not convert descriptive attribution
into proof, priority, signing authority, or coauthor consent.
