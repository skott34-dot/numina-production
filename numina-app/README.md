# Numina App prototype

Dec 27 2026, local $0. Nothing deployed, published, committed, or pushed.
Attribution: Samuel J. Kott, Founder, CEO, Principal Investigator, SK Consulting LLC dba Numina Labs.
Version Numina 5.0.0, runtime 2.0.0-rc27.

Working localhost application integrating the real Sentinel scanner live, with dashboard, approval queue demo, policy/kill switch, receipts viewer, and component registry mapping the repository to app modules with honest status.

Run from this folder (file based): node src/server.mjs
It prints a localhost URL with a one-time token. Open once, do not share.
Tests: node --test tests/test_app.mjs  (5/5 pass)

Docs: docs/repo-inventory.md, docs/architecture-and-packaging.md
Screenshot unavailable: no browser binary on this VM, verification was tests plus fetch. Samuel open is visual check.
Limits: PairLink simulation TRL 2-3, PQ test keys, NUSD not deployed, no FIPS/CNSA, not malware AV.

Tauri scaffold Dec 27 2026: src-tauri/ Tauri v2, least-privilege capabilities, updater disabled until Samuel signing keys, tray and fail-closed kill switch, daemon sidecar design. Docs: docs/tauri-build.md. Tests: node --test tests/test_tauri_config.mjs tests/test_app.mjs (13/13). Toolchain: cargo/rustc 1.99.1 present, Tauri CLI not installed, no build attempted.
