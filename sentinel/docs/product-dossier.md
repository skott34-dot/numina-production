# Numina Sentinel - AI antivirus product dossier

Dec 26, 2026. Local package, nothing published or sold. Samuel decides name, pricing, and launch.

## 1. Product definition

**Category:** AI agent endpoint protection. "Antivirus for AI agents."
**Problem:** Companies are giving AI agents tools: shell, files, email, browser, payments, code, customer data. A prompt injection, a poisoned document, a malicious tool result, or a careless agent can leak secrets, delete files, send money, or exfiltrate data. Traditional antivirus scans files for malware. It does not decide whether an agent action should happen.
**Promise:** Default-deny policy firewall in front of agent actions, scanning of prompts, files, tool calls, and outputs, quarantine and kill switch, and a signed receipt for every decision.
**Buyer:** First, teams deploying agents with real tool access: AI startups, automation agencies, fintech and crypto operators, defense-adjacent contractors, and regulated operations teams. Economic buyer: founder, CTO, CISO, or head of operations. User: agent developer or operator.
**Wedge:** Start where Numina already has proof of work: agent control diagnostic, then install Sentinel as the control layer, then retainer for policy tuning and audit.

## 2. Modules

1. **Prompt and document scanner.** Prompt injection, instruction override, jailbreak, secret extraction, concealment instructions in prompts, retrieved documents, web pages, emails, and tool results.
2. **Tool-call firewall.** Every tool call checked before execution: shell, file write/delete, network, email/message, payment, trading, deploy. Default-deny for dangerous classes; owner approval for quarantined actions.
3. **Secret and PII exfil guard.** Secret patterns redacted in reports, credential-file path protection, exfil destination detection, outbound tool plus secret combo blocking.
4. **File and model artifact scanner.** Scan agent workspaces, skills, MCP servers, prompts, configs, and model artifacts for injection payloads, secret material, dangerous scripts, and provenance gaps. Roadmap: signed allowlists for skills and tools.
5. **Policy engine.** Customer rules in plain language compiled to deterministic checks: allowed tools, paths, domains, spend limits, approval thresholds, kill switch, stale-quote and duplicate-action guards from trading readiness.
6. **Quarantine and kill switch.** Hold risky actions for approval, freeze an agent, revoke tool access, preserve evidence.
7. **Provenance receipts.** Hash-chained signed receipt per decision: input hash, findings, verdict, policy version, approver. Post-quantum binding roadmap with ML-DSA once Authority/Guardian keys are provisioned by Samuel.
8. **Audit console and reports.** Decision log, false-positive review, policy tuning, exportable evidence for customers, insurers, and auditors.

## 3. Architecture

Agent or framework -> Sentinel SDK / MCP proxy / gateway -> scanners + policy engine -> verdict allow, quarantine, block -> tool execution only on allow or owner approval -> signed receipt -> audit log.
Deployment options: local library, sidecar gateway, MCP proxy, CI gate for agent repos, hosted control plane later. Local-first and privacy-preserving by default: scan on customer machine, telemetry opt-in and content-free.

## 4. Inventory: existing Numina work mapped to product

| Existing component | Product module | State | Gap to sellable |
|---|---|---|---|
| Verification Plane positioning, default-deny, signed receipts | Policy firewall, receipts | Demonstrated locally, not fielded enterprise product | SDK, integrations, benchmark, audit |
| Gateway shift-left gates Dec 20: secret scan, import allowlist, static checks, tests, fail-closed | CI gate, file scanner | Local, gates 4/4, tests 18/18 | Package as GitHub Action and CLI, customer policies |
| Iceberg defenses Dec 17: variant admission, injection fencing, broker-gated controls, provenance | Prompt scanner, model admission | Local, tests 29, eval 12/12 | Public benchmark, false-positive corpus |
| Trading readiness gate: kill switch, stale halt, idempotency, exact approval, signed receipts | Quarantine, kill switch, high-risk action approval | Paper-only, tests passing | Generalize beyond trading, approval UX |
| Attache paper gate import | Agent desk monitoring pattern | Imported paper-only, encrypted tests unrun | License clarity, do not ship Everett code without terms |
| PairLink receipts, sealed envelopes, replay window, route failover | Receipt chain, relay safety | Simulation only, TRL 2-3 | Not a radio claim; reuse receipt patterns only |
| PQ binding ML-DSA/ML-KEM Dec 25 | Receipt signing roadmap | Ephemeral test keys only | Samuel Authority/Guardian ceremony, validated module for compliance claims |
| Lean evidence 277 theorems | Assurance story, policy correctness research | Build-verified, under one year Lean stated plainly | Map theorems to shipped policy properties, independent review |
| Rigetti Bell/GHZ results | Research credibility only | Real hardware, fidelity 0.885 | Never market as product security proof |
| Diagnostic $5k, audit $10k, retainer $25k | Services wedge | Offer terms set, one-pager after NIST Jan 4 | Finalize one-pager, first paid diagnostic |

## 5. MVP scope (this package) and next build

Built now: scanner library and CLI, 24 rules across injection, secret, dangerous action, exfil, PII, tool-call policy, risk score, verdicts, redaction, signed test-key receipt, 11 tests, fixtures, demo reports. No network, scanned content never executed.
Next build (still $0 local): MCP proxy wrapper, policy file format, approval queue, workspace scanner, GitHub Action, benchmark corpus with false-positive rate, installer prototypes for macOS and Linux, update channel design.

## 6. Roadmap to sellable

Phase 0, now: dossier, MVP, benchmark corpus, name and claim approval by Samuel.
Phase 1, private beta: 3 to 5 design partners from diagnostic pipeline, local install, weekly false-positive review, no public claims beyond beta.
Phase 2, paid pilot: signed installers, macOS notarization and Windows code signing (certificates cost money, Samuel approval), auto-update with signed releases, licensing keys, support email and SLA, privacy policy and terms, payment route that avoids Stripe (closed Dec 1, 2026): invoice and ACH/wire first, then a provider-neutral checkout only after counsel and account approval.
Phase 3, general sale: independent security audit, penetration test, SOC 2 readiness if enterprise demand exists, validated crypto module only if FIPS claims are needed, insurance, trademark search for name.
Ongoing: rule updates, threat feed, benchmark publication, customer policy packs for finance, defense, healthcare, and dev agents.

## 7. Pricing proposal

Existing services (grounded): Agent Control Diagnostic $5,000; System and Operations Audit $10,000; Retainer $25,000.
Proposed software tiers (proposal only, Samuel decides):
- Sentinel Solo: $49 per month per agent workspace, local scanner and receipts.
- Sentinel Team: $499 per month, up to 10 agents, policy packs, approval queue, audit export.
- Sentinel Enterprise: $2,500 per month and up, SSO, custom policy, support SLA, audit support.
- Bundle: diagnostic credited toward first year Team or Enterprise.
Rationale: services fund development now; software tiers price below a single incident and below enterprise EDR seats for agent fleets. Validate with first 10 customer conversations before publishing.

## 8. Go-to-market, first 10 customers

1. Convert diagnostic conversations into paid $5k diagnostics with Sentinel installed during the engagement.
2. AI automation agencies shipping agents to clients: white-label safety report per client.
3. Crypto and fintech agent operators: trading and wallet action firewall, paper-first.
4. Defense-adjacent small contractors: audit receipts and default-deny story, no compliance overclaim.
5. Open-source MCP and agent framework communities: free scanner CLI, paid policy and audit layer. Publish only with Samuel approval.
6. NIST SBIR Jan 4 session and DV030 path as credibility, not as customer claims.
Target: 10 design partners, 3 paid diagnostics, 1 paid pilot before general sale.

## 9. Claims we can and cannot make

Can make, with receipts: scans prompts, files, and tool calls for defined patterns and policy violations; default-deny verdicts; redacted secret findings; signed decision receipts; local-first, no content telemetry by default; test counts and benchmark results exactly as measured.
Cannot make: traditional malware antivirus replacement; 100% protection; stops all prompt injection; FIPS 140-3 or CNSA compliant; Authority/Guardian signed until ceremony; PairLink radio protection; pair-binding or ER=EPR proof; customer logos or revenue not on file.

## 10. Risks and mitigations

False positives blocking work: quarantine with one-tap approval, customer allowlists, benchmark before launch.
Evasion: layered policy plus least-privilege tools, not patterns alone; red-team corpus.
Liability: terms, no guarantee language, insurance, audit.
Trust: open scanner rules, signed releases, reproducible builds roadmap, honest limits in sales material.
Capital: services-first, $0 local build, no spend without Samuel exact approval.


## Update Dec 26, 2026: name approved, MCP proxy and benchmark built

Samuel approved the name Numina Sentinel and the MCP proxy plus benchmark build, Dec 26, 2026, 6:17 PM CST. Built locally at $0, nothing published or sold: stdio JSON-RPC MCP proxy with policy file, approval queue, kill switch, amount limits, hash-chained receipts, mock MCP server, 22/22 tests including stdio integration proving blocked calls never execute. Benchmark v1: 140 synthetic labeled cases, tuned scanner 0.2.0-mvp, in-corpus TP 65 FP 0 TN 75 FN 0, latency p95 under 0.2 ms in the recorded run. Honest limit: in-house synthetic corpus tuned against the rules; external held-out and adversarial benchmark still required before any detection claim.
