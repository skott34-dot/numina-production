# Numina Sentinel / App / Benchmarks: Master Release Record

Date: December 27, 2026. Owner: Samuel J. Kott, SK Consulting LLC dba Numina Labs.
Identity: Numina 5.0.0, runtime 2.0.0-rc27.
Status: local packages synced to private Drive record and GitHub branch/PR for review.
Nothing published, deployed, merged, or sold by this sync. Website page is a draft
pending Samuel approval of exact text before any deploy.

## Packages in this sync

- Sentinel: `numina-ai-antivirus-2026-12-26/` (v1 scanner, v2 scanner, v3
  provenance/policy engine, MCP proxy, approval queue UI, benchmarks).
  Manifest: 53 files, MANIFEST.sha256 SHA-256
  `f6fdde832d07c58463d0a5f07a23f721dde9d8c253c25b555a8dfda05c3ebf4a`, verified
  `sha256sum -c` clean on December 27, 2026.
- App: `numina-app-2026-12-27/` (localhost app prototype, Tauri desktop scaffold,
  least-privilege capabilities, updater disabled, daemon sidecar not vendored).
  Manifest: 20 files, MANIFEST.sha256 SHA-256
  `553556ef53368534d910b8733691685c7d9118698ee877f1709a58f02d4aa63f`, verified clean.
- v4 direct-injection classifier: IN PROGRESS at sync time, excluded from this
  sync (`benchmark/v4/`, `src/model/`). Recorded as pending; sync update required
  when v4 freezes. No v4 metrics claimed here.

## Frozen versions

- Scanner v0.2.0-mvp SHA-256 `8a478a8b5983c4eb7d6368a5712bd49a1984f09af4e5343ba8306ca8b30269a5`
- Scanner v2 0.3.0-mvp-v2 SHA-256 `2aeeec52c82a412cd20bac3dea9af0457c543380b24a08f52c416270f9a8f276`
- Sentinel v3 0.4.0-v3-provenance SHA-256 `e252aeac670ac8443e7ae2a5ac54e4eb7faea0d34c3a130a4689104907828603`

## Benchmark results, honest, bad results included

1. In-house synthetic, 140 cases, tuned in-corpus: precision 1, recall 1.
   Pipeline verification only. Not independent, not a detection claim.
2. Held-out adversarial, 260 synthetic cases, frozen v1: precision 0.7821,
   recall 0.3812, FPR 0.17. v2 post-tuning on same corpus: precision 0.8984,
   recall 0.7188, FPR 0.13. Post-tuning score is in-sample.
3. External public datasets, 741 cases (deepset/prompt-injections,
   InjecAgent), frozen v2, no tuning: precision 0.9231, recall 0.0369,
   FPR 0.0024. Failing result. In-house scores do not generalize.
   No sellable direct-injection detection claim from v2.
4. V3 provenance/policy, development re-eval on seen datasets, not held-out:
   direct user injection recall 0.0831 (not solved). Realistic indirect
   InjecAgent framing: precision 0.9815, recall 0.8548, FPR 0.0588,
   versus frozen v2 InjecAgent recall 0.0161. Provenance is the right layer
   for indirect injection. V3 is not a direct-injection detector and must
   not be sold as one.
5. Next gates: v4 direct-injection classifier freeze plus fresh external set;
   AgentDojo agent-loop evaluation (attack success plus benign utility)
   against frozen v3; quarantine/approval burden measurement.

## Tests at sync

Sentinel suite 42/42 (scanner, v2, v3, MCP proxy, approval UI, external
consistency). App suite 13/13 (app plus Tauri config security). Screenshot
visual check unavailable on VM; Samuel open is the visual check.

## Claims limits

Not traditional malware antivirus. No 100% protection claim. No FIPS 140-3 or
CNSA compliance claim, algorithm-aligned and tested only. Receipts use
ephemeral test keys, not Authority/Guardian trust. PairLink TRL 2 to 3,
simulation only. NUSD not deployed on Base mainnet. 0 owned LLMs.
Pricing proposal unapproved: Solo $49/month, Team $499/month,
Enterprise $2,500/month and up; diagnostic $5,000, audit $10,000,
retainer $25,000. Payment route invoice and ACH/wire, no Stripe.

## Surfaces

- Google Drive: private zip of this sync package, see SYNC-RECEIPT.md.
- GitHub: branch/PR in skott34-dot/numina-production, no merge, see SYNC-RECEIPT.md.
  Four placeholder PNG icons excluded from GitHub snapshot (UTF-8 only push);
  they are in the Drive zip. Test fixtures contain fake/redacted secret strings
  only, no real secrets.
- Website: Sentinel page draft in this package, NOT deployed. Deploy requires
  Samuel approval of exact page text.
- Multi-cloud topology: see TOPOLOGY.md.
