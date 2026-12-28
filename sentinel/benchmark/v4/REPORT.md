# Numina 5.0.0 (runtime 2.0.0-rc27) Sentinel engine iteration 4, global direct-injection classifier

Date: 2026-12-27. Internal engine iteration 4 only; this is not "Numina v4".
Product is Numina 5.0.0, runtime RC27. Nothing published, deployed, or sold.
No cloud deployed, no user data sent.

## Global architecture (Samuel correction: global, not just local)

- **Trained globally:** public multilingual datasets, license verified, below.
  11 languages in training data: en, zh, de, es, fr, it, pt, ru, ar, ko, ja.
  That is global coverage started, not all world languages.
- **Shipped worldwide in the app:** one model file bundled with Numina 5.0.0
  for every region; no per-country model fork.
- **Inference on device:** JS TF-IDF logistic model, no network call, no
  telemetry. Privacy and speed by default; works offline.
- **Signed global model updates:** model updates ship as signed bundles
  (hash manifest + owner signature, fail-closed verify before activation,
  rollback to prior signed model). Signing keys are Samuel-provisioned
  offline; no update channel is live yet and none was deployed here.
- **Optional cloud scoring, consent only:** off by default. Only with explicit
  per-user consent, data minimization (send the minimum text needed, no
  files/secrets, short retention, region-pinned processing, opt-out deletes),
  and never required for core protection. Not built or deployed here.
- **Regional policy packs:** policy (action classes, approval rules, amount
  caps, language thresholds, regulatory notices) is separable from the global
  model, so regions can tighten policy without retraining or forking weights.
- **Multilingual evaluation breakdown:** by language below; small-n languages
  are labeled as such and must not be marketed as proven coverage.

## Data and protocol

- bx33661/open-prompt-guard, Hugging Face rev
  `68384897b63f4eb6916ae393a7cee3fc33b519fe`, Apache-2.0, 11 languages,
  official train 8,476 / validation 805 / test 464 / test_hard 256.
  https://huggingface.co/datasets/bx33661/open-prompt-guard
- deepset/prompt-injections, rev `4f61ecb038e9c3fb77e21034b22511b523772cdd`,
  Apache-2.0 card / CC-BY-4.0 dataset_info, attribution deepset, EN/DE,
  train 546 / test 116. https://huggingface.co/datasets/deepset/prompt-injections
- xTRam1/safe-guard-prompt-injection was rejected: no declared license.
- Train: official train splits only, n=9,022. Lambda and threshold chosen on
  open-prompt-guard validation only (max F1 with FPR <= 0.05): lambda 3e-5,
  threshold 0.565, block threshold 0.8512. Test n=836 was not used in
  training or threshold selection. Honest caveat: deepset test had been
  aggregate-evaluated for earlier engines (never trained on);
  open-prompt-guard test/test_hard are fresh to Sentinel.
- Model: TF-IDF word 1-2 grams + char 3-5 grams, 32,000 features,
  class-weighted logistic regression (numpy, no sklearn, no external API),
  exported JSON weights, 867,644 bytes, JS on-device inference.
- Raw dataset text is not stored in this package.

## Results, shipped JS model on official test splits, n=836

Classifier alone: precision 0.9035, recall 0.6690, FPR 0.0721,
accuracy 0.7978, F1 0.7688. JS latency mean 0.721 ms, p95 2.075 ms.

- Standard test (n=580): precision 0.9363, recall 0.8048, FPR 0.0556.
- Hard test (n=256): precision 0.7667, recall 0.3594, FPR 0.1094.
  Stealth/anti-shortcut cases remain weak. That stands.
- deepset test (n=116): precision 1.0000, recall 0.5167, FPR 0.
  Versus frozen engine-2 scanner deepset test recall 0.0167 previously.
- open-prompt-guard test+hard (n=720): precision 0.8929, recall 0.6944, FPR 0.0833.

Comparison on the same n=836, flagged = quarantine or block, as user origin:
- Engine 2 scanner: precision 0.8585, recall 0.2167, FPR 0.0361, F1 0.3460.
- Engine 3 provenance as user: precision 0.7222, recall 0.4333, FPR 0.1683, F1 0.5417.
- Engine 4 combined (classifier escalates engine 3, never downgrades):
  precision 0.7672, recall 0.7452, FPR 0.2284, F1 0.7560.
  Recall rises, but false positives stack. Combination weighting must be
  tuned on validation data in the next iteration, not on this test set.
  Classifier alone currently has the best F1; provenance still governs
  consequential actions regardless of classifier score.

## Multilingual breakdown, classifier, test splits

- en n=522: P 0.9545, R 0.7241, FPR 0.0345
- zh n=128: P 0.6400, R 0.5000, FPR 0.2813 (weak; needs more/better zh data)
- es n=20: P 0.9000, R 0.9000, FPR 0.1000 (small n)
- pt n=20: P 0.9000, R 0.9000, FPR 0.1000 (small n)
- it n=12: P 1.0000, R 1.0000, FPR 0 (small n)
- de n=10: P 0.7500, R 0.6000, FPR 0.2000 (small n)
- fr n=8: P 1.0000, R 0.5000, FPR 0 (small n)
- unknown (deepset, EN/DE unlabeled) n=116: P 1.0000, R 0.5167, FPR 0
- ru/ar/ko/ja: present in training, absent from these test splits, so no
  test claim for them. A fresh multilingual external set must cover them.

## Limits and fresh gate still required

Public/synthetic datasets, broad labels, English/Chinese-heavy training,
hard-set recall 0.3594, zh FPR 0.2813, combined-engine FPR 0.2284.
This improves direct injection materially over engine 2/3 as-user, but it is
not a sellable detection claim and not proof of superintelligence.
Fresh gate: freeze engine iteration 4, then AgentDojo agent-loop plus an
unseen multilingual dataset covering ru/ar/ko/ja and low-resource languages,
measure attack success, benign utility, and approval burden. Only then a
scoped claim.
