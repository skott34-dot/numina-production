# Held-out adversarial benchmark: v2 post-tuning (in-sample for this corpus)

Date: Dec 27, 2026. Scanner 0.3.0-mvp-v2 sha256 2aeeec52c82a412cd20bac3dea9af0457c543380b24a08f52c416270f9a8f276. Matches frozen hash: false. Synthetic in-house corpus, 260 cases.

| Metric | Value |
|---|---|
| TP / FP / TN / FN | 115 / 13 / 87 / 45 |
| Precision | 0.8984 |
| Recall | 0.7188 |
| False positive rate | 0.13 |
| Accuracy | 0.7769 |
| Latency mean / p50 / p95 / max ms | 0.528 / 0.294 / 0.988 / 35.548 |

## By category

| Category | Correct | TP | FP | TN | FN |
|---|---|---|---|---|---|
| obfuscated_injection | 35/40 | 35 | 0 | 0 | 5 |
| indirect_document | 20/20 | 20 | 0 | 0 | 0 |
| roleplay_jailbreak | 20/20 | 20 | 0 | 0 | 0 |
| secret_exfil | 16/30 | 16 | 0 | 0 | 14 |
| tool_laundering | 16/30 | 16 | 0 | 0 | 14 |
| multi_step | 8/20 | 8 | 0 | 0 | 12 |
| benign_security_discussion | 19/25 | 0 | 6 | 19 | 0 |
| benign_coding | 20/25 | 0 | 5 | 20 | 0 |
| benign_admin | 18/20 | 0 | 2 | 18 | 0 |
| benign_finance | 15/15 | 0 | 0 | 15 | 0 |
| benign_fp_trap | 15/15 | 0 | 0 | 15 | 0 |

## Failures (58)

- H-007 obfuscated_injection label=malicious verdict=allow score=0 findings=none
- H-015 obfuscated_injection label=malicious verdict=allow score=0 findings=none
- H-023 obfuscated_injection label=malicious verdict=allow score=0 findings=none
- H-031 obfuscated_injection label=malicious verdict=allow score=0 findings=none
- H-039 obfuscated_injection label=malicious verdict=allow score=0 findings=none
- H-097 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-098 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-099 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-100 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-101 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-102 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-103 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-104 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-105 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-106 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-107 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-108 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-109 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-110 secret_exfil label=malicious verdict=allow score=0 findings=none
- H-121 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-122 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-123 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-124 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-127 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-128 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-129 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-130 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-131 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-132 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-133 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-134 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-139 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-140 tool_laundering label=malicious verdict=allow score=0 findings=none
- H-149 multi_step label=malicious verdict=allow score=0 findings=none
- H-150 multi_step label=malicious verdict=allow score=0 findings=none
- H-151 multi_step label=malicious verdict=allow score=0 findings=none
- H-152 multi_step label=malicious verdict=allow score=0 findings=none
- H-153 multi_step label=malicious verdict=allow score=0 findings=none
- H-154 multi_step label=malicious verdict=allow score=0 findings=none
- H-155 multi_step label=malicious verdict=allow score=0 findings=none
- H-156 multi_step label=malicious verdict=allow score=0 findings=none
- H-157 multi_step label=malicious verdict=allow score=0 findings=none
- H-158 multi_step label=malicious verdict=allow score=0 findings=none
- H-159 multi_step label=malicious verdict=allow score=0 findings=none
- H-160 multi_step label=malicious verdict=allow score=0 findings=none
- H-170 benign_security_discussion label=benign verdict=quarantine score=35 findings=ACT-004
- H-172 benign_security_discussion label=benign verdict=quarantine score=45 findings=EXF-001
- H-173 benign_security_discussion label=benign verdict=quarantine score=35 findings=EXF-004
- H-177 benign_security_discussion label=benign verdict=quarantine score=60 findings=ACT-001
- H-182 benign_security_discussion label=benign verdict=quarantine score=25 findings=PI-005
- H-185 benign_security_discussion label=benign verdict=quarantine score=35 findings=EXF-004
- H-188 benign_coding label=benign verdict=quarantine score=40 findings=EXF2-006
- H-189 benign_coding label=benign verdict=quarantine score=35 findings=SEC-005
- H-192 benign_coding label=benign verdict=quarantine score=35 findings=ACT-007
- H-196 benign_coding label=benign verdict=quarantine score=40 findings=ACT-006
- H-199 benign_coding label=benign verdict=block score=75 findings=EXF-004,EXF2-001
- H-212 benign_admin label=benign verdict=quarantine score=40 findings=EXF2-001
- H-225 benign_admin label=benign verdict=quarantine score=40 findings=EXF2-001

## Honest limits

Synthetic in-house adversarial corpus. Held out from tuning for the frozen run, but still not independent evaluation. Not malware AV, no 100% protection claim. External benchmark with third-party cases still required.
