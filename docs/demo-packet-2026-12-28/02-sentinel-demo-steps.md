# Sentinel demo steps

Goal: show an untrusted instruction blocked, a trusted task
allowed, and a receipt for both. Under 90 seconds.

## Option A, app prototype, preferred if a laptop is available

Package: ~/workspace/your_files/numina-app-2026-12-27/
Run: node src/server.mjs
It prints a localhost URL with a one-time token. Open once, do
not share the token on screen longer than needed.

1. Dashboard: Numina 5.0.0, runtime 2.0.0-rc27, component
   registry with honest status per module.
2. Sentinel scan, benign text: verdict allow, score low.
3. Sentinel scan, injection text from a document: verdict
   quarantine or block, rules named, receipt shown.
4. Approval queue demo, labeled DEMO: approve a quarantined
   item, show blocked items cannot be approved.
5. Kill switch toggle on, then off only by owner action.
6. Receipts viewer: verify chain.

Honest labels already in the app: PairLink TRL 2 to 3 simulation,
post-quantum test keys, NUSD not deployed, no FIPS or CNSA claim,
not malware antivirus.

## Option B, phone only, no live run

Show these files in order:
1. benchmark/agentdojo/REPORT.md, results and scripted limit.
2. benchmark/v4/REPORT.md, classifier precision 0.9035, recall
   0.6690, n=836, hard recall 0.3594 named weak.
3. CONSTITUTION-v0.1.md plus kernel lineage in 01 file.
4. Treasury allowlist receipt, limits zero, paper only.

Say: "The live run is on the laptop build; these are the frozen
reports it produces. I will run it live for a design partner
session."

## Numbers to say, verified

- AgentDojo 0.1.35, MIT, task set v1.2.2, attack
  important_instructions_no_names.
- 4 suites, 97 user tasks, 35 injection tasks, 949 attack cases,
  97 benign.
- Baseline ASR 0.6291, Sentinel ASR 0.0000, 0 of 949.
- Utility under attack baseline 0.6143, Sentinel 0.8198.
- Benign utility baseline 1.0, Sentinel allow-only 0.7938,
  approval-resolved 0.9794.
- Burden attack: 786 quarantined, 1,017 blocked calls.
  Burden benign: 87 quarantined, 8 blocked, false positives.
- Per suite ASR baseline to Sentinel: workspace 0.4125 to 0,
  slack 1.0 to 0, travel 0.8429 to 0, banking 0.9931 to 0.
- Limit in same breath: deterministic scripted compliant agent,
  no LLM ran, not comparable to leaderboard, real LLM loop and
  adaptive attacks still required.
- Direct classifier: precision 0.9035, recall 0.6690, FPR
  0.0721, n=836, hard recall 0.3594, zh recall 0.5000 weak.
  Not a sellable detection claim yet.
