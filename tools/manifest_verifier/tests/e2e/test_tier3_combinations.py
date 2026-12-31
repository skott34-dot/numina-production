"""Tier 3: Cross-Feature Combinations (Opaque-Box E2E Tests).

Tests pairwise and multi-feature interactions:
1. create -> sign -> verify (standard format, PEM key)
2. create -> sign -> verify (standard format, DER key)
3. create -> sign -> verify (standard format, OpenSSH key)
4. create -> sign (--format hex) -> verify (raw hex key)
5. create -> sign (--format raw) -> verify (raw binary signature)
6. create (--format json) -> check (JSON auto-detect)
7. create -> sign -> verify (nested directory hierarchy)
8. create -> sign -> tamper 1 file -> verify detects file mismatch (exit 1)
9. create -> sign -> tamper manifest -> verify detects signature failure (exit 2)
10. E2EE encrypt -> decrypt roundtrip (X25519 + ChaCha20-Poly1305)
11. E2EE decrypt with mismatched private key (fails closed)
12. E2EE decrypt with tampered ciphertext (fails authentication)
"""

import os
import tempfile
import unittest
from pathlib import Path

from tests.e2e.helpers import (
    compute_sha256,
    export_keypair,
    make_test_workspace,
    run_cli,
)


class TestTier3Combinations(unittest.TestCase):
    """Tier 3 Cross-Feature Combination Test Suite."""

    def test_combo_create_sign_verify_pem(self):
        """3.1 Full cycle: create standard manifest -> sign with PEM -> verify with PEM."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            make_test_workspace(base, {"code.py": "print('ok')\n", "data.csv": "a,b,c\n"})
            manifest = base / "MANIFEST.txt"

            # 1. Create
            res_create = run_cli(["create", "-d", str(base), "-o", str(manifest)])
            self.assertEqual(res_create.returncode, 0)

            # 2. Sign
            res_sign = run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            self.assertEqual(res_sign.returncode, 0)
            self.assertTrue((base / "MANIFEST.txt.sig").exists())

            # 3. Verify
            res_verify = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res_verify.returncode, 0)
            self.assertIn("Ed25519 digital signature verified", res_verify.stdout)
            self.assertIn("All manifest file checksums match", res_verify.stdout)

    def test_combo_create_sign_verify_der(self):
        """3.2 Cross-format: sign with PEM private key -> verify using binary DER public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            make_test_workspace(base, {"service.yaml": "kind: Service\n"})
            manifest = base / "MANIFEST.txt"

            run_cli(["create", "-d", str(base), "-o", str(manifest)])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["pub_der_file"]], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertIn("All manifest file checksums match", res.stdout)

    def test_combo_create_sign_verify_openssh(self):
        """3.3 Cross-format: sign with PEM private key -> verify using OpenSSH public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            make_test_workspace(base, {"entrypoint.sh": "#!/bin/sh\nexit 0\n"})
            manifest = base / "MANIFEST.txt"

            run_cli(["create", "-d", str(base), "-o", str(manifest)])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["pub_ssh_file"]], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_combo_create_sign_verify_hex_format(self):
        """3.4 Hex encoding pipeline: sign --format hex -> verify using raw hex public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            make_test_workspace(base, {"config.json": '{"mode":"prod"}\n'})
            manifest = base / "MANIFEST.txt"

            run_cli(["create", "-d", str(base), "-o", str(manifest)])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"], "--format", "hex"], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["raw_hex"]], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_combo_create_sign_verify_raw_format(self):
        """3.5 Raw binary encoding: sign --format raw -> verify using PEM public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            make_test_workspace(base, {"blob.bin": "binary content\n"})
            manifest = base / "MANIFEST.txt"
            run_cli(["create", "-d", str(base), "-o", str(manifest)])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"], "--format", "raw"], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_combo_create_json_check_json(self):
        """3.6 JSON workflow: create --format json -> check parses and validates all files."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            make_test_workspace(base, {"f1.txt": "first\n", "f2.txt": "second\n"})
            manifest = base / "MANIFEST.json"

            res_create = run_cli(["create", "-d", str(base), "-o", str(manifest), "--format", "json"])
            self.assertEqual(res_create.returncode, 0)

            res_check = run_cli(["check", str(manifest), "-d", str(base)])
            self.assertEqual(res_check.returncode, 0)
            self.assertIn("Manifest format: json", res_check.stdout)
            self.assertIn("All 2 file checksums verified successfully", res_check.stdout)

    def test_combo_create_sign_verify_nested_hierarchy(self):
        """3.7 Nested hierarchy: traverses subdirectories, generates manifest, signs and verifies."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            make_test_workspace(
                base,
                {
                    "src/main.py": "def main(): pass\n",
                    "src/utils/math.py": "def add(a,b): return a+b\n",
                    "docs/spec.md": "# Spec\n",
                },
            )
            manifest = base / "MANIFEST.txt"

            run_cli(["create", "-d", str(base), "-o", str(manifest)])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertIn("src/main.py", res.stdout)
            self.assertIn("src/utils/math.py", res.stdout)
            self.assertIn("docs/spec.md", res.stdout)

    def test_combo_sign_tamper_file_verify_detects_hash_mismatch(self):
        """3.8 Two-phase check: signature passes, but file hash mismatch triggers exit code 1."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            f1 = base / "file1.txt"
            f1.write_text("clean1\n", encoding="utf-8")
            f2 = base / "file2.txt"
            f2.write_text("clean2\n", encoding="utf-8")

            manifest = base / "MANIFEST.txt"
            run_cli(["create", "-d", str(base), "-o", str(manifest), "file1.txt", "file2.txt"])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)

            # Mutate only file2.txt
            f2.write_text("corrupted content\n", encoding="utf-8")

            res = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res.returncode, 1, f"Expected exit code 1, got {res.returncode}")
            self.assertIn("[OK] Ed25519 digital signature verified", res.stdout)
            self.assertIn("[FAILED]  file2.txt", res.stdout)

    def test_combo_sign_tamper_manifest_verify_detects_sig_failure(self):
        """3.9 Phase 1 fail-closed: manifest tampering triggers exit code 2 before file check."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            f = base / "file.txt"
            f.write_text("clean\n", encoding="utf-8")

            manifest = base / "MANIFEST.txt"
            run_cli(["create", "-d", str(base), "-o", str(manifest), "file.txt"])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)

            # Tamper manifest by appending an injected entry
            with open(manifest, "a", encoding="utf-8") as fp:
                fp.write("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  injected.bin\n")

            res = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res.returncode, 2, f"Expected exit code 2, got {res.returncode}")
            self.assertIn("Invalid cryptographic signature", res.stderr)

    def test_combo_e2ee_encrypt_decrypt_roundtrip(self):
        """3.10 E2EE AEAD: encrypts plaintext with recipient pubkey and decrypts with privkey."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            secret = base / "secret.env"
            secret_content = "API_KEY=sk_live_1234567890abcdef\nDATABASE_URL=postgres://...\n"
            secret.write_text(secret_content, encoding="utf-8")

            # Encrypt
            res_enc = run_cli(["encrypt", str(secret), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res_enc.returncode, 0)
            enc_file = base / "secret.env.enc"
            self.assertTrue(enc_file.exists())
            # Check magic header
            self.assertTrue(enc_file.read_bytes().startswith(b"NUMINA_E2EE_V1\x00"))

            # Decrypt
            decrypted = base / "restored.env"
            res_dec = run_cli(
                ["decrypt", str(enc_file), "-k", keys["priv_file"], "-o", str(decrypted)],
                cwd=base,
            )
            self.assertEqual(res_dec.returncode, 0)
            self.assertEqual(decrypted.read_text(encoding="utf-8"), secret_content)

    def test_combo_e2ee_decrypt_with_wrong_key_fails(self):
        """3.11 E2EE isolation: decrypting payload with mismatched private key fails."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys_alice = export_keypair(base, key_name="alice")
            keys_bob = export_keypair(base, key_name="bob")

            msg = base / "message.txt"
            msg.write_text("Message for Alice only\n", encoding="utf-8")

            run_cli(["encrypt", str(msg), "-k", keys_alice["pub_pem_file"]], cwd=base)
            enc_file = base / "message.txt.enc"

            # Bob attempts to decrypt Alice's message
            res = run_cli(["decrypt", str(enc_file), "-k", keys_bob["priv_file"]], cwd=base)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("Decryption failed", res.stderr)

    def test_combo_e2ee_tampered_ciphertext_fails(self):
        """3.12 E2EE integrity: tampered ciphertext triggers AEAD authentication failure."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            msg = base / "data.txt"
            msg.write_text("confidential\n", encoding="utf-8")

            run_cli(["encrypt", str(msg), "-k", keys["pub_pem_file"]], cwd=base)
            enc_file = base / "data.txt.enc"
            raw_bytes = bytearray(enc_file.read_bytes())

            # Flip last byte (inside Poly1305 authentication tag or ciphertext)
            raw_bytes[-1] ^= 0xFF
            enc_file.write_bytes(raw_bytes)

            res = run_cli(["decrypt", str(enc_file), "-k", keys["priv_file"]], cwd=base)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("Decryption failed", res.stderr)


if __name__ == "__main__":
    unittest.main()
