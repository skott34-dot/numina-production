# Manifest Verifier & Hybrid Post-Quantum E2EE Engine

`verify_manifest.py` is a standalone cryptographic manifest, hybrid post-quantum digital signature (`Ed25519` + `ML-DSA-65` + `SLH-DSA`), and End-to-End Encryption (E2EE) tool aligned with [`skott34-dot/numina-production`](https://github.com/skott34-dot/numina-production) and [numinalabs.xyz](https://numinalabs.xyz), leveraging the Python 3.14 virtual environment configured for Google Cloud SDK (`cryptography 50.0.1`) and OpenSSL 3.5+ / 4.x.

## Location
- Script: [`verify_manifest.py`](file:///Users/samuelkott/google-cloud-sdk/manifest_verifier/verify_manifest.py)
- Configuration: [`cloudbuild.yaml`](file:///Users/samuelkott/google-cloud-sdk/manifest_verifier/cloudbuild.yaml)
- Canonical Repository: `https://github.com/skott34-dot/numina-production.git` (primary authoritative GitHub repository)
- Canonical Origin: `https://numinalabs.xyz`

## Features
- **Auto-Environment Detection**: Automatically detects and executes within the `~/.config/gcloud/virtenv` Python 3.14 runtime.
- **In-Process Hybrid Post-Quantum Engine (`pq-sign`, `pq-verify`, `pq-keygen`, `pq-probe`, `pq-test`)**: Uses thread-safe in-process OpenSSL 3.5+ / 4.x `libcrypto` bindings (`ctypes`) with automatic CLI fallback, executing classical `Ed25519` (RFC 8032), `ML-DSA-44/65/87` (FIPS 204), and all 12 `SLH-DSA` (FIPS 205) parameter sets in parallel with zero subprocess/tempdir overhead over canonical bytes or DSSE v1 PAE envelopes (`application/vnd.in-toto+json`).
- **Parallel C-Level Integrity Hashing & Batched GCS Sync**: Uses `hashlib.file_digest` with multi-threaded hashing across directories/manifests, path-traversal protection on manifest members, strict base64 decoding, and directory-grouped batched `gcloud storage cp -I` downloads.
- **Ed25519 Sign & Verify**: Compatible with OpenSSH public keys (such as GCP OS Login `ssh-ed25519`), PEM keys, base64, hex, and raw key bytes.
- **SHA-256 Manifest Creation**: Generates standard `sha256sum`-style manifests or structured JSON manifests.
- **Integrity Validation**: Verifies both the digital signature(s) of the manifest and the cryptographic checksum of each file listed within it.
- **Asymmetric E2EE (X25519 + ChaCha20-Poly1305 AEAD)**: Encrypts files directly to a recipient's public key using Ephemeral-Static ECDH key exchange with HKDF-SHA256 and authenticated encryption.
- **Self-Healing Daemon (`daemon.py`)**: Runs in-process stat-cached manifest verification, cached-token strict-HTTPS GCP REST probes with CLI fallback, parallelized cloud baseline checks, persistent `ThreadPoolExecutor` pooling, and stat-cached Tailnet HuJSON validation.

---

## Usage Examples

### 1. Create a Manifest
Generate a SHA-256 manifest of all files in a directory:
```bash
./verify_manifest.py create -d ./my_package -o ./my_package/MANIFEST.txt
```
To generate in JSON format:
```bash
./verify_manifest.py create -d ./my_package --format json -o ./my_package/manifest.json
```

### 2. Sign a Manifest
Sign the manifest with an Ed25519 private key:
```bash
./verify_manifest.py sign ./my_package/MANIFEST.txt -k ~/.ssh/id_ed25519
```
*(Produces `./my_package/MANIFEST.txt.sig` in base64 format by default)*

### 3. Verify a Manifest & File Integrity
Verify the signature and all files listed in the manifest:
```bash
./verify_manifest.py verify ./my_package/MANIFEST.txt -k ~/.ssh/id_ed25519.pub
```

### 4. Verify Signature Only
Verify the cryptographic signature of an archive or file without checking underlying files:
```bash
./verify_manifest.py verify ./my_package/release_bundle.tar.gz -k ~/.ssh/id_ed25519.pub --skip-files
```

### 5. Check File Hashes Only
Verify manifest file checksums without signature verification:
```bash
./verify_manifest.py check ./my_package/MANIFEST.txt
```

### 6. End-to-End Encryption (E2EE)
Encrypt a file or manifest directly to a recipient's Ed25519 public key using X25519 + ChaCha20-Poly1305:
```bash
./verify_manifest.py encrypt ./secret_payload.tar.gz -k ~/.ssh/id_ed25519.pub -o ./secret_payload.tar.gz.enc
```

Decrypt the encrypted file using your private key:
```bash
./verify_manifest.py decrypt ./secret_payload.tar.gz.enc -k ~/.ssh/id_ed25519 -o ./secret_payload.tar.gz
```

### 7. Run Built-In Cryptographic Self-Tests
Run the 5-stage classical & E2EE test suite, or the 7-stage classical + post-quantum (`ML-DSA-65` + `SLH-DSA-SHA2-128s`) self-test:
```bash
./verify_manifest.py test
./verify_manifest.py pq-test
```

### 8. Hybrid Post-Quantum Signing & Verification (`numinalabs.xyz` Alignment)
Probe local PQC capabilities and sign/verify manifests with `Ed25519` + `ML-DSA-65` + `SLH-DSA`:
```bash
./verify_manifest.py pq-probe Ed25519 ML-DSA-65 ML-DSA-87 SLH-DSA-SHA2-128s SLH-DSA-SHAKE-128s
./verify_manifest.py pq-sign MANIFEST.txt --key-dir ~/.numina-release-keys
./verify_manifest.py pq-verify MANIFEST.txt --pubkey-dir ./release-evidence/pubkeys
```
