"""Test helpers and fixtures for Numina Manifest Verifier E2E Test Suite."""

import hashlib
import os
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519

# Path anchors
WORKSPACE_ROOT = Path("/Users/samuelkott/google-cloud-sdk/manifest_verifier").resolve()
VERIFY_MANIFEST_PY = WORKSPACE_ROOT / "verify_manifest.py"

# Dedicated python runtime
DEDICATED_PYTHON = Path(os.path.expanduser("~/.config/gcloud/virtenv/bin/python3.14"))
if not DEDICATED_PYTHON.exists():
    DEDICATED_PYTHON = Path(os.path.expanduser("~/.config/gcloud/virtenv/bin/python3"))
if not DEDICATED_PYTHON.exists():
    DEDICATED_PYTHON = Path(sys.executable)

# Authoritative RC27 / Numina-Private Aligned SHA-256 Checksums
RC27_CHECKSUMS: Dict[str, str] = {
    "GEMINI.md": "03627cc6050d9c4805e8e881eede19ef9a347cb0657898d025591e81194d08cf",
    "README.md": "640e5640d1258995606de9796ee4f7f341bca7eb9b3aef5caaab7397f13daa8b",
    "cloudbuild.yaml": "541925a4075c4c7186e5a49ddebc8bccf8630c6fee161a686e907def21775086",
    "ed25519_pubkey.der": "b10e1f6a417d9025fa017732c56ac9bbe39589227ece833414a5c6d43f1733ee",
    "ed25519_pubkey.pem": "f273e8cce61ab87bacc46a511714b1b5ebcb900403371a0c744afb015e2af726",
    "verify_manifest.py": "186bf402fcf7331eeef147133f95f972017770c291cf5d199d7bbc125c18bd1d",
}

# Authoritative Guardrails and Rules
GUARDRAIL_FILE = Path("/Users/samuelkott/.gemini/config/rules/numina-guardrails.md")
ALIGNMENT_RULE_FILE = Path("/Users/samuelkott/.gemini/config/rules/numina-manifest-alignment.md")


def compute_sha256(filepath: Path) -> str:
    """Compute standard SHA-256 hex digest of a file."""
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def run_cli(
    args: List[str],
    cwd: Optional[Path] = None,
    env: Optional[Dict[str, str]] = None,
    timeout: int = 30,
) -> subprocess.CompletedProcess:
    """Execute verify_manifest.py using dedicated python runtime."""
    cmd = [str(DEDICATED_PYTHON), str(VERIFY_MANIFEST_PY)] + list(args)
    effective_env = os.environ.copy()
    if env:
        effective_env.update(env)
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else str(WORKSPACE_ROOT),
        capture_output=True,
        text=True,
        timeout=timeout,
        env=effective_env,
    )


def generate_keypair() -> Tuple[ed25519.Ed25519PrivateKey, ed25519.Ed25519PublicKey]:
    """Generate an ephemeral Ed25519 keypair."""
    priv = ed25519.Ed25519PrivateKey.generate()
    pub = priv.public_key()
    return priv, pub


def export_keypair(
    directory: Path,
    key_name: str = "id_ed25519",
    passphrase: Optional[str] = None,
) -> Dict[str, str]:
    """
    Generate and export an Ed25519 keypair in all supported formats:
    - PKCS#8 PEM private key (optionally encrypted)
    - PKCS#8 PEM public key
    - Binary DER public key
    - OpenSSH public key
    - Raw 32-byte hex public key
    """
    while True:
        priv, pub = generate_keypair()
        pub_der = pub.public_bytes(
            encoding=serialization.Encoding.DER,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        if pub_der[-1:] not in b" \t\n\r\x0b\x0c" and pub_der[:1] not in b" \t\n\r\x0b\x0c":
            break

    # Private key
    if passphrase:
        encryption = serialization.BestAvailableEncryption(passphrase.encode("utf-8"))
    else:
        encryption = serialization.NoEncryption()

    priv_pem = priv.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=encryption,
    )
    priv_file = directory / key_name
    priv_file.write_bytes(priv_pem)

    # Public key PEM
    pub_pem = pub.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    pub_pem_file = directory / f"{key_name}.pem"
    pub_pem_file.write_bytes(pub_pem)

    # Public key DER
    pub_der = pub.public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    pub_der_file = directory / f"{key_name}.der"
    pub_der_file.write_bytes(pub_der)

    # Public key OpenSSH
    pub_ssh = pub.public_bytes(
        encoding=serialization.Encoding.OpenSSH,
        format=serialization.PublicFormat.OpenSSH,
    )
    pub_ssh_file = directory / f"{key_name}.pub"
    pub_ssh_file.write_bytes(pub_ssh)

    # Public key raw 32 bytes hex
    raw_bytes = pub.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    raw_hex = raw_bytes.hex()
    pub_hex_file = directory / f"{key_name}.hex"
    pub_hex_file.write_text(raw_hex, encoding="utf-8")

    return {
        "priv_file": str(priv_file),
        "pub_pem_file": str(pub_pem_file),
        "pub_der_file": str(pub_der_file),
        "pub_ssh_file": str(pub_ssh_file),
        "pub_hex_file": str(pub_hex_file),
        "raw_hex": raw_hex,
        "passphrase": passphrase or "",
    }


def make_test_workspace(base_dir: Path, files: Dict[str, str]) -> Path:
    """Populate base_dir with given relative files and text contents."""
    for rel_path, content in files.items():
        file_path = base_dir / rel_path
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_text(content, encoding="utf-8")
    return base_dir
