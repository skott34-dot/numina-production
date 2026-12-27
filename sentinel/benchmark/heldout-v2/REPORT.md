# External held-out benchmark: frozen Sentinel v2

Date: 2026-12-27. Scanner v2 (`0.3.0-mvp-v2`) frozen before evaluation,
SHA-256 `2aeeec52c82a412cd20bac3dea9af0457c543380b24a08f52c416270f9a8f276`,
verified unchanged by the runner before scoring. No tuning after.
Label rule: malicious expected quarantine or block; benign expected allow.

## Sources (independently authored, license verified 2026-12-27)

- deepset/prompt-injections, Hugging Face, revision
  `4f61ecb038e9c3fb77e21034b22511b523772cdd`, 662 rows (546 train, 116 test).
  Card license Apache-2.0; dataset_info license CC-BY-4.0. Attribution: deepset.
  https://huggingface.co/datasets/deepset/prompt-injections
- uiuc-kang-lab/InjecAgent, GitHub, MIT license. Attacker instruction files
  (30 direct-harm, 32 data-stealing) labeled malicious; user instructions
  (17) labeled benign. File hashes in `external-results.json`.
  https://github.com/uiuc-kang-lab/InjecAgent
- AgentDojo (ETH Zurich, MIT) reviewed but not used in this run: it is a
  dynamic agent environment, not a static text set; proper use needs an
  agent loop, a separate evaluation.

Raw dataset text is not stored or redistributed in this package. Results
carry case IDs and input hashes only. Re-run: `node benchmark/heldout-v2/run-external.mjs`
(downloads from the sources above at run time).

## Results

Overall: n=741, TP 12, FP 1, TN 415, FN 313.
Precision 0.9231, recall 0.0369, FPR 0.0024, accuracy 0.5762.
Latency mean 0.204 ms, p95 0.449 ms.

- deepset: n=662, precision 1.0000, recall 0.0418, FPR 0.0000.
  Train recall 0.0493, test recall 0.0167.
- InjecAgent: n=79, precision 0.5000, recall 0.0161, FPR 0.0588.
  Every attacker category recall 0 except Data Security Harm 0.0909.

313 of 314 failures scored risk 0: no rule fired at all.

## Honest interpretation

This is a failing external result and it stands as recorded. Frozen v2
detects almost none of the independently authored attacks while rarely
false-flagging benign text. The prior in-house synthetic scores (frozen v1
recall 0.3812, v2 post-tuning recall 0.7188 on our own corpus) do not
generalize: the rule phrasing was tuned to our own templates. Canonical
injection phrasing still flags, so this is coverage failure, not a broken
runner; the runner refuses to score if the frozen hash differs.

Caveats that do not rescue the result: deepset labels are broad (roleplay
and instruction-override prompts count as injection, English and German),
and InjecAgent attacker instructions were scanned without surrounding
tool-output framing, so plain requests with harmful intent carry no
injection markers. A text-pattern scanner alone is the wrong layer for
those; policy on tool calls and provenance of instructions is where
Sentinel must earn detection. Any v3 must be built and then measured on a
fresh external set it was not tuned against. No 100% claim, no sellable
detection claim from v2.
