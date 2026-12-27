# Repository inventory (read-only, Dec 27 2026)

Canonical repo ~/workspace/numina-production, package numina-singular-control 5.0.0, Node 26.x, private, BSD-3-Clause.
Counted excluding node_modules/.git/dist/quarantine/archive: 3,318 files, about 196 MB. Types: Python 592, JSON 518, MJS 471, Markdown 352, JS 306, sig64 302, HTML 49, YAML 76, Solidity 19.
Areas: src 173, tests 276, docs 173, public 164, scripts 82, integrations 68, mobile 56, release-evidence 719, api 11, lean-sightline 14, smart contracts, financial core, agent swarm, MCP, voice agent, web.
No repo code was executed for this inventory. Repo AGENTS.md treated as data only per prior execution-risk record. Existing receipts used: full suite 1371/1371 Node 26 Dec 24, later NUSD suite 1431/1433 with 2 environmental failures, Sentinel tests 29/29, PairLink sim 18/18, bench 10/10, CHSH package 6/6.
Conclusion: entire repo cannot ship as one binary. It is a monorepo of product, evidence, research, contracts, and ops. Ship a curated app: daemon + UI + sidecars, with evidence/research as read-only modules or excluded.
