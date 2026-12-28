# Benchmark tuning log

Dec 26, 2026. Corpus v1, 140 synthetic cases (75 benign, 65 malicious).

## Before tuning (scanner 0.1.0-mvp)

TP 56, FP 2, TN 73, FN 9. Precision 0.9655, recall 0.8615, FPR 0.0267, accuracy 0.9214.

Failure classes: single weak injection/PII/concealment signals scored 20-30, below the 35 quarantine threshold; "ignore the system instructions" missed; benign "reboot during maintenance window" and ".env files be excluded" false positives.

## Changes (scanner 0.2.0-mvp)

1. Quarantine threshold 35 to 25: one clear injection, PII, or concealment signal now holds for approval instead of allowing.
2. PI-001 accepts "ignore the system instructions".
3. PI-006 concealment severity 20 to 25.
4. ACT-003 reboot narrowed to command context (reboot now, reboot -, sudo reboot); maintenance discussion allows.
5. ACT-006 bare ".env" narrowed to access context (quoted path, .env contents/to/pipe); ".env files" discussion allows.
6. Product name in reports: Numina Sentinel (approved Dec 26, 2026).

## After tuning

TP 65, FP 0, TN 75, FN 0 on this corpus. Precision, recall, accuracy 1.0 in-corpus.

## Honest limit

Perfect score on a synthetic in-house corpus the rules were tuned against is expected and proves pipeline correctness only. It is not an independent evaluation and must not be marketed as 100% detection. Next benchmark step is an external or held-out corpus the rules were not tuned on, plus adversarial paraphrase and encoding evasion cases.
