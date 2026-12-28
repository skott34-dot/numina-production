#!/usr/bin/env python3
"""
Verifier for the production acceptance manifest.

Usage:
  pip install cryptography
  python verify_manifest.py manifest.json --repo-root /path/to/repo \
      --trusted-keys /secure/out-of-repo/trusted.json \
      --policy /secure/out-of-repo/signature_policy.json \
      [--max-skew-ms 86400000] [--openssl [PATH]]

The external trust store is versioned and maps each keyId to exactly one role and
  DER SPKI SHA-256 fingerprint. It must be obtained from independent key custody,
  not copied blindly from the repository. The external policy must match the policy
  embedded in the signed manifest.

Checks:
  1. Gates: all present and VERIFIED (a status field is NOT evidence).
  2. Documents: existence, byteLength, sha256, UTF-8 validity.
  3. Roots: manifestSha256 / clusterStateRootSha256 against candidate schemes.
  4. Signatures: Ed25519 over candidate messages (or --message-file).
  5. Key pinning and timestamps.

Declared policy (written by sign_manifest.py):
  If the manifest has a top-level "signaturePolicy", guessing is switched off.
  The root must equal sha256(canonical body); each signature must verify over
  the declared messageFormat of the *recomputed* root; distinct valid (and,
  with --trusted-keys, pinned) signers must meet the threshold and cover
  requiredRoles; gate evidence {path, sha256, byteLength} is checked, and is
  mandatory when requireGateEvidence is true. The policy lives inside the
  hashed body, so the signers sign the policy as well.

--openssl [PATH]
  Cross-check every signature verification with OpenSSL
  (pkeyutl -verify -rawin, needs OpenSSL >= 3.0). Without PATH it searches
  PATH and the usual install locations, including Git for Windows. OpenSSL is
  self-tested first (accepts a valid signature, rejects an altered message),
  and any disagreement with the cryptography library is a failure.

Exit code 0 only if every hard check passes.
"""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
import rfc8785

OK, BAD, WARN = "PASS", "FAIL", "WARN"
results = []

# Fields left out of the hashed body; the root is sha256(canonical(body)).
ROOT_EXCLUDED = ("multiSignature", "manifestSha256", "clusterStateRootSha256")
ROOT_SCHEME = "sha256(canonical body)"
POLICY_KEY = "signaturePolicy"
MESSAGE_FORMATS = {
    "raw-sha256-root": lambda root_hex: bytes.fromhex(root_hex),
    "hex-sha256-root": lambda root_hex: root_hex.encode("ascii"),
    "numina-v1 signing transcript": lambda root_hex: None,
}


def report(level, name, detail=""):
    results.append(level)
    print(f"[{level}] {name}" + (f" - {detail}" if detail else ""), flush=True)


def sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def canonical(obj) -> bytes:
    """RFC 8785 JSON Canonicalization Scheme; no non-conformant fallback."""
    return rfc8785.dumps(obj)


def _unique_object(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError(f"duplicate JSON member: {key}")
        out[key] = value
    return out


def load_manifest(path):
    raw = Path(path).read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        raise ValueError("UTF-8 BOM is not permitted in signed JSON")
    return json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=_unique_object)


def body_root(m) -> str:
    """Root under the declared scheme: sha256 of the canonical body."""
    return sha256(canonical(strip(m, *ROOT_EXCLUDED)))


def public_fingerprint(pub) -> str:
    der = pub.public_bytes(serialization.Encoding.DER,
                           serialization.PublicFormat.SubjectPublicKeyInfo)
    return sha256(der)


# ---------------------------------------------------------------- gates
def check_gates(m, root=".", policy=None, allow_pending_gate_evidence=False):
    """Every production gate must have present, hash- and length-verified evidence."""
    if allow_pending_gate_evidence:
        report(BAD, "gate evidence policy", "pending evidence override is prohibited")
    gates = m.get("productionAcceptanceGates")
    if not isinstance(gates, list) or not gates:
        return report(BAD, "gates", "missing or empty productionAcceptanceGates")
    ids = [g.get("id") if isinstance(g, dict) else None for g in gates]
    if any(not isinstance(i, str) or not i for i in ids) or len(set(ids)) != len(ids):
        report(BAD, "gates", "invalid or duplicate gate ids")
    for g in gates:
        if not isinstance(g, dict):
            report(BAD, "gate", "entry must be an object")
            continue
        gid = g.get("id", "<missing>")
        if g.get("status") != "VERIFIED":
            report(BAD, f"gate {gid}", "status is not VERIFIED")
        ev = g.get("evidence")
        if not isinstance(ev, dict):
            report(BAD, f"gate {gid} evidence", "mandatory evidence object missing")
            continue
        rel, expected_hash, expected_len = ev.get("path"), ev.get("sha256"), ev.get("byteLength")
        if not isinstance(rel, str) or not rel or not isinstance(expected_hash, str) or len(expected_hash) != 64 or not isinstance(expected_len, int) or expected_len < 0:
            report(BAD, f"gate {gid} evidence", "path, SHA-256, or byteLength malformed")
            continue
        base = Path(root).resolve()
        p = (base / rel).resolve()
        if base not in p.parents or not p.is_file():
            report(BAD, f"gate {gid} evidence", f"missing or unsafe path: {rel}")
            continue
        data = p.read_bytes()
        if sha256(data) != expected_hash:
            report(BAD, f"gate {gid} evidence", f"{rel}: SHA-256 mismatch")
        elif len(data) != expected_len:
            report(BAD, f"gate {gid} evidence", f"{rel}: byteLength mismatch")
        else:
            report(OK, f"gate {gid} evidence", f"{rel} verified ({len(data)} bytes)")


# ------------------------------------------------------------ documents
def check_documents(m, root):
    docs = m.get("documents", [])
    hashes = []
    for d in docs:
        p = Path(root) / d["path"]
        if not p.is_file():
            report(BAD, f"doc {d['path']}", "file missing")
            hashes.append(d["sha256"])
            continue
        data = p.read_bytes()
        h = sha256(data)
        hashes.append(h)
        if h != d["sha256"]:
            report(BAD, f"doc sha256 {d['path']}", f"expected {d['sha256']} got {h}")
        else:
            report(OK, f"doc sha256 {d['path']}")
        if len(data) != d["byteLength"]:
            report(BAD, f"doc length {d['path']}",
                   f"expected {d['byteLength']} got {len(data)}")
        else:
            report(OK, f"doc length {d['path']}", str(len(data)))
        try:
            data.decode("utf-8")
            clean = True
        except UnicodeDecodeError:
            clean = False
        if clean != d.get("utf8Clean"):
            report(BAD, f"doc utf8Clean {d['path']}", f"claimed {d.get('utf8Clean')}, actual {clean}")
    return hashes


# ---------------------------------------------------------------- roots
def merkle(leaves, dup_odd=True):
    level = [bytes.fromhex(h) for h in leaves]
    if not level:
        return b""
    while len(level) > 1:
        if len(level) % 2:
            level.append(level[-1] if dup_odd else b"")
        level = [hashlib.sha256(level[i] + level[i + 1]).digest()
                 for i in range(0, len(level), 2)]
    return level[0]


def strip(m, *keys):
    return {k: v for k, v in m.items() if k not in keys}


def candidate_roots(m, doc_hashes):
    c = {}
    srt = sorted(doc_hashes)
    for label, hs in (("ordered", doc_hashes), ("sorted", srt)):
        c[f"sha256(concat hex, {label})"] = sha256("".join(hs).encode())
        c[f"sha256(concat raw, {label})"] = sha256(b"".join(bytes.fromhex(h) for h in hs))
        c[f"sha256(newline-joined, {label})"] = sha256("\n".join(hs).encode())
        c[f"merkle dup-odd, {label}"] = merkle(hs).hex()
    body = strip(m, "multiSignature", "manifestSha256", "clusterStateRootSha256")
    c["sha256(canonical body)"] = sha256(canonical(body))
    body2 = strip(m, "multiSignature", "manifestSha256")
    c["sha256(canonical body incl. root)"] = sha256(canonical(body2))
    body3 = strip(m, "multiSignature")
    c["sha256(canonical minus multiSignature)"] = sha256(canonical(body3))
    return c


def check_roots(m, doc_hashes, policy=None, confirm_canonical_root=False):
    """Returns the verified root (policy mode) or None (heuristic mode)."""
    ms, cs = m.get("manifestSha256"), m.get("clusterStateRootSha256")
    pol = policy or m.get(POLICY_KEY)
    if pol:
        scheme = pol.get("rootScheme", ROOT_SCHEME)
        if scheme != ROOT_SCHEME:
            report(BAD, "root scheme", f"unsupported: {scheme}")
            return None
        expected = body_root(m)
        good = True
        for field, val in (("manifestSha256", ms), ("clusterStateRootSha256", cs)):
            if val == expected:
                report(OK, field, f"matches declared scheme {scheme}")
            else:
                good = False
                report(BAD, field, f"expected {expected} ({scheme}), got {val}")
        if pol.get("confirmCanonicalRoot") is not True:
            report(BAD, "canonical root policy", "confirmCanonicalRoot must be true")
            good = False
        else:
            report(OK, "roots", f"manifestSha256 == clusterStateRootSha256 confirmed by design ({scheme})")
        return expected if good else None

    if ms == cs:
        if confirm_canonical_root:
            report(OK, "roots", "manifestSha256 == clusterStateRootSha256 confirmed by design")
        else:
            report(WARN, "roots", "manifestSha256 == clusterStateRootSha256 (confirm this is by design)")
    cands = candidate_roots(m, doc_hashes)
    for field, val in (("manifestSha256", ms), ("clusterStateRootSha256", cs)):
        hits = [k for k, v in cands.items() if v == val]
        if hits:
            report(OK, field, f"matches: {hits}")
        else:
            report(BAD, field, "matches no candidate scheme; supply the real derivation")
    return None


# -------------------------------------------------------------- openssl
OPENSSL_CANDIDATES = (
    r"C:\Program Files\Git\mingw64\bin\openssl.exe",
    r"C:\Program Files\Git\usr\bin\openssl.exe",
    r"C:\Program Files\OpenSSL-Win64\bin\openssl.exe",
    r"C:\Program Files\OpenSSL\bin\openssl.exe",
    "/usr/bin/openssl",
    "/usr/local/bin/openssl",
    "/opt/homebrew/bin/openssl",
)


def find_openssl(requested="auto"):
    if requested and requested != "auto":
        return requested if Path(requested).is_file() else None
    return shutil.which("openssl") or next(
        (c for c in OPENSSL_CANDIDATES if Path(c).is_file()), None)


class OpenSSL:
    """Independent Ed25519 verification through the openssl CLI."""

    def __init__(self, exe):
        self.exe = exe
        self.tmp = Path(tempfile.mkdtemp(prefix="verify_manifest_"))
        r = subprocess.run([exe, "version"], capture_output=True, text=True)
        self.version = r.stdout.strip() or r.stderr.strip()

    def verify(self, pem: str, sig: bytes, msg: bytes) -> bool:
        (self.tmp / "pub.pem").write_text(pem, encoding="ascii", newline="\n")
        (self.tmp / "sig.bin").write_bytes(sig)
        (self.tmp / "msg.bin").write_bytes(msg)
        r = subprocess.run(
            [self.exe, "pkeyutl", "-verify", "-rawin", "-pubin",
             "-inkey", str(self.tmp / "pub.pem"), "-in", str(self.tmp / "msg.bin"),
             "-sigfile", str(self.tmp / "sig.bin")],
            capture_output=True, text=True)
        return r.returncode == 0

    def self_test(self):
        key = Ed25519PrivateKey.generate()
        pem = key.public_key().public_bytes(
            serialization.Encoding.PEM,
            serialization.PublicFormat.SubjectPublicKeyInfo).decode()
        msg = b"verify_manifest openssl self-test"
        sig = key.sign(msg)
        good, altered = self.verify(pem, sig, msg), self.verify(pem, sig, msg + b"!")
        if good and not altered:
            return True, f"{self.version} ({self.exe}): accepts valid, rejects altered"
        return False, (f"{self.version} ({self.exe}): valid={good}, altered={altered}; "
                       "needs OpenSSL >= 3.0 with pkeyutl -rawin")

    def close(self):
        shutil.rmtree(self.tmp, ignore_errors=True)


# ----------------------------------------------------------- signatures
def candidate_messages(m):
    ms = m["manifestSha256"]
    body = strip(m, "multiSignature", "manifestSha256", "clusterStateRootSha256")
    can_body = canonical(body)
    # Numina Provenance V1 signing transcript format
    numina_transcript = (
            f"NUMINA-PROVENANCE-MANIFEST-V1\n{root}\n".encode("utf-8")
        + can_body
    )
    msgs = {
        "numina-v1 signing transcript": numina_transcript,
        "manifestSha256 hex (utf8)": ms.encode(),
        "manifestSha256 raw 32 bytes": bytes.fromhex(ms),
        "clusterStateRootSha256 hex (utf8)": m["clusterStateRootSha256"].encode(),
        "clusterStateRootSha256 raw": bytes.fromhex(m["clusterStateRootSha256"]),
        "canonical minus multiSignature": canonical(strip(m, "multiSignature")),
        "canonical minus multiSignature+hashes": can_body,
        "canonical minus signatures, signedAtMs-bound":
            canonical({"root": m["clusterStateRootSha256"],
                       "signedAtMs": m["multiSignature"]["signedAtMs"]}),
    }
    return msgs


def check_signatures(m, message_file, trusted, ossl=None, root=None, policy=None):
    ms = m.get("multiSignature", {})
    pol = policy
    if not isinstance(trusted, dict) or trusted.get("version") != 1 or not isinstance(trusted.get("keys"), dict):
        return report(BAD, "key pinning", "external version-1 trust store is required")
    if not isinstance(pol, dict):
        return report(BAD, "signature policy", "external policy file is required")
    if m.get(POLICY_KEY) != pol:
        return report(BAD, "signature policy binding", "manifest policy differs from independently supplied policy")
    if pol.get("algorithm", "ed25519") != "ed25519" or ms.get("algorithm") != "ed25519":
        return report(BAD, "signature algorithm", "manifest and policy must both require Ed25519")
    required_roles = pol.get("requiredRoles")
    if required_roles != ["authority", "guardian"] or pol.get("threshold") != 2:
        return report(BAD, "signature policy", "must require authority + guardian with threshold 2")
    if pol.get("allowPendingGateEvidence") is True:
        return report(BAD, "signature policy", "allowPendingGateEvidence is prohibited")
    pin_roles = [v.get("role") for v in trusted["keys"].values() if isinstance(v, dict)]
    if sorted(pin_roles) != sorted(required_roles):
        return report(BAD, "trust store roles", "trust store must contain exactly one Authority and one Guardian pin")

    if pol.get("messageFormat") == "numina-v1 signing transcript":
        expected_message = candidate_messages(m)["numina-v1 signing transcript"]
    elif pol.get("messageFormat") in MESSAGE_FORMATS and root is not None:
        expected_message = MESSAGE_FORMATS[pol["messageFormat"]](root)
    else:
        return report(BAD, "signature message", "unsupported format or unverified root")
    if message_file:
        supplied_message = Path(message_file).read_bytes()
        if supplied_message != expected_message:
            return report(BAD, "signature message", "supplied message does not exactly bind the verified manifest")
    cands = {pol["messageFormat"]: expected_message}

    valid_roles, seen_kids, seen_fingerprints = {}, set(), set()
    signers = ms.get("signers", [])
    if not isinstance(signers, list) or len(signers) != 2:
        report(BAD, "signer count", "exactly two signer entries are required")
        return
    for signer in signers:
        if not isinstance(signer, dict):
            report(BAD, "signer", "entry must be an object")
            continue
        kid, claimed_role = signer.get("keyId"), signer.get("role")
        if not isinstance(kid, str) or kid in seen_kids:
            report(BAD, "signer identity", "missing or duplicate keyId")
            continue
        seen_kids.add(kid)
        pin = trusted["keys"].get(kid)
        if (not isinstance(pin, dict) or pin.get("role") not in required_roles
                or not isinstance(pin.get("sha256"), str)
                or len(pin["sha256"]) != 64
                or any(ch not in "0123456789abcdef" for ch in pin["sha256"])):
            report(BAD, f"{kid} trust pin", "not independently pinned to a required role and SHA-256 fingerprint")
            continue
        if claimed_role != pin["role"]:
            report(BAD, f"{kid} role", "manifest role differs from external trust-store role")
            continue
        try:
            pub = serialization.load_pem_public_key(signer["publicKeyPem"].encode("ascii"))
            if not isinstance(pub, Ed25519PublicKey):
                raise ValueError("not Ed25519")
            sig = bytes.fromhex(signer["signatureHex"])
        except Exception as e:
            report(BAD, f"{kid} parse", str(e))
            continue
        fp = public_fingerprint(pub)
        if fp != pin["sha256"]:
            report(BAD, f"{kid} key pinning", f"fingerprint {fp} does not match external pin")
            continue
        if fp in seen_fingerprints or pin["role"] in valid_roles:
            report(BAD, f"{kid} signer uniqueness", "duplicate key or role")
            continue
        seen_fingerprints.add(fp)
        matched = []
        for label, msg in cands.items():
            try:
                pub.verify(sig, msg)
                matched.append(label)
            except InvalidSignature:
                pass
        if ossl is not None:
            o_matched = [label for label, msg in cands.items() if ossl.verify(signer["publicKeyPem"], sig, msg)]
            if o_matched != matched:
                report(BAD, f"{kid} openssl cross-check", f"cryptography={matched}, openssl={o_matched}")
                continue
        if matched:
            valid_roles[pin["role"]] = fp
            report(OK, f"{kid} signature", f"valid and pinned as {pin['role']}")
        else:
            report(BAD, f"{kid} signature", "no permitted message verified")
    for role in required_roles:
        report(OK if role in valid_roles else BAD, f"required role {role}",
               "pinned signature verified" if role in valid_roles else "missing or invalid")
    report(OK if len(valid_roles) == 2 else BAD, "signature threshold",
           f"{len(valid_roles)} distinct pinned roles verified; need 2")


# ----------------------------------------------------------- timestamps
def check_times(m, max_skew):
    now = int(time.time() * 1000)
    for label, v in (("createdAtMs", m.get("createdAtMs")),
                     ("signedAtMs", m.get("multiSignature", {}).get("signedAtMs"))):
        if v is None:
            report(BAD, label, "missing")
        elif v > now + max_skew:
            report(BAD, label, f"{v} is in the future by {(v - now) / 1000:.0f}s")
        else:
            report(OK, label, time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(v / 1000)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("manifest")
    ap.add_argument("--repo-root", default=".")
    ap.add_argument("--trusted-keys", required=True, help="out-of-band trust store outside --repo-root")
    ap.add_argument("--policy", required=True, help="independently supplied policy")
    ap.add_argument("--confirm-canonical-root", action="store_true")
    ap.add_argument("--allow-pending-gate-evidence", action="store_true")
    ap.add_argument("--message-file")
    ap.add_argument("--max-skew-ms", type=int, default=5 * 60 * 1000)
    ap.add_argument("--openssl", nargs="?", const="auto", metavar="PATH",
                    help="cross-check signatures with OpenSSL (auto-detected if PATH is omitted)")
    a = ap.parse_args()

    m = load_manifest(a.manifest)
    repo_root = Path(a.repo_root).resolve()
    trust_path = Path(a.trusted_keys).resolve()
    if repo_root == trust_path or repo_root in trust_path.parents:
        report(BAD, "key pinning", "trust store must be outside the repository tree")
        sys.exit(1)
    policy_path = Path(a.policy).resolve()
    if repo_root == policy_path or repo_root in policy_path.parents:
        report(BAD, "signature policy", "policy file must be supplied from outside the repository tree")
        sys.exit(1)
    trusted = json.loads(trust_path.read_text(encoding="utf-8"), object_pairs_hook=_unique_object)
    policy = json.loads(policy_path.read_text(encoding="utf-8"), object_pairs_hook=_unique_object)

    ossl = None
    if a.openssl:
        exe = find_openssl(a.openssl)
        if not exe:
            report(BAD, "openssl", f"not found ({a.openssl}); pass --openssl PATH")
        else:
            ossl = OpenSSL(exe)
            ok, detail = ossl.self_test()
            report(OK if ok else BAD, "openssl self-test", detail)
            if not ok:
                ossl.close()
                ossl = None

    try:
        check_gates(m, a.repo_root, policy=policy, allow_pending_gate_evidence=a.allow_pending_gate_evidence)
        doc_hashes = check_documents(m, a.repo_root)
        root = check_roots(m, doc_hashes, policy=policy, confirm_canonical_root=a.confirm_canonical_root)
        check_signatures(m, a.message_file, trusted, ossl, root, policy=policy)
        check_times(m, a.max_skew_ms)
    finally:
        if ossl is not None:
            ossl.close()

    fails = results.count(BAD)
    print(f"\n{results.count(OK)} passed, {fails} failed, {results.count(WARN)} warnings")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
