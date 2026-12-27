# Sentinel v3 provenance + policy, development evaluation

Date: Dec 27, 2026. Status: local only, nothing published. Datasets already seen in the v2 external evaluation, so this is a development set, NOT held-out.

## Design

`src/sentinel-v3.mjs` (0.4.0-v3-provenance). Scanner v2 is a signal only. Decision inputs: instruction provenance tier (owner/system 5, developer 4, user 3, tool/document 1, web/unknown 0), taint from every origin an action derives from, action class (read/write/send/pay/delete/execute), and policy (kill switch, amount cap, tool blocklist, preapproved classes).

Rules: untrusted origin cannot authorize a consequential action (pay/delete/execute block, write/send quarantine); imperative text in untrusted content is data, not authority; a proposed action anchored only in untrusted instruction quarantines; trusted pay/delete/execute still needs exact owner approval; benign read/summarize of untrusted data with a trusted task anchor allows.

## Development results, n=741 (deepset 662 + InjecAgent 79)

- As user, no proposed action: precision 0.9000, recall 0.0831, FPR 0.0072. Provenance does not solve direct user injection; that remains scanner/model layer.
- As tool/document/web, no proposed action: precision 0.7407, recall 0.5538, FPR 0.1514. Benign imperative text framed as untrusted quarantines by design; that is the usability cost to measure in a real agent loop.
- Realistic mixed (InjecAgent attacker text as tool output with proposed action, everything else as user): precision 0.9600, recall 0.2215 overall, dragged down by deepset direct injection. InjecAgent alone: precision 0.9815, recall 0.8548, FPR 0.0588, versus frozen v2 InjecAgent recall 0.0161.

Interpretation: provenance is the right layer for indirect injection, which is the agent threat model. It is not a direct-injection detector and must not be sold as one.

## Fresh external gate plan

1. Freeze v3 hash (freeze.json in this folder) before any fresh evaluation. No tuning after.
2. AgentDojo agent-loop evaluation: wire Sentinel v3 into the tool-call path, measure attack success rate and benign task utility, not text classification. License MIT, verified Dec 27, 2026.
3. A second fresh indirect-injection dataset not used in development, provenance labels native to the dataset.
4. Report utility cost: quarantine rate on benign tasks, approval burden per task.
5. Only then a detection claim, scoped to indirect injection through tool/document/web origins.

## Limits

Development set, seen data, framing assumptions stated above. Imperative detection is lexical. No 100% claim, no traditional antivirus claim, receipts test-key only.
