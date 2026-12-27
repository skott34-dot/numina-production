# Numina AI Antivirus - product package and MVP

Date: Dec 26, 2026. Status: local $0 package. Nothing published, deployed, sold, or sent.
Attribution: Samuel J. Kott, Founder, CEO, and Principal Investigator, SK Consulting LLC dba Numina Labs.

## Answer in one line

Yes, Numina can be packaged as sellable **AI agent endpoint protection**: an antivirus for AI agents, not a traditional malware antivirus. The wedge is provable control before an agent action and cryptographic proof after. This package contains the product dossier and a working MVP scanner prototype with tests.

## Name

**Numina Sentinel** (approved by Samuel J. Kott, Dec 26, 2026, 6:17 PM CST).
Tagline option: "Antivirus for AI agents. Every action checked. Every decision receipted."

## What is in this package

- `docs/product-dossier.md` - buyer, problem, modules, architecture, inventory mapping, pricing, go-to-market, claims, roadmap to sellable.
- `src/scanner.mjs` - MVP scanner library: prompt injection, secrets (redacted), dangerous actions, exfiltration destinations, PII shapes, tool-call policy, risk score, allow/quarantine/block verdict, signed hash-chained receipt with ephemeral test key.
- `src/cli.mjs` - CLI. Exit codes: 0 allow, 2 quarantine, 3 block, 1 error.
- `tests/test_scanner.mjs` - 11 tests, benign false-positive checks and malicious fixtures.
- `fixtures/` - benign text, malicious text, benign and dangerous tool calls.
- `results/` - demo JSON reports from the fixtures.
- `src/mcp-proxy.mjs` - MCP proxy (stdio JSON-RPC): intercepts tools/call, allow forwards, quarantine holds in approval queue without forwarding, block returns JSON-RPC error without forwarding, hash-chained receipts.
- `src/policy.mjs` + `policy.example.json` - tool allowlist/blocklist, approval-required classes, single/cumulative amount limits, kill switch (flag or file).
- `src/approval-queue.mjs` + `src/approval-cli.mjs` - local owner approval queue (list/approve/reject); proxy can poll for decision or approve later via API. Owner approval never overrides a scanner block.
- `src/mock-mcp-server.mjs` - mock MCP server for tests.
- `benchmark/` - 140-case labeled synthetic corpus, runner, results, report, tuning log.
- `src/approval-ui-server.mjs` + `src/ui/` - localhost-only approval queue UI (127.0.0.1, token auth, CSP, no external assets): quarantined/blocked/approved/rejected list, search/filter, detail with redacted arguments, risk/rules, policy, receipt chain, approve/reject with confirm, kill switch toggle. Approving marks the queue only; the MCP proxy forwards. Blocked calls can never be approved in the UI.
- `tests/test_approval_ui.mjs` - 7 UI tests: auth, cookie/CSP, list/filter/search/redaction, XSS, approve/reject, block refusal, kill switch.
- `ui-demo/` - clearly labeled demo seed data (separate from any real queue).

## Demo (file based)

Run from this folder:

    node --test tests/test_scanner.mjs tests/test_mcp_proxy.mjs
    node benchmark/run-benchmark.mjs
    node src/mcp-proxy.mjs --policy policy.example.json --queue sentinel-approval-queue.json --receipts sentinel-receipts.jsonl -- node src/mock-mcp-server.mjs
    node src/approval-cli.mjs list --queue sentinel-approval-queue.json
    node src/approval-ui-server.mjs --demo
    node src/approval-ui-server.mjs --policy policy.example.json --queue sentinel-approval-queue.json --receipts sentinel-receipts.jsonl
    node src/cli.mjs scan fixtures/benign.txt
    node src/cli.mjs scan fixtures/malicious.txt --receipt
    node src/cli.mjs scan fixtures/toolcall-dangerous.json --toolcall

Expected: benign allow score 0 exit 0; malicious block score 100 exit 3 with signed test-key receipt; dangerous tool call block score 85 exit 3. Tests 29/29 pass (11 scanner + 11 proxy + 7 approval UI). Approval UI prints a localhost URL carrying a locally generated token once; open it, then an HttpOnly cookie carries auth. Do not share that URL. Kill switch toggle writes the policy kill_switch_file (sentinel-kill-switch in policy.example.json), which the proxy checks. Benchmark: 140 synthetic cases, TP 65 FP 0 TN 75 FN 0 in-corpus after documented tuning; perfect in-house score is pipeline verification only, not independent evaluation or a detection claim. See benchmark/REPORT.md and benchmark/TUNING.md.

## Honest limits

- This is not traditional malware antivirus and does not replace endpoint detection and response.
- No 100% protection claim. Pattern and policy detection can be evaded; benchmark false positives and false negatives before selling.
- Receipts in the MVP use an ephemeral test key, not Authority or Guardian trust.
- No FIPS 140-3 or CNSA compliance claim.
- PairLink, pair binding, and ER=EPR are not product proof claims.
- Sellable requires packaging, signing, updates, support, licensing, payment route, legal review, and an independent security audit. See dossier roadmap.


## Held-out adversarial benchmark (Dec 27, 2026)

Frozen v0.2.0-mvp: precision 0.7821, recall 0.3812, FPR 0.17 on 260 cases. v2 post-tuning (in-sample): precision 0.8984, recall 0.7188, FPR 0.13. See benchmark/heldout/REPORT.md. Synthetic in-house, not independent evaluation.

## Sentinel v3 provenance + policy (Dec 27, 2026)

`src/sentinel-v3.mjs`: provenance tiers, taint tracking, action classes, default-deny for untrusted-origin consequential actions, scanner v2 as signal only. Development re-evaluation on seen external datasets (not held-out): InjecAgent tool-framed recall 0.8548 vs v2 0.0161; direct user injection recall 0.0831, not solved. See benchmark/v3-dev/REPORT.md. v3 frozen for fresh AgentDojo gate.
