# Workspace Guardrails: Manifest Verifier

## Core Invariants: "Stay Aligned"
1. **Permanent Workspace Anchoring**:
   * All project files, documentation, skills, and configuration MUST reside strictly in `/Users/samuelkott/google-cloud-sdk/manifest_verifier`.
   * NEVER redirect, create, or re-introduce scratch paths (e.g., `~/.gemini/antigravity/scratch/`) or secondary directories.

2. **Environment & PATH Discipline**:
   * Always account for the user's shell environment routed through `~/.config/numina/bin`.
   * CLI tools must be symlinked into `~/.config/numina/bin` so they are immediately accessible in the user's local terminal.
   * Execution must use the gcloud Python 3.14 virtenv runtime (`~/.config/gcloud/virtenv/bin/python3.14`) or the verified launcher on PATH (`verify_manifest`).

3. **Cryptographic Identity & Post-Quantum Security**:
   * Primary & authoritative GitHub repository: `https://github.com/skott34-dot/numina-production.git` (`skott34-dot/numina-production`); canonical verification origin: `https://numinalabs.xyz`.
   * Use the registered identity `skott34@gmail.com`, public key `skott34-ed25519`, and hybrid post-quantum `SKOTT34-*` keys (`Ed25519` required + `ML-DSA-65`/`ML-DSA-87` FIPS 204 + `SLH-DSA` FIPS 205 over identical canonical bytes).
   * Respect private key passphrase protection (`~/.ssh/id_ed25519` is encrypted with `aes256-ctr` + `bcrypt`); never assume keys are unencrypted.

4. **Continuous Manifest Synchronization**:
   * Whenever files in this workspace are added, updated, or removed, `MANIFEST.txt` MUST immediately be regenerated (`verify_manifest create -d . -o MANIFEST.txt`) and verified (`verify_manifest check MANIFEST.txt`).
   * No task is considered complete until all workspace assets pass integrity checks.

---

## Active Asset Index
Refer to the `gcloud-installed-assets` skill (`.agents/skills/gcloud-installed-assets/SKILL.md`) for the complete catalog of verified executables, Ed25519 public key formats (OpenSSH, PEM, DER), GCS buckets, and virtual environments configured for this project.
