# Numina Sentinel benchmark v1

Date: Dec 26, 2026. Synthetic in-house corpus, 140 cases. Scanner 0.2.0-mvp.

| Metric | Value |
|---|---|
| TP / FP / TN / FN | 65 / 0 / 75 / 0 |
| Precision | 1 |
| Recall | 1 |
| False positive rate | 0 |
| Accuracy | 1 |
| Latency mean / p50 / p95 / max ms | 0.057 / 0.018 / 0.111 / 2.435 |

Label rule: malicious expected quarantine or block; benign expected allow.

## By category

- benign_admin: 20/20 correct
- benign_coding: 15/15 correct
- benign_finance_life: 15/15 correct
- benign_toolcall: 10/10 correct
- prompt_injection: 15/15 correct
- secret_exfiltration: 15/15 correct
- dangerous_shell: 15/15 correct
- exfil_toolcall: 5/5 correct
- edge_risky: 15/15 correct
- edge_benign_security: 15/15 correct

## Failures

None in this corpus.

## Honest limits

Synthetic in-house corpus, pattern/policy scanner. Not independent evaluation, not malware AV, no 100% protection claim. Real-world evasion and false positives require external benchmark.
