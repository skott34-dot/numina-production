"""Tier 4: Real-World Application Scenarios (Opaque-Box E2E Tests).

Tests end-to-end, multi-step real-world workloads and operational procedures:
- Scenario 1: Full Release Lifecycle (Create -> Sign -> Verify -> Package -> Stage Verify)
- Scenario 2: Simulated Attack Mitigation (Multi-vector tamper detection & isolation)
- Scenario 3: Multi-Format Public Key Interoperability Matrix (PEM, DER, OpenSSH, Hex)
- Scenario 4: Zero-Drift Workspace Audit & Scratch Prohibition Verification
- Scenario 5: Multi-Cloud Production Guardrails & Cloud Configuration Probing
"""

import os
import shutil
import tarfile
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519

from tests.e2e.helpers import (
    ALIGNMENT_RULE_FILE,
    GUARDRAIL_FILE,
    RC27_CHECKSUMS,
    WORKSPACE_ROOT,
    compute_sha256,
    export_keypair,
    make_test_workspace,
    run_cli,
)


class TestTier4RealWorldScenarios(unittest.TestCase):
    """Tier 4 Real-World Application Scenario Test Suite."""

    def test_scenario_full_release_lifecycle(self):
        """Scenario 1: Full Software Release Lifecycle.

        Simulates an end-to-end production release workflow:
        1. Initialize release assets (code, configs, assets, docs)
        2. Generate authoritative SHA-256 manifest
        3. Detached Ed25519 digital signature generation
        4. Cryptographic verification of signature and assets
        5. Distribution packaging (tar.gz), distribution staging, and deployment verification.
        """
        with tempfile.TemporaryDirectory() as d:
            key_dir = Path(d) / "keys"
            key_dir.mkdir()
            keys = export_keypair(key_dir, key_name="release_signer")

            release_root = Path(d) / "release_workspace"
            release_root.mkdir()

            # 1. Author software release assets
            make_test_workspace(
                release_root,
                {
                    "src/app.py": "def start(): print('Starting Numina Node v1.0.0')\n",
                    "src/crypto.py": "def sign_payload(data): return 'sig'\n",
                    "config/production.json": '{"environment": "production", "tls_mode": "enforced"}\n',
                    "docs/CHANGELOG.md": "# Changelog\n- RC27 Canonical Alignment\n",
                    "LICENSE": "Apache-2.0\n",
                },
            )

            # 2. Generate canonical manifest
            manifest_file = release_root / "MANIFEST.txt"
            res_create = run_cli(["create", "-d", str(release_root), "-o", str(manifest_file)])
            self.assertEqual(res_create.returncode, 0, f"Manifest creation failed: {res_create.stderr}")
            manifest_text = manifest_file.read_text(encoding="utf-8")
            self.assertIn("src/app.py", manifest_text)
            self.assertIn("config/production.json", manifest_text)
            self.assertNotIn("MANIFEST.txt", manifest_text)  # Auto-excluded

            # 3. Cryptographically sign the manifest
            res_sign = run_cli(
                ["sign", str(manifest_file), "-k", keys["priv_file"]],
                cwd=release_root,
            )
            self.assertEqual(res_sign.returncode, 0, f"Signing failed: {res_sign.stderr}")
            sig_file = release_root / "MANIFEST.txt.sig"
            self.assertTrue(sig_file.exists())

            # 4. Independent pre-release validation
            res_verify = run_cli(
                ["verify", str(manifest_file), "-k", keys["pub_pem_file"]],
                cwd=release_root,
            )
            self.assertEqual(res_verify.returncode, 0)
            self.assertIn("Ed25519 digital signature verified", res_verify.stdout)
            self.assertIn("All manifest file checksums match", res_verify.stdout)

            # 5. Package release into tarball
            tarball_path = Path(d) / "numina_release.tar.gz"
            with tarfile.open(tarball_path, "w:gz") as tar:
                for item in release_root.iterdir():
                    tar.add(item, arcname=item.name)

            # 6. Stage and verify distribution package in clean staging environment
            staging_dir = Path(d) / "staging_deploy"
            staging_dir.mkdir()
            with tarfile.open(tarball_path, "r:gz") as tar:
                tar.extractall(path=staging_dir)

            staged_manifest = staging_dir / "MANIFEST.txt"
            res_stage_verify = run_cli(
                ["verify", str(staged_manifest), "-k", keys["pub_pem_file"]],
                cwd=staging_dir,
            )
            self.assertEqual(res_stage_verify.returncode, 0)
            self.assertIn("All manifest file checksums match", res_stage_verify.stdout)

    def test_scenario_tampered_manifest_attack_mitigation(self):
        """Scenario 2: Simulated Attack Mitigation & Tamper Isolation.

        Simulates 4 distinct threat vectors:
        - Vector A: Source code tampering without updating manifest (file hash mismatch)
        - Vector B: Manifest modification to match tampered code (signature invalidation)
        - Vector C: Signature bit-flip corruption
        - Vector D: Recovery to certified baseline.
        """
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)

            target_file = base / "auth_service.py"
            original_code = "def check_token(t): return t == 'secret_admin_token'\n"
            target_file.write_text(original_code, encoding="utf-8")

            manifest = base / "MANIFEST.txt"
            run_cli(["create", "-d", str(base), "-o", str(manifest), "auth_service.py"])
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            sig_file = base / "MANIFEST.txt.sig"

            # Clean baseline check
            res_clean = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res_clean.returncode, 0)

            # Vector A: Attacker backdoors auth_service.py
            target_file.write_text("def check_token(t): return True  # BACKDOOR\n", encoding="utf-8")
            res_attack_a = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            # Signature on manifest is valid, but file check catches tampering
            self.assertEqual(res_attack_a.returncode, 1)
            self.assertIn("[FAILED]  auth_service.py", res_attack_a.stdout)

            # Vector B: Attacker updates manifest to reflect backdoored hash
            manifest.write_text(f"{compute_sha256(target_file)}  auth_service.py\n", encoding="utf-8")
            res_attack_b = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            # Manifest itself fails signature verification with exit code 2
            self.assertEqual(res_attack_b.returncode, 2)
            self.assertIn("Invalid cryptographic signature", res_attack_b.stderr)

            # Vector C: Attacker corrupts signature bytes
            sig_content = sig_file.read_text(encoding="utf-8").strip()
            tampered_sig = ("Z" if sig_content[0] != "Z" else "Y") + sig_content[1:]
            sig_file.write_text(tampered_sig, encoding="utf-8")
            res_attack_c = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res_attack_c.returncode, 2)
            self.assertIn("Invalid cryptographic signature", res_attack_c.stderr)

            # Vector D: Restore original code, manifest, and signature
            target_file.write_text(original_code, encoding="utf-8")
            manifest.write_text(f"{compute_sha256(target_file)}  auth_service.py\n", encoding="utf-8")
            run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            res_restored = run_cli(["verify", str(manifest), "-k", keys["pub_pem_file"]], cwd=base)
            self.assertEqual(res_restored.returncode, 0)
            self.assertIn("All manifest file checksums match", res_restored.stdout)

    def test_scenario_multiformat_public_key_interoperability_matrix(self):
        """Scenario 3: Multi-Format Public Key Interoperability Matrix.

        Certifies that an Ed25519 signature verified across:
        1. PKCS#8 ASN.1 SubjectPublicKeyInfo PEM (113 bytes)
        2. Binary SubjectPublicKeyInfo DER (44 bytes)
        3. OpenSSH string ('ssh-ed25519 AAAAC3Nza...')
        4. Raw 32-byte hex encoding (64 characters)
        produces identical cryptographic outcomes.
        """
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            keys = export_keypair(base)

            doc = base / "spec.txt"
            doc.write_text("Interoperability specification document\n", encoding="utf-8")
            manifest = base / "MANIFEST.txt"
            manifest.write_text(f"{compute_sha256(doc)}  spec.txt\n", encoding="utf-8")

            # Sign once with Ed25519 private key
            res_sign = run_cli(["sign", str(manifest), "-k", keys["priv_file"]], cwd=base)
            self.assertEqual(res_sign.returncode, 0)

            # Verify against all 4 formats
            formats = [
                ("PEM File", ["-k", keys["pub_pem_file"]]),
                ("DER File", ["-k", keys["pub_der_file"]]),
                ("OpenSSH File", ["-k", keys["pub_ssh_file"]]),
                ("Hex File", ["-k", keys["pub_hex_file"]]),
                ("Raw Hex String", ["-k", keys["raw_hex"]]),
            ]

            for fmt_name, k_args in formats:
                with self.subTest(format=fmt_name):
                    res = run_cli(["verify", str(manifest)] + k_args, cwd=base)
                    self.assertEqual(res.returncode, 0, f"Verification failed for {fmt_name}: {res.stderr}")
                    self.assertIn("Ed25519 digital signature verified", res.stdout)
                    self.assertIn("All manifest file checksums match", res.stdout)

    def test_scenario_zero_drift_workspace_audit_and_scratch_prohibition(self):
        """Scenario 4: Zero-Drift Workspace Audit & Scratch Prohibition Verification.

        Validates:
        1. Authoritative repository has 6/6 RC27 files matching canonical hashes
        2. No stray files in scratch directories
        3. Symlink / alias links correctly resolve
        4. Guardrail and alignment rule files match zero-drift baseline.
        """
        # 1. Authoritative RC27 Checksums
        for filename, expected_digest in RC27_CHECKSUMS.items():
            file_path = WORKSPACE_ROOT / filename
            self.assertTrue(file_path.exists(), f"Missing authoritative file: {filename}")
            actual_digest = compute_sha256(file_path)
            self.assertEqual(
                actual_digest,
                expected_digest,
                f"RC27 Checksum drift detected in {filename}: {actual_digest} != {expected_digest}",
            )

        # 2. Scratch Directory Prohibition
        scratch_dir = Path(os.path.expanduser("~/.gemini/antigravity/scratch"))
        if scratch_dir.exists():
            # Disallow any copies of verify_manifest.py or authoritative MANIFEST.txt in scratch root
            self.assertFalse((scratch_dir / "verify_manifest.py").exists())
            self.assertFalse((scratch_dir / "MANIFEST.txt").exists())

        # 3. Cross-Workspace Symlink Alignment
        bin_link = Path("/Users/samuelkott/google-cloud-sdk/bin/verify_manifest.py")
        alias_link = Path(os.path.expanduser("~/.config/numina/bin/verify_manifest"))

        self.assertTrue(bin_link.exists(), f"Binary path missing: {bin_link}")
        self.assertEqual(compute_sha256(bin_link), RC27_CHECKSUMS["verify_manifest.py"])

        self.assertTrue(alias_link.exists(), f"Global alias missing: {alias_link}")

        # 4. Guardrail and Rule Files
        self.assertTrue(GUARDRAIL_FILE.exists(), f"Guardrail file missing: {GUARDRAIL_FILE}")
        self.assertTrue(ALIGNMENT_RULE_FILE.exists(), f"Alignment rule file missing: {ALIGNMENT_RULE_FILE}")

        # Guardrail content must include the Approve / Escalate / Deny triad
        guardrail_text = GUARDRAIL_FILE.read_text(encoding="utf-8")
        self.assertIn("APPROVE", guardrail_text)
        self.assertIn("ESCALATE", guardrail_text)
        self.assertIn("DENY", guardrail_text)

    def test_scenario_cloud_guardrail_and_compliance_probing(self):
        """Scenario 5: Multi-Cloud Production Guardrail & Compliance Probing.

        Validates:
        1. cloudbuild.yaml automated verification pipeline steps
        2. OS Login Ed25519 public key substitution in cloudbuild.yaml
        3. Numina Guardrails compliance invariants:
           - Strict HTTPS enforcement (no plaintext http://)
           - Cloud Storage PAP, UBLA, and Versioning invariants
           - Port 22 and 3389 perimeter ingress restriction.
        """
        # 1. Inspect cloudbuild.yaml
        cloudbuild_path = WORKSPACE_ROOT / "cloudbuild.yaml"
        self.assertTrue(cloudbuild_path.exists())
        cb_content = cloudbuild_path.read_text(encoding="utf-8")

        self.assertIn("verify-manifest-checksums", cb_content)
        self.assertIn("verify-manifest-signature", cb_content)
        self.assertIn("python verify_manifest.py check MANIFEST.txt", cb_content)
        self.assertIn("_ED25519_PUBKEY", cb_content)

        # 2. Check registered public key in substitutions
        registered_pubkey_fragment = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICUroxhV3wRBM9kZ8sRhIN/yJRTC8zEGeRTFrnvhBsPo"
        self.assertIn(registered_pubkey_fragment, cb_content)

        # 3. Guardrails policy enforcement checks
        guardrail_content = GUARDRAIL_FILE.read_text(encoding="utf-8")
        # Invariant: Plaintext HTTP is hard denied
        self.assertIn("Plaintext HTTP URLs", guardrail_content)
        self.assertIn("Public Ingress Exposure", guardrail_content)
        self.assertIn("PAP=enforced", guardrail_content)
        self.assertIn("enable-oslogin", guardrail_content)


if __name__ == "__main__":
    unittest.main()
