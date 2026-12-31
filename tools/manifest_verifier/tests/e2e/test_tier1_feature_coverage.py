"""Tier 1: Feature Coverage (Opaque-Box E2E Tests).

Tests isolated happy-path functionality across 8 primary features:
1. `check`
2. `create`
3. `sign`
4. `verify`
5. `test` (Cryptographic Self-Tests)
6. Dedicated Runtime Enforcement
7. Public Key Multi-Format Parsing
8. Workspace Anchoring & Zero-Scratch Invariant
"""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519

from tests.e2e.helpers import (
    DEDICATED_PYTHON,
    RC27_CHECKSUMS,
    WORKSPACE_ROOT,
    compute_sha256,
    export_keypair,
    make_test_workspace,
    run_cli,
)


class TestTier1CheckFeature(unittest.TestCase):
    """Feature 1: `verify_manifest check` happy-paths."""

    def test_check_standard_manifest_success(self):
        """1.1 Verify standard manifest check exits 0 when all file hashes match."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            f1 = base / "file1.txt"
            f1.write_text("content-one\n", encoding="utf-8")
            f2 = base / "file2.txt"
            f2.write_text("content-two\n", encoding="utf-8")

            manifest = base / "MANIFEST.txt"
            manifest.write_text(
                f"{compute_sha256(f1)}  file1.txt\n{compute_sha256(f2)}  file2.txt\n",
                encoding="utf-8",
            )

            res = run_cli(["check", str(manifest)], cwd=base)
            self.assertEqual(res.returncode, 0, f"Expected 0, got {res.returncode}. Stderr: {res.stderr}")
            self.assertIn("All 2 file checksums verified successfully", res.stdout)

    def test_check_explicit_base_dir(self):
        """1.2 Verify check with -d / --base-dir pointing to files in a separate directory."""
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            data_dir = Path(d1)
            manifest_dir = Path(d2)

            f1 = data_dir / "asset.bin"
            f1.write_bytes(b"\x00\x01\x02\x03\x04")

            manifest = manifest_dir / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(f1)}  asset.bin\n", encoding="utf-8")

            res = run_cli(["check", str(manifest), "-d", str(data_dir)])
            self.assertEqual(res.returncode, 0)
            self.assertIn("[OK]      asset.bin", res.stdout)

    def test_check_quiet_flag(self):
        """1.3 Verify -q / --quiet suppresses [OK] output lines."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            f = base / "sample.txt"
            f.write_text("quiet test\n", encoding="utf-8")
            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(f)}  sample.txt\n", encoding="utf-8")

            res = run_cli(["check", str(manifest), "-q"], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertNotIn("[OK]", res.stdout)
            self.assertIn("All 1 file checksums verified successfully", res.stdout)

    def test_check_json_manifest_format(self):
        """1.4 Verify check auto-detects structured JSON manifest format."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            f = base / "doc.txt"
            f.write_text("json doc\n", encoding="utf-8")
            digest = compute_sha256(f)

            json_data = {
                "version": "1.0",
                "hash_algorithm": "sha256",
                "files": [{"path": "doc.txt", "sha256": digest, "size": 9}],
            }
            manifest = base / "MANIFEST.json"
            manifest.write_text(json.dumps(json_data), encoding="utf-8")

            res = run_cli(["check", str(manifest)], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertIn("Manifest format: json", res.stdout)
            self.assertIn("[OK]      doc.txt", res.stdout)

    def test_check_binary_mode_asterisk(self):
        """1.5 Verify check parses sha256sum binary marker (<hash> *<file>)."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            f = base / "binary.dat"
            f.write_bytes(b"\xde\xad\xbe\xef")
            digest = compute_sha256(f)

            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{digest} *binary.dat\n", encoding="utf-8")

            res = run_cli(["check", str(manifest)], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertIn("[OK]      binary.dat", res.stdout)


class TestTier1CreateFeature(unittest.TestCase):
    """Feature 2: `verify_manifest create` happy-paths."""

    def test_create_standard_manifest(self):
        """2.1 Verify create generates standard sha256sum lines."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            make_test_workspace(base, {"a.txt": "alpha\n", "b.txt": "beta\n"})
            out_manifest = base / "MANIFEST.txt"

            res = run_cli(["create", "-d", str(base), "-o", str(out_manifest)])
            self.assertEqual(res.returncode, 0)
            content = out_manifest.read_text(encoding="utf-8")
            self.assertIn("a.txt", content)
            self.assertIn("b.txt", content)
            self.assertIn(compute_sha256(base / "a.txt"), content)

    def test_create_json_format(self):
        """2.2 Verify create with --format json outputs structured JSON."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            make_test_workspace(base, {"item.json": '{"k":"v"}\n'})
            out_manifest = base / "manifest.json"

            res = run_cli(["create", "-d", str(base), "-o", str(out_manifest), "--format", "json"])
            self.assertEqual(res.returncode, 0)
            data = json.loads(out_manifest.read_text(encoding="utf-8"))
            self.assertEqual(data.get("hash_algorithm"), "sha256")
            self.assertEqual(data.get("file_count"), 1)
            self.assertEqual(data["files"][0]["path"], "item.json")

    def test_create_explicit_file_list(self):
        """2.3 Verify create only includes explicitly passed files when provided."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            make_test_workspace(base, {"include.txt": "yes\n", "exclude.txt": "no\n"})
            out_manifest = base / "MANIFEST.txt"

            res = run_cli(["create", "-d", str(base), "-o", str(out_manifest), "include.txt"])
            self.assertEqual(res.returncode, 0)
            content = out_manifest.read_text(encoding="utf-8")
            self.assertIn("include.txt", content)
            self.assertNotIn("exclude.txt", content)

    def test_create_auto_excludes_output_file(self):
        """2.4 Verify create automatically excludes output manifest from its own checksums."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            make_test_workspace(base, {"file.txt": "content\n"})
            out_manifest = base / "MANIFEST.txt"

            res = run_cli(["create", "-d", str(base), "-o", str(out_manifest)])
            self.assertEqual(res.returncode, 0)
            content = out_manifest.read_text(encoding="utf-8")
            self.assertIn("file.txt", content)
            self.assertNotIn("MANIFEST.txt", content)

    def test_create_skips_hidden_dot_files(self):
        """2.5 Verify create skips hidden files/directories starting with '.'."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            make_test_workspace(
                base,
                {
                    "visible.txt": "visible\n",
                    ".hidden": "hidden\n",
                    ".secret_dir/data.txt": "secret\n",
                },
            )
            out_manifest = base / "MANIFEST.txt"

            res = run_cli(["create", "-d", str(base), "-o", str(out_manifest)])
            self.assertEqual(res.returncode, 0)
            content = out_manifest.read_text(encoding="utf-8")
            self.assertIn("visible.txt", content)
            self.assertNotIn(".hidden", content)
            self.assertNotIn(".secret_dir", content)


class TestTier1SignFeature(unittest.TestCase):
    """Feature 3: `verify_manifest sign` happy-paths."""

    def test_sign_default_detached_base64(self):
        """3.1 Verify sign creates <target>.sig with base64 signature by default."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "data.txt"
            target.write_text("payload to sign\n", encoding="utf-8")

            res = run_cli(["sign", str(target), "-k", keys["priv_file"]])
            self.assertEqual(res.returncode, 0)
            sig_file = base / "data.txt.sig"
            self.assertTrue(sig_file.exists())
            sig_content = sig_file.read_text(encoding="utf-8").strip()
            # 64 bytes in base64 is 88 chars (with padding ==) or 86 chars
            self.assertIn(len(sig_content), (86, 88))

    def test_sign_explicit_output_path(self):
        """3.2 Verify sign writes signature to path specified via -o / --output."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "data.txt"
            target.write_text("payload\n", encoding="utf-8")
            custom_sig = base / "custom.signature"

            res = run_cli(["sign", str(target), "-k", keys["priv_file"], "-o", str(custom_sig)])
            self.assertEqual(res.returncode, 0)
            self.assertTrue(custom_sig.exists())

    def test_sign_hex_format(self):
        """3.3 Verify sign with --format hex outputs 128 hex digits."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "data.txt"
            target.write_text("hex payload\n", encoding="utf-8")
            sig_file = base / "data.hex.sig"

            res = run_cli(
                ["sign", str(target), "-k", keys["priv_file"], "-o", str(sig_file), "--format", "hex"]
            )
            self.assertEqual(res.returncode, 0)
            sig_content = sig_file.read_text(encoding="utf-8").strip()
            self.assertEqual(len(sig_content), 128)
            int(sig_content, 16)  # Verify valid hex

    def test_sign_raw_format(self):
        """3.4 Verify sign with --format raw outputs exactly 64 raw binary bytes."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "data.txt"
            target.write_text("raw payload\n", encoding="utf-8")
            sig_file = base / "data.raw.sig"

            res = run_cli(
                ["sign", str(target), "-k", keys["priv_file"], "-o", str(sig_file), "--format", "raw"]
            )
            self.assertEqual(res.returncode, 0)
            sig_bytes = sig_file.read_bytes()
            self.assertEqual(len(sig_bytes), 64)

    def test_sign_encrypted_key_with_passphrase(self):
        """3.5 Verify sign with passphrase-encrypted private key using -p."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base, passphrase="SuperSecretPassword42!")
            target = base / "data.txt"
            target.write_text("secure data\n", encoding="utf-8")

            res = run_cli(["sign", str(target), "-k", keys["priv_file"], "-p", "SuperSecretPassword42!"])
            self.assertEqual(res.returncode, 0)
            sig_file = base / "data.txt.sig"
            self.assertTrue(sig_file.exists())


class TestTier1VerifyFeature(unittest.TestCase):
    """Feature 4: `verify_manifest verify` happy-paths."""

    def test_verify_with_pem_public_key(self):
        """4.1 Verify detached signature + file checksums using PEM public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            f = base / "file.txt"
            f.write_text("hello verify\n", encoding="utf-8")
            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(f)}  file.txt\n", encoding="utf-8")

            # Sign
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            # Verify
            res = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res.returncode, 0, f"Stderr: {res.stderr}")
            self.assertIn("Ed25519 digital signature verified", res.stdout)
            self.assertIn("All manifest file checksums match", res.stdout)

    def test_verify_with_der_public_key(self):
        """4.2 Verify detached signature + file checksums using binary DER public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            f = base / "file.txt"
            f.write_text("der verify\n", encoding="utf-8")
            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(f)}  file.txt\n", encoding="utf-8")

            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["pub_der_file"]], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_verify_with_openssh_public_key(self):
        """4.3 Verify detached signature using OpenSSH format public key."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            f = base / "file.txt"
            f.write_text("ssh verify\n", encoding="utf-8")
            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(f)}  file.txt\n", encoding="utf-8")

            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(manifest), "-k", keys["pub_ssh_file"]], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_verify_explicit_signature_path(self):
        """4.4 Verify signature located at custom path specified by -s / --signature."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            f = base / "data.txt"
            f.write_text("explicit sig\n", encoding="utf-8")
            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(f)}  data.txt\n", encoding="utf-8")
            custom_sig = base / "detached.sig"

            run_cli(["sign", str(manifest), "-k", keys["priv_file"], "-o", str(custom_sig)])
            res = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"], "-s", str(custom_sig)], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_verify_skip_files_flag(self):
        """4.5 Verify --skip-files validates signature only without checking file hashes."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            # Standalone file (not a manifest with hashes)
            blob = base / "firmware.bin"
            blob.write_bytes(b"\x12\x34\x56\x78")

            run_cli(["sign", str(blob), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(blob), "-k", keys["pub_pem_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 0)
            self.assertIn("Ed25519 digital signature verified", res.stdout)
            self.assertNotIn("Verifying checksums", res.stdout)


class TestTier1CryptographicSelfTestFeature(unittest.TestCase):
    """Feature 5: `verify_manifest test` happy-paths."""

    def test_crypto_self_test_exit_code_zero(self):
        """5.1 Verify self-test subcommand completes with exit code 0."""
        res = run_cli(["test"])
        self.assertEqual(res.returncode, 0, f"test failed: {res.stderr}")

    def test_crypto_self_test_keypair_stage(self):
        """5.2 Verify stage 1 generates ephemeral Ed25519 keypair."""
        res = run_cli(["test"])
        self.assertIn("[1/5] Generated ephemeral Ed25519 keypair: PASSED", res.stdout)

    def test_crypto_self_test_signature_stage(self):
        """5.3 Verify stage 2 verifies Ed25519 digital signature."""
        res = run_cli(["test"])
        self.assertIn("[2/5] Ed25519 digital signature & verification: PASSED", res.stdout)

    def test_crypto_self_test_tamper_rejection_stage(self):
        """5.4 Verify stage 3 passes tamper rejection test."""
        res = run_cli(["test"])
        self.assertIn("[3/5] Tamper rejection check: PASSED", res.stdout)

    def test_crypto_self_test_aead_roundtrip_stage(self):
        """5.5 Verify stage 4 and 5 pass curve translation and AEAD roundtrip."""
        res = run_cli(["test"])
        self.assertIn("[4/5] Edwards25519 to Montgomery X25519 Curve Translation: PASSED", res.stdout)
        self.assertIn("[5/5] E2EE AEAD (X25519 + ChaCha20-Poly1305) Roundtrip: PASSED", res.stdout)
        self.assertIn("ALL 5 CRYPTOGRAPHIC & E2EE CHECKS PASSED", res.stdout)


class TestTier1DedicatedRuntimeFeature(unittest.TestCase):
    """Feature 6: Dedicated runtime enforcement happy-paths."""

    def test_dedicated_runtime_python_version(self):
        """6.1 Verify dedicated runtime executes Python 3.14.x."""
        res = subprocess.run([str(DEDICATED_PYTHON), "-V"], capture_output=True, text=True, check=True)
        self.assertIn("Python 3.14", res.stdout)

    def test_dedicated_runtime_cryptography_version(self):
        """6.2 Verify dedicated runtime contains cryptography >= 50.0.0."""
        res = subprocess.run(
            [str(DEDICATED_PYTHON), "-c", "import cryptography; print(cryptography.__version__)"],
            capture_output=True,
            text=True,
            check=True,
        )
        version_str = res.stdout.strip()
        major_version = int(version_str.split(".")[0])
        self.assertGreaterEqual(major_version, 50)

    def test_dedicated_runtime_cli_help_banner(self):
        """6.3 Verify CLI execution presents expected help banner and subcommands."""
        res = run_cli(["--help"])
        self.assertEqual(res.returncode, 0)
        self.assertIn("Verify and sign cryptographic manifests", res.stdout)
        for subcmd in ["verify", "sign", "create", "check", "encrypt", "decrypt", "test"]:
            self.assertIn(subcmd, res.stdout)

    def test_dedicated_runtime_reexec_behavior(self):
        """6.4 Verify virtenv re-exec logic does not crash under direct invocation."""
        env = os.environ.copy()
        env.pop("PYTHONPATH", None)
        res = run_cli(["check", "--help"], env=env)
        self.assertEqual(res.returncode, 0)

    def test_dedicated_runtime_binary_exists(self):
        """6.5 Verify expected dedicated python binary path exists and is executable."""
        expected_path = Path(os.path.expanduser("~/.config/gcloud/virtenv/bin/python3.14"))
        self.assertTrue(expected_path.exists())
        self.assertTrue(os.access(expected_path, os.X_OK))


class TestTier1PublicKeyMultiFormatFeature(unittest.TestCase):
    """Feature 7: Public key multi-format parsing happy-paths."""

    def test_parse_pem_public_key(self):
        """7.1 Verify parsing of PKCS#8 PEM public key file."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "doc.txt"
            target.write_text("test pem\n", encoding="utf-8")

            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(target), "-k", keys["pub_pem_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_parse_der_public_key(self):
        """7.2 Verify parsing of SubjectPublicKeyInfo binary DER key file."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "doc.txt"
            target.write_text("test der\n", encoding="utf-8")

            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(target), "-k", keys["pub_der_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_parse_openssh_public_key(self):
        """7.3 Verify parsing of OpenSSH public key file."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "doc.txt"
            target.write_text("test ssh\n", encoding="utf-8")

            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(target), "-k", keys["pub_ssh_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_parse_raw_hex_file(self):
        """7.4 Verify parsing of raw 64-character hex public key from file."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "doc.txt"
            target.write_text("test hex file\n", encoding="utf-8")

            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(target), "-k", keys["pub_hex_file"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 0)

    def test_parse_raw_hex_direct_arg(self):
        """7.5 Verify parsing of raw 64-character hex public key passed directly as string."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)
            target = base / "doc.txt"
            target.write_text("test hex direct\n", encoding="utf-8")

            run_cli(["sign", str(target), "-k", keys["priv_file"]], cwd=base)
            res = run_cli(["verify", str(target), "-k", keys["raw_hex"], "--skip-files"], cwd=base)
            self.assertEqual(res.returncode, 0)


class TestTier1WorkspaceAnchoringFeature(unittest.TestCase):
    """Feature 8: Workspace anchoring & Zero-scratch invariant happy-paths."""

    def test_authoritative_anchor_core_files_exist(self):
        """8.1 Verify all 6 core RC27 files exist in authoritative directory."""
        for filename in RC27_CHECKSUMS.keys():
            target_path = WORKSPACE_ROOT / filename
            self.assertTrue(target_path.exists(), f"Missing core file: {target_path}")

    def test_authoritative_anchor_rc27_checksums_match(self):
        """8.2 Verify SHA-256 of all 6 core files match RC27 authoritative baseline."""
        for filename, expected_hash in RC27_CHECKSUMS.items():
            target_path = WORKSPACE_ROOT / filename
            actual_hash = compute_sha256(target_path)
            self.assertEqual(actual_hash, expected_hash, f"Hash mismatch for {filename}")

    def test_zero_scratch_invariant(self):
        """8.3 Verify no authoritative files or manifests are created in scratch dir."""
        scratch_dir = Path(os.path.expanduser("~/.gemini/antigravity/scratch"))
        if scratch_dir.exists():
            # Ensure no stray verify_manifest.py or MANIFEST.txt in scratch root
            stray_script = scratch_dir / "verify_manifest.py"
            stray_manifest = scratch_dir / "MANIFEST.txt"
            self.assertFalse(stray_script.exists(), "Stray verify_manifest.py found in scratch directory")
            self.assertFalse(stray_manifest.exists(), "Stray MANIFEST.txt found in scratch directory")

    def test_authoritative_check_command_passes(self):
        """8.4 Verify running check MANIFEST.txt in authoritative directory passes."""
        res = run_cli(["check", "MANIFEST.txt"], cwd=WORKSPACE_ROOT)
        self.assertEqual(res.returncode, 0, f"check failed: {res.stderr}")
        self.assertIn("All 6 file checksums verified successfully", res.stdout)

    def test_authoritative_pem_der_keys_match(self):
        """8.5 Verify authoritative ed25519_pubkey.pem and ed25519_pubkey.der match."""
        pem_path = WORKSPACE_ROOT / "ed25519_pubkey.pem"
        der_path = WORKSPACE_ROOT / "ed25519_pubkey.der"

        pub_from_pem = serialization.load_pem_public_key(pem_path.read_bytes())
        pub_from_der = serialization.load_der_public_key(der_path.read_bytes())

        self.assertIsInstance(pub_from_pem, ed25519.Ed25519PublicKey)
        self.assertIsInstance(pub_from_der, ed25519.Ed25519PublicKey)
        self.assertEqual(
            pub_from_pem.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw),
            pub_from_der.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw),
        )


class TestTier1HybridPqcFeature(unittest.TestCase):
    """Feature 9: Hybrid Post-Quantum signing & verification (Ed25519 + ML-DSA-65 + SLH-DSA)."""

    def test_pq_probe_supported(self):
        """9.1 Verify pq-probe reports Ed25519, ML-DSA-65, and SLH-DSA-SHA2-128s supported."""
        res = run_cli(["pq-probe", "Ed25519", "ML-DSA-65", "SLH-DSA-SHA2-128s"])
        self.assertEqual(res.returncode, 0, f"pq-probe failed: {res.stderr}")
        self.assertIn("[SUPPORTED] Ed25519", res.stdout)
        self.assertIn("[SUPPORTED] ML-DSA-65", res.stdout)
        self.assertIn("[SUPPORTED] SLH-DSA-SHA2-128s", res.stdout)

    def test_pq_test_seven_stages_pass(self):
        """9.2 Verify pq-test runs all 7 classical + post-quantum checks."""
        res = run_cli(["pq-test"])
        self.assertEqual(res.returncode, 0, f"pq-test failed: {res.stderr}")
        self.assertIn("[6/7] ML-DSA-65 (FIPS 204)", res.stdout)
        self.assertIn("[7/7] SLH-DSA-SHA2-128s (FIPS 205)", res.stdout)
        self.assertIn("ALL 7 CLASSICAL + POST-QUANTUM CHECKS PASSED.", res.stdout)

    def test_pq_keygen_sign_verify_roundtrip(self):
        """9.3 Verify pq-keygen -> create -> pq-sign -> pq-verify end-to-end."""
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            key_dir = base / "keys"
            pkg_dir = base / "pkg"
            pkg_dir.mkdir()
            (pkg_dir / "payload.bin").write_bytes(b"Numina PQC release payload\n")

            kres = run_cli(["pq-keygen", "-d", str(key_dir), "--prefix", "TESTPQ"], cwd=base)
            self.assertEqual(kres.returncode, 0, f"pq-keygen failed: {kres.stderr}")

            manifest = pkg_dir / "MANIFEST.txt"
            run_cli(["create", "-d", str(pkg_dir), "-o", str(manifest)], cwd=pkg_dir)

            sres = run_cli(["pq-sign", str(manifest), "--key-dir", str(key_dir), "--key-owner", "TESTPQ"], cwd=pkg_dir)
            self.assertEqual(sres.returncode, 0, f"pq-sign failed: {sres.stderr}")
            self.assertTrue((pkg_dir / "MANIFEST.txt.pqsig.json").exists())

            vres = run_cli(["pq-verify", str(manifest), "--pubkey-dir", str(key_dir)], cwd=pkg_dir)
            self.assertEqual(vres.returncode, 0, f"pq-verify failed: {vres.stderr}")
            self.assertIn("Hybrid PQC signature verified", vres.stdout)


if __name__ == "__main__":
    unittest.main()
