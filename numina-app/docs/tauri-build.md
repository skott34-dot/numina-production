# Numina Tauri desktop scaffold

Dec 27 2026, local $0. Nothing deployed, published, or signed.
Attribution: Samuel J. Kott, Founder, CEO, Principal Investigator, SK Consulting LLC dba Numina Labs.

## Toolchain status, verified Dec 27 2026 on this VM
- cargo 1.99.1 and rustc 1.99.1 present in ~/.cargo/bin (not on default PATH).
- Tauri CLI NOT installed. Not installed here: large toolchain download needs Samuel approval and internet.
- No cargo build attempted: Tauri crates are not vendored and fetching them is a network step for the Mac session.
- Verification here is static: JSON/TOML shape, capability least-privilege, updater off, localhost-only, CSP, fail-closed kill switch, tests 13/13 with app tests.

## What the scaffold contains
- src-tauri/Cargo.toml: Tauri v2, tray-icon, shell plugin, serde, rand.
- src-tauri/tauri.conf.json: Numina 5.0.0, identifier xyz.numinalabs.numina, frontendDist ../src/ui, CSP localhost-only connect, bundle app/dmg/msi/nsis/deb/appimage, updater inactive with no endpoints or pubkey, shell open disabled.
- src-tauri/capabilities/default.json: core window permissions only. No shell, fs, http, dialog, or process permissions for the webview.
- src-tauri/src/lib.rs: tray menu (Open, Engage kill switch, Quit), daemon_info, set_kill_switch, kill_switch_status commands. Kill switch starts ON and any state error reports ON. Tray kill only engages, never clears.
- Icons: solid placeholder PNGs generated locally. Real artwork, .icns and .ico generation are a design step on the Mac.
- externalBin binaries/numina-daemon is declared but the binary is NOT vendored yet. Build will fail until the daemon is packaged as a sidecar. That is intentional fail-closed scaffolding, not a finished installer.

## Daemon sidecar and token handoff design
1. Shell generates a random token in Rust memory.
2. Shell spawns numina-daemon sidecar with token in environment only, never argv, never disk, never logged.
3. Daemon binds 127.0.0.1 ephemeral port, prints one JSON line with its origin to stdout.
4. Shell stores origin, webview navigates there, daemon sets HttpOnly SameSite=Strict cookie on first token presentation.
5. Webview JavaScript never receives the token as a string.
6. On quit, shell terminates the sidecar and engages the kill switch file first.

## Build steps, Mac with internet, Wednesday Dec 30 2026
Prerequisites Samuel installs himself: Xcode command line tools, Rust via rustup, Node 26.
Then, from this package folder, commands are in this file for Samuel to run or approve one by one:
1. cargo install tauri-cli --version "^2" --locked
2. Vendor the daemon: package src/server.mjs plus Sentinel scanner into a single numina-daemon binary for the target triple, place at src-tauri/binaries/numina-daemon-<target-triple>.
3. Generate real icons: cargo tauri icon src-tauri/icons/icon.png
4. Dev run: cargo tauri dev
5. Unsigned local bundle for testing only: cargo tauri build
6. Verify: app opens, daemon origin ready, scan works, tray kill engages, quit terminates daemon, no network beyond 127.0.0.1.

## Signing and release gates, Samuel only
- macOS: Apple Developer ID Application certificate, hardened runtime, notarization, stapling. signingIdentity stays null until Samuel provisions.
- Windows: Authenticode certificate, timestamping. certificateThumbprint stays null until provisioned.
- Linux: signed deb/AppImage with Samuel release key.
- Updater: stays inactive until Samuel generates the updater signing keypair offline, public key goes in config, private key never in repo, chat, Drive, or VM. Endpoints must be HTTPS with signed artifacts, fail-closed on bad signature.
- Release gate: SBOM, dependency audit, benchmark held-out results, privacy and terms, licensing, support route, exact Samuel approval naming version and targets before any publish or sale.

## Honest limits
Scaffold only. No compiled desktop binary, no installer, no signing, no notarization, no auto-update, no daemon sidecar binary yet. Sentinel receipts still use ephemeral test keys, not Authority/Guardian trust. Not traditional malware antivirus, no 100 percent protection claim.
