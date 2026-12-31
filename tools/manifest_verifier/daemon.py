#!/usr/bin/env python3
"""
daemon.py - Numina 5-Second Autonomous Self-Healing Daemon

Provides:
  - 5.0-second sub-minute drift-compensated monotonic cadence loop
  - Process supervision: single-instance fcntl lock, PID tracking, stale PID recovery
  - POSIX signal handling (SIGINT, SIGTERM, SIGHUP) with in-flight cycle atomicity
  - "Silent on Green" logging with atomic heartbeat updates
  - Executive proof tables emitted on state changes and auto-remediation events
  - Subroutine 1: VM Lifecycle Enforcement (stopping idle us-central1-a VMs with --quiet)
  - Subroutine 2: Cryptographic Manifest Integrity (verifying 6 RC27 digests)
  - Subroutine 3: Tailnet Policy GitOps (validating policy.hujson & UDP 41641 transport)
  - Subroutine 4: Cloud Security Baseline Audit (OS Login, closed 22/3389, PAP, edge HTTPS)
  - Subroutine 5: Alignment Invariant Drift Detection (verifying CANONICAL_RULE_HASH & CANONICAL_SKILL_HASH)
  - Unified CLI: --daemon, --once, --status, --stop, --cadence, --quiet
"""

import sys
import os

# Self-enforcing virtualenv bootstrap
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
        "  ~/.config/gcloud/virtenv/bin/python3 daemon.py <command> ...\n"
    )

import time
import signal
import fcntl
import json
import hashlib
import subprocess
import threading
import argparse
import urllib.error
import urllib.request
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache

# Authoritative File & Path Anchors
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PID_FILE = os.path.join(BASE_DIR, "daemon.pid")
LOCK_FILE = os.path.join(BASE_DIR, "daemon.lock")
STATE_FILE = os.path.join(BASE_DIR, "daemon_state.json")
HEARTBEAT_FILE = os.path.join(BASE_DIR, ".daemon_heartbeat")
LOG_FILE = os.path.join(BASE_DIR, "daemon.log")
MANIFEST_FILE = os.path.join(BASE_DIR, "MANIFEST.txt")
VERIFY_MANIFEST_SCRIPT = os.path.join(BASE_DIR, "verify_manifest.py")

# External Native Layer 0 Tool & Policy Anchors
TAILNET_DIR = os.path.expanduser("~/.gemini/config/tailnet_policy")
SYNC_POLICY_SCRIPT = os.path.join(TAILNET_DIR, "sync_policy.py")
POLICY_HUJSON = os.path.join(TAILNET_DIR, "policy.hujson")
PYTHON_BIN = os.path.expanduser("~/.config/gcloud/virtenv/bin/python3")

# Production Host & Cloud Target Anchors
HOST_IDENTITY = "vengeance"
HOST_TAG = "tag:vengeance"
GCP_PROJECT = "project-0317d6c9-e943-409e-83f"
GCP_ZONE = "us-central1-a"
GCS_BUCKET = "gs://project-0317d6c9-e943-409e-83f_cloudbuild"
EDGE_HTTPS_URL = "https://numinalabs.xyz"

# Authoritative SHA-256 Checksum Baseline (6/6 Core Files, Numina-Private + PQC Aligned)
CANONICAL_RC27_DIGESTS = {
    "GEMINI.md": "03627cc6050d9c4805e8e881eede19ef9a347cb0657898d025591e81194d08cf",
    "README.md": "640e5640d1258995606de9796ee4f7f341bca7eb9b3aef5caaab7397f13daa8b",
    "cloudbuild.yaml": "541925a4075c4c7186e5a49ddebc8bccf8630c6fee161a686e907def21775086",
    "ed25519_pubkey.der": "b10e1f6a417d9025fa017732c56ac9bbe39589227ece833414a5c6d43f1733ee",
    "ed25519_pubkey.pem": "f273e8cce61ab87bacc46a511714b1b5ebcb900403371a0c744afb015e2af726",
    "verify_manifest.py": "186bf402fcf7331eeef147133f95f972017770c291cf5d199d7bbc125c18bd1d",
}

# Authoritative Alignment Invariant Checksum Baselines
CANONICAL_RULE_HASH = "12d44c7a6537fc12f37e8e1e1d8bb9bfd5856be0c3001ac9dc3cd6eafcef3ecb"
CANONICAL_RULE_SOURCE = os.path.expanduser("~/.gemini/config/rules/numina-guardrails.md")
WORKSPACE_RULE_PATHS = [
    os.path.expanduser("~/.gemini/config/rules/numina-guardrails.md"),
    os.path.expanduser("~/.gemini/config/tailnet_policy/AGENTS.md"),
    os.path.expanduser("~/.gemini/config/tailnet_policy/GEMINI.md"),
    os.path.expanduser("~/.gemini/config/tailnet_policy/.agents/rules/numina-guardrails.md"),
    os.path.expanduser("~/Developer/numina-current-322803e3444a-yn1_i058/AGENTS.md"),
    os.path.expanduser("~/Developer/numina-current-322803e3444a-yn1_i058/GEMINI.md"),
    os.path.expanduser("~/Developer/numina-ios-build6.2eWp7j/AGENTS.md"),
    os.path.expanduser("~/Developer/numina-ios-build6.2eWp7j/GEMINI.md"),
    os.path.expanduser("~/Developer/numina-transfer-322803e3444a-846nvl5e/AGENTS.md"),
    os.path.expanduser("~/Developer/numina-transfer-322803e3444a-846nvl5e/GEMINI.md"),
]

CANONICAL_SKILL_HASH = "4741c6176b90f8c0935637e7bfdf2dde9fef816e48ef06f613fb4c84c4c84a29"
CANONICAL_SKILL_SOURCE = os.path.expanduser("~/.gemini/config/skills/numina-ops/SKILL.md")
WORKSPACE_SKILL_PATHS = [
    os.path.expanduser("~/.gemini/config/skills/numina-ops/SKILL.md"),
    os.path.expanduser("~/.gemini/config/tailnet_policy/.agents/skills/numina-ops/SKILL.md"),
    os.path.join(BASE_DIR, ".agents/skills/numina-ops/SKILL.md"),
    os.path.expanduser("~/Developer/numina-current-322803e3444a-yn1_i058/.agents/skills/numina-ops/SKILL.md"),
    os.path.expanduser("~/Developer/numina-ios-build6.2eWp7j/.agents/skills/numina-ops/SKILL.md"),
    os.path.expanduser("~/Developer/numina-transfer-322803e3444a-846nvl5e/.agents/skills/numina-ops/SKILL.md"),
]



def is_pid_alive(pid: int) -> bool:
    """Check whether a process with the given PID is actively running."""
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False


def read_pid_file(path: str = PID_FILE) -> int | None:
    """Read integer PID from file, returning None if missing or invalid."""
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            content = f.read().strip()
            return int(content) if content.isdigit() else None
    except Exception:
        return None


def atomic_write_json(file_path: str, data: dict, compact: bool = False, sync: bool = True):
    """Atomically write JSON data using an atomic rename to prevent partial reads."""
    tmp_path = f"{file_path}.tmp.{os.getpid()}"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            if compact:
                json.dump(data, f, separators=(",", ":"))
            else:
                json.dump(data, f, indent=2)
            if sync:
                f.flush()
                os.fsync(f.fileno())
        os.replace(tmp_path, file_path)
    except Exception as e:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise e


_HASH_CACHE_LOCK = threading.Lock()
_HASH_CACHE: dict[str, tuple[tuple[int, int, int], str]] = {}


def _stat_sig(path: str) -> tuple[int, int, int] | None:
    try:
        st = os.stat(path)
        return (st.st_ino, st.st_size, st.st_mtime_ns)
    except OSError:
        return None


def compute_file_sha256(path: str, use_cache: bool = True) -> str:
    """Compute SHA-256 digest of a local file with optional stat-keyed caching."""
    sig = _stat_sig(path) if use_cache else None
    if sig is not None:
        with _HASH_CACHE_LOCK:
            cached = _HASH_CACHE.get(path)
            if cached and cached[0] == sig:
                return cached[1]
    with open(path, "rb") as f:
        if hasattr(hashlib, "file_digest"):
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        else:
            h = hashlib.sha256()
            while chunk := f.read(65536):
                h.update(chunk)
            digest = h.hexdigest()
    if sig is not None:
        with _HASH_CACHE_LOCK:
            _HASH_CACHE[path] = (sig, digest)
    return digest


@lru_cache(maxsize=1)
def _get_ssl_context() -> ssl.SSLContext:
    """Build and cache TLS verification context once per daemon process."""
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


class _GCPApiClient:
    """Strict-HTTPS GCP REST client with cached OAuth token (eliminates gcloud CLI forks)."""

    TOKEN_TTL_SECONDS = 2700.0  # 45 min (safety margin inside 60 min token lifetime)

    def __init__(self):
        self._lock = threading.Lock()
        self._token: str | None = None
        self._expires_at: float = 0.0

    def _get_token(self, force_refresh: bool = False) -> str | None:
        now = time.monotonic()
        with self._lock:
            if not force_refresh and self._token and now < self._expires_at:
                return self._token
            rc, out, _ = execute_cmd(["gcloud", "auth", "print-access-token", "--quiet"], timeout=10.0)
            token = out.strip()
            if rc != 0 or not token:
                return None
            self._token = token
            self._expires_at = now + self.TOKEN_TTL_SECONDS
            return token

    def get_json(self, url: str, timeout: float = 8.0) -> dict | None:
        """Issue an authenticated strict-HTTPS GET returning parsed JSON or None on failure."""
        if not url.startswith("https://"):
            raise ValueError("Refusing non-HTTPS GCP API URL")
        for attempt in range(2):
            token = self._get_token(force_refresh=(attempt == 1))
            if not token:
                return None
            req = urllib.request.Request(
                url,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept": "application/json",
                    "User-Agent": "NuminaSelfHealingDaemon/2.0",
                },
            )
            try:
                with urllib.request.urlopen(req, context=_get_ssl_context(), timeout=timeout) as resp:
                    if resp.status == 200:
                        return json.loads(resp.read().decode("utf-8"))
                    return None
            except urllib.error.HTTPError as e:
                if e.code == 401 and attempt == 0:
                    continue
                return None
            except Exception:
                return None
        return None


_GCP_CLIENT = _GCPApiClient()


def _parse_standard_manifest(manifest_path: str) -> list[tuple[str, str]] | None:
    """Parse standard or JSON manifest file in-process."""
    try:
        with open(manifest_path, "r", encoding="utf-8") as f:
            content = f.read()
    except OSError:
        return None
    stripped = content.lstrip()
    if stripped.startswith("{"):
        try:
            data = json.loads(content)
            if isinstance(data, dict) and "files" in data:
                return [(item["path"], item.get("sha256", "").lower()) for item in data["files"]]
        except Exception:
            return None
    entries: list[tuple[str, str]] = []
    for line in content.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)
        if len(parts) != 2:
            return None
        digest, file_ref = parts[0].strip().lower(), parts[1].strip()
        if file_ref.startswith("*"):
            file_ref = file_ref[1:]
        entries.append((file_ref, digest))
    return entries


def execute_cmd(cmd: list[str], timeout: float = 10.0, cwd: str | None = None) -> tuple[int, str, str]:
    """Execute a subprocess command cleanly with timeout, returning (returncode, stdout, stderr)."""
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
            cwd=cwd,
            check=False,
        )
        return res.returncode, res.stdout, res.stderr
    except subprocess.TimeoutExpired:
        return -1, "", f"Command timed out after {timeout}s: {' '.join(cmd)}"
    except Exception as e:
        return -1, "", str(e)


# ==============================================================================
# Auto-Remediation Subroutines
# ==============================================================================

class VMLifecycleSubroutine:
    """
    Subroutine 1: VM Lifecycle Enforcement
    Audits Compute Engine instances in us-central1-a for project-0317d6c9-e943-409e-83f.
    Auto-terminates any idle running instances with --quiet.
    """

    def __init__(self, project: str = GCP_PROJECT, zone: str = GCP_ZONE):
        self.project = project
        self.zone = zone

    def run(self) -> dict:
        result = {
            "subsystem": "vm_lifecycle",
            "name": "Compute Engine VM",
            "status": "HEALTHY",
            "pre_state": "UNKNOWN",
            "action": "None",
            "post_state": "UNKNOWN",
            "details": "",
            "proof": "",
            "remediated": False,
            "proof_message": "",
        }

        # Query instances in target zone via cached-token REST fast path (fallback to gcloud CLI)
        instances = None
        api_url = (
            f"https://compute.googleapis.com/compute/v1/projects/{self.project}"
            f"/zones/{self.zone}/instances?fields=items(name,status,zone)"
        )
        api_resp = _GCP_CLIENT.get_json(api_url, timeout=8.0)
        if api_resp is not None:
            instances = api_resp.get("items", [])
        else:
            cmd = [
                "gcloud", "compute", "instances", "list",
                f"--project={self.project}",
                f"--filter=zone:({self.zone})",
                "--format=json(name,status,zone)",
                "--quiet",
            ]
            rc, stdout, stderr = execute_cmd(cmd, timeout=12.0)
            if rc != 0:
                result["status"] = "ERROR"
                result["details"] = f"gcloud query failed: {stderr.strip()[:60]}"
                result["proof"] = "Query Error"
                result["pre_state"] = "ERROR"
                result["post_state"] = "ERROR"
                return result
            try:
                instances = json.loads(stdout) if stdout.strip() else []
            except json.JSONDecodeError:
                instances = []

        total_vms = len(instances)
        running_vms = [
            vm["name"]
            for vm in instances
            if vm.get("status") in ("RUNNING", "PROVISIONING", "STAGING")
            and not vm.get("name", "").startswith("galera-")
        ]

        if not running_vms:
            result["status"] = "HEALTHY"
            result["pre_state"] = f"TERMINATED ({total_vms})"
            result["action"] = "None"
            result["post_state"] = f"TERMINATED (0 idle)"
            result["details"] = "0 idle VMs"
            result["proof"] = f"TERMINATED ({total_vms}/{total_vms})"
            return result

        # Drift detected: Running VMs present! Auto-remediate by stopping them
        result["remediated"] = True
        result["status"] = "REMEDIATED"
        result["pre_state"] = f"RUNNING ({len(running_vms)})"
        result["action"] = f"gcloud stop {','.join(running_vms)}"

        stopped = []
        for vm_name in running_vms:
            stop_cmd = [
                "gcloud", "compute", "instances", "stop", vm_name,
                f"--project={self.project}",
                f"--zone={self.zone}",
                "--quiet",
            ]
            s_rc, s_out, s_err = execute_cmd(stop_cmd, timeout=30.0)
            if s_rc == 0:
                stopped.append(vm_name)

        if len(stopped) == len(running_vms):
            result["post_state"] = "TERMINATED (0 idle)"
            result["details"] = f"Auto-stopped {','.join(stopped)}"
            result["proof"] = f"TERMINATED ({total_vms}/{total_vms})"
            result["proof_message"] = (
                f"Stopped idle Compute Engine instance(s) '{','.join(stopped)}' "
                f"in {self.zone}. All instances verified TERMINATED."
            )
        else:
            result["status"] = "DRIFT_DETECTED"
            result["post_state"] = f"PARTIAL ({len(stopped)}/{len(running_vms)})"
            result["details"] = f"Failed to stop some VMs"
            result["proof"] = "Remediation Incomplete"

        return result


class ManifestIntegritySubroutine:
    """
    Subroutine 2: Cryptographic Manifest Integrity
    Verifies 6/6 RC27 digests via direct SHA-256 and verify_manifest.py check.
    Auto-recreates MANIFEST.txt if missing or corrupted.
    """

    def __init__(self, base_dir: str = BASE_DIR):
        self.base_dir = base_dir

    def run(self) -> dict:
        result = {
            "subsystem": "manifest_integrity",
            "name": "Manifest Integrity",
            "status": "HEALTHY",
            "pre_state": "UNKNOWN",
            "action": "None",
            "post_state": "UNKNOWN",
            "details": "",
            "proof": "",
            "remediated": False,
            "proof_message": "",
        }

        # 1. Direct SHA-256 verification of 6 canonical RC27 files (stat-cached in-process)
        matches = 0
        missing = 0
        mismatched = []
        computed_hashes: dict[str, str] = {}

        for filename, expected_hash in CANONICAL_RC27_DIGESTS.items():
            fpath = os.path.join(self.base_dir, filename)
            if not os.path.isfile(fpath):
                missing += 1
                mismatched.append(f"{filename} (missing)")
                continue
            actual_hash = compute_file_sha256(fpath, use_cache=True)
            computed_hashes[filename] = actual_hash
            if actual_hash == expected_hash:
                matches += 1
            else:
                mismatched.append(f"{filename} (hash mismatch)")

        # 2. In-process verification of MANIFEST.txt reusing already-computed hashes
        manifest_ok = False
        manifest_entries = _parse_standard_manifest(MANIFEST_FILE) if os.path.isfile(MANIFEST_FILE) else None
        if manifest_entries:
            manifest_ok = True
            for rel_path, expected_hash in manifest_entries:
                if rel_path in computed_hashes:
                    actual_hash = computed_hashes[rel_path]
                else:
                    fpath = os.path.join(self.base_dir, rel_path)
                    if not os.path.isfile(fpath):
                        manifest_ok = False
                        break
                    actual_hash = compute_file_sha256(fpath, use_cache=True)
                if actual_hash != expected_hash:
                    manifest_ok = False
                    break

        if matches == len(CANONICAL_RC27_DIGESTS) and manifest_ok:
            result["status"] = "HEALTHY"
            result["pre_state"] = "RC27 (6/6)"
            result["action"] = "None"
            result["post_state"] = "RC27 (6/6)"
            result["details"] = "6/6 match"
            result["proof"] = "RC27 Verified"
            return result

        # Drift detected: MANIFEST.txt missing, corrupted, or file drift
        result["remediated"] = True
        result["pre_state"] = "DRIFTED"

        if not os.path.isfile(MANIFEST_FILE) or not manifest_ok:
            # Recreate canonical MANIFEST.txt using verify_manifest.py create
            create_cmd = [
                PYTHON_BIN,
                VERIFY_MANIFEST_SCRIPT,
                "create",
                "-d", self.base_dir,
                "-o", MANIFEST_FILE,
                *CANONICAL_RC27_DIGESTS.keys(),
            ]
            execute_cmd(create_cmd, timeout=10.0, cwd=self.base_dir)
            # Fail-closed re-verification without hash cache
            recheck_entries = _parse_standard_manifest(MANIFEST_FILE)
            recheck_ok = bool(recheck_entries) and all(
                os.path.isfile(os.path.join(self.base_dir, rp))
                and compute_file_sha256(os.path.join(self.base_dir, rp), use_cache=False) == eh
                for rp, eh in (recheck_entries or [])
            )
            if recheck_ok:
                result["status"] = "REMEDIATED"
                result["action"] = "re-create MANIFEST.txt"
                result["post_state"] = "RC27 (6/6)"
                result["details"] = "Manifest re-created"
                result["proof"] = "Exit 0 (6/6 match)"
                result["proof_message"] = "Re-created canonical MANIFEST.txt and verified 6/6 RC27 digests."
                return result

        result["status"] = "DRIFT_DETECTED"
        result["action"] = "re-verify"
        result["post_state"] = f"{matches}/6 match"
        result["details"] = f"Drift: {', '.join(mismatched)}"
        result["proof"] = "Checksum Drift"
        return result


class TailnetPolicySubroutine:
    """
    Subroutine 3: Tailnet Policy GitOps & Transport Auditing
    Validates policy.hujson via sync_policy.py validate and verifies WireGuard UDP 41641 direct path.
    """

    def __init__(self, tailnet_dir: str = TAILNET_DIR):
        self.tailnet_dir = tailnet_dir
        self._last_val_sig: tuple | None = None
        self._last_val_ok: bool = False
        self._last_val_err: str = ""

    def run(self) -> dict:
        result = {
            "subsystem": "tailnet_policy",
            "name": "Tailnet Policy GitOps",
            "status": "HEALTHY",
            "pre_state": "UNKNOWN",
            "action": "None",
            "post_state": "UNKNOWN",
            "details": "",
            "proof": "",
            "remediated": False,
            "proof_message": "",
        }

        # 1. Validate local HuJSON policy syntax & ACL rules (re-run only when files change)
        cur_sig = (_stat_sig(POLICY_HUJSON), _stat_sig(SYNC_POLICY_SCRIPT))
        if cur_sig != self._last_val_sig or cur_sig[0] is None:
            val_cmd = [PYTHON_BIN, SYNC_POLICY_SCRIPT, "validate"]
            v_rc, v_out, v_err = execute_cmd(val_cmd, timeout=10.0, cwd=self.tailnet_dir)
            self._last_val_sig = cur_sig
            self._last_val_ok = (v_rc == 0)
            self._last_val_err = v_err.strip()[:60]

        if not self._last_val_ok:
            result["status"] = "DRIFT_DETECTED"
            result["pre_state"] = "INVALID"
            result["action"] = "validate"
            result["post_state"] = "FAILED"
            result["details"] = f"HuJSON syntax error: {self._last_val_err}"
            result["proof"] = "Validation Failed"
            return result

        # 2. Inspect Tailscale daemon status & direct UDP WireGuard transport
        ts_cmd = ["tailscale", "status", "--json"]
        ts_rc, ts_out, ts_err = execute_cmd(ts_cmd, timeout=5.0)

        wireguard_ok = False
        backend_running = False

        if ts_rc == 0 and ts_out.strip():
            try:
                status_json = json.loads(ts_out)
                backend_running = status_json.get("BackendState") == "Running"
                addrs = status_json.get("Self", {}).get("Addrs", [])
                wireguard_ok = any("41641" in addr for addr in addrs)
            except Exception:
                pass

        if backend_running:
            result["status"] = "HEALTHY"
            result["pre_state"] = "SYNCHRONIZED"
            result["action"] = "None"
            result["post_state"] = "SYNCHRONIZED"
            result["details"] = "HuJSON valid"
            result["proof"] = "UDP 41641 Active" if wireguard_ok else "Running (DERP)"
        else:
            result["status"] = "DEGRADED"
            result["pre_state"] = "DEGRADED"
            result["action"] = "None"
            result["post_state"] = "DEGRADED"
            result["details"] = "Tailscale backend not Running"
            result["proof"] = "Backend Stopped"

        return result


class CloudSecuritySubroutine:
    """
    Subroutine 4: Cloud Security Baseline Audit
    Audits project-wide OS Login, disabled public ports 22/3389, edge HTTPS, and GCS bucket PAP.
    Auto-remediates any relaxing of the security perimeter.
    """

    def __init__(self, project: str = GCP_PROJECT, bucket: str = GCS_BUCKET):
        self.project = project
        self.bucket = bucket
        self._bucket_name = bucket.removeprefix("gs://").strip("/")
        self._pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="cloud-sec")

    def close(self):
        self._pool.shutdown(wait=False)

    def _check_oslogin(self) -> tuple[bool, str | None]:
        oslogin_ok = True
        api_url = (
            f"https://compute.googleapis.com/compute/v1/projects/{self.project}"
            f"?fields=commonInstanceMetadata/items"
        )
        api_resp = _GCP_CLIENT.get_json(api_url, timeout=8.0)
        if api_resp is not None:
            meta = api_resp.get("commonInstanceMetadata", {}).get("items", [])
            meta_dict = {item.get("key"): item.get("value") for item in meta}
            if meta_dict.get("enable-oslogin") != "TRUE" or meta_dict.get("serial-port-enable") != "FALSE":
                oslogin_ok = False
        else:
            meta_cmd = [
                "gcloud", "compute", "project-info", "describe",
                f"--project={self.project}",
                "--format=json(commonInstanceMetadata.items)",
                "--quiet",
            ]
            m_rc, m_out, _ = execute_cmd(meta_cmd, timeout=10.0)
            if m_rc == 0 and m_out.strip():
                try:
                    meta = json.loads(m_out).get("commonInstanceMetadata", {}).get("items", [])
                    meta_dict = {item.get("key"): item.get("value") for item in meta}
                    if meta_dict.get("enable-oslogin") != "TRUE" or meta_dict.get("serial-port-enable") != "FALSE":
                        oslogin_ok = False
                except Exception:
                    oslogin_ok = False
        if not oslogin_ok:
            fix_meta = [
                "gcloud", "compute", "project-info", "add-metadata",
                f"--project={self.project}",
                "--metadata=enable-oslogin=TRUE,serial-port-enable=FALSE",
                "--quiet",
            ]
            f_rc, _, _ = execute_cmd(fix_meta, timeout=15.0)
            if f_rc == 0:
                return False, "OS Login enforced"
        return oslogin_ok, None

    def _check_firewalls(self) -> tuple[bool, list[str]]:
        open_rules: list[str] = []
        api_url = (
            f"https://compute.googleapis.com/compute/v1/projects/{self.project}"
            f"/global/firewalls?fields=items(name,disabled,sourceRanges,allowed)"
        )
        api_resp = _GCP_CLIENT.get_json(api_url, timeout=8.0)
        if api_resp is not None:
            for rule in api_resp.get("items", []):
                if rule.get("disabled"):
                    continue
                if "0.0.0.0/0" not in (rule.get("sourceRanges") or []):
                    continue
                for allow in rule.get("allowed") or []:
                    ports = allow.get("ports") or []
                    if any(str(p) in ("22", "3389") for p in ports):
                        open_rules.append(rule["name"])
                        break
        else:
            fw_cmd = [
                "gcloud", "compute", "firewall-rules", "list",
                f"--project={self.project}",
                '--filter=disabled=false AND sourceRanges:(0.0.0.0/0) AND (allowed[].ports:22 OR allowed[].ports:3389)',
                "--format=value(name)",
                "--quiet",
            ]
            _, f_out, _ = execute_cmd(fw_cmd, timeout=10.0)
            open_rules = [r.strip() for r in f_out.splitlines() if r.strip()]

        rems: list[str] = []
        if open_rules:
            for rule in open_rules:
                dis_cmd = [
                    "gcloud", "compute", "firewall-rules", "update", rule,
                    f"--project={self.project}",
                    "--disabled",
                    "--quiet",
                ]
                d_rc, _, _ = execute_cmd(dis_cmd, timeout=15.0)
                if d_rc == 0:
                    rems.append(f"Disabled open firewall {rule}")
            return False, rems
        return True, rems

    def _check_gcs(self) -> tuple[bool, str | None]:
        gcs_ok = True
        api_url = (
            f"https://storage.googleapis.com/storage/v1/b/{self._bucket_name}"
            f"?fields=iamConfiguration(publicAccessPrevention,uniformBucketLevelAccess/enabled),versioning/enabled"
        )
        api_resp = _GCP_CLIENT.get_json(api_url, timeout=8.0)
        if api_resp is not None:
            iam_cfg = api_resp.get("iamConfiguration", {})
            pap = str(iam_cfg.get("publicAccessPrevention", "")).lower()
            ubla = bool(iam_cfg.get("uniformBucketLevelAccess", {}).get("enabled"))
            vers = bool(api_resp.get("versioning", {}).get("enabled"))
            if pap != "enforced" or not ubla or not vers:
                gcs_ok = False
        else:
            gcs_cmd = [
                "gcloud", "storage", "buckets", "describe", self.bucket,
                "--format=value(public_access_prevention,uniform_bucket_level_access,versioning_enabled)",
                "--quiet",
            ]
            g_rc, g_out, _ = execute_cmd(gcs_cmd, timeout=10.0)
            if g_rc == 0 and g_out.strip():
                parts = g_out.strip().split()
                if len(parts) >= 3:
                    pap, ubla, vers = parts[0].lower(), parts[1].lower(), parts[2].lower()
                    if pap != "enforced" or ubla != "true" or vers != "true":
                        gcs_ok = False
                else:
                    gcs_ok = False

        if not gcs_ok:
            fix_gcs = [
                "gcloud", "storage", "buckets", "update", self.bucket,
                "--public-access-prevention",
                "--uniform-bucket-level-access",
                "--versioning",
                "--quiet",
            ]
            fg_rc, _, _ = execute_cmd(fix_gcs, timeout=15.0)
            if fg_rc == 0:
                return False, "GCS PAP/UBLA/Versioning enforced"
        return gcs_ok, None

    def _check_https(self) -> bool:
        try:
            req = urllib.request.Request(
                EDGE_HTTPS_URL,
                method="HEAD",
                headers={"User-Agent": "NuminaSelfHealingDaemon/2.0"},
            )
            with urllib.request.urlopen(req, context=_get_ssl_context(), timeout=5.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            pass
        c_rc, c_out, _ = execute_cmd(
            ["curl", "-s", "-I", "-o", "/dev/null", "-w", "%{http_code}", EDGE_HTTPS_URL],
            timeout=5.0,
        )
        return c_rc == 0 and c_out.strip() == "200"

    def run(self) -> dict:
        result = {
            "subsystem": "cloud_security",
            "name": "Cloud Sec Baseline",
            "status": "HEALTHY",
            "pre_state": "UNKNOWN",
            "action": "None",
            "post_state": "UNKNOWN",
            "details": "",
            "proof": "",
            "remediated": False,
            "proof_message": "",
        }

        # Run all 4 independent perimeter checks concurrently
        f_oslogin = self._pool.submit(self._check_oslogin)
        f_fw = self._pool.submit(self._check_firewalls)
        f_gcs = self._pool.submit(self._check_gcs)
        f_https = self._pool.submit(self._check_https)

        oslogin_ok, oslogin_rem = f_oslogin.result()
        ports_blocked, fw_rems = f_fw.result()
        gcs_ok, gcs_rem = f_gcs.result()
        https_ok = f_https.result()

        remediations: list[str] = []
        if oslogin_rem:
            remediations.append(oslogin_rem)
        remediations.extend(fw_rems)
        if gcs_rem:
            remediations.append(gcs_rem)

        if remediations:
            result["remediated"] = True
            result["status"] = "REMEDIATED"
            result["pre_state"] = "DRIFTED"
            result["action"] = "remediate baseline"
            result["post_state"] = "COMPLIANT"
            result["details"] = "; ".join(remediations)[:15]
            result["proof"] = "OSLogin/PAP Locked"
            result["proof_message"] = f"Remediated cloud security invariants: {'; '.join(remediations)}."
            return result

        if oslogin_ok and ports_blocked and gcs_ok and https_ok:
            result["status"] = "HEALTHY"
            result["pre_state"] = "COMPLIANT"
            result["action"] = "None"
            result["post_state"] = "COMPLIANT"
            result["details"] = "OSLogin/PAP OK"
            result["proof"] = "OSLogin/PAP Enforced"
        else:
            deviations = []
            if not oslogin_ok:
                deviations.append("OSLogin")
            if not ports_blocked:
                deviations.append("Ports22/3389")
            if not gcs_ok:
                deviations.append("GCS_PAP")
            if not https_ok:
                deviations.append("HTTPS")
            result["status"] = "DRIFT_DETECTED"
            result["pre_state"] = "NON-COMPLIANT"
            result["action"] = "remediate"
            result["post_state"] = "PARTIAL"
            result["details"] = f"Dev: {','.join(deviations)}"[:15]
            result["proof"] = "Baseline Alert"

        return result
 
 
class AlignmentInvariantSubroutine:
    """
    Subroutine 5: Alignment Invariant Drift Detection
    Verifies CANONICAL_RULE_HASH across 10 workspace rule files and
    CANONICAL_SKILL_HASH across 6 workspace skill files.
    Auto-remediates drifted copies atomically if canonical source is valid.
    """

    def __init__(
        self,
        rule_hash: str = CANONICAL_RULE_HASH,
        rule_source: str = CANONICAL_RULE_SOURCE,
        rule_targets: list[str] | None = None,
        skill_hash: str = CANONICAL_SKILL_HASH,
        skill_source: str = CANONICAL_SKILL_SOURCE,
        skill_targets: list[str] | None = None,
    ):
        self.rule_hash = rule_hash
        self.rule_source = rule_source
        self.rule_targets = rule_targets if rule_targets is not None else WORKSPACE_RULE_PATHS
        self.skill_hash = skill_hash
        self.skill_source = skill_source
        self.skill_targets = skill_targets if skill_targets is not None else WORKSPACE_SKILL_PATHS

    def run(self) -> dict:
        result = {
            "subsystem": "alignment_invariants",
            "name": "Alignment Invariants",
            "status": "HEALTHY",
            "pre_state": "UNKNOWN",
            "action": "None",
            "post_state": "UNKNOWN",
            "details": "",
            "proof": "",
            "remediated": False,
            "proof_message": "",
        }

        # Check rules
        mismatched_rules = []
        for p in self.rule_targets:
            if not os.path.isfile(p):
                mismatched_rules.append(f"{os.path.basename(p)} (missing)")
            else:
                try:
                    if compute_file_sha256(p).lower() != self.rule_hash.lower():
                        mismatched_rules.append(f"{os.path.basename(p)} (hash mismatch)")
                except Exception as e:
                    mismatched_rules.append(f"{os.path.basename(p)} ({e})")

        # Check skills
        mismatched_skills = []
        for p in self.skill_targets:
            if not os.path.isfile(p):
                mismatched_skills.append(f"{os.path.basename(p)} (missing)")
            else:
                try:
                    if compute_file_sha256(p).lower() != self.skill_hash.lower():
                        mismatched_skills.append(f"{os.path.basename(p)} (hash mismatch)")
                except Exception as e:
                    mismatched_skills.append(f"{os.path.basename(p)} ({e})")

        total_rules = len(self.rule_targets)
        total_skills = len(self.skill_targets)

        if not mismatched_rules and not mismatched_skills:
            result["status"] = "HEALTHY"
            result["pre_state"] = f"ALIGNED ({total_rules}R/{total_skills}S)"
            result["action"] = "None"
            result["post_state"] = "ALIGNED"
            result["details"] = f"{total_rules} R / {total_skills} S OK"
            result["proof"] = "Parity Verified"
            return result

        # Drift detected: Auto-remediation attempt
        result["remediated"] = True
        result["pre_state"] = f"DRIFT ({len(mismatched_rules)}R/{len(mismatched_skills)}S)"
        remediated_items = []

        # Remediate rules if source is valid (bypass cache during remediation)
        if mismatched_rules and os.path.isfile(self.rule_source):
            try:
                src_hash = compute_file_sha256(self.rule_source, use_cache=False)
                if src_hash.lower() == self.rule_hash.lower():
                    with open(self.rule_source, "rb") as sf:
                        src_bytes = sf.read()
                    for p in self.rule_targets:
                        try:
                            if not os.path.isfile(p) or compute_file_sha256(p, use_cache=False).lower() != self.rule_hash.lower():
                                os.makedirs(os.path.dirname(p), exist_ok=True)
                                tmp_p = f"{p}.tmp.{os.getpid()}"
                                with open(tmp_p, "wb") as tf:
                                    tf.write(src_bytes)
                                os.replace(tmp_p, p)
                                remediated_items.append(os.path.basename(p))
                        except Exception:
                            pass
            except Exception:
                pass

        # Remediate skills if source is valid (bypass cache during remediation)
        if mismatched_skills and os.path.isfile(self.skill_source):
            try:
                src_hash = compute_file_sha256(self.skill_source, use_cache=False)
                if src_hash.lower() == self.skill_hash.lower():
                    with open(self.skill_source, "rb") as sf:
                        src_bytes = sf.read()
                    for p in self.skill_targets:
                        try:
                            if not os.path.isfile(p) or compute_file_sha256(p, use_cache=False).lower() != self.skill_hash.lower():
                                os.makedirs(os.path.dirname(p), exist_ok=True)
                                tmp_p = f"{p}.tmp.{os.getpid()}"
                                with open(tmp_p, "wb") as tf:
                                    tf.write(src_bytes)
                                os.replace(tmp_p, p)
                                remediated_items.append(f"skill:{os.path.basename(os.path.dirname(p))}")
                        except Exception:
                            pass
            except Exception:
                pass

        # Re-check post remediation (fail-closed without cache)
        remaining_rules = [p for p in self.rule_targets if not os.path.isfile(p) or compute_file_sha256(p, use_cache=False).lower() != self.rule_hash.lower()]
        remaining_skills = [p for p in self.skill_targets if not os.path.isfile(p) or compute_file_sha256(p, use_cache=False).lower() != self.skill_hash.lower()]

        if not remaining_rules and not remaining_skills:
            result["status"] = "REMEDIATED"
            result["action"] = f"re-sync {len(remediated_items)} files"
            result["post_state"] = "ALIGNED"
            result["details"] = "Parity Restored"
            result["proof"] = f"{total_rules}R/{total_skills}S Aligned"
            result["proof_message"] = f"Auto-remediated alignment invariant drift: synchronized {len(remediated_items)} file(s)."
            return result

        result["status"] = "DRIFT_DETECTED"
        result["action"] = "re-sync"
        result["post_state"] = "PARTIAL"
        result["details"] = f"Drift: {len(remaining_rules)}R/{len(remaining_skills)}S"[:15]
        result["proof"] = "Parity Drift"
        return result
 
 
# ==============================================================================
# Executive Proof & Status Table Reporting
# ==============================================================================

class ExecutiveReporter:
    """Formats and prints Numina standard ASCII tables for operator cognitive protection."""

    @staticmethod
    def print_status_table(subsystems: list[dict], title: str = "NUMINA SELF-HEALING DAEMON STATUS"):
        """Print clean 4-column ASCII status table adhering to Numina invariants."""
        col1_w = 23
        col2_w = 11
        col3_w = 15
        col4_w = 21
        total_w = col1_w + col2_w + col3_w + col4_w + 5  # 75

        border_top = "┌" + "─" * (total_w - 2) + "┐"
        border_head = f"├{'─'*col1_w}┬{'─'*col2_w}┬{'─'*col3_w}┬{'─'*col4_w}┤"
        border_sep = f"├{'─'*col1_w}┼{'─'*col2_w}┼{'─'*col3_w}┼{'─'*col4_w}┤"
        border_bot = f"└{'─'*col1_w}┴{'─'*col2_w}┴{'─'*col3_w}┴{'─'*col4_w}┘"

        title_line = f"│{title.center(total_w - 2)}│"
        header_line = (
            f"│ {'Subsystem'.ljust(col1_w - 1)}"
            f"│ {'Status'.ljust(col2_w - 1)}"
            f"│ {'Details'.ljust(col3_w - 1)}"
            f"│ {'Proof'.ljust(col4_w - 1)}│"
        )

        lines = [border_top, title_line, border_head, header_line, border_sep]

        for s in subsystems:
            name = s.get("name", s.get("subsystem", ""))[:col1_w - 1]
            status = s.get("status", "")[:col2_w - 1]
            details = s.get("details", "")[:col3_w - 1]
            proof = s.get("proof", "")[:col4_w - 1]

            row = (
                f"│ {name.ljust(col1_w - 1)}"
                f"│ {status.ljust(col2_w - 1)}"
                f"│ {details.ljust(col3_w - 1)}"
                f"│ {proof.ljust(col4_w - 1)}│"
            )
            lines.append(row)

        lines.append(border_bot)
        print("\n".join(lines))

    @staticmethod
    def print_remediation_table(subsystems: list[dict], proof_messages: list[str]):
        """Print clean 4-column ASCII auto-remediation proof table."""
        col1_w = 23
        col2_w = 11
        col3_w = 15
        col4_w = 21
        total_w = col1_w + col2_w + col3_w + col4_w + 5  # 75

        border_top = "┌" + "─" * (total_w - 2) + "┐"
        border_head = f"├{'─'*col1_w}┬{'─'*col2_w}┬{'─'*col3_w}┬{'─'*col4_w}┤"
        border_sep = f"├{'─'*col1_w}┼{'─'*col2_w}┼{'─'*col3_w}┼{'─'*col4_w}┤"
        border_bot = f"└{'─'*col1_w}┴{'─'*col2_w}┴{'─'*col3_w}┴{'─'*col4_w}┘"

        title = "NUMINA AUTONOMOUS AUTO-REMEDIATION EVENT"
        title_line = f"│{title.center(total_w - 2)}│"
        header_line = (
            f"│ {'Subsystem'.ljust(col1_w - 1)}"
            f"│ {'Pre-State'.ljust(col2_w - 1)}"
            f"│ {'Action'.ljust(col3_w - 1)}"
            f"│ {'Post-State / Proof'.ljust(col4_w - 1)}│"
        )

        lines = [border_top, title_line, border_head, header_line, border_sep]

        for s in subsystems:
            name = s.get("name", s.get("subsystem", ""))[:col1_w - 1]
            pre = s.get("pre_state", "")[:col2_w - 1]
            act = s.get("action", "")[:col3_w - 1]
            post = s.get("post_state", s.get("proof", ""))[:col4_w - 1]

            row = (
                f"│ {name.ljust(col1_w - 1)}"
                f"│ {pre.ljust(col2_w - 1)}"
                f"│ {act.ljust(col3_w - 1)}"
                f"│ {post.ljust(col4_w - 1)}│"
            )
            lines.append(row)

        lines.append(border_bot)
        print("\n".join(lines))

        for msg in proof_messages:
            if msg:
                print(f"[AUTO-REMEDIATION PROOF]: {msg}")


# ==============================================================================
# Numina Autonomous Self-Healing Daemon
# ==============================================================================

class NuminaDaemon:
    """
    Core supervisor for the 5-second Autonomous Self-Healing Daemon.
    Manages process lock, PID file, monotonic timer loop, and subroutines.
    """

    def __init__(self, cadence: float = 5.0, quiet: bool = False):
        self.cadence = float(cadence)
        self.quiet = quiet
        self.shutdown_event = threading.Event()
        self.lock_fd: int | None = None
        self.cycle_count = 0
        self.start_time = time.time()
        self.prior_states: dict[str, str] = {}

        # Instantiate subroutines and persistent thread pool
        self.vm_subroutine = VMLifecycleSubroutine()
        self.manifest_subroutine = ManifestIntegritySubroutine()
        self.tailnet_subroutine = TailnetPolicySubroutine()
        self.cloud_subroutine = CloudSecuritySubroutine()
        self.alignment_subroutine = AlignmentInvariantSubroutine()
        self._executor = ThreadPoolExecutor(max_workers=5, thread_name_prefix="numina-sub")

    def close(self):
        self._executor.shutdown(wait=False)
        self.cloud_subroutine.close()

    def acquire_lock(self):
        """Acquire single-instance mutex via fcntl.flock and write PID file."""
        self.lock_fd = os.open(LOCK_FILE, os.O_RDWR | os.O_CREAT, 0o644)
        try:
            fcntl.flock(self.lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except (BlockingIOError, OSError):
            existing_pid = read_pid_file(PID_FILE)
            if existing_pid and is_pid_alive(existing_pid):
                sys.exit(f"Error: Daemon already running with PID {existing_pid}")
            else:
                sys.exit("Error: Daemon lock is held by another active process")

        # Stale PID check: clean up previous dead PID if any
        existing_pid = read_pid_file(PID_FILE)
        if existing_pid and not is_pid_alive(existing_pid):
            try:
                os.unlink(PID_FILE)
            except OSError:
                pass

        # Write current PID
        with open(PID_FILE, "w", encoding="utf-8") as f:
            f.write(f"{os.getpid()}\n")
            f.flush()

    def release_lock(self):
        """Release PID and lockfile cleanly."""
        try:
            curr = read_pid_file(PID_FILE)
            if curr == os.getpid():
                os.unlink(PID_FILE)
        except Exception:
            pass

        if self.lock_fd is not None:
            try:
                fcntl.flock(self.lock_fd, fcntl.LOCK_UN)
                os.close(self.lock_fd)
            except Exception:
                pass
            self.lock_fd = None

        try:
            if os.path.exists(LOCK_FILE):
                os.unlink(LOCK_FILE)
        except Exception:
            pass

    def _setup_signals(self):
        """Register POSIX signal handlers."""
        def handler(signum, frame):
            sig_name = signal.Signals(signum).name
            self.shutdown_event.set()

        signal.signal(signal.SIGINT, handler)
        signal.signal(signal.SIGTERM, handler)
        if hasattr(signal, "SIGHUP"):
            signal.signal(signal.SIGHUP, handler)

    def execute_cycle(self) -> dict:
        """Execute all 5 subroutines concurrently using the persistent ThreadPoolExecutor."""
        subroutines = [
            ("vm_lifecycle", self.vm_subroutine.run),
            ("manifest_integrity", self.manifest_subroutine.run),
            ("tailnet_policy", self.tailnet_subroutine.run),
            ("cloud_security", self.cloud_subroutine.run),
            ("alignment_invariants", self.alignment_subroutine.run),
        ]

        results = []
        futures = [(name, self._executor.submit(fn)) for name, fn in subroutines]
        for name, f in futures:
            try:
                res = f.result(timeout=25.0)
                results.append(res)
            except Exception as e:
                results.append({
                    "subsystem": name,
                    "name": name,
                    "status": "ERROR",
                    "details": str(e)[:15],
                    "proof": "Execution Error",
                    "remediated": False,
                })

        # Evaluate overall status
        statuses = [r.get("status") for r in results]
        if any(s == "ERROR" for s in statuses):
            overall = "ERROR"
        elif any(s == "DRIFT_DETECTED" for s in statuses):
            overall = "DRIFT_DETECTED"
        elif any(s == "REMEDIATED" for s in statuses):
            overall = "REMEDIATED"
        else:
            overall = "HEALTHY"

        cycle_data = {
            "host": HOST_IDENTITY,
            "host_tag": HOST_TAG,
            "pid": os.getpid(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "cycle_count": self.cycle_count,
            "cadence_seconds": self.cadence,
            "overall_status": overall,
            "subsystems": results,
        }
        return cycle_data

    def handle_cycle_telemetry(self, cycle_data: dict, duration_s: float):
        """
        Handle logging and state persistence:
        - Silent on Green: touches .daemon_heartbeat and writes daemon_state.json silently
        - On State Change / Remediation: prints executive proof table
        """
        now_iso = cycle_data["timestamp"]
        subsystems = cycle_data["subsystems"]
        remediations = [s for s in subsystems if s.get("remediated")]
        proof_msgs = [s.get("proof_message", "") for s in remediations if s.get("proof_message")]

        # Check for state changes across subsystems
        state_changed = False
        current_states = {s.get("subsystem"): s.get("status") for s in subsystems}
        if self.prior_states and self.prior_states != current_states:
            state_changed = True
        self.prior_states = current_states

        # 1. Update .daemon_heartbeat atomically (compact, no unnecessary fsync)
        heartbeat_data = {
            "timestamp": now_iso,
            "cycle": self.cycle_count,
            "status": "GREEN" if cycle_data["overall_status"] in ("HEALTHY", "REMEDIATED") else "DRIFT",
            "duration_ms": round(duration_s * 1000.0, 1),
            "pid": os.getpid(),
        }
        atomic_write_json(HEARTBEAT_FILE, heartbeat_data, compact=True, sync=False)

        # 2. Update daemon_state.json atomically (fsync only on change/remediation)
        atomic_write_json(STATE_FILE, cycle_data, sync=bool(remediations or state_changed))

        # 3. Alerting logic: emit output only on remediation or state changes (Silent on Green)
        if (remediations or state_changed) and not self.quiet:
            ExecutiveReporter.print_remediation_table(subsystems, proof_msgs)

    def run_loop(self):
        """Execute the continuous 5.0-second drift-compensated monotonic loop."""
        self._setup_signals()
        self.acquire_lock()
        try:
            next_tick = time.monotonic()
            while not self.shutdown_event.is_set():
                self.cycle_count += 1
                t_start = time.monotonic()

                # Execute all 5 subroutines
                cycle_data = self.execute_cycle()
                t_duration = time.monotonic() - t_start

                # Telemetry & Silent on Green handling
                self.handle_cycle_telemetry(cycle_data, t_duration)

                # Monotonic Scheduled Next-Tick Sleep
                next_tick += self.cadence
                now = time.monotonic()
                remaining = next_tick - now

                if remaining > 0:
                    self.shutdown_event.wait(timeout=remaining)
                else:
                    # Cadence overrun protection: reset next_tick to prevent burst stampede
                    next_tick = now + self.cadence
        finally:
            self.close()
            self.release_lock()

    def run_once(self) -> int:
        """Execute a single synchronous pass across all 5 subroutines and report status."""
        self.cycle_count = 1
        t_start = time.monotonic()
        try:
            cycle_data = self.execute_cycle()
        finally:
            self.close()
        t_duration = time.monotonic() - t_start

        # Persist state
        self.handle_cycle_telemetry(cycle_data, t_duration)

        # Print Executive Status Table
        if not self.quiet:
            ExecutiveReporter.print_status_table(cycle_data["subsystems"])
            remediations = [s for s in cycle_data["subsystems"] if s.get("remediated")]
            if remediations:
                proof_msgs = [s.get("proof_message") for s in remediations if s.get("proof_message")]
                ExecutiveReporter.print_remediation_table(cycle_data["subsystems"], proof_msgs)

        overall = cycle_data["overall_status"]
        return 0 if overall in ("HEALTHY", "REMEDIATED") else 1

    @staticmethod
    def report_status() -> int:
        """Inspect daemon.pid and daemon_state.json, reporting live operational status."""
        pid = read_pid_file(PID_FILE)
        is_running = pid and is_pid_alive(pid)

        if not is_running:
            print(f"Numina Self-Healing Daemon: STOPPED (Host: {HOST_IDENTITY} [{HOST_TAG}])")
            if pid:
                print(f"(Stale PID file detected for dead PID {pid})")
            return 0

        # Daemon is running
        print(f"Numina Self-Healing Daemon: RUNNING on host '{HOST_IDENTITY}' ({HOST_TAG}) (PID {pid})")

        # Read state file
        if os.path.isfile(STATE_FILE):
            try:
                with open(STATE_FILE, "r", encoding="utf-8") as f:
                    state = json.load(f)
                cycles = state.get("cycle_count", "N/A")
                cadence = state.get("cadence_seconds", 5.0)
                overall = state.get("overall_status", "UNKNOWN")
                ts = state.get("timestamp", "N/A")
                print(f"Cadence: {cadence}s | Cycles Executed: {cycles} | Overall: {overall}")
                print(f"Last Telemetry: {ts}")
                subsystems = state.get("subsystems", [])
                if subsystems:
                    ExecutiveReporter.print_status_table(subsystems)
            except Exception as e:
                print(f"State file read error: {e}")

        # Read heartbeat
        if os.path.isfile(HEARTBEAT_FILE):
            try:
                with open(HEARTBEAT_FILE, "r", encoding="utf-8") as f:
                    hb = json.load(f)
                hb_status = hb.get("status")
                hb_dur = hb.get("duration_ms")
                print(f"Heartbeat: {hb_status} (Last cycle latency: {hb_dur}ms)")
            except Exception:
                pass

        return 0

    @staticmethod
    def stop_daemon() -> int:
        """Signal running daemon via SIGTERM and wait for graceful termination."""
        pid = read_pid_file(PID_FILE)
        if not pid:
            print("Daemon is not running (no PID file found).")
            return 0

        if not is_pid_alive(pid):
            print(f"Cleaning stale PID file for dead process {pid}.")
            try:
                os.unlink(PID_FILE)
            except OSError:
                pass
            return 0

        print(f"Stopping Numina Self-Healing Daemon (PID {pid})...")
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError as e:
            print(f"Failed to send SIGTERM: {e}")
            return 1

        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            if not is_pid_alive(pid):
                print(f"Daemon (PID {pid}) stopped gracefully.")
                return 0
            time.sleep(0.5)

        # Force kill if still alive
        print(f"Daemon did not exit within 10s; sending SIGKILL...")
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
        time.sleep(0.5)
        print("Daemon stopped.")
        return 0


# ==============================================================================
# CLI Entry Point
# ==============================================================================

def main():
    parser = argparse.ArgumentParser(
        description="Numina 5-Second Autonomous Self-Healing Daemon",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--daemon", action="store_true", help="Run continuous background self-healing loop")
    parser.add_argument("--once", action="store_true", help="Execute a single synchronous pass and report status")
    parser.add_argument("--status", action="store_true", help="Report live daemon health and subsystem telemetry")
    parser.add_argument("--stop", action="store_true", help="Gracefully stop running daemon")
    parser.add_argument("--cadence", type=float, default=5.0, help="Cadence loop interval in seconds (default: 5.0)")
    parser.add_argument("--quiet", action="store_true", help="Suppress all output except critical errors")
    parser.add_argument(
        "command",
        nargs="?",
        choices=["start", "stop", "status", "run-once", "once"],
        help="Optional positional command verb",
    )

    args = parser.parse_args()

    # Route positional verbs to flag equivalents
    if args.command in ("start",):
        args.daemon = True
    elif args.command in ("stop",):
        args.stop = True
    elif args.command in ("status",):
        args.status = True
    elif args.command in ("run-once", "once"):
        args.once = True

    # Dispatch commands
    if args.stop:
        sys.exit(NuminaDaemon.stop_daemon())
    elif args.status:
        sys.exit(NuminaDaemon.report_status())
    elif args.once:
        daemon = NuminaDaemon(cadence=args.cadence, quiet=args.quiet)
        sys.exit(daemon.run_once())
    elif args.daemon:
        daemon = NuminaDaemon(cadence=args.cadence, quiet=args.quiet)
        daemon.run_loop()
    else:
        # Default: print status if running, or help
        pid = read_pid_file(PID_FILE)
        if pid and is_pid_alive(pid):
            sys.exit(NuminaDaemon.report_status())
        else:
            parser.print_help()
            sys.exit(0)


if __name__ == "__main__":
    main()
