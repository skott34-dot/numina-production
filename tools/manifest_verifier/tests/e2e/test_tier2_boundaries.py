"""Tier 2: Boundary & Corner Cases (Opaque-Box E2E Tests).

Tests edge cases, boundary conditions, error handling, and adversarial corruption:
- Empty manifest files
- Missing referenced files
- Corrupted file digests (hash mismatches)
- Missing detached signature files
- Tampered signature payloads (bit-flips)
- Tampered target files with original signatures
- Malformed manifest lines (syntax errors)
- Non-existent manifest or key paths
- Invalid public key encodings
- Incorrect passphrases for encrypted private keys
- CLI argument boundary validations
"""

import os
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519

from tests.e2e.helpers import (
    compute_sha256,
    export_keypair,
    make_test_workspace,
    run_cli,
)


class TestTier2Boundaries(unittest.TestCase):
    """Tier 2 Boundary and Corner Case Test Suite."""

    def test_boundary_empty_manifest_file(self):
        """2.1 Check on an empty manifest (0 bytes) exits 0 and warns."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            m = base / "EMPTY_MANIFEST.txt"
            m.write_text("", encoding="utf-8")

            res = run_cli(["check", str(m)], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertIn("Warning", res.stderr)

    def test_boundary_missing_file_in_manifest(self):
        """2.2 Check reports [MISSING] and exits with code 1 when referenced file does not exist."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            m = base / "MANIFEST.txt"
            fake_hash = "a" * 64
            m.write_text(f"{fake_hash}  non_existent_file.txt\n", encoding="utf-8")

            res = run_cli(["check", str(m)], cwd=base)
            self.assertEqual(res.returncode, 1)
            self.assertIn("[MISSING]", res.stdout)
            self.assertIn("non_existent_file.txt", res.stdout)

    def test_boundary_corrupted_file_hash(self):
        """2.3 Check reports [FAILED] and exits with code 1 when file hash differs from manifest."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            f = base / "tampered.txt"
            f.write_text("actual content\n", encoding="utf-8")
            m = base / "MANIFEST.txt"
            wrong_hash = "0" * 64
            m.write_text(f"{wrong_hash}  tampered.txt\n", encoding="utf-8")

            res = run_cli(["check", str(m)], cwd=base)
            self.assertEqual(res.returncode, 1)
            self.assertIn("[FAILED]", res.stdout)
            self.assertIn("tampered.txt", res.stdout)

    def test_boundary_missing_signature_file(self):
        """2.4 Verify exits with code 1 when the detached signature file (.sig) is absent."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "unsigned_manifest.txt"
            target.write_text("content\n", encoding="utf-8")

            res = run_cli(["verify", str(target), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res.returncode, 1)
            self.assertIn("Signature file not found", res.stderr)

    def test_boundary_tampered_signature_bits(self):
        """2.5 Verify exits with code 2 (InvalidSignature) when signature bytes are corrupted."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "payload.txt"
            target.write_text("critical firmware binary\n", encoding="utf-8")

            # Sign cleanly
            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)
            sig_file = base / "payload.txt.sig"
            self.assertTrue(sig_file.exists())

            # Corrupt signature by flipping first character
            sig_content = sig_file.read_text(encoding="utf-8").strip()
            corrupted_char = "B" if sig_content[0] != "B" else "C"
            tampered_sig = corrupted_char + sig_content[1:]
            sig_file.write_text(tampered_sig, encoding="utf-8")

            # Verify must fail closed with exit code 2
            res = run_cli(["verify", str(target), "-k", keys["pub_pem_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 2, f"Expected exit code 2 on tampered sig, got {res.returncode}")
            self.assertIn("Invalid cryptographic signature", res.stderr)

    def test_boundary_tampered_target_file_with_valid_sig(self):
        """2.6 Verify exits with code 2 when target payload is altered after signing."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "config.env"
            target.write_text("MODE=PRODUCTION\n", encoding="utf-8")

            # Sign original
            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)

            # Maliciously tamper target content
            target.write_text("MODE=DEBUG_INSECURE\n", encoding="utf-8")

            # Verify must reject altered file with exit code 2
            res = run_cli(["verify", str(target), "-k", keys["pub_pem_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 2, f"Expected 2 on tampered target, got {res.returncode}")
            self.assertIn("Invalid cryptographic signature", res.stderr)

    def test_boundary_malformed_manifest_lines_skipped(self):
        """2.7 Check warns on malformed lines and continues validating valid entries."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            valid_file = base / "valid.txt"
            valid_file.write_text("hello valid\n", encoding="utf-8")
            valid_hash = compute_sha256(valid_file)

            m = base / "MALFORMED_MANIFEST.txt"
            m.write_text(
                "# Header comment\n"
                "malformed_single_token_line\n"
                "\n"  # Empty line
                f"{valid_hash}  valid.txt\n",
                encoding="utf-8",
            )

            res = run_cli(["check", str(m)], cwd=base)
            self.assertEqual(res.returncode, 0, f"Expected 0, got {res.returncode}. Stderr: {res.stderr}")
            self.assertIn("Skipping malformed manifest line", res.stderr)
            self.assertIn("[OK]      valid.txt", res.stdout)

    def test_boundary_nonexistent_manifest_path(self):
        """2.8 Check exits non-zero with error when manifest path does not exist."""
        nonexistent = "/path/to/definitely_nonexistent_manifest.txt"
        res = run_cli(["check", nonexistent])
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("not found", res.stderr.lower())

    def test_boundary_nonexistent_key_path(self):
        """2.9 Sign exits non-zero with error when private key path does not exist."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            target = base / "target.txt"
            target.write_text("content\n", encoding="utf-8")
            nonexistent_key = base / "missing_key"

            res = run_cli(["sign", str(target), "-k", str(nonexistent_key)], cwd=base)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("not found", res.stderr.lower())

    def test_boundary_invalid_public_key_format(self):
        """2.10 Verify exits non-zero with error when public key file contains garbage."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            target = base / "data.txt"
            target.write_text("content\n", encoding="utf-8")
            bad_key = base / "bad_key.pub"
            bad_key.write_text("THIS IS NOT A VALID ED25519 PUBLIC KEY\n", encoding="utf-8")

            res = run_cli(["verify", str(target), "-k", str(bad_key), "--skip-files"], cwd=base)
            self.assertNotEqual(res.returncode, 0)
            self.assertTrue("error" in res.stderr.lower() or "error" in res.stdout.lower())

    def test_boundary_encrypted_private_key_wrong_passphrase(self):
        """2.11 Sign exits with code 1 and error message on incorrect passphrase."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base, passphrase="CorrectPassphrase123!")
            target = base / "payload.txt"
            target.write_text("data\n", encoding="utf-8")

            res = run_cli(
                ["sign", str(target), "-k", keys["priv_file"], "-p", "WrongPassword!"],
                cwd=base,
            )
            self.assertEqual(res.returncode, 1)
            self.assertIn("Incorrect passphrase", res.stderr)

    def test_boundary_invalid_subcommand(self):
        """2.12 CLI exits with code 2 when invoked with unrecognized subcommand."""
        res = run_cli(["invalid-subcommand-xyz"])
        self.assertEqual(res.returncode, 2)
        self.assertIn("invalid choice", res.stderr)

    def test_boundary_create_nonexistent_directory(self):
        """2.13 Create exits non-zero when target base directory does not exist."""
        res = run_cli(["create", "-d", "/nonexistent/path/xyz123"])
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("does not exist", res.stderr)

    def test_boundary_pq_verify_rejects_tampered_target(self):
        """2.14 pq-verify exits with code 2 when signed target bytes are tampered."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            key_dir = base / "keys"
            target = base / "artifact.txt"
            target.write_text("authentic-pqc-content\n", encoding="utf-8")

            kres = run_cli(["pq-keygen", "-d", str(key_dir), "--schemes", "Ed25519", "ML-DSA-65"], cwd=base)
            self.assertEqual(kres.returncode, 0, kres.stderr)
            sres = run_cli(["pq-sign", str(target), "--key-dir", str(key_dir)], cwd=base)
            self.assertEqual(sres.returncode, 0, sres.stderr)

            target.write_text("tampered-pqc-content\n", encoding="utf-8")
            vres = run_cli(["pq-verify", str(target), "--pubkey-dir", str(key_dir), "--skip-files"], cwd=base)
            self.assertEqual(vres.returncode, 2)
            self.assertIn("FAILED", vres.stderr)

    def test_boundary_pq_sign_rejects_classical_only(self):
        """2.15 pq-sign fails closed when only Ed25519 key is supplied without PQC key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            key_dir = base / "keys"
            target = base / "artifact.txt"
            target.write_text("content\n", encoding="utf-8")

            kres = run_cli(["pq-keygen", "-d", str(key_dir), "--schemes", "Ed25519"], cwd=base)
            self.assertEqual(kres.returncode, 0, kres.stderr)
            sres = run_cli(["pq-sign", str(target), "-k", str(key_dir / "SKOTT34-Ed25519.key.pem")], cwd=base)
            self.assertNotEqual(sres.returncode, 0)
            self.assertIn("requires BOTH an Ed25519 key AND at least one", sres.stderr)


if __name__ == "__main__":
    unittest.main()
