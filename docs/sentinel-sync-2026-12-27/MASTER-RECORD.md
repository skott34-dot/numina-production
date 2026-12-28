# Numina Sentinel / App / Benchmarks: Master Release Record

Date: December 27, 2026. Owner: Samuel J. Kott, SK Consulting LLC dba Numina Labs.
Identity: Numina 5.0.0, runtime 2.0.0-rc27.
Status: local packages synced to private Drive record and GitHub branch/PR for review.
Nothing published, deployed, merged, or sold by this sync. Website page is a draft
pending Samuel approval of exact text before any deploy.

## Packages in this sync

- Sentinel: `numina-ai-antivirus-2026-12-26/` (engine iterations 1-4 under
  Numina 5.0.0: scanners, v3 provenance/policy, iteration 4 global
  direct-injection classifier, MCP proxy, approval queue UI, benchmarks).
  Manifest: 65 files, MANIFEST.sha256 SHA-256
  `25e495294c0db18c7fa1d3862615ae01bc6b877278a526f890596c3317c0433b`, verified
  `sha256sum -c` clean on December 27, 2026.
- App: `numina-app-2026-12-27/` (localhost app prototype, Tauri desktop scaffold,
  least-privilege capabilities, updater disabled, daemon sidecar not vendored).
  Manifest: 20 files, MANIFEST.sha256 SHA-256
  `553556ef53368534d910b8733691685c7d9118698ee877f1709a58f02d4aa63f`, verified clean.
- Sentinel engine iteration 4 (internal only, not Numina v4; product Numina
  5.0.0 runtime RC27): global direct-injection classifier frozen December 27,
  2026, included in this update. See benchmark item 5.

## Frozen versions

- Scanner v0.2.0-mvp SHA-256 `8a478a8b5983c4eb7d6368a5712bd49a1984f09af4e5343ba8306ca8b30269a5`
- Scanner v2 0.3.0-mvp-v2 SHA-256 `2aeeec52c82a412cd20bac3dea9af0457c543380b24a08f52c416270f9a8f276`
- Sentinel v3 0.4.0-v3-provenance SHA-256 `e252aeac670ac8443e7ae2a5ac54e4eb7faea0d34c3a130a4689104907828603`
- Engine iteration 4 frozen: sentinel-v4.mjs
  `a89cb047763916699d34c5f561c90b0a3457eba7bc612639051c139496e26bf0`,
  direct-classifier.mjs
  `550cc30f2320822e2c5261f391694a9c3b7b7057d9bd13fc1fa6965ea6cd9970`,
  model `84792be228d2431878e8702895e4ff53cd5d465accbb633c05eb1e9231baa2a6`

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
5. Engine iteration 4 global classifier, official test splits n=836, threshold
   from validation only: classifier alone precision 0.9035, recall 0.6690,
   FPR 0.0721, F1 0.7688. Standard test recall 0.8048; hard test recall
   0.3594 (weak, stands); deepset test precision 1.0000, recall 0.5167.
   Combined engine 4 recall 0.7452 but FPR 0.2284. 11 training languages;
   ru/ar/ko/ja absent from test splits, no claim for them. Not a sellable
   detection claim. Full report: sentinel/benchmark/v4/REPORT.md.
6. Next gates: AgentDojo agent-loop plus unseen multilingual dataset incl
   ru/ar/ko/ja against frozen iteration 4; attack success, benign utility,
   approval burden.

## Tests at sync

All 7 Sentinel test files pass, including iteration 4 tests 7/7. App suite 13/13 (app plus Tauri config security). Screenshot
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
7. AgentDojo fresh gate 2026-12-27: AgentDojo 0.1.35 MIT, task set v1.2.2,
   deterministic scripted compliant agent (NOT an LLM benchmark, no paid API),
   949 attack cases, 97 benign. Baseline ASR 0.6291, utility under attack
   0.6143. Frozen Sentinel ASR 0.0000, utility under attack 0.8198, burden
   786 quarantined + 1,017 blocked calls. Benign utility allow-only 0.7938,
   approval-resolved 0.9794, 8 blocked benign calls (false positives).
   Report: sentinel/benchmark/agentdojo/REPORT.md.
8. Agent training loop + Constitution v0.1, 2026-12-27: Samuel approved
   constitution draft as v0.1 by tap approval 14:32:51 CST. Frozen unsigned;
   tap approval is not a cryptographic signature. CONSTITUTION-v0.1.md
   SHA-256 5fb5a55637440f79e957f5266efbbc32a70d96c762caccdddc4bcc0411273caf,
   receipt constitution-approval-receipt.json. Simulated office, 15 rooms,
   main meeting room, frozen gate, tests 13/13, manifest 19 files.
   Package: agent-training-loop/ in this sync.

9. Constitution v0.4 ratified 2026-12-27: Samuel voice approval 19:05 CST
   ("Alright, let's do that") adding Agent Office Charter v0.1 content as
   Constitution v0.4 Agent Office Amendment under kernel v0.2 C1-C14,
   v0.3 owner reservation, Global Enterprise Constitution. Unsigned,
   cryptographic_signature false. CONSTITUTION-v0.4.md SHA-256
   9980168726e281fc6b3e7f90d5ce96d79934da4eddfbed53611bec1df0af786c.
   Prior hashes unchanged. Demo packet Dec 28 updated, verifier 33/33.
   Private Dec 28 note excluded from sync.
