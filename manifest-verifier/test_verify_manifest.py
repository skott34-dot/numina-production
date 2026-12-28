import json
import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import verify_manifest as vm


class StrictVerifierTests(unittest.TestCase):
    def setUp(self):
        vm.results.clear()

    def test_canonical_uses_jcs_bytes(self):
        self.assertEqual(vm.canonical({"b": 2, "a": 1}), b'{"a":1,"b":2}')

    def test_duplicate_json_members_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "manifest.json"
            p.write_text('{"a":1,"a":2}', encoding="utf-8")
            with self.assertRaises(ValueError):
                vm.load_manifest(p)

    def test_bom_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "manifest.json"
            p.write_bytes(b"\xef\xbb\xbf{}")
            with self.assertRaises(ValueError):
                vm.load_manifest(p)

    def test_missing_gate_evidence_fails_even_if_status_says_verified(self):
        vm.check_gates({"productionAcceptanceGates": [{"id": "build", "status": "VERIFIED"}]})
        self.assertIn(vm.BAD, vm.results)

    def test_gate_evidence_path_traversal_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            vm.check_gates({
                "productionAcceptanceGates": [{
                    "id": "build", "status": "VERIFIED",
                    "evidence": {"path": "../outside", "sha256": "0" * 64, "byteLength": 0}
                }]
            }, root=tmp)
            self.assertIn(vm.BAD, vm.results)

    def test_exact_two_distinct_pinned_roles_are_required(self):
        keys = {
            "skott34-ed25519": Ed25519PrivateKey.generate(),
            "numina-guardian-ed25519": Ed25519PrivateKey.generate(),
        }
        policy = {
            "rootScheme": "sha256(canonical body)",
            "messageFormat": "numina-v1 signing transcript",
            "algorithm": "ed25519",
            "requiredRoles": ["authority", "guardian"],
            "threshold": 2,
            "confirmCanonicalRoot": True,
            "requireGateEvidence": True,
        }
        manifest = {
            "signaturePolicy": policy,
            "createdAtMs": 1,
            "documents": [],
            "productionAcceptanceGates": [],
        }
        root = vm.body_root(manifest)
        manifest["manifestSha256"] = root
        manifest["clusterStateRootSha256"] = root
        transcript = (
            f"NUMINA-PROVENANCE-MANIFEST-V1\n{root}\n".encode("utf-8")
            + vm.canonical(vm.strip(manifest, *vm.ROOT_EXCLUDED))
        )
        trust = {"version": 1, "keys": {}}
        signers = []
        for kid, role in (("skott34-ed25519", "authority"),
                          ("numina-guardian-ed25519", "guardian")):
            private = keys[kid]
            public = private.public_key()
            pem = public.public_bytes(
                serialization.Encoding.PEM,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            ).decode("ascii")
            fp = vm.public_fingerprint(public)
            trust["keys"][kid] = {"role": role, "sha256": fp}
            signers.append({
                "keyId": kid,
                "role": role,
                "publicKeyPem": pem,
                "signatureHex": private.sign(transcript).hex(),
            })
        manifest["multiSignature"] = {"algorithm": "ed25519", "signedAtMs": 1000, "signers": signers}
        vm.check_signatures(manifest, None, trust, policy=policy)
        self.assertNotIn(vm.BAD, vm.results)

        vm.results.clear()
        manifest["multiSignature"]["signers"] = signers[:1]
        vm.check_signatures(manifest, None, trust, policy=policy)
        self.assertIn(vm.BAD, vm.results)

    def test_manifest_policy_must_match_external_policy(self):
        vm.check_signatures(
            {"signaturePolicy": {"threshold": 1}, "multiSignature": {"signers": []}},
            None,
            {"version": 1, "keys": {}},
            policy={"threshold": 2, "requiredRoles": ["authority", "guardian"]},
        )
        self.assertIn(vm.BAD, vm.results)


if __name__ == "__main__":
    unittest.main()
