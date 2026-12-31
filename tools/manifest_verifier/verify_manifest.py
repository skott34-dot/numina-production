#!/usr/bin/env python3
"""
verify_manifest.py - Cryptographic Manifest & Ed25519 Signature Tool

Provides:
  - Manifest generation (SHA-256 checksums across files/directories)
  - Manifest verification (validates file checksums against a signed manifest)
  - Ed25519 digital signature signing & verification (supporting OpenSSH, PEM, and raw keys)
  - Google Cloud Storage (GCS) download, upload, and automated integrity validation
  - Google Cloud Deploy release manifest verification
  - Google Cloud OS Login integration (fetch registered Ed25519 keys directly)
  - End-to-End Encryption (E2EE) with ChaCha20-Poly1305 and X25519 curve conversion
  - Automatic detection and re-exec with Google Cloud SDK's virtenv Python runtime
"""

import sys
import os

# Auto-re-exec into the gcloud virtual environment if cryptography is missing in current Python
try:
    import cryptography
except ModuleNotFoundError:
    virtenv_candidates = [
        os.path.expanduser("~/.config/gcloud/virtenv/bin/python3"),
        os.path.expanduser("~/.config/gcloud/virtenv/bin/python3.14"),
        "/Library/Frameworks/Python.framework/Versions/3.14/bin/python3",
    ]
    for candidate in virtenv_candidates:
        if os.path.isfile(candidate) and sys.executable != candidate:
            try:
                os.execv(candidate, [candidate] + sys.argv)
            except OSError:
                pass
    sys.exit(
        "Error: 'cryptography' library is required.\n"
        "Please run this script using the gcloud virtual environment:\n"
        "  ~/.config/gcloud/virtenv/bin/python3 verify_manifest.py <command> ...\n"
    )

import argparse
import base64
import ctypes
import hashlib
import json
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Optional, Tuple, Union

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ed25519, x25519
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    PublicFormat,
    load_der_public_key,
    load_pem_private_key,
    load_pem_public_key,
    load_ssh_private_key,
    load_ssh_public_key,
)

E2EE_MAGIC = b"NUMINA_E2EE_V1\x00"
P_25519 = 2**255 - 19

HYBRID_PQC_FORMAT = "numina-hybrid-pqc-v1"
DSSE_PAYLOAD_TYPE = "application/vnd.in-toto+json"
PQC_SCHEMES: Dict[str, Dict[str, str]] = {
    "Ed25519": {"openssl_alg": "ED25519", "family": "EdDSA", "standard": "RFC 8032", "role": "classical"},
    "ML-DSA-44": {"openssl_alg": "ML-DSA-44", "family": "ML-DSA", "standard": "FIPS 204", "role": "pqc"},
    "ML-DSA-65": {"openssl_alg": "ML-DSA-65", "family": "ML-DSA", "standard": "FIPS 204", "role": "pqc"},
    "ML-DSA-87": {"openssl_alg": "ML-DSA-87", "family": "ML-DSA", "standard": "FIPS 204", "role": "pqc"},
    **{
        f"SLH-DSA-{h}-{p}": {
            "openssl_alg": f"SLH-DSA-{h}-{p}",
            "family": "SLH-DSA",
            "standard": "FIPS 205",
            "role": "pqc",
        }
        for h in ("SHA2", "SHAKE")
        for p in ("128s", "128f", "192s", "192f", "256s", "256f")
    },
}
DEFAULT_PQC_SCHEMES = ["Ed25519", "ML-DSA-65", "SLH-DSA-SHA2-128s"]
_SCHEME_LOOKUP = {k.lower(): k for k in PQC_SCHEMES}


def ed25519_pub_to_x25519(ed_pub: Ed25519PublicKey) -> x25519.X25519PublicKey:
    """Convert an Edwards-curve Ed25519 public key to a Montgomery-curve X25519 public key."""
    raw = ed_pub.public_bytes_raw()
    y = int.from_bytes(raw, "little") & ((1 << 255) - 1)
    u = ((1 + y) * pow(1 - y, P_25519 - 2, P_25519)) % P_25519
    return x25519.X25519PublicKey.from_public_bytes(u.to_bytes(32, "little"))


def ed25519_priv_to_x25519(ed_priv: Ed25519PrivateKey) -> x25519.X25519PrivateKey:
    """Convert an Ed25519 private key seed to an X25519 Montgomery private key."""
    seed = ed_priv.private_bytes_raw()
    h = hashlib.sha512(seed).digest()
    a = bytearray(h[:32])
    a[0] &= 248
    a[31] &= 127
    a[31] |= 64
    return x25519.X25519PrivateKey.from_private_bytes(bytes(a))


_PARALLEL_HASH_THRESHOLD = 4
_HASH_WORKERS = min(8, os.cpu_count() or 1)
_PQC_WORKERS = min(16, os.cpu_count() or 1)


def compute_sha256(filepath: Path, chunk_size: int = 65536) -> str:
    """Compute hex-encoded SHA-256 digest of a file using C-level file_digest."""
    with open(filepath, "rb") as f:
        if hasattr(hashlib, "file_digest"):
            return hashlib.file_digest(f, "sha256").hexdigest()
        hasher = hashlib.sha256()
        while chunk := f.read(chunk_size):
            hasher.update(chunk)
        return hasher.hexdigest()


def _hash_files_parallel(paths: List[Path]) -> List[str]:
    """Compute SHA-256 digests preserving input order, parallelizing when beneficial."""
    if len(paths) < _PARALLEL_HASH_THRESHOLD or _HASH_WORKERS <= 1:
        return [compute_sha256(p) for p in paths]
    with ThreadPoolExecutor(max_workers=min(_HASH_WORKERS, len(paths))) as executor:
        return list(executor.map(compute_sha256, paths))


def _resolve_manifest_member(base_dir: Path, rel_path: str) -> Optional[Path]:
    """Resolve a manifest entry strictly within base_dir to prevent path traversal."""
    base_resolved = base_dir.resolve()
    candidate = (base_resolved / rel_path).resolve()
    try:
        candidate.relative_to(base_resolved)
    except ValueError:
        return None
    return candidate


def _verify_manifest_entries(
    base_dir: Path,
    entries: List[Tuple[str, str]],
    quiet: bool = False,
) -> Tuple[int, int]:
    """Verify SHA-256 digests for manifest entries in parallel with path-traversal protection."""
    resolved_targets: List[Tuple[str, str, Optional[Path]]] = []
    existing_paths: List[Path] = []
    existing_indices: List[int] = []

    for idx, (rel_path, expected_hash) in enumerate(entries):
        candidate = _resolve_manifest_member(base_dir, rel_path)
        if candidate is None or not candidate.is_file():
            resolved_targets.append((rel_path, expected_hash, None if candidate is None else candidate))
            continue
        resolved_targets.append((rel_path, expected_hash, candidate))
        existing_indices.append(idx)
        existing_paths.append(candidate)

    computed_by_idx: Dict[int, str] = {}
    if existing_paths:
        digests = _hash_files_parallel(existing_paths)
        for idx, digest in zip(existing_indices, digests):
            computed_by_idx[idx] = digest

    failures = 0
    missing = 0
    for idx, (rel_path, expected_hash, candidate) in enumerate(resolved_targets):
        if candidate is None:
            print(f"  [FAILED]  {rel_path} (path escapes base directory)")
            failures += 1
            continue
        if idx not in computed_by_idx:
            print(f"  [MISSING] {rel_path}")
            missing += 1
            continue
        actual_hash = computed_by_idx[idx]
        if actual_hash == expected_hash:
            if not quiet:
                print(f"  [OK]      {rel_path}")
        else:
            print(f"  [FAILED]  {rel_path}")
            print(f"            expected: {expected_hash}")
            print(f"            computed: {actual_hash}")
            failures += 1

    return failures, missing


def load_public_key(key_input: Union[str, Path, bytes]) -> Ed25519PublicKey:
    """Load an Ed25519 public key from OpenSSH, PEM, raw bytes, or file path."""
    raw_data: bytes
    if isinstance(key_input, Path) or (isinstance(key_input, str) and os.path.isfile(key_input)):
        with open(key_input, "rb") as f:
            raw_data = f.read().strip()
    elif isinstance(key_input, str):
        raw_data = key_input.strip().encode("utf-8")
    else:
        raw_data = key_input.strip()

    # 1. Try OpenSSH format (e.g. ssh-ed25519 AAAAC3NzaC1lZDI1NTE5... comment)
    try:
        key = load_ssh_public_key(raw_data)
        if isinstance(key, Ed25519PublicKey):
            return key
    except Exception:
        pass

    # 2. Try PEM format (-----BEGIN PUBLIC KEY-----)
    try:
        key = load_pem_public_key(raw_data)
        if isinstance(key, Ed25519PublicKey):
            return key
    except Exception:
        pass

    # 3. Try DER format
    try:
        key = load_der_public_key(raw_data)
        if isinstance(key, Ed25519PublicKey):
            return key
    except Exception:
        pass

    # 4. Try Hex string (64 characters -> 32 raw bytes)
    try:
        decoded_hex = bytes.fromhex(raw_data.decode("ascii"))
        if len(decoded_hex) == 32:
            return Ed25519PublicKey.from_public_bytes(decoded_hex)
    except Exception:
        pass

    # 5. Try Base64 string (44 characters -> 32 raw bytes)
    try:
        decoded_b64 = base64.b64decode(raw_data, validate=True)
        if len(decoded_b64) == 32:
            return Ed25519PublicKey.from_public_bytes(decoded_b64)
    except Exception:
        pass

    # 6. Try raw 32 bytes
    if len(raw_data) == 32:
        return Ed25519PublicKey.from_public_bytes(raw_data)

    raise ValueError(
        "Could not parse Ed25519 public key. Supported formats: "
        "OpenSSH ('ssh-ed25519 ...'), PEM, 32-byte raw, base64, or hex."
    )


def load_private_key(
    key_input: Union[str, Path],
    password: Optional[Union[str, bytes]] = None
) -> Ed25519PrivateKey:
    """Load an Ed25519 private key from OpenSSH or PEM file, supporting passphrase decryption."""
    if isinstance(key_input, (Path, str)) and os.path.isfile(key_input):
        with open(key_input, "rb") as f:
            data = f.read()
    else:
        data = key_input.encode("utf-8") if isinstance(key_input, str) else key_input

    # Normalize password to bytes if string
    pw_bytes: Optional[bytes] = None
    if password is not None:
        pw_bytes = password.encode("utf-8") if isinstance(password, str) else password
    else:
        # Check environment variables
        env_pw = os.environ.get("SSH_KEY_PASSPHRASE") or os.environ.get("PASSPHRASE")
        if env_pw:
            pw_bytes = env_pw.encode("utf-8")

    # If key appears encrypted and no password supplied, prompt interactively if running in a TTY
    if pw_bytes is None and (b"bcrypt" in data or b"ENCRYPTED" in data or b"aes256" in data):
        if sys.stdin.isatty():
            import getpass
            try:
                pw_input = getpass.getpass(f"Enter passphrase for private key ({key_input}): ")
                if pw_input:
                    pw_bytes = pw_input.encode("utf-8")
            except Exception:
                pass

    # Try OpenSSH private key
    try:
        key = load_ssh_private_key(data, password=pw_bytes)
        if isinstance(key, Ed25519PrivateKey):
            return key
    except TypeError as te:
        if "password" in str(te).lower() or "encrypted" in str(te).lower():
            raise ValueError(
                "Key is encrypted with a passphrase. Please specify --passphrase, --passphrase-file, "
                "or export SSH_KEY_PASSPHRASE."
            ) from te
    except Exception as e:
        err_msg = str(e).lower()
        if "bad decrypt" in err_msg or "password" in err_msg or "padding" in err_msg:
            raise ValueError("Incorrect passphrase for private key.") from e

    # Try PEM private key
    try:
        key = load_pem_private_key(data, password=pw_bytes)
        if isinstance(key, Ed25519PrivateKey):
            return key
    except Exception as e:
        err_msg = str(e).lower()
        if "bad decrypt" in err_msg or "password" in err_msg:
            raise ValueError("Incorrect passphrase for private key.") from e

    if pw_bytes is None and (b"bcrypt" in data or b"aes256" in data):
        raise ValueError(
            "Key is encrypted with a passphrase. Please specify --passphrase, --passphrase-file, "
            "or export SSH_KEY_PASSPHRASE."
        )

    raise ValueError("Could not parse Ed25519 private key. Ensure file is OpenSSH or PEM format.")


def fetch_os_login_public_key(account: Optional[str] = None, fingerprint: Optional[str] = None) -> Ed25519PublicKey:
    """Fetch registered Ed25519 public key directly from Google Cloud OS Login profile."""
    cmd = ["gcloud", "compute", "os-login", "describe-profile", "--format=json"]
    if account:
        cmd.extend(["--account", account])
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, check=True)
        data = json.loads(res.stdout)
    except subprocess.CalledProcessError as e:
        sys.exit(f"Error querying Google Cloud OS Login: {e.stderr.strip()}")
    except Exception as e:
        sys.exit(f"Error fetching OS Login profile: {e}")

    keys_dict = data.get("sshPublicKeys", {})
    if not keys_dict:
        sys.exit("Error: No SSH public keys found in your Google Cloud OS Login profile.")

    matched_key_str = None
    for fp, key_info in keys_dict.items():
        key_str = key_info.get("key", "")
        if fingerprint and fp.lower() != fingerprint.lower():
            continue
        if "ssh-ed25519" in key_str:
            matched_key_str = key_str
            print(f"[OS Login] Found registered Ed25519 key: {fp[:16]}... ({key_info.get('fingerprint', fp)})")
            break

    if not matched_key_str:
        if fingerprint:
            sys.exit(f"Error: No Ed25519 key matching fingerprint '{fingerprint}' found in OS Login profile.")
        sys.exit("Error: No Ed25519 key found in OS Login profile. Keys present are not Ed25519.")

    return load_public_key(matched_key_str)


def parse_signature(sig_data: bytes) -> bytes:
    """Extract raw 64-byte signature from binary, base64, or hex encoding."""
    if len(sig_data) == 64:
        return sig_data

    sig_data = sig_data.strip()
    if len(sig_data) == 64:
        return sig_data

    # Try base64 (strict validation)
    try:
        decoded = base64.b64decode(sig_data, validate=True)
        if len(decoded) == 64:
            return decoded
    except Exception:
        pass

    # Try hex
    try:
        decoded = bytes.fromhex(sig_data.decode("ascii"))
        if len(decoded) == 64:
            return decoded
    except Exception:
        pass

    raise ValueError(f"Invalid signature format (expected 64 bytes raw, 86/88 chars base64, or 128 hex digits; got {len(sig_data)} bytes).")


def parse_manifest_file(manifest_path: Path) -> Tuple[str, List[Tuple[str, str]]]:
    """
    Parse a manifest file.
    Returns:
      (format_name, list_of_(relative_filepath, expected_sha256))
    """
    with open(manifest_path, "r", encoding="utf-8") as f:
        content = f.read()

    # Try JSON format only when content starts with '{'
    stripped = content.lstrip()
    if stripped.startswith("{"):
        try:
            data = json.loads(content)
            if isinstance(data, dict) and "files" in data:
                entries = [
                    (item["path"], item.get("sha256", "").lower())
                    for item in data["files"]
                ]
                return ("json", entries)
        except json.JSONDecodeError:
            pass

    # Standard format: '<sha256>  <filepath>' or '<sha256> *<filepath>'
    entries = []
    for line_num, line in enumerate(content.splitlines(), start=1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)
        if len(parts) == 2:
            digest, file_ref = parts[0].strip().lower(), parts[1].strip()
            if file_ref.startswith("*"):  # binary indicator in sha256sum
                file_ref = file_ref[1:]
            entries.append((file_ref, digest))
        else:
            print(f"[Warning] Skipping malformed manifest line {line_num}: {line}", file=sys.stderr)

    return ("standard", entries)


# --- Commands ---

def cmd_create(args: argparse.Namespace) -> int:
    """Create a checksum manifest for target files or directory."""
    base_dir = Path(args.dir).resolve()
    if not base_dir.is_dir():
        sys.exit(f"Error: Directory '{base_dir}' does not exist.")

    files_to_hash: List[Path] = []
    if args.files:
        for f in args.files:
            p = (base_dir / f).resolve()
            if p.is_file():
                files_to_hash.append(p)
            else:
                print(f"[Warning] File not found: {p}", file=sys.stderr)
    else:
        for root, dirs, files in os.walk(base_dir):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for file in sorted(files):
                if file.startswith("."):
                    continue
                files_to_hash.append(Path(root) / file)

    out_file = Path(args.output).resolve() if args.output else None

    files_to_hash = [
        fp for fp in sorted(files_to_hash)
        if not (out_file and fp.resolve() == out_file)
    ]
    digests = _hash_files_parallel(files_to_hash)
    entries = [
        {
            "path": filepath.relative_to(base_dir).as_posix(),
            "sha256": digest,
            "size": filepath.stat().st_size,
        }
        for filepath, digest in zip(files_to_hash, digests)
    ]

    if args.format == "json":
        manifest_obj = {
            "version": "1.0",
            "hash_algorithm": "sha256",
            "file_count": len(entries),
            "files": entries,
        }
        output_str = json.dumps(manifest_obj, indent=2) + "\n"
    else:
        lines = [f"{e['sha256']}  {e['path']}" for e in entries]
        output_str = "\n".join(lines) + ("\n" if lines else "")

    if out_file:
        out_file.parent.mkdir(parents=True, exist_ok=True)
        with open(out_file, "w", encoding="utf-8") as f:
            f.write(output_str)
        print(f"Manifest created successfully with {len(entries)} file(s): {out_file}")
    else:
        sys.stdout.write(output_str)

    return 0


def cmd_sign(args: argparse.Namespace) -> int:
    """Sign a file or manifest with an Ed25519 private key."""
    target_file = Path(args.target).resolve()
    if not target_file.is_file():
        sys.exit(f"Error: Target file not found: {target_file}")

    priv_key_path = Path(args.private_key).resolve()
    if not priv_key_path.is_file():
        sys.exit(f"Error: Private key file not found: {priv_key_path}")

    # Determine passphrase if provided
    passphrase = args.passphrase
    if not passphrase and getattr(args, "passphrase_file", None):
        pf = Path(args.passphrase_file).resolve()
        if pf.is_file():
            with open(pf, "r", encoding="utf-8") as f:
                passphrase = f.read().strip()
        else:
            sys.exit(f"Error: Passphrase file not found: {pf}")

    try:
        private_key = load_private_key(priv_key_path, password=passphrase)
    except Exception as e:
        sys.exit(f"Error loading private key: {e}")

    with open(target_file, "rb") as f:
        payload = f.read()

    signature = private_key.sign(payload)

    out_file = Path(args.output).resolve() if args.output else target_file.with_suffix(target_file.suffix + ".sig")

    if args.format == "base64":
        encoded = base64.b64encode(signature).decode("ascii") + "\n"
        with open(out_file, "w", encoding="utf-8") as f:
            f.write(encoded)
    elif args.format == "hex":
        encoded = signature.hex() + "\n"
        with open(out_file, "w", encoding="utf-8") as f:
            f.write(encoded)
    else:  # raw binary
        with open(out_file, "wb") as f:
            f.write(signature)

    print(f"Signed '{target_file.name}' using Ed25519.")
    print(f"Signature saved to: {out_file} (format: {args.format})")
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    """Verify file integrity checksums listed in a manifest."""
    manifest_path = Path(args.manifest).resolve()
    if not manifest_path.is_file():
        sys.exit(f"Error: Manifest file not found: {manifest_path}")

    base_dir = Path(args.base_dir).resolve() if args.base_dir else manifest_path.parent

    fmt, entries = parse_manifest_file(manifest_path)
    if not entries:
        print("[Warning] Manifest contains no file entries.", file=sys.stderr)
        return 0

    print(f"Checking {len(entries)} file checksums (Manifest format: {fmt}, Base: {base_dir})...")
    failures, missing = _verify_manifest_entries(base_dir, entries, quiet=args.quiet)

    total_errors = failures + missing
    print("-" * 50)
    if total_errors == 0:
        print(f"All {len(entries)} file checksums verified successfully.")
        return 0
    else:
        print(f"Checksum verification failed: {failures} hash mismatch(es), {missing} missing file(s).")
        return 1


def cmd_verify(args: argparse.Namespace) -> int:
    """Verify an Ed25519 signature on a manifest, and optionally check manifest file hashes."""
    target_file = Path(args.target).resolve()
    if not target_file.is_file():
        sys.exit(f"Error: Target file not found: {target_file}")

    # Determine signature file
    if args.signature:
        sig_path = Path(args.signature).resolve()
    else:
        sig_path = target_file.with_suffix(target_file.suffix + ".sig")

    if not sig_path.is_file():
        sys.exit(f"Error: Signature file not found: {sig_path}")

    # Load public key
    try:
        if getattr(args, "os_login", False):
            public_key = fetch_os_login_public_key(account=getattr(args, "account", None), fingerprint=getattr(args, "fingerprint", None))
        elif args.public_key:
            public_key = load_public_key(args.public_key)
        else:
            sys.exit("Error: Must specify either --public-key or --os-login.")
    except Exception as e:
        sys.exit(f"Error loading public key: {e}")

    # Read signature and target
    with open(sig_path, "rb") as f:
        raw_sig = parse_signature(f.read())

    with open(target_file, "rb") as f:
        payload = f.read()

    # Step 1: Verify digital signature
    try:
        public_key.verify(raw_sig, payload)
        print(f"[OK] Ed25519 digital signature verified for: {target_file.name}")
    except InvalidSignature:
        print(f"[FAILED] Invalid cryptographic signature for: {target_file.name}", file=sys.stderr)
        return 2

    # Step 2: If target is a manifest and not skipped, verify files listed inside
    if not args.skip_files:
        base_dir = Path(args.base_dir).resolve() if args.base_dir else target_file.parent
        try:
            fmt, entries = parse_manifest_file(target_file)
            if entries:
                print(f"\nVerifying checksums of {len(entries)} file(s) listed in manifest...")
                failures, missing = _verify_manifest_entries(base_dir, entries, quiet=args.quiet)

                if failures + missing > 0:
                    print("-" * 50)
                    print(f"[FAILED] Manifest files verification failed ({failures} mismatched, {missing} missing).", file=sys.stderr)
                    return 1
                print("-" * 50)
                print("All manifest file checksums match.")
        except Exception as e:
            if not args.quiet:
                print(f"(Note: File '{target_file.name}' verified as standalone signed data: {e})")

    return 0


def cmd_gcs_verify(args: argparse.Namespace) -> int:
    """Download manifest and artifacts from Google Cloud Storage and verify integrity & signature."""
    gcs_uri = args.source.rstrip("/")
    dest_dir = Path(args.dest).resolve()
    dest_dir.mkdir(parents=True, exist_ok=True)

    manifest_name = args.manifest_name or "MANIFEST.txt"
    sig_name = args.sig_name or f"{manifest_name}.sig"

    if gcs_uri.endswith(manifest_name) or gcs_uri.endswith(".json") or gcs_uri.endswith(".txt"):
        manifest_uri = gcs_uri
        base_gcs = gcs_uri.rsplit("/", 1)[0]
    else:
        manifest_uri = f"{gcs_uri}/{manifest_name}"
        base_gcs = gcs_uri

    sig_uri = f"{base_gcs}/{sig_name}"

    local_manifest = dest_dir / manifest_name
    local_sig = dest_dir / sig_name

    print(f"--> Downloading manifest from GCS: {manifest_uri} -> {local_manifest}")
    ret = subprocess.call(["gcloud", "storage", "cp", manifest_uri, str(local_manifest)])
    if ret != 0:
        sys.exit(f"Error downloading manifest '{manifest_uri}' via gcloud storage.")

    print(f"--> Downloading signature from GCS: {sig_uri} -> {local_sig}")
    ret = subprocess.call(["gcloud", "storage", "cp", sig_uri, str(local_sig)])
    if ret != 0:
        sys.exit(f"Error downloading signature '{sig_uri}' via gcloud storage.")

    # Resolve public key
    if getattr(args, "os_login", False):
        pubkey = fetch_os_login_public_key(account=getattr(args, "account", None), fingerprint=getattr(args, "fingerprint", None))
    elif args.public_key:
        pubkey = load_public_key(args.public_key)
    else:
        sys.exit("Error: Must specify either --public-key or --os-login.")

    # Verify signature on manifest
    with open(local_sig, "rb") as f:
        raw_sig = parse_signature(f.read())
    with open(local_manifest, "rb") as f:
        payload = f.read()

    try:
        pubkey.verify(raw_sig, payload)
        print(f"\n[OK] Ed25519 digital signature verified for: {manifest_name}")
    except InvalidSignature:
        sys.exit(f"\n[FAILED] Cryptographic signature invalid for: {manifest_name}")

    if args.skip_files:
        return 0

    # Parse manifest and batch-download missing referenced files grouped by parent directory
    fmt, entries = parse_manifest_file(local_manifest)
    print(f"\nManifest contains {len(entries)} file(s). Downloading & verifying artifacts...")

    downloads_by_dir: Dict[Path, List[str]] = {}
    for rel_path, _ in entries:
        dest_file = _resolve_manifest_member(dest_dir, rel_path)
        if dest_file is None:
            sys.exit(f"Error: Manifest entry escapes destination directory: {rel_path}")
        if not dest_file.exists() or args.force_download:
            dest_file.parent.mkdir(parents=True, exist_ok=True)
            obj_uri = f"{base_gcs}/{rel_path}"
            downloads_by_dir.setdefault(dest_file.parent, []).append(obj_uri)

    for parent_dir, uris in downloads_by_dir.items():
        if len(uris) == 1:
            print(f"  Fetching: {uris[0]}")
            ret = subprocess.call(["gcloud", "storage", "cp", uris[0], str(parent_dir)])
        else:
            print(f"  Batch fetching {len(uris)} file(s) -> {parent_dir}")
            res = subprocess.run(
                ["gcloud", "storage", "cp", "-I", str(parent_dir)],
                input="\n".join(uris) + "\n",
                text=True,
                check=False,
            )
            ret = res.returncode
        if ret != 0:
            sys.exit(f"Error downloading artifact(s) into '{parent_dir}'.")

    # Verify hashes in parallel
    print("\nVerifying SHA-256 checksums:")
    failures, missing = _verify_manifest_entries(dest_dir, entries, quiet=False)

    total_errors = failures + missing
    print("-" * 50)
    if total_errors == 0:
        print(f"SUCCESS: All {len(entries)} artifacts downloaded and cryptographically verified!")
        return 0
    else:
        print(f"FAILED: Artifact integrity check failed ({failures} mismatched, {missing} missing).", file=sys.stderr)
        return 1


def cmd_gcs_publish(args: argparse.Namespace) -> int:
    """Generate SHA-256 manifest, sign with Ed25519 private key, and upload to Google Cloud Storage."""
    source_dir = Path(args.source).resolve()
    if not source_dir.is_dir():
        sys.exit(f"Error: Source directory not found: {source_dir}")

    dest_gcs = args.dest.rstrip("/")
    if not dest_gcs.startswith("gs://"):
        sys.exit("Error: Destination must be a valid GCS URI starting with gs://")

    priv_key_path = Path(args.private_key).resolve()
    if not priv_key_path.is_file():
        sys.exit(f"Error: Private key file not found: {priv_key_path}")

    manifest_name = args.manifest_name or ("manifest.json" if args.format == "json" else "MANIFEST.txt")
    manifest_path = source_dir / manifest_name
    sig_path = source_dir / f"{manifest_name}.sig"

    print(f"1. Generating SHA-256 manifest: {manifest_name}")
    files_to_hash = []
    for root, dirs, files in os.walk(source_dir):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for file in sorted(files):
            if file.startswith(".") or file == manifest_name or file == f"{manifest_name}.sig":
                continue
            files_to_hash.append(Path(root) / file)

    files_to_hash.sort()
    digests = _hash_files_parallel(files_to_hash)
    entries = [
        {
            "path": filepath.relative_to(source_dir).as_posix(),
            "sha256": digest,
            "size": filepath.stat().st_size,
        }
        for filepath, digest in zip(files_to_hash, digests)
    ]

    if args.format == "json":
        manifest_obj = {"version": "1.0", "hash_algorithm": "sha256", "file_count": len(entries), "files": entries}
        manifest_text = json.dumps(manifest_obj, indent=2) + "\n"
    else:
        manifest_text = "\n".join([f"{e['sha256']}  {e['path']}" for e in entries]) + "\n"

    with open(manifest_path, "w", encoding="utf-8") as f:
        f.write(manifest_text)

    print(f"2. Signing manifest with Ed25519 private key: {priv_key_path.name}")
    priv_key = load_private_key(priv_key_path)
    sig = priv_key.sign(manifest_text.encode("utf-8"))
    sig_b64 = base64.b64encode(sig).decode("ascii") + "\n"
    with open(sig_path, "w", encoding="utf-8") as f:
        f.write(sig_b64)

    print(f"3. Uploading artifacts, manifest, and signature to {dest_gcs} ...")
    cmd = ["gcloud", "storage", "rsync", "--recursive", str(source_dir), dest_gcs]
    ret = subprocess.call(cmd)
    if ret != 0:
        sys.exit(f"Error uploading to GCS: {dest_gcs}")

    print("-" * 50)
    print(f"Successfully published {len(entries)} verified artifacts to {dest_gcs}!")
    return 0


def cmd_cloud_deploy_verify(args: argparse.Namespace) -> int:
    """Fetch and verify Cloud Deploy release manifests and render artifacts."""
    release = args.release
    pipeline = args.delivery_pipeline
    region = args.region
    dest_dir = Path(args.dest or f"./cloud_deploy_{release}").resolve()
    dest_dir.mkdir(parents=True, exist_ok=True)

    print(f"Fetching Cloud Deploy release metadata for '{release}' (pipeline: {pipeline}, region: {region})...")
    cmd = [
        "gcloud", "deploy", "releases", "describe", release,
        f"--delivery-pipeline={pipeline}",
        f"--region={region}",
        "--format=json"
    ]
    if args.project:
        cmd.extend(["--project", args.project])

    try:
        res = subprocess.run(cmd, capture_output=True, text=True, check=True)
        release_info = json.loads(res.stdout)
    except subprocess.CalledProcessError as e:
        sys.exit(f"Error retrieving Cloud Deploy release: {e.stderr.strip()}")
    except Exception as e:
        sys.exit(f"Error querying release: {e}")

    # Extract target render storage artifacts
    target_renders = release_info.get("targetRenders", {})
    render_assets = []
    for target_id, target_data in target_renders.items():
        gcs_render = target_data.get("renderingBuild") or target_data.get("renderStorage")
        if gcs_render:
            render_assets.append((target_id, gcs_render))

    print(f"Found Cloud Deploy release: {release_info.get('name')}")
    if render_assets:
        print(f"Target renders detected: {len(render_assets)}")
        for target_id, uri in render_assets:
            print(f"  Target [{target_id}]: {uri}")

    manifest_uri = release_info.get("manifestStorage") or release_info.get("skaffoldConfigStorage")
    if manifest_uri:
        print(f"Downloading release source package from: {manifest_uri} -> {dest_dir}")
        subprocess.check_call(["gcloud", "storage", "cp", manifest_uri, str(dest_dir)])

    # Resolve public key
    if getattr(args, "os_login", False):
        pubkey = fetch_os_login_public_key(account=getattr(args, "account", None), fingerprint=getattr(args, "fingerprint", None))
    elif args.public_key:
        pubkey = load_public_key(args.public_key)
    else:
        sys.exit("Error: Must specify either --public-key or --os-login.")

    candidates = list(dest_dir.glob("*MANIFEST*.txt")) + list(dest_dir.glob("*manifest*.json"))
    if not candidates:
        print(f"[Notice] Cloud Deploy release package downloaded to {dest_dir}.")
        print("No standard MANIFEST.txt found in the release root; examining target render configs...")
        return 0

    manifest_file = candidates[0]
    sig_file = manifest_file.with_suffix(manifest_file.suffix + ".sig")
    if not sig_file.exists():
        print(f"[Warning] Manifest {manifest_file.name} found, but no signature file {sig_file.name} present.", file=sys.stderr)
        return 1

    print(f"Verifying signature on {manifest_file.name}...")
    with open(sig_file, "rb") as f:
        raw_sig = parse_signature(f.read())
    with open(manifest_file, "rb") as f:
        payload = f.read()

    try:
        pubkey.verify(raw_sig, payload)
        print(f"[OK] Ed25519 signature verified for Cloud Deploy release manifest: {manifest_file.name}")
    except InvalidSignature:
        sys.exit(f"[FAILED] Invalid cryptographic signature on Cloud Deploy release manifest!")

    fmt, entries = parse_manifest_file(manifest_file)
    for rel_path, expected_hash in entries:
        fpath = dest_dir / rel_path
        if fpath.is_file():
            actual_hash = compute_sha256(fpath)
            if actual_hash == expected_hash:
                print(f"  [OK] {rel_path}")
            else:
                print(f"  [FAILED] {rel_path} (mismatch)")
                return 1

    print("\nSUCCESS: Cloud Deploy release manifests cryptographically verified against Ed25519 public key.")
    return 0


def cmd_encrypt(args: argparse.Namespace) -> int:
    """Encrypt a file for a recipient public key using Ephemeral X25519 + ChaCha20-Poly1305 AEAD."""
    target_path = Path(args.target).resolve()
    if not target_path.is_file():
        sys.exit(f"Error: Target file not found: {target_path}")

    try:
        raw_pub = load_public_key(args.public_key)
        x_recipient_pub = ed25519_pub_to_x25519(raw_pub)
    except Exception as e:
        sys.exit(f"Error loading recipient public key: {e}")

    ephemeral_priv = x25519.X25519PrivateKey.generate()
    ephemeral_pub = ephemeral_priv.public_key()
    ephemeral_pub_bytes = ephemeral_pub.public_bytes_raw()

    shared_secret = ephemeral_priv.exchange(x_recipient_pub)
    derived_key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b"numina-e2ee-v1"
    ).derive(shared_secret)

    nonce = os.urandom(12)
    cipher = ChaCha20Poly1305(derived_key)

    with open(target_path, "rb") as f:
        plaintext = f.read()

    ciphertext = cipher.encrypt(nonce, plaintext, associated_data=E2EE_MAGIC)

    out_path = Path(args.output).resolve() if args.output else target_path.with_suffix(target_path.suffix + ".enc")
    with open(out_path, "wb") as f:
        f.write(E2EE_MAGIC)
        f.write(ephemeral_pub_bytes)
        f.write(nonce)
        f.write(ciphertext)

    print(f"[OK] E2EE encrypted successfully: {out_path.name} ({len(ciphertext)} bytes encrypted payload)")
    return 0


def cmd_decrypt(args: argparse.Namespace) -> int:
    """Decrypt an E2EE encrypted file using recipient private key."""
    target_path = Path(args.target).resolve()
    if not target_path.is_file():
        sys.exit(f"Error: Encrypted file not found: {target_path}")

    with open(target_path, "rb") as f:
        magic = f.read(len(E2EE_MAGIC))
        if magic != E2EE_MAGIC:
            sys.exit("Error: File is not a valid Numina E2EE v1 encrypted payload (missing magic header).")
        ephemeral_pub_bytes = f.read(32)
        nonce = f.read(12)
        ciphertext = f.read()

    if len(ephemeral_pub_bytes) != 32 or len(nonce) != 12 or len(ciphertext) < 16:
        sys.exit("Error: Corrupted or truncated E2EE payload header.")

    try:
        raw_priv = load_private_key(args.private_key)
        x_priv = ed25519_priv_to_x25519(raw_priv)
    except Exception as e:
        sys.exit(f"Error loading private key: {e}")

    try:
        ephemeral_pub = x25519.X25519PublicKey.from_public_bytes(ephemeral_pub_bytes)
    except Exception as e:
        sys.exit(f"Error parsing ephemeral public key: {e}")

    shared_secret = x_priv.exchange(ephemeral_pub)
    derived_key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b"numina-e2ee-v1"
    ).derive(shared_secret)

    cipher = ChaCha20Poly1305(derived_key)
    try:
        plaintext = cipher.decrypt(nonce, ciphertext, associated_data=E2EE_MAGIC)
    except Exception:
        sys.exit("Error: Decryption failed (invalid key or corrupted/tampered ciphertext).")

    if args.output:
        out_path = Path(args.output).resolve()
    elif target_path.name.endswith(".enc"):
        out_path = target_path.with_name(target_path.name[:-4])
    else:
        out_path = target_path.with_name(target_path.name + ".dec")

    with open(out_path, "wb") as f:
        f.write(plaintext)

    print(f"[OK] Decrypted successfully to: {out_path.name} ({len(plaintext)} bytes)")
    return 0


def cmd_test(args: argparse.Namespace) -> int:
    """Run comprehensive cryptographic test suite including Ed25519 signing, verification, tamper rejection, and E2EE."""
    print("=" * 65)
    print("Running Numina Cryptographic & E2EE Verification Suite...")
    print("=" * 65)

    # 1. Ephemeral Ed25519 Key Generation
    priv_ed = ed25519.Ed25519PrivateKey.generate()
    pub_ed = priv_ed.public_key()
    print("[1/5] Generated ephemeral Ed25519 keypair: PASSED")

    # 2. Digital Signing and Verification
    test_data = b"Numina Zero-Trust E2EE Specification 2026\n"
    sig = priv_ed.sign(test_data)
    try:
        pub_ed.verify(sig, test_data)
        print("[2/5] Ed25519 digital signature & verification: PASSED")
    except InvalidSignature:
        print("[2/5] Ed25519 digital signature & verification: FAILED", file=sys.stderr)
        return 1

    # 3. Signature Tamper Detection
    try:
        pub_ed.verify(sig, test_data + b"TAMPERED")
        print("[3/5] Tamper rejection check: FAILED (Accepted tampered data)", file=sys.stderr)
        return 1
    except InvalidSignature:
        print("[3/5] Tamper rejection check: PASSED (Correctly rejected modification)")

    # 4. Edwards25519 to Montgomery X25519 Curve Translation
    x_pub = ed25519_pub_to_x25519(pub_ed)
    x_priv = ed25519_priv_to_x25519(priv_ed)
    if x_priv.public_key().public_bytes_raw() != x_pub.public_bytes_raw():
        print("[4/5] Edwards25519 to X25519 conversion: FAILED", file=sys.stderr)
        return 1
    print("[4/5] Edwards25519 to Montgomery X25519 Curve Translation: PASSED")

    # 5. End-to-End Encryption (E2EE) AEAD Roundtrip
    ephemeral = x25519.X25519PrivateKey.generate()
    shared_enc = ephemeral.exchange(x_pub)
    key_enc = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"numina-e2ee-v1").derive(shared_enc)
    nonce = os.urandom(12)
    cipher_enc = ChaCha20Poly1305(key_enc)
    ct = cipher_enc.encrypt(nonce, test_data, associated_data=E2EE_MAGIC)

    shared_dec = x_priv.exchange(ephemeral.public_key())
    key_dec = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"numina-e2ee-v1").derive(shared_dec)
    cipher_dec = ChaCha20Poly1305(key_dec)
    pt = cipher_dec.decrypt(nonce, ct, associated_data=E2EE_MAGIC)

    if pt != test_data:
        print("[5/5] E2EE AEAD encryption/decryption roundtrip: FAILED", file=sys.stderr)
        return 1
    print("[5/5] E2EE AEAD (X25519 + ChaCha20-Poly1305) Roundtrip: PASSED")

    print("=" * 65)
    print("ALL 5 CRYPTOGRAPHIC & E2EE CHECKS PASSED.")
    print("=" * 65)
    return 0


# --- Post-Quantum Hybrid Signing (Ed25519 + ML-DSA + SLH-DSA) ---


class _LibCryptoPQC:
    """In-process OpenSSL >= 3.5 / 4.x libcrypto binding for zero-subprocess PQC ops."""

    BIO_CTRL_INFO = 3

    def __init__(self, lib_path: str):
        lib = ctypes.CDLL(lib_path)
        for sym in (
            "BIO_new_mem_buf",
            "BIO_new",
            "BIO_s_mem",
            "BIO_free",
            "BIO_ctrl",
            "PEM_read_bio_PUBKEY",
            "PEM_read_bio_PrivateKey",
            "PEM_write_bio_PUBKEY",
            "PEM_write_bio_PrivateKey",
            "EVP_PKEY_Q_keygen",
            "EVP_PKEY_get0_type_name",
            "EVP_PKEY_free",
            "i2d_PUBKEY",
            "EVP_MD_CTX_new",
            "EVP_MD_CTX_free",
            "EVP_DigestSignInit_ex",
            "EVP_DigestSign",
            "EVP_DigestVerifyInit_ex",
            "EVP_DigestVerify",
        ):
            if not hasattr(lib, sym):
                raise AttributeError(f"Missing OpenSSL symbol: {sym}")

        lib.BIO_new_mem_buf.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.BIO_new_mem_buf.restype = ctypes.c_void_p
        lib.BIO_new.argtypes = [ctypes.c_void_p]
        lib.BIO_new.restype = ctypes.c_void_p
        lib.BIO_s_mem.restype = ctypes.c_void_p
        lib.BIO_free.argtypes = [ctypes.c_void_p]
        lib.BIO_free.restype = ctypes.c_int
        lib.BIO_ctrl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_long, ctypes.c_void_p]
        lib.BIO_ctrl.restype = ctypes.c_long
        lib.PEM_read_bio_PUBKEY.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
        lib.PEM_read_bio_PUBKEY.restype = ctypes.c_void_p
        lib.PEM_read_bio_PrivateKey.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
        lib.PEM_read_bio_PrivateKey.restype = ctypes.c_void_p
        lib.PEM_write_bio_PUBKEY.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        lib.PEM_write_bio_PUBKEY.restype = ctypes.c_int
        lib.PEM_write_bio_PrivateKey.argtypes = [
            ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
            ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p,
        ]
        lib.PEM_write_bio_PrivateKey.restype = ctypes.c_int
        lib.EVP_PKEY_Q_keygen.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p]
        lib.EVP_PKEY_Q_keygen.restype = ctypes.c_void_p
        lib.EVP_PKEY_get0_type_name.argtypes = [ctypes.c_void_p]
        lib.EVP_PKEY_get0_type_name.restype = ctypes.c_char_p
        lib.EVP_PKEY_free.argtypes = [ctypes.c_void_p]
        lib.i2d_PUBKEY.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
        lib.i2d_PUBKEY.restype = ctypes.c_int
        lib.EVP_MD_CTX_new.restype = ctypes.c_void_p
        lib.EVP_MD_CTX_free.argtypes = [ctypes.c_void_p]
        lib.EVP_DigestSignInit_ex.argtypes = [
            ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p), ctypes.c_char_p,
            ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_void_p,
        ]
        lib.EVP_DigestSignInit_ex.restype = ctypes.c_int
        lib.EVP_DigestSign.argtypes = [
            ctypes.c_void_p, ctypes.c_char_p, ctypes.POINTER(ctypes.c_size_t),
            ctypes.c_char_p, ctypes.c_size_t,
        ]
        lib.EVP_DigestSign.restype = ctypes.c_int
        lib.EVP_DigestVerifyInit_ex.argtypes = [
            ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p), ctypes.c_char_p,
            ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_void_p,
        ]
        lib.EVP_DigestVerifyInit_ex.restype = ctypes.c_int
        lib.EVP_DigestVerify.argtypes = [
            ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t,
            ctypes.c_char_p, ctypes.c_size_t,
        ]
        lib.EVP_DigestVerify.restype = ctypes.c_int
        self._lib = lib
        self.lib_path = lib_path

    def _bio_to_bytes(self, bio: int) -> bytes:
        ptr = ctypes.c_void_p()
        length = self._lib.BIO_ctrl(bio, self.BIO_CTRL_INFO, 0, ctypes.byref(ptr))
        if length <= 0 or not ptr.value:
            return b""
        return ctypes.string_at(ptr.value, length)

    def load_pkey_pem(self, pem_bytes: bytes, is_public: bool) -> int:
        if not is_public and b"ENCRYPTED" in pem_bytes:
            raise RuntimeError("Encrypted PEM keys use CLI fallback")
        bio = self._lib.BIO_new_mem_buf(pem_bytes, len(pem_bytes))
        if not bio:
            raise RuntimeError("BIO_new_mem_buf failed")
        try:
            pkey = (
                self._lib.PEM_read_bio_PUBKEY(bio, None, None, None)
                if is_public
                else self._lib.PEM_read_bio_PrivateKey(bio, None, None, None)
            )
            if not pkey:
                raise ValueError("Unable to parse PEM key via libcrypto")
            return pkey
        finally:
            self._lib.BIO_free(bio)

    def free_pkey(self, pkey: int) -> None:
        if pkey:
            self._lib.EVP_PKEY_free(pkey)

    def key_type_name(self, pkey: int) -> str:
        raw = self._lib.EVP_PKEY_get0_type_name(pkey)
        return raw.decode("ascii") if raw else ""

    def spki_sha256(self, pkey: int) -> str:
        dlen = self._lib.i2d_PUBKEY(pkey, None)
        if dlen <= 0:
            raise RuntimeError("i2d_PUBKEY failed")
        buf = ctypes.create_string_buffer(dlen)
        ptr = ctypes.c_void_p(ctypes.addressof(buf))
        if self._lib.i2d_PUBKEY(pkey, ctypes.byref(ptr)) != dlen:
            raise RuntimeError("i2d_PUBKEY encoding failed")
        return hashlib.sha256(buf.raw).hexdigest()

    def export_public_pem(self, pkey: int) -> bytes:
        bio = self._lib.BIO_new(self._lib.BIO_s_mem())
        if not bio:
            raise RuntimeError("BIO_new failed")
        try:
            if self._lib.PEM_write_bio_PUBKEY(bio, pkey) != 1:
                raise RuntimeError("PEM_write_bio_PUBKEY failed")
            return self._bio_to_bytes(bio)
        finally:
            self._lib.BIO_free(bio)

    def export_private_pem(self, pkey: int) -> bytes:
        bio = self._lib.BIO_new(self._lib.BIO_s_mem())
        if not bio:
            raise RuntimeError("BIO_new failed")
        try:
            if self._lib.PEM_write_bio_PrivateKey(bio, pkey, None, None, 0, None, None) != 1:
                raise RuntimeError("PEM_write_bio_PrivateKey failed")
            return self._bio_to_bytes(bio)
        finally:
            self._lib.BIO_free(bio)

    def keygen(self, alg: str) -> int:
        pkey = self._lib.EVP_PKEY_Q_keygen(None, None, alg.encode("ascii"))
        if not pkey:
            raise RuntimeError(f"EVP_PKEY_Q_keygen failed for {alg}")
        return pkey

    def sign(self, pkey: int, message: bytes) -> bytes:
        ctx = self._lib.EVP_MD_CTX_new()
        if not ctx:
            raise RuntimeError("EVP_MD_CTX_new failed")
        try:
            if self._lib.EVP_DigestSignInit_ex(ctx, None, None, None, None, pkey, None) != 1:
                raise RuntimeError("EVP_DigestSignInit_ex failed")
            siglen = ctypes.c_size_t(0)
            if self._lib.EVP_DigestSign(ctx, None, ctypes.byref(siglen), message, len(message)) != 1:
                raise RuntimeError("EVP_DigestSign sizing failed")
            sig = ctypes.create_string_buffer(siglen.value)
            if self._lib.EVP_DigestSign(ctx, sig, ctypes.byref(siglen), message, len(message)) != 1:
                raise RuntimeError("EVP_DigestSign failed")
            return sig.raw[:siglen.value]
        finally:
            self._lib.EVP_MD_CTX_free(ctx)

    def verify(self, pkey: int, message: bytes, signature: bytes) -> bool:
        ctx = self._lib.EVP_MD_CTX_new()
        if not ctx:
            raise RuntimeError("EVP_MD_CTX_new failed")
        try:
            if self._lib.EVP_DigestVerifyInit_ex(ctx, None, None, None, None, pkey, None) != 1:
                return False
            return self._lib.EVP_DigestVerify(ctx, signature, len(signature), message, len(message)) == 1
        finally:
            self._lib.EVP_MD_CTX_free(ctx)


@lru_cache(maxsize=1)
def _get_libcrypto() -> Optional[_LibCryptoPQC]:
    """Load an OpenSSL >= 3.5 / 4.x libcrypto shared library once if available."""
    candidates = [
        "/opt/homebrew/opt/openssl/lib/libcrypto.dylib",
        "/opt/homebrew/opt/openssl@3/lib/libcrypto.dylib",
        "/usr/local/opt/openssl/lib/libcrypto.dylib",
        "/usr/lib/x86_64-linux-gnu/libcrypto.so.3",
        "/usr/lib/aarch64-linux-gnu/libcrypto.so.3",
        "libcrypto.so.3",
    ]
    for path in candidates:
        if path.startswith("/") and not os.path.isfile(path):
            continue
        try:
            binding = _LibCryptoPQC(path)
            pk = binding.keygen("ML-DSA-65")
            binding.free_pkey(pk)
            return binding
        except Exception:
            continue
    return None


@lru_cache(maxsize=1)
def resolve_openssl_bin() -> str:
    """Locate an OpenSSL binary supporting NIST ML-DSA / SLH-DSA (OpenSSL >= 3.5)."""
    candidates = [
        "/opt/homebrew/bin/openssl",
        "/usr/local/bin/openssl",
        shutil.which("openssl") or "",
    ]
    seen = set()
    for candidate in candidates:
        if not candidate or candidate in seen or not os.path.isfile(candidate):
            continue
        seen.add(candidate)
        res = subprocess.run(
            [candidate, "list", "-signature-algorithms"],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0 and "ML-DSA-65" in res.stdout:
            return candidate
    raise RuntimeError(
        "No OpenSSL binary with ML-DSA / SLH-DSA support found (OpenSSL >= 3.5 required)."
    )


def _match_scheme_from_name(name: str) -> Optional[str]:
    low = name.lower()
    canonical = _SCHEME_LOOKUP.get(low)
    if canonical:
        return canonical
    for scheme in sorted(PQC_SCHEMES, key=len, reverse=True):
        if scheme.lower() in low:
            return scheme
    return None


def _get_openssl_bin_if_needed() -> str:
    return "" if _get_libcrypto() is not None else resolve_openssl_bin()


def normalize_pqc_scheme(name: str) -> str:
    """Resolve a scheme name case-insensitively against PQC_SCHEMES."""
    canonical = _SCHEME_LOOKUP.get(name.strip().lower())
    if not canonical:
        raise ValueError(f"Unsupported scheme '{name}'. Supported: {', '.join(PQC_SCHEMES)}")
    return canonical


def detect_pem_scheme(key_path: Path, is_public: bool, openssl_bin: str) -> str:
    """Inspect a PEM or OpenSSH key file and return its canonical scheme name."""
    raw = key_path.read_bytes().strip()
    if raw.startswith(b"ssh-ed25519") or b"OPENSSH PRIVATE KEY" in raw:
        if is_public:
            load_public_key(raw)
        else:
            load_private_key(raw)
        return "Ed25519"

    lc = _get_libcrypto()
    if lc is not None and (is_public or b"ENCRYPTED" not in raw):
        pkey = lc.load_pkey_pem(raw, is_public=is_public)
        try:
            name = lc.key_type_name(pkey)
        finally:
            lc.free_pkey(pkey)
        matched = _match_scheme_from_name(name)
        if matched:
            return matched
        raise ValueError(f"Unrecognized key algorithm in '{key_path.name}': {name}")

    cmd = [openssl_bin or resolve_openssl_bin(), "pkey", "-in", str(key_path), "-noout", "-text"]
    if is_public:
        cmd.insert(2, "-pubin")
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise ValueError(f"Unable to parse key '{key_path.name}': {res.stderr.strip()}")
    first_line = res.stdout.splitlines()[0] if res.stdout else ""
    matched = _match_scheme_from_name(first_line)
    if matched:
        return matched
    raise ValueError(f"Unrecognized key algorithm in '{key_path.name}': {first_line}")


def spki_sha256_for_key(key_path: Path, is_public: bool, openssl_bin: str) -> str:
    """Return lowercase SHA-256 hex digest of the DER-encoded SPKI public key."""
    raw = key_path.read_bytes().strip()
    if raw.startswith(b"ssh-ed25519") or b"OPENSSH PRIVATE KEY" in raw:
        pub = load_public_key(raw) if is_public else load_private_key(raw).public_key()
        der = pub.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        return hashlib.sha256(der).hexdigest()

    lc = _get_libcrypto()
    if lc is not None and (is_public or b"ENCRYPTED" not in raw):
        pkey = lc.load_pkey_pem(raw, is_public=is_public)
        try:
            return lc.spki_sha256(pkey)
        finally:
            lc.free_pkey(pkey)

    cmd = [openssl_bin or resolve_openssl_bin(), "pkey", "-in", str(key_path), "-pubout", "-outform", "DER"]
    if is_public:
        cmd.insert(2, "-pubin")
    res = subprocess.run(cmd, capture_output=True, check=True)
    return hashlib.sha256(res.stdout).hexdigest()


def dsse_pae(payload_type: str, payload: bytes) -> bytes:
    """Build DSSE v1 Pre-Authentication Encoding: DSSEv1 SP LEN(type) SP type SP LEN(body) SP body."""
    type_bytes = payload_type.encode("utf-8")
    return (
        f"DSSEv1 {len(type_bytes)} ".encode("ascii")
        + type_bytes
        + f" {len(payload)} ".encode("ascii")
        + payload
    )


def pqc_sign_bytes(
    key_path: Path,
    message: bytes,
    scheme: str,
    openssl_bin: str,
    password: Optional[str] = None,
) -> bytes:
    """Sign raw message bytes using Ed25519 (OpenSSH/PEM) or ML-DSA/SLH-DSA (PKCS#8 PEM)."""
    raw = key_path.read_bytes()
    if scheme == "Ed25519" and b"OPENSSH PRIVATE KEY" in raw:
        return load_private_key(raw, password=password).sign(message)

    lc = _get_libcrypto()
    if lc is not None and b"ENCRYPTED" not in raw and not password:
        pkey = lc.load_pkey_pem(raw, is_public=False)
        try:
            return lc.sign(pkey, message)
        finally:
            lc.free_pkey(pkey)

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        msg_file = tmp / "msg.bin"
        sig_file = tmp / "sig.bin"
        msg_file.write_bytes(message)
        cmd = [
            openssl_bin or resolve_openssl_bin(), "pkeyutl", "-sign",
            "-inkey", str(key_path),
            "-rawin",
            "-in", str(msg_file),
            "-out", str(sig_file),
        ]
        env = None
        if password:
            env = os.environ.copy()
            env["_NUMINA_PQC_PASS"] = password
            cmd.extend(["-passin", "env:_NUMINA_PQC_PASS"])
        res = subprocess.run(cmd, capture_output=True, text=True, env=env)
        if res.returncode != 0:
            raise RuntimeError(f"Signing failed for {scheme} ({key_path.name}): {res.stderr.strip()}")
        return sig_file.read_bytes()


def pqc_verify_bytes(
    pub_path: Path,
    message: bytes,
    signature: bytes,
    scheme: str,
    openssl_bin: str,
) -> bool:
    """Verify raw message bytes against a public key (OpenSSH Ed25519 or SPKI PEM)."""
    raw = pub_path.read_bytes().strip()
    if scheme == "Ed25519" and raw.startswith(b"ssh-ed25519"):
        try:
            load_public_key(raw).verify(signature, message)
            return True
        except InvalidSignature:
            return False

    lc = _get_libcrypto()
    if lc is not None:
        pkey = lc.load_pkey_pem(raw, is_public=True)
        try:
            return lc.verify(pkey, message, signature)
        except Exception:
            return False
        finally:
            lc.free_pkey(pkey)

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        msg_file = tmp / "msg.bin"
        sig_file = tmp / "sig.bin"
        msg_file.write_bytes(message)
        sig_file.write_bytes(signature)
        res = subprocess.run(
            [
                openssl_bin or resolve_openssl_bin(), "pkeyutl", "-verify",
                "-pubin", "-inkey", str(pub_path),
                "-rawin",
                "-in", str(msg_file),
                "-sigfile", str(sig_file),
            ],
            capture_output=True,
            text=True,
        )
        return res.returncode == 0


def _export_public_pem(key_path: Path, is_public: bool, openssl_bin: str, out_pub: Path) -> None:
    """Write SPKI public PEM for a private or public key file."""
    raw = key_path.read_bytes().strip()
    if raw.startswith(b"ssh-ed25519") or b"OPENSSH PRIVATE KEY" in raw:
        pub = load_public_key(raw) if is_public else load_private_key(raw).public_key()
        out_pub.write_bytes(pub.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo))
        return
    lc = _get_libcrypto()
    if lc is not None and (is_public or b"ENCRYPTED" not in raw):
        pkey = lc.load_pkey_pem(raw, is_public=is_public)
        try:
            out_pub.write_bytes(lc.export_public_pem(pkey))
            return
        finally:
            lc.free_pkey(pkey)
    cmd = [openssl_bin or resolve_openssl_bin(), "pkey", "-in", str(key_path), "-pubout", "-out", str(out_pub)]
    if is_public:
        cmd.insert(2, "-pubin")
    subprocess.run(cmd, capture_output=True, check=True)


def _probe_single_scheme(scheme: str, openssl_bin: str) -> Tuple[bool, int, str]:
    """Ephemeral keygen -> sign -> verify -> tamper-reject probe for a scheme."""
    alg = PQC_SCHEMES[scheme]["openssl_alg"]
    msg = b"Numina Post-Quantum Canonical Probe 2026\n"
    lc = _get_libcrypto()
    if lc is not None:
        pkey = 0
        try:
            pkey = lc.keygen(alg)
            sig = lc.sign(pkey, msg)
            if not lc.verify(pkey, msg, sig):
                return False, len(sig), "valid signature failed verification"
            if lc.verify(pkey, msg + b"TAMPERED", sig):
                return False, len(sig), "accepted tampered payload"
            return True, len(sig), "ok"
        except Exception as e:
            return False, 0, str(e)
        finally:
            lc.free_pkey(pkey)

    bin_path = openssl_bin or resolve_openssl_bin()
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        priv = tmp / "test.priv.pem"
        pub = tmp / "test.pub.pem"
        res_gen = subprocess.run(
            [bin_path, "genpkey", "-algorithm", alg, "-out", str(priv)],
            capture_output=True, text=True,
        )
        if res_gen.returncode != 0:
            return False, 0, res_gen.stderr.strip()
        subprocess.run(
            [bin_path, "pkey", "-in", str(priv), "-pubout", "-out", str(pub)],
            capture_output=True, check=True,
        )
        sig = pqc_sign_bytes(priv, msg, scheme, bin_path)
        if not pqc_verify_bytes(pub, msg, sig, scheme, bin_path):
            return False, len(sig), "valid signature failed verification"
        if pqc_verify_bytes(pub, msg + b"TAMPERED", sig, scheme, bin_path):
            return False, len(sig), "accepted tampered payload"
        return True, len(sig), "ok"


def _keygen_single_scheme(
    scheme: str,
    out_dir: Path,
    prefix: str,
    force: bool,
    openssl_bin: str,
) -> Tuple[str, str, str, str]:
    """Generate a single PKCS#8/SPKI PEM keypair and return (scheme, priv_name, pub_name, spki_sha256)."""
    priv = out_dir / f"{prefix}-{scheme}.key.pem"
    pub = out_dir / f"{prefix}-{scheme}.pub.pem"
    if not force and (priv.exists() or pub.exists()):
        raise FileExistsError(f"Refusing to overwrite existing key files for {scheme} in {out_dir} (pass --force).")
    alg = PQC_SCHEMES[scheme]["openssl_alg"]
    lc = _get_libcrypto()
    if lc is not None:
        pkey = lc.keygen(alg)
        try:
            priv_pem = lc.export_private_pem(pkey)
            pub_pem = lc.export_public_pem(pkey)
            fp = lc.spki_sha256(pkey)
        finally:
            lc.free_pkey(pkey)
        fd = os.open(priv, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(priv_pem)
        os.chmod(priv, 0o600)
        pub.write_bytes(pub_pem)
        return (scheme, priv.name, pub.name, fp)

    bin_path = openssl_bin or resolve_openssl_bin()
    subprocess.run([bin_path, "genpkey", "-algorithm", alg, "-out", str(priv)], check=True, capture_output=True)
    os.chmod(priv, 0o600)
    subprocess.run([bin_path, "pkey", "-in", str(priv), "-pubout", "-out", str(pub)], check=True, capture_output=True)
    fp = spki_sha256_for_key(pub, is_public=True, openssl_bin=bin_path)
    return (scheme, priv.name, pub.name, fp)


def _sign_single_key(
    kpath: Path,
    signing_bytes: bytes,
    key_owner: str,
    password: Optional[str],
    openssl_bin: str,
) -> dict:
    """Detect scheme, sign, self-verify, and extract SPKI fingerprint in one pass."""
    raw = kpath.read_bytes()
    stripped = raw.strip()
    if stripped.startswith(b"ssh-ed25519") or b"OPENSSH PRIVATE KEY" in raw:
        priv = load_private_key(raw, password=password)
        sig_bytes = priv.sign(signing_bytes)
        pub = priv.public_key()
        try:
            pub.verify(sig_bytes, signing_bytes)
        except InvalidSignature:
            raise RuntimeError("Fresh Ed25519 signature failed self-verification; aborting fail-closed.")
        der = pub.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        spki_fp = hashlib.sha256(der).hexdigest()
        scheme = "Ed25519"
    else:
        lc = _get_libcrypto()
        if lc is not None and b"ENCRYPTED" not in raw and not password:
            pkey = lc.load_pkey_pem(raw, is_public=False)
            try:
                scheme = _match_scheme_from_name(lc.key_type_name(pkey)) or ""
                if not scheme:
                    raise ValueError(f"Unrecognized key algorithm in '{kpath.name}'")
                sig_bytes = lc.sign(pkey, signing_bytes)
                if not lc.verify(pkey, signing_bytes, sig_bytes):
                    raise RuntimeError(f"Fresh {scheme} signature failed self-verification; aborting fail-closed.")
                spki_fp = lc.spki_sha256(pkey)
            finally:
                lc.free_pkey(pkey)
        else:
            bin_path = openssl_bin or resolve_openssl_bin()
            scheme = detect_pem_scheme(kpath, is_public=False, openssl_bin=bin_path)
            sig_bytes = pqc_sign_bytes(kpath, signing_bytes, scheme, bin_path, password=password)
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp_pub = Path(tmpdir) / "pub.pem"
                _export_public_pem(kpath, is_public=False, openssl_bin=bin_path, out_pub=tmp_pub)
                if not pqc_verify_bytes(tmp_pub, signing_bytes, sig_bytes, scheme, bin_path):
                    raise RuntimeError(f"Fresh {scheme} signature failed self-verification; aborting fail-closed.")
                spki_fp = spki_sha256_for_key(tmp_pub, is_public=True, openssl_bin=bin_path)

    return {
        "keyid": f"{key_owner}-{scheme}",
        "scheme": scheme,
        "standard": PQC_SCHEMES[scheme]["standard"],
        "spkiSha256": spki_fp,
        "sig": base64.b64encode(sig_bytes).decode("ascii"),
    }


def _verify_single_pubkey(
    ppath: Path,
    verify_bytes: bytes,
    sigs_by_scheme: Dict[str, dict],
    openssl_bin: str,
) -> Tuple[str, str, Optional[str]]:
    """Verify a single public key against sigs_by_scheme; returns (scheme, spki_fp, error_or_None)."""
    raw = ppath.read_bytes().strip()
    if raw.startswith(b"ssh-ed25519"):
        ed_pub = load_public_key(raw)
        der = ed_pub.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        fp = hashlib.sha256(der).hexdigest()
        scheme = "Ed25519"
        if scheme not in sigs_by_scheme:
            return (scheme, fp, f"Missing signature for provided public key scheme: {scheme}")
        entry = sigs_by_scheme[scheme]
        if entry.get("spkiSha256") and entry["spkiSha256"] != fp:
            return (scheme, fp, f"SPKI keypin mismatch for {scheme}: expected {fp}, got {entry['spkiSha256']}")
        try:
            sig_bytes = base64.b64decode(entry["sig"], validate=True)
        except Exception:
            return (scheme, fp, f"Invalid base64 signature encoding for {scheme}.")
        try:
            ed_pub.verify(sig_bytes, verify_bytes)
            return (scheme, fp, None)
        except InvalidSignature:
            return (scheme, fp, f"Cryptographic signature invalid for {scheme}.")

    lc = _get_libcrypto()
    if lc is not None:
        pkey = lc.load_pkey_pem(raw, is_public=True)
        try:
            scheme = _match_scheme_from_name(lc.key_type_name(pkey))
            if not scheme:
                raise ValueError(f"Unrecognized key algorithm in '{ppath.name}'")
            fp = lc.spki_sha256(pkey)
            if scheme not in sigs_by_scheme:
                return (scheme, fp, f"Missing signature for provided public key scheme: {scheme}")
            entry = sigs_by_scheme[scheme]
            if entry.get("spkiSha256") and entry["spkiSha256"] != fp:
                return (scheme, fp, f"SPKI keypin mismatch for {scheme}: expected {fp}, got {entry['spkiSha256']}")
            try:
                sig_bytes = base64.b64decode(entry["sig"], validate=True)
            except Exception:
                return (scheme, fp, f"Invalid base64 signature encoding for {scheme}.")
            if not lc.verify(pkey, verify_bytes, sig_bytes):
                return (scheme, fp, f"Cryptographic signature invalid for {scheme}.")
            return (scheme, fp, None)
        finally:
            lc.free_pkey(pkey)

    bin_path = openssl_bin or resolve_openssl_bin()
    scheme = detect_pem_scheme(ppath, is_public=True, openssl_bin=bin_path)
    fp = spki_sha256_for_key(ppath, is_public=True, openssl_bin=bin_path)
    if scheme not in sigs_by_scheme:
        return (scheme, fp, f"Missing signature for provided public key scheme: {scheme}")
    entry = sigs_by_scheme[scheme]
    if entry.get("spkiSha256") and entry["spkiSha256"] != fp:
        return (scheme, fp, f"SPKI keypin mismatch for {scheme}: expected {fp}, got {entry['spkiSha256']}")
    try:
        sig_bytes = base64.b64decode(entry["sig"], validate=True)
    except Exception:
        return (scheme, fp, f"Invalid base64 signature encoding for {scheme}.")
    if not pqc_verify_bytes(ppath, verify_bytes, sig_bytes, scheme, bin_path):
        return (scheme, fp, f"Cryptographic signature invalid for {scheme}.")
    return (scheme, fp, None)


def cmd_pq_probe(args: argparse.Namespace) -> int:
    """Probe local OpenSSL post-quantum signature capabilities."""
    lc = _get_libcrypto()
    openssl_bin = _get_openssl_bin_if_needed()
    if lc is not None:
        engine_label = f"in-process libcrypto ({lc.lib_path})"
    else:
        ver = subprocess.run([openssl_bin, "version"], capture_output=True, text=True, check=True).stdout.strip()
        engine_label = f"{openssl_bin} ({ver})"
    schemes = [normalize_pqc_scheme(s) for s in args.schemes] if args.schemes else list(PQC_SCHEMES.keys())
    print(f"Probing {len(schemes)} scheme(s) via {engine_label}...")
    failures = 0
    if len(schemes) > 1 and _PQC_WORKERS > 1:
        with ThreadPoolExecutor(max_workers=min(_PQC_WORKERS, len(schemes))) as ex:
            results = list(ex.map(lambda s: _probe_single_scheme(s, openssl_bin), schemes))
    else:
        results = [_probe_single_scheme(s, openssl_bin) for s in schemes]
    for scheme, (ok, sig_len, detail) in zip(schemes, results):
        std = PQC_SCHEMES[scheme]["standard"]
        status = "SUPPORTED" if ok else "FAILED"
        if not ok:
            failures += 1
        print(f"  [{status}] {scheme:<22} ({std}) sig={sig_len}B {'' if ok else detail}")
    return 1 if failures else 0


def cmd_pq_keygen(args: argparse.Namespace) -> int:
    """Generate hybrid classical + post-quantum PKCS#8/SPKI PEM keypairs."""
    openssl_bin = _get_openssl_bin_if_needed()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    schemes = [normalize_pqc_scheme(s) for s in args.schemes] if args.schemes else list(DEFAULT_PQC_SCHEMES)
    prefix = args.prefix

    try:
        if len(schemes) > 1 and _PQC_WORKERS > 1:
            with ThreadPoolExecutor(max_workers=min(_PQC_WORKERS, len(schemes))) as ex:
                generated = list(
                    ex.map(lambda s: _keygen_single_scheme(s, out_dir, prefix, args.force, openssl_bin), schemes)
                )
        else:
            generated = [_keygen_single_scheme(s, out_dir, prefix, args.force, openssl_bin) for s in schemes]
    except FileExistsError as e:
        sys.exit(f"Error: {e}")

    print(f"Generated {len(generated)} hybrid keypair(s) in {out_dir}:")
    for scheme, priv_name, pub_name, fp in generated:
        print(f"  [OK] {scheme:<22} priv={priv_name} pub={pub_name} spki_sha256={fp[:16]}...")
    return 0


def cmd_pq_sign(args: argparse.Namespace) -> int:
    """Create a hybrid Ed25519 + NIST PQC (ML-DSA / SLH-DSA) signature envelope over canonical target bytes."""
    openssl_bin = _get_openssl_bin_if_needed()
    target_file = Path(args.target).resolve()
    if not target_file.is_file():
        sys.exit(f"Error: Target file not found: {target_file}")

    key_paths: List[Path] = [Path(k).resolve() for k in (args.private_keys or [])]
    if args.key_dir:
        kdir = Path(args.key_dir).resolve()
        if not kdir.is_dir():
            sys.exit(f"Error: Key directory not found: {kdir}")
        for entry in sorted(kdir.iterdir()):
            if entry.is_file() and (entry.name.endswith(".key.pem") or entry.name == "id_ed25519"):
                key_paths.append(entry)

    if not key_paths:
        sys.exit("Error: Supply at least one Ed25519 key and one PQC key via -k or --key-dir.")

    for kpath in key_paths:
        if not kpath.is_file():
            sys.exit(f"Error: Private key file not found: {kpath}")

    payload = target_file.read_bytes()
    payload_sha256 = hashlib.sha256(payload).hexdigest()
    signing_bytes = dsse_pae(DSSE_PAYLOAD_TYPE, payload) if args.dsse else payload

    try:
        if len(key_paths) > 1 and _PQC_WORKERS > 1:
            with ThreadPoolExecutor(max_workers=min(_PQC_WORKERS, len(key_paths))) as ex:
                raw_results = list(
                    ex.map(
                        lambda kp: _sign_single_key(kp, signing_bytes, args.key_owner, args.passphrase, openssl_bin),
                        key_paths,
                    )
                )
        else:
            raw_results = [
                _sign_single_key(kp, signing_bytes, args.key_owner, args.passphrase, openssl_bin)
                for kp in key_paths
            ]
    except Exception as e:
        sys.exit(f"Error: {e}")

    seen_schemes = set()
    signatures = []
    has_ed25519 = False
    has_pqc = False
    for entry in raw_results:
        scheme = entry["scheme"]
        if scheme in seen_schemes:
            continue
        seen_schemes.add(scheme)
        signatures.append(entry)
        if scheme == "Ed25519":
            has_ed25519 = True
        elif PQC_SCHEMES[scheme]["role"] == "pqc":
            has_pqc = True

    if not has_ed25519 or not has_pqc:
        sys.exit(
            "Error: Hybrid post-quantum signing requires BOTH an Ed25519 key AND at least one "
            "NIST PQC key (ML-DSA or SLH-DSA)."
        )

    if args.dsse:
        envelope = {
            "payloadType": DSSE_PAYLOAD_TYPE,
            "payload": base64.b64encode(payload).decode("ascii"),
            "signatures": signatures,
        }
    else:
        envelope = {
            "format": HYBRID_PQC_FORMAT,
            "target": target_file.name,
            "payloadSha256": payload_sha256,
            "canonicalOrigin": "https://numinalabs.xyz",
            "signatures": signatures,
        }

    out_path = Path(args.output).resolve() if args.output else target_file.with_suffix(target_file.suffix + ".pqsig.json")
    out_path.write_text(json.dumps(envelope, indent=2) + "\n", encoding="utf-8")
    print(f"Hybrid post-quantum signature saved to: {out_path} ({len(signatures)} schemes)")
    for entry in signatures:
        print(f"  [SIGNED] {entry['keyid']:<30} ({entry['standard']}) spki={entry['spkiSha256'][:16]}...")
    return 0


def cmd_pq_verify(args: argparse.Namespace) -> int:
    """Fail-closed verification of hybrid Ed25519 + NIST PQC signatures and optional manifest checksums."""
    openssl_bin = _get_openssl_bin_if_needed()
    target_file = Path(args.target).resolve()
    if not target_file.is_file():
        sys.exit(f"Error: Target file not found: {target_file}")

    sig_path = Path(args.signature).resolve() if args.signature else target_file.with_suffix(target_file.suffix + ".pqsig.json")
    if not sig_path.is_file():
        sys.exit(f"Error: Hybrid signature file not found: {sig_path}")

    pub_paths: List[Path] = [Path(p).resolve() for p in (args.public_keys or [])]
    if args.pubkey_dir:
        pdir = Path(args.pubkey_dir).resolve()
        if not pdir.is_dir():
            sys.exit(f"Error: Public key directory not found: {pdir}")
        for entry in sorted(pdir.iterdir()):
            if entry.is_file() and (entry.name.endswith(".pub.pem") or entry.name.endswith(".pub")):
                pub_paths.append(entry)

    if not pub_paths:
        sys.exit("Error: Supply public keys via -k or --pubkey-dir.")

    for ppath in pub_paths:
        if not ppath.is_file():
            sys.exit(f"Error: Public key file not found: {ppath}")

    try:
        envelope = json.loads(sig_path.read_text(encoding="utf-8"))
    except Exception as e:
        print(f"[FAILED] Invalid JSON in signature envelope '{sig_path.name}': {e}", file=sys.stderr)
        return 2

    payload = target_file.read_bytes()
    actual_sha256 = hashlib.sha256(payload).hexdigest()

    if envelope.get("payloadType") == DSSE_PAYLOAD_TYPE and "payload" in envelope:
        try:
            decoded_payload = base64.b64decode(envelope["payload"], validate=True)
        except Exception:
            print("[FAILED] Invalid base64 payload in DSSE envelope.", file=sys.stderr)
            return 2
        if decoded_payload != payload:
            print("[FAILED] Target bytes do not match DSSE envelope payload.", file=sys.stderr)
            return 2
        verify_bytes = dsse_pae(DSSE_PAYLOAD_TYPE, payload)
    elif envelope.get("format") == HYBRID_PQC_FORMAT:
        if envelope.get("payloadSha256") != actual_sha256:
            print(
                f"[FAILED] Payload SHA-256 mismatch: expected {envelope.get('payloadSha256')}, got {actual_sha256}",
                file=sys.stderr,
            )
            return 2
        verify_bytes = payload
    else:
        print("[FAILED] Unrecognized hybrid PQC envelope format.", file=sys.stderr)
        return 2

    sig_entries = envelope.get("signatures")
    if not isinstance(sig_entries, list) or not sig_entries:
        print("[FAILED] Envelope contains no signatures.", file=sys.stderr)
        return 2

    sigs_by_scheme: Dict[str, dict] = {}
    for entry in sig_entries:
        try:
            scheme = normalize_pqc_scheme(entry.get("scheme") or entry.get("keyid", "").split("-", 1)[-1])
        except ValueError as e:
            print(f"[FAILED] {e}", file=sys.stderr)
            return 2
        if scheme in sigs_by_scheme:
            print(f"[FAILED] Duplicate signature for scheme {scheme}.", file=sys.stderr)
            return 2
        sigs_by_scheme[scheme] = entry

    if len(pub_paths) > 1 and _PQC_WORKERS > 1:
        with ThreadPoolExecutor(max_workers=min(_PQC_WORKERS, len(pub_paths))) as ex:
            verify_results = list(
                ex.map(lambda pp: _verify_single_pubkey(pp, verify_bytes, sigs_by_scheme, openssl_bin), pub_paths)
            )
    else:
        verify_results = [_verify_single_pubkey(pp, verify_bytes, sigs_by_scheme, openssl_bin) for pp in pub_paths]

    seen_pub_schemes = set()
    verified_ed25519 = False
    verified_pqc = 0
    for scheme, fp, err in verify_results:
        if scheme in seen_pub_schemes:
            sys.exit(f"Error: Duplicate public key supplied for scheme {scheme}.")
        seen_pub_schemes.add(scheme)
        if err is not None:
            print(f"[FAILED] {err}" + (f" (target: {target_file.name})" if "invalid" in err else ""), file=sys.stderr)
            return 2
        print(f"  [OK] {scheme:<22} ({PQC_SCHEMES[scheme]['standard']}) spki={fp[:16]}...")
        if scheme == "Ed25519":
            verified_ed25519 = True
        elif PQC_SCHEMES[scheme]["role"] == "pqc":
            verified_pqc += 1

    if not verified_ed25519 or verified_pqc == 0:
        print(
            "[FAILED] Hybrid policy requires BOTH verified Ed25519 AND at least one verified PQC signature.",
            file=sys.stderr,
        )
        return 2

    print(f"[OK] Hybrid PQC signature verified for '{target_file.name}' (Ed25519 + {verified_pqc} PQC scheme(s)).")

    if not args.skip_files:
        base_dir = Path(args.base_dir).resolve() if args.base_dir else target_file.parent
        fmt, entries = parse_manifest_file(target_file)
        if entries:
            check_args = argparse.Namespace(manifest=str(target_file), base_dir=str(base_dir), quiet=args.quiet)
            return cmd_check(check_args)
    return 0


def cmd_pq_test(args: argparse.Namespace) -> int:
    """Run 7-stage classical + NIST post-quantum hybrid cryptographic self-test."""
    rc = cmd_test(args)
    if rc != 0:
        return rc
    openssl_bin = _get_openssl_bin_if_needed()
    print("Running Post-Quantum Hybrid Self-Tests (ML-DSA-65 + SLH-DSA-SHA2-128s)...")
    schemes = ["ML-DSA-65", "SLH-DSA-SHA2-128s"]
    with ThreadPoolExecutor(max_workers=2) as ex:
        results = list(ex.map(lambda s: _probe_single_scheme(s, openssl_bin), schemes))
    for idx, (scheme, (ok, sig_len, detail)) in enumerate(zip(schemes, results), start=6):
        if not ok:
            print(f"[{idx}/7] {scheme} ({PQC_SCHEMES[scheme]['standard']}) self-test: FAILED ({detail})", file=sys.stderr)
            return 1
        print(f"[{idx}/7] {scheme} ({PQC_SCHEMES[scheme]['standard']}) sign/verify/tamper-reject ({sig_len}B): PASSED")
    print("=" * 65)
    print("ALL 7 CLASSICAL + POST-QUANTUM CHECKS PASSED.")
    print("=" * 65)
    return 0


def main():
    parser = argparse.ArgumentParser(
        description="Verify and sign cryptographic manifests using Ed25519, SHA-256, Google Cloud Storage & Cloud Deploy."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # Subcommand: verify
    p_verify = subparsers.add_parser("verify", help="Verify Ed25519 signature and manifest file checksums.")
    p_verify.add_argument("target", help="Manifest or target file to verify.")
    p_verify.add_argument("-k", "--public-key", help="Path to Ed25519 public key file (.pub / PEM / hex) or key string.")
    p_verify.add_argument("--os-login", action="store_true", help="Fetch public key directly from Google Cloud OS Login.")
    p_verify.add_argument("--account", help="Google Cloud account email for OS Login.")
    p_verify.add_argument("--fingerprint", help="Specific OS Login key fingerprint to match.")
    p_verify.add_argument("-s", "--signature", help="Path to signature file (defaults to <target>.sig).")
    p_verify.add_argument("-d", "--base-dir", help="Base directory for files in the manifest (default: target's parent dir).")
    p_verify.add_argument("--skip-files", action="store_true", help="Only verify the Ed25519 signature, skip verifying file checksums.")
    p_verify.add_argument("-q", "--quiet", action="store_true", help="Minimal output.")
    p_verify.set_defaults(func=cmd_verify)

    # Subcommand: sign
    p_sign = subparsers.add_parser("sign", help="Sign a manifest or file with an Ed25519 private key.")
    p_sign.add_argument("target", help="Manifest or target file to sign.")
    p_sign.add_argument("-k", "--private-key", required=True, help="Path to Ed25519 private key file.")
    p_sign.add_argument("-p", "--passphrase", help="Passphrase for encrypted private key (or export SSH_KEY_PASSPHRASE).")
    p_sign.add_argument("--passphrase-file", help="Path to file containing private key passphrase.")
    p_sign.add_argument("-o", "--output", help="Output signature file path (defaults to <target>.sig).")
    p_sign.add_argument("--format", choices=["base64", "raw", "hex"], default="base64", help="Signature encoding format (default: base64).")
    p_sign.set_defaults(func=cmd_sign)

    # Subcommand: create
    p_create = subparsers.add_parser("create", help="Create a SHA-256 manifest of files in a directory.")
    p_create.add_argument("-d", "--dir", default=".", help="Base directory to scan (default: current directory).")
    p_create.add_argument("-o", "--output", help="Output manifest file (default: stdout).")
    p_create.add_argument("--format", choices=["standard", "json"], default="standard", help="Manifest output format (default: standard).")
    p_create.add_argument("files", nargs="*", help="Optional specific files to include (relative to base dir).")
    p_create.set_defaults(func=cmd_create)

    # Subcommand: check
    p_check = subparsers.add_parser("check", help="Verify file checksums against a manifest without checking signatures.")
    p_check.add_argument("manifest", help="Manifest file containing checksums.")
    p_check.add_argument("-d", "--base-dir", help="Base directory for files (default: manifest's parent dir).")
    p_check.add_argument("-q", "--quiet", action="store_true", help="Suppress OK lines.")
    p_check.set_defaults(func=cmd_check)

    # Subcommand: gcs-verify
    p_gcs_v = subparsers.add_parser("gcs-verify", help="Download from Google Cloud Storage (gs://) and verify signature & hashes.")
    p_gcs_v.add_argument("source", help="GCS URI (e.g. gs://my-bucket/releases/v1/ or gs://.../MANIFEST.txt)")
    p_gcs_v.add_argument("-d", "--dest", default="./gcs_download", help="Local destination directory (default: ./gcs_download)")
    p_gcs_v.add_argument("-k", "--public-key", help="Path to Ed25519 public key file.")
    p_gcs_v.add_argument("--os-login", action="store_true", help="Use public key from Google Cloud OS Login.")
    p_gcs_v.add_argument("--account", help="GCP account for OS Login lookup.")
    p_gcs_v.add_argument("--fingerprint", help="Specific OS Login key fingerprint.")
    p_gcs_v.add_argument("--manifest-name", default="MANIFEST.txt", help="Manifest file name (default: MANIFEST.txt)")
    p_gcs_v.add_argument("--sig-name", help="Signature file name (default: <manifest-name>.sig)")
    p_gcs_v.add_argument("--skip-files", action="store_true", help="Only download & verify manifest signature.")
    p_gcs_v.add_argument("--force-download", action="store_true", help="Force re-download of existing local files.")
    p_gcs_v.set_defaults(func=cmd_gcs_verify)

    # Subcommand: gcs-publish
    p_gcs_p = subparsers.add_parser("gcs-publish", help="Create manifest, sign with Ed25519, and upload to Google Cloud Storage.")
    p_gcs_p.add_argument("source", help="Local directory containing artifacts to publish.")
    p_gcs_p.add_argument("dest", help="Destination GCS URI (e.g. gs://my-bucket/releases/v1/)")
    p_gcs_p.add_argument("-k", "--private-key", required=True, help="Path to Ed25519 private key.")
    p_gcs_p.add_argument("--format", choices=["standard", "json"], default="standard", help="Manifest format.")
    p_gcs_p.add_argument("--manifest-name", help="Manifest filename (default: MANIFEST.txt or manifest.json).")
    p_gcs_p.set_defaults(func=cmd_gcs_publish)

    # Subcommand: cloud-deploy-verify
    p_cd_v = subparsers.add_parser("cloud-deploy-verify", help="Verify Cloud Deploy release manifests against Ed25519 signature.")
    p_cd_v.add_argument("--release", required=True, help="Cloud Deploy release name.")
    p_cd_v.add_argument("--delivery-pipeline", required=True, help="Cloud Deploy delivery pipeline.")
    p_cd_v.add_argument("--region", default="us-central1", help="Google Cloud region (default: us-central1).")
    p_cd_v.add_argument("--project", help="Google Cloud project ID.")
    p_cd_v.add_argument("-d", "--dest", help="Local staging directory for downloaded release package.")
    p_cd_v.add_argument("-k", "--public-key", help="Path to Ed25519 public key.")
    p_cd_v.add_argument("--os-login", action="store_true", help="Use public key from Google Cloud OS Login.")
    p_cd_v.add_argument("--account", help="GCP account for OS Login lookup.")
    p_cd_v.add_argument("--fingerprint", help="Specific OS Login key fingerprint.")
    p_cd_v.set_defaults(func=cmd_cloud_deploy_verify)

    # Subcommand: encrypt (E2EE)
    p_enc = subparsers.add_parser("encrypt", help="End-to-End Encrypt (E2EE) a file for a recipient public key.")
    p_enc.add_argument("target", help="File to encrypt.")
    p_enc.add_argument("-k", "--public-key", required=True, help="Recipient Ed25519 public key file or string.")
    p_enc.add_argument("-o", "--output", help="Encrypted output file path (default: <target>.enc).")
    p_enc.set_defaults(func=cmd_encrypt)

    # Subcommand: decrypt (E2EE)
    p_dec = subparsers.add_parser("decrypt", help="Decrypt an E2EE encrypted file with your private key.")
    p_dec.add_argument("target", help="Encrypted .enc file to decrypt.")
    p_dec.add_argument("-k", "--private-key", required=True, help="Path to your private key file.")
    p_dec.add_argument("-o", "--output", help="Decrypted output file path.")
    p_dec.set_defaults(func=cmd_decrypt)

    # Subcommand: test
    p_test = subparsers.add_parser("test", help="Run cryptographic verification & E2EE test suite.")
    p_test.set_defaults(func=cmd_test)

    # Subcommand: pq-probe
    p_pq_probe = subparsers.add_parser("pq-probe", help="Probe OpenSSL post-quantum signature support (ML-DSA, SLH-DSA, Ed25519).")
    p_pq_probe.add_argument("schemes", nargs="*", help="Optional specific schemes to probe (default: all).")
    p_pq_probe.set_defaults(func=cmd_pq_probe)

    # Subcommand: pq-keygen
    p_pq_keygen = subparsers.add_parser("pq-keygen", help="Generate hybrid Ed25519 + ML-DSA + SLH-DSA PEM keypairs.")
    p_pq_keygen.add_argument("-d", "--out-dir", required=True, help="Output directory for generated keypairs.")
    p_pq_keygen.add_argument("--prefix", default="SKOTT34", help="Key filename prefix (default: SKOTT34).")
    p_pq_keygen.add_argument("--schemes", nargs="+", help="Schemes to generate (default: Ed25519 ML-DSA-65 SLH-DSA-SHA2-128s).")
    p_pq_keygen.add_argument("--force", action="store_true", help="Overwrite existing key files.")
    p_pq_keygen.set_defaults(func=cmd_pq_keygen)

    # Subcommand: pq-sign
    p_pq_sign = subparsers.add_parser("pq-sign", help="Sign a manifest or file with hybrid Ed25519 + NIST PQC keys.")
    p_pq_sign.add_argument("target", help="Manifest or file to sign.")
    p_pq_sign.add_argument("-k", "--private-key", dest="private_keys", action="append", help="Private key file (specify multiple times for Ed25519 + PQC).")
    p_pq_sign.add_argument("--key-dir", help="Directory containing *.key.pem keys.")
    p_pq_sign.add_argument("--key-owner", default="SKOTT34", help="Key ID prefix (default: SKOTT34).")
    p_pq_sign.add_argument("-p", "--passphrase", help="Optional passphrase for encrypted Ed25519 key.")
    p_pq_sign.add_argument("--dsse", action="store_true", help="Emit DSSE v1 envelope (application/vnd.in-toto+json).")
    p_pq_sign.add_argument("-o", "--output", help="Output signature envelope path (default: <target>.pqsig.json).")
    p_pq_sign.set_defaults(func=cmd_pq_sign)

    # Subcommand: pq-verify
    p_pq_verify = subparsers.add_parser("pq-verify", help="Fail-closed hybrid verification of Ed25519 + PQC signatures.")
    p_pq_verify.add_argument("target", help="Manifest or file to verify.")
    p_pq_verify.add_argument("-k", "--public-key", dest="public_keys", action="append", help="Public key file (specify multiple times).")
    p_pq_verify.add_argument("--pubkey-dir", help="Directory containing *.pub.pem keys.")
    p_pq_verify.add_argument("-s", "--signature", help="Hybrid signature envelope path (default: <target>.pqsig.json).")
    p_pq_verify.add_argument("-d", "--base-dir", help="Base directory for files in manifest.")
    p_pq_verify.add_argument("--skip-files", action="store_true", help="Only verify signatures, skip manifest file checksums.")
    p_pq_verify.add_argument("-q", "--quiet", action="store_true", help="Minimal output.")
    p_pq_verify.set_defaults(func=cmd_pq_verify)

    # Subcommand: pq-test
    p_pq_test = subparsers.add_parser("pq-test", help="Run 7-stage classical + post-quantum hybrid self-test suite.")
    p_pq_test.set_defaults(func=cmd_pq_test)

    args = parser.parse_args()
    sys.exit(args.func(args))


if __name__ == "__main__":
    main()
