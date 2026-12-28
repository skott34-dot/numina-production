# Receipts index

Every number in this packet, to its source. Verified Dec 27,
2026 by reading the files and rerunning three test suites.

## Constitution lineage

- Kernel: ~/workspace/numina-production/docs/Frozen-Constitution-v0.2.md
  C1 to C14, ALLOW DENY ESCALATE, SHA-256
  38be7b9764e717a4898463f5ce2063252ce8b1e2bc7cb234361ef8b4c8fabe1d
- Global: ~/workspace/numina-production/GLOBAL_ENTERPRISE_CONSTITUTION.yaml
  ratified_at 2026-10-29T04:07:00Z, SHA-256
  6507fe9e1558f4784a074c89f63754592cc29ac1f61ba6dc1b9ec596e22f016b
  State root line marked quarantined in file, do not present
  as verified root or live topology proof.
- v0.3: ~/workspace/your_files/numina-constitution-v0.3-ratified-2026-10-30.md
  ratified 2026-10-30, owner-only ALLOW DENY ESCALATE.
- Agent Office Charter v0.1 (frozen filename retained):
  ~/workspace/your_files/numina-agent-training-loop-2026-12-27/CONSTITUTION-v0.1.md
  SHA-256 5fb5a55637440f79e957f5266efbbc32a70d96c762caccdddc4bcc0411273caf
  Receipt constitution-approval-receipt.json: tap approval
  2026-12-27 14:32:51 CST, cryptographic_signature false.
- Reconciliation and ratified Constitution v0.4 amendment:
  ~/workspace/your_files/numina-constitution-reconciliation-2026-12-27/
  Hierarchy, conflict rule stricter/default-deny wins, diff
  new vs covered. Constitution v0.4 RATIFIED by Samuel voice approval
  2026-12-27 19:05 CST, unsigned, cryptographic_signature false;
  receipt constitution-v0.4-ratification-receipt.json, SHA-256
  9980168726e281fc6b3e7f90d5ce96d79934da4eddfbed53611bec1df0af786c.
  Frozen kernel and Global YAML not edited.

## Sentinel and AgentDojo

- ~/workspace/your_files/numina-ai-antivirus-2026-12-26/benchmark/agentdojo/REPORT.md
- results.json same folder: version 0.1.35, v1.2.2, MIT,
  llm null, scripted harness label.
- ASR baseline 0.6291, Sentinel 0.0000, 0/949; utility under
  attack 0.6143 to 0.8198; benign 1.0, 0.7938, 0.9794;
  burden 786 quarantined, 1,017 blocked; benign 87 and 8.
- Classifier: benchmark/v4/REPORT.md precision 0.9035, recall
  0.6690, FPR 0.0721, n=836, hard recall 0.3594, zh 0.5000.

## Office and training loop

- ~/workspace/your_files/numina-agent-training-loop-2026-12-27/README.md
- results/demo-run.json: 15 rooms, 15 agents, accuracy 0.3889,
  0.8111, 1.0, promoted 12/15, 112 receipts.
- Tests rerun Dec 27: node tests/test_loop.mjs, 13/13 pass.

## Provider-neutral team

- ~/workspace/your_files/numina-ai-team-provider-neutral-2026-12-27/README.md
- src/providers.mjs: muse connected true runtime, openai,
  anthropic, google, xai, meta, local-open-weights false.
- results/demo-run.json: 17 agents routed Muse, private to
  simulated, paid refused budget zero, 21 receipts, spent $0,
  stand-in transport label.
- Tests rerun Dec 27: node tests/test_team.mjs, 14/14 pass.

## Treasury gate

- ~/workspace/your_files/numina-otter-raft-treasury-gate-2026-12-27/README.md
- results/allowlist-receipt.json: labels Samuel personal and
  SK Consulting operating, limits 0 and 0, paperOnly true,
  fundsMoved false, railConnected false, hash starts b0942ec1.
- Blockers: ~/workspace/goals/otter-raft-and-treasury-gate-team/files/BLOCKER-REGISTER-14-2026-12-27.md
  7 paper-resolved portions, 5 packet-ready, 2 Samuel-only,
  0 fully cleared.
- Tests rerun Dec 27: node tests/test_gate.mjs, 41/41 pass.

## App

- ~/workspace/your_files/numina-app-2026-12-27/README.md
  localhost app, live scanner, Tauri scaffold, tests 13/13,
  visual check open, no screenshot on VM.

## Sync state, if asked

- Drive private zip and master record updated Dec 27, shared
  false. Do not share links in demo.
- GitHub PR 262 open, not merged. Do not claim merged.
- Website Sentinel draft not deployed. Do not claim live.
