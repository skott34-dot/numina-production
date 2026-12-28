# Architecture decision and packaging roadmap

## Decision
Tauri desktop shell + local Numina daemon (Node sidecar first, Rust later) + MCP proxy sidecar + Sentinel scanner library. PWA for demo/remote read-only. CLI for power users and CI. Electron rejected: larger, heavier, more attack surface. Pure PWA rejected as primary: cannot reliably intercept local MCP/tool calls, hold kill switch, or access OS keychain.

## App layers
1. UI (this prototype): dashboard, scan, queue, policy, receipts, registry.
2. Daemon: policy engine, approval queue, receipt chain, kill switch, module registry, localhost API token auth.
3. Sidecars: MCP proxy, gateway gates, trading paper gate, PairLink simulator.
4. Evidence modules read-only: quantum receipts, Lean 277, release evidence index.
5. Blocked modules gated: PQ real keys, NUSD mainnet, FIPS module, PairLink RF.

## Packaging per OS
- macOS: Tauri .app/.dmg, Developer ID signing, notarization, hardened runtime, keychain for secrets, signed auto-update.
- Windows: Tauri MSI/NSIS, Authenticode signing, DPAPI/credential manager, signed update.
- Linux: AppImage + deb/rpm, GPG-signed packages, secret service.
- Data dirs: OS app-data, receipts append-only, policy versioned, demo data separated.
- Secrets: OS keychain only, never in repo, config, logs, or receipts. Authority/Guardian keys never in app bundle.
- Licensing: license file + offline activation option, invoice/ACH-wire first, no Stripe.
- Release gates: tests green, benchmark held-out, secret scan, SBOM, signed artifacts, hash manifest, rollback, independent audit before enterprise claims.
- Update: signed manifest, verify before install, fail closed, owner approval for major versions.

## Roadmap
Phase 1 (done prototype): localhost app, live Sentinel scan, registry, demo queue.
Phase 2: vendor scanner+proxy into app repo, real queue integration, policy editor.
Phase 3: Tauri shell, installers unsigned internal, keychain.
Phase 4: signing/notarization, auto-update, licensing, support, audit.
Phase 5: design partners via $5k diagnostic, then Sentinel tiers.
