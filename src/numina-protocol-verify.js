// numina-protocol-verify.js — verify-only Ed25519 over RFC 8785 canonical bytes.
//
// The authoritative signing key (SKOTT34-Ed25519) is implemented here as a
// PINNED PUBLIC KEY, loaded from numina-protocol.json. This module VERIFIES
// signatures against it. It NEVER signs: there is no private key in this
// codebase, no signing function, and no code path that creates one. Muse
// holds no SKOTT34-Ed25519 private key; signing is the owner's act alone.
//
// The pinned keys are self-checked at load: the Authority SPKI SHA-256 is
// recomputed from the PEM and the Guardian SPKI SHA-256 is recomputed from
// the raw public key (Ed25519 SPKI DER = fixed 12-byte prefix + 32-byte raw
// key). A mismatch fails loudly instead of verifying against a wrong key.
//
// Canonical bytes come from RFC 8785 (JCS) via the `canonicalize` package.
// Ed25519 verification and SHA-256 come from @noble/curves and @noble/hashes.
//
// STRICT VERIFICATION (AgentTrust profile, draft-durga-agenttrust-trace-
// verification-01 §3-§4, §6; failure class: GHSA-6889-vf6x-f3g5 /
// CVE-2026-125335, node-forge ed25519.verify() accepting small-order public
// keys). The library default (@noble/curves ed25519.verify, ZIP-215 mode)
// ACCEPTS the forgeries below — probed 2026-11-20 against @noble/curves
// 2.4.0 — so this module enforces the strict rules itself, before calling
// the library, and never relies on the library's permissive defaults:
//   * unpadded base64url with zero trailing pad bits (decodeStrictBase64url);
//   * non-canonical (y >= p) and small-order public keys and R values are
//     rejected, as is any signature with non-canonical S >= L
//     (decodeStrictEd25519Point / validateEd25519SignatureBytes);
//   * trust bundles must not contain private JWK material (any 'd', 'p',
//     'q', 'dp', 'dq', 'qi', 'oth' member) (validateTrustBundle);
//   * the JCS pre-image parser rejects duplicate object members and lone
//     UTF-16 surrogates (parseStrictJson); canonicalBytes rejects lone
//     surrogates, non-finite numbers, and non-JSON values in live objects.
// Every rejection is fail-closed: verifySignature returns false, the
// validators throw.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import canonicalize from 'canonicalize';
import { defaultMetrology } from './numina-metrology.js';
import { verifyNtpv5Attestation } from './numina-ntpv5-attestation.js';
// Canonical home for the strict Ed25519 helpers is src/core.js: that file
// MUST stay dependency-free for the Worker build (scripts/build.mjs
// concatenates it, stripping imports), so the direction can only ever be
// this way — this module delegates to core.js, never the reverse.
// decodeStrictBase64url, decodeJwkPublicKey, validateEd25519SignatureBytes,
// parseStrictJson and the Ed25519 constants below ARE core.js's
// implementations, re-exported here so existing import sites keep working.
// decodeStrictEd25519Point is the one exception: it is the thin adapter
// above (core.js validation + noble Point construction), because callers
// expect the noble Point return type — the rules still live in core.js.
import {
  decodeStrictBase64url,
  decodeStrictEd25519Point as decodeStrictEd25519PointCanonical,
  decodeJwkPublicKey,
  parseStrictJson,
  validateEd25519SignatureBytes,
  ED25519_FIELD_PRIME_P,
  ED25519_GROUP_ORDER_L,
  PRIVATE_JWK_MEMBERS,
} from './core.js';
export {
  decodeStrictBase64url,
  decodeJwkPublicKey,
  parseStrictJson,
  validateEd25519SignatureBytes,
  ED25519_FIELD_PRIME_P,
  ED25519_GROUP_ORDER_L,
  PRIVATE_JWK_MEMBERS,
};

const PROTOCOL_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'numina-protocol.json');

// Ed25519 SPKI DER prefix: SEQUENCE (30 2a) + AlgorithmIdentifier
// (30 05 06 03 2b 65 70) + BIT STRING (03 21 00), then the 32-byte raw key.
const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

export function loadProtocol(path = PROTOCOL_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function hex(bytes) {
  return Buffer.from(bytes).toString('hex');
}

export function unhex(text) {
  if (typeof text !== 'string' || !/^[0-9a-fA-F]+$/.test(text) || text.length % 2 !== 0) {
    throw new Error('expected an even-length hex string');
  }
  return new Uint8Array(Buffer.from(text, 'hex'));
}

// ---------------------------------------------------------------------------
// Strict verification (AgentTrust checklist). See the module header.
// ---------------------------------------------------------------------------

// Strict Ed25519 helpers: the canonical implementation lives in
// src/core.js (see the import below). This module re-exports those
// names so existing import sites keep working unchanged.



/**
 * Strict Ed25519 point decoding — ADAPTER, not a second implementation.
 * Every rule (y < p, on-curve, re-encode equality, small-order, and
 * torsion-free) is enforced by src/core.js (the canonical home); this
 * function only adapts the validated bytes into the noble Edwards point
 * this module's callers expect. It returns the noble Point; core.js
 * returns the validated bytes. Both throw the same messages.
 */
export function decodeStrictEd25519Point(bytes) {
  decodeStrictEd25519PointCanonical(bytes);
  return ed25519.Point.fromBytes(bytes, false);
}


/**
 * Validate a JWK trust bundle ({ keys: [...] }) under the AgentTrust
 * rules: the bundle must be an object with a non-empty `keys` array and
 * every key must pass decodeJwkPublicKey (no private material, strict
 * base64url, canonical torsion-free Ed25519 point). Returns
 * { ok, keys, reason }: keys is the list of raw public keys as lowercase
 * hex when ok, otherwise []. Never throws; a malformed bundle is a
 * fail-closed { ok: false }.
 */
export function validateTrustBundle(bundle) {
  if (bundle === null || typeof bundle !== 'object' || Array.isArray(bundle)) {
    return { ok: false, keys: [], reason: 'trust bundle must be an object' };
  }
  if (!Array.isArray(bundle.keys) || bundle.keys.length === 0) {
    return { ok: false, keys: [], reason: 'trust bundle has no keys' };
  }
  const keys = [];
  for (let i = 0; i < bundle.keys.length; i++) {
    try {
      keys.push(hex(decodeJwkPublicKey(bundle.keys[i])));
    } catch (error) {
      return { ok: false, keys: [], reason: `trust bundle key ${i}: ${error.message}` };
    }
  }
  return { ok: true, keys, reason: 'trust bundle is valid' };
}


function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= str.length || str.charCodeAt(i + 1) < 0xdc00 || str.charCodeAt(i + 1) > 0xdfff) {
        return true;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

// Fail-closed walk of a live JS value before canonicalization: the
// `canonicalize` package already throws on lone surrogates and
// non-finite numbers, but it silently DROPS undefined members, so a
// payload carrying undefined / function / symbol / bigint values would
// canonicalize as if those members were absent. Reject them here, and
// reject cyclic values outright.
function assertJsonValue(value, seen = new Set()) {
  if (value === null) return;
  const t = typeof value;
  if (t === 'string') {
    if (hasLoneSurrogate(value)) throw new Error('payload string contains a lone surrogate');
    return;
  }
  if (t === 'number') {
    if (!Number.isFinite(value)) throw new Error('payload number is not finite');
    return;
  }
  if (t === 'boolean') return;
  if (t === 'object') {
    if (seen.has(value)) throw new Error('payload has a cyclic reference');
    seen.add(value);
    try {
      if (Object.getOwnPropertySymbols(value).length > 0) {
        throw new Error('payload has symbol-keyed properties');
      }
      if (Array.isArray(value)) {
        for (const element of value) assertJsonValue(element, seen);
      } else {
        for (const key of Object.keys(value)) {
          if (hasLoneSurrogate(key)) throw new Error('payload member name contains a lone surrogate');
          assertJsonValue(value[key], seen);
        }
      }
    } finally {
      seen.delete(value);
    }
    return;
  }
  throw new Error(`payload is not JSON-canonicalizable (found ${t})`);
}

/** RFC 8785 (JCS) canonical bytes of a JSON value. */
export function canonicalBytes(payload) {
  assertJsonValue(payload);
  const text = canonicalize(payload);
  if (typeof text !== 'string') throw new Error('payload is not JSON-canonicalizable');
  return new TextEncoder().encode(text);
}

/**
 * RFC 8785 (JCS) canonical bytes of a raw JSON text: parse it strictly
 * (duplicate members and lone surrogates rejected) and canonicalize the
 * result. Throws on any violation. This is the entry point for signed
 * payloads that arrive as text; never JSON.parse them first.
 */
export function canonicalBytesFromJsonText(text) {
  return canonicalBytes(parseStrictJson(text));
}

/** SPKI DER bytes for an Ed25519 raw public key (32 bytes). */
export function spkiDerFromRaw(rawPublicKey) {
  const raw = rawPublicKey instanceof Uint8Array ? rawPublicKey : unhex(rawPublicKey);
  if (raw.length !== 32) throw new Error('Ed25519 public key must be 32 bytes');
  const der = new Uint8Array(ED25519_SPKI_PREFIX.length + 32);
  der.set(ED25519_SPKI_PREFIX, 0);
  der.set(raw, ED25519_SPKI_PREFIX.length);
  return der;
}

/** SHA-256 of the SPKI DER encoding, hex — the keypin. */
export function spkiSha256Hex(rawPublicKey) {
  return hex(sha256(spkiDerFromRaw(rawPublicKey)));
}

/** Decode a PEM SPKI public key ("-----BEGIN PUBLIC KEY-----") to DER bytes. */
export function pemToDer(pem) {
  const body = String(pem)
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  return new Uint8Array(Buffer.from(body, 'base64'));
}

/**
 * Verify the pinned keys in numina-protocol.json against each other.
 * Authority: the PEM must decode to the SPKI DER built from the pinned raw
 * key, its SHA-256 must equal the pinned SPKI hash, and the PEM tail must
 * equal the pinned raw key. Guardian: the SPKI hash rebuilt from the pinned
 * raw key must equal the pinned SPKI hash.
 * Returns { authority, guardian, details } — both booleans must be true.
 */
export function verifyPinnedKeys(protocol = loadProtocol()) {
  const a = protocol.authority;
  const g = protocol.guardian;
  const authorityDer = pemToDer(a.pem);
  const authorityRebuilt = spkiDerFromRaw(a.rawPublicKey);
  const authorityPemTailMatches =
    hex(authorityDer.slice(-32)) === a.rawPublicKey.toLowerCase();
  const authorityDerMatches =
    hex(authorityDer) === hex(authorityRebuilt);
  const authorityHashMatches =
    hex(sha256(authorityDer)) === a.spkiSha256.toLowerCase();
  const authority = authorityPemTailMatches && authorityDerMatches && authorityHashMatches;
  const guardianHashMatches =
    spkiSha256Hex(g.rawPublicKey) === g.spkiSha256.toLowerCase();
  const guardian = guardianHashMatches;
  return {
    authority,
    guardian,
    details: {
      authorityPemTailMatches,
      authorityDerMatches,
      authorityHashMatches,
      guardianHashMatches,
    },
  };
}

function toSignatureBytes(signature) {
  if (signature instanceof Uint8Array) return signature;
  return unhex(signature);
}

/**
 * Verify one Ed25519 signature over the RFC 8785 canonical bytes of a
 * payload, against a raw public key (hex or bytes). Returns true/false;
 * malformed keys or signatures verify as false, they do not throw.
 * Strict (AgentTrust §4/§6.2): before the library sees anything, the
 * public key must be a canonical, torsion-free point and the signature
 * must have a canonical, torsion-free R and S < L — the library's
 * ZIP-215 default would otherwise accept small-order-key forgeries
 * (GHSA-6889-vf6x-f3g5) and small-order-R forgeries. The library is
 * also called with { zip215: false } as defense in depth.
 * Telemetry only: the canonical byte count is recorded and the verify
 * is counted on `meter` (default: the module default meter). Counting
 * never changes the result.
 */
export function verifySignature({ publicKey, signature, payload, meter = defaultMetrology }) {
  let pub;
  let sig;
  try {
    pub = publicKey instanceof Uint8Array ? publicKey : unhex(publicKey);
    sig = toSignatureBytes(signature);
    if (pub.length !== 32 || sig.length !== 64) return false;
    decodeStrictEd25519Point(pub);
    validateEd25519SignatureBytes(sig);
  } catch {
    return false;
  }
  let bytes;
  try {
    bytes = canonicalBytes(payload);
  } catch {
    return false;
  }
  meter.recordCanonical(bytes.length);
  let ok = false;
  try {
    ok = ed25519.verify(sig, bytes, pub, { zip215: false });
  } catch {
    ok = false;
  }
  meter.record('ed25519Verify');
  return ok;
}

/**
 * Verify one Ed25519 signature supplied as a strict unpadded base64url
 * string (AgentTrust §6.2: 64 raw signature bytes, unpadded base64url
 * with zero trailing pad bits) over the RFC 8785 canonical bytes of a
 * payload. Padded input, non-zero trailing pad bits, or any other
 * strict-decoding failure verifies as false. The public key follows
 * the same hex-or-bytes rule as verifySignature.
 */
export function verifyBase64urlSignature({ publicKey, signature, payload, meter = defaultMetrology }) {
  let sig;
  try {
    sig = decodeStrictBase64url(signature);
  } catch {
    return false;
  }
  return verifySignature({ publicKey, signature: sig, payload, meter });
}

/** Verify a signature as the Authority (Samuel J. Kott, SKOTT34-Ed25519). */
export function verifyAuthoritySignature(signature, payload, protocol = loadProtocol(), meter = defaultMetrology) {
  return verifySignature({
    publicKey: protocol.authority.rawPublicKey,
    signature,
    payload,
    meter,
  });
}

/** Verify a signature as the Guardian (Numina, numina-guardian-ed25519). */
export function verifyGuardianSignature(signature, payload, protocol = loadProtocol(), meter = defaultMetrology) {
  return verifySignature({
    publicKey: protocol.guardian.rawPublicKey,
    signature,
    payload,
    meter,
  });
}

/**
 * The Genesis guardrail: a Murph record must name the pinned chain id and
 * genesis hash from numina-protocol.json. A record naming another chain, a
 * different genesis, or no chain at all is refused — it is not a record of
 * this chain, however good its signatures are. Accepts either flat fields
 * ({ chainId, genesis }) or nested ({ chain: { id, genesis } }) on the
 * record. Returns { ok, chainIdMatches, genesisMatches, reason }.
 * A protocol file with no pinned chain cannot pass the guardrail.
 */
export function checkGenesis(record, protocol = loadProtocol()) {
  const pinned = protocol.chain;
  if (!pinned || typeof pinned.id !== 'number' || typeof pinned.genesis !== 'string') {
    return { ok: false, chainIdMatches: false, genesisMatches: false, reason: 'no pinned chain in protocol' };
  }
  const nested = record && typeof record === 'object' ? record.chain : undefined;
  const chainId = record?.chainId ?? nested?.id;
  const genesis = record?.genesis ?? nested?.genesis;
  const chainIdMatches = chainId === pinned.id;
  const genesisMatches =
    typeof genesis === 'string' && genesis.toLowerCase() === pinned.genesis.toLowerCase();
  const ok = chainIdMatches && genesisMatches;
  return {
    ok,
    chainIdMatches,
    genesisMatches,
    reason: ok
      ? 'record names the pinned chain and genesis'
      : !chainIdMatches && !genesisMatches
        ? 'record does not name the pinned chain id or genesis'
        : !chainIdMatches
          ? 'record names the wrong chain id'
          : 'record names the wrong genesis',
  };
}

/**
 * The Murph check, step 3 in code: Authority and Guardian must have signed
 * the SAME record over the SAME RFC 8785 canonical payload. Returns
 * { authority, guardian, both, genesis, complete, canonicalBytesHex, oar }.
 * `complete` adds the Genesis guardrail: both signatures verify AND the
 * payload names the pinned chain id and genesis. A record that is signed
 * but not chain-bound is not complete.
 * `oar` is the OAR Phase 1 verdict (verifyOarPhase1, below): it is
 * reported separately and does NOT change `complete`, so legacy receipts
 * without Phase 1 fields still verify exactly as before. A relying party
 * that needs a committed outcome should require both `complete` and
 * `oar.ok` with `oar.outcomeClass === 'committed'`.
 * `ntpv5` is the NTPv5 two-level attestation verdict
 * (verifyNtpv5Attestation, numina-ntpv5-attestation.js): reported
 * separately and does NOT change `complete`, so legacy receipts without
 * the attestation field still verify exactly as before
 * (present: false, ok: true).
 */
export function verifyMurphRecord({ payload, authoritySignature, guardianSignature, meter = defaultMetrology }, protocol = loadProtocol()) {
  const authority = verifyAuthoritySignature(authoritySignature, payload, protocol, meter);
  const guardian = verifyGuardianSignature(guardianSignature, payload, protocol, meter);
  const genesis = checkGenesis(payload, protocol);
  // Telemetry only: the canonical bytes behind the reported hex are
  // measured like every other canonicalization this module performs.
  // A payload that cannot canonicalize (lone surrogate, non-finite
  // number, non-JSON value) is not complete, and the hex is null
  // instead of throwing.
  let canonicalBytesForHex = null;
  try {
    canonicalBytesForHex = canonicalBytes(payload);
    meter.recordCanonical(canonicalBytesForHex.length);
  } catch {
    canonicalBytesForHex = null;
  }
  return {
    authority,
    guardian,
    both: authority && guardian,
    genesis,
    complete: authority && guardian && genesis.ok && canonicalBytesForHex !== null,
    canonicalBytesHex: canonicalBytesForHex === null ? null : hex(canonicalBytesForHex),
    oar: verifyOarPhase1(payload),
    ntpv5: verifyNtpv5Attestation(payload.ntpv5_attestation, {
      rootPublicKey: protocol.authority.rawPublicKey,
    }),
  };
}

// ---------------------------------------------------------------------------
// OAR Phase 1 — commit-time authority re-check plus salted before/after
// state commitments (draft-malhotra-scitt-oar-00, ADAPTED to NCPS/MERF;
// evaluation: ~/workspace/your_files/numina-oar-commit-time-recheck-
// evaluation-2026-11-20.md, recommendation ADAPT, §3).
//
// Phase 1 is ADDITIVE fields inside the existing signed JCS payload —
// authorities[], authority_check, salted state_before / state_after /
// target_ref_commitment, outcome / outcome_class, reason codes — under
// the same Authority + Guardian signatures, the same pinned keys, and
// the same RFC 8785 canonicalization. No new envelope, no SCITT
// registration, no COSE encoding, no sealing service. Existing receipts
// without the fields still verify (verifyOarPhase1 reports present:
// false, ok: true, outcomeClass: 'unresolved').
//
// HONEST LIMIT — the re-check NARROWS but does NOT close the
// decision-to-commit window (OAR Security Considerations, "Window
// between re-check and commit", and evaluation §3.3). The residual
// window is t_commit − authority_check.checked_at: an authority revoked
// after checked_at and before the signatures are applied is NOT caught
// by this check. Only an ATOMIC re-check-and-commit closes it, and only
// where the system of record supports atomicity — IBM Quantum job
// retrieval is a read, not an atomic commit, so NCPS records the
// re-check as close to signing as possible and leaves both timestamps
// in the record so a relying party can judge the window. Any document
// or message claiming this re-check "closes" the window misstates the
// draft. Operational rule: recompute BEFORE the re-check; the re-check
// is the last check before signing; do not interleave a long recompute
// or a human round-trip between re-check and commit.
//
// Phase 2 (approval binding, OAR §5) is EXPLICITLY OUT OF SCOPE here.
// Nothing in this section implements it, and no field below claims to
// cover it. In particular no passkey/WebAuthn binding is recorded: an
// owner approval in NCPS today is an explicit instruction, recorded as
// a "mandate" authority whose digest binds the exact instruction text.
//
// Policy applied (evaluation §3.3, proposal — most restrictive wins):
// ANY authority not 'valid' at commit refuses the action. A conflict
// the policy did not allow is recorded with reason 'authority_conflict'.
// Precedence among authorities is relying-party policy (OAR §§1, 4.4);
// this module records the facts so the policy applied is checkable
// afterwards — it does not invent a precedence rule.
//
// Salted commitments (OAR §2): C(v, s) = D({"salt": s, "value": v}),
// D(x) = "sha256:" + hex(SHA-256(JCS(x))), s = 32 fresh random bytes,
// lowercase hex, NEVER reused across values. No amounts, account/payee
// identifiers, addresses, emails, or other personal data in clear in
// any statement — digests and commitments only. Salts and values are
// stored apart from the statements; deleting every copy of a salt and
// value leaves the commitment impossible to open while the statement
// still verifies (the erasure mechanism). A commitment whose salt is
// lost is permanently unopenable — that is the intended property, and
// also a data-loss mode if done accidentally.
//
// For a Bell/MERF verification the before/after commitments do NOT
// prove a state change happened — they prove WHAT WAS READ, WHEN, and
// that the after-read agrees with the before-read plus the retrieval
// (a stable read, evaluation §3.4). Do not present a Bell before/after
// pair as proof of a state change. A signed MERF record WITHOUT a
// confirmation read is 'unresolved' (executed without confirmation),
// not 'committed' — even though both signatures verify.
// ---------------------------------------------------------------------------

/** Authority statuses (OAR §4). */
export const OAR_AUTHORITY_STATUSES = Object.freeze([
  'valid', 'expired', 'revoked', 'invalid', 'unknown',
]);

/** Outcome classes (OAR §6.2). Only 'committed' means the change is known to have happened. */
export const OAR_OUTCOME_CLASSES = Object.freeze(['committed', 'refused', 'unresolved']);

/** Confirmation outcomes (OAR §6.2). */
export const OAR_OUTCOMES = Object.freeze(['confirmed', 'not_confirmed']);

/** Reason codes (OAR §7). Verifiers MUST treat unknown codes as opaque — never a failure. */
export const OAR_REASON_CODES = Object.freeze([
  'new_payee',
  'payee_details_changed',
  'identity_change_requires_approval',
  'velocity_exceeded',
  'system_unavailable',
  'rules_changed_since_decision',
  'outcome_differs_from_approval',
  'authority_revoked',
  'authority_expired',
  'authority_invalid',
  'authority_conflict',
  'outcome_missing',
  'outcome_mismatch',
]);

const OAR_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const OAR_SALT_RE = /^[0-9a-f]{64}$/;

/** OAR D(x): "sha256:" plus the lowercase hex SHA-256 of the JCS serialization of x. */
export function oarDigest(value) {
  return `sha256:${hex(sha256(canonicalBytes(value)))}`;
}

/** A fresh 32-byte salt, lowercase hex. One salt per committed value, never reused. */
export function oarRandomSalt() {
  return hex(randomBytes(32));
}

/**
 * OAR C(v, s) = D({"salt": s, "value": v}). The salt must be 64
 * lowercase hex characters (32 bytes). Throws on a malformed salt —
 * a commitment built on a short or reused salt is not a commitment.
 */
export function oarCommit(value, salt) {
  if (typeof salt !== 'string' || !OAR_SALT_RE.test(salt)) {
    throw new Error('OAR commitment salt must be 64 lowercase hex characters (32 bytes)');
  }
  return oarDigest({ salt, value });
}

/**
 * Check a disclosure (salt, value) against a commitment. Returns false
 * for a malformed commitment, a wrong value, or a wrong salt — it never
 * throws, so a bad disclosure is a failed check, not an exception.
 */
export function oarVerifyCommitment(commitment, value, salt) {
  try {
    if (typeof commitment !== 'string' || !OAR_DIGEST_RE.test(commitment)) return false;
    return oarCommit(value, salt) === commitment;
  } catch {
    return false;
  }
}

/**
 * OAR §4.2 set_digest: D({"v": 1, "purpose": "oar.authorities",
 * "authorities": A}). This names exactly the set the re-check covers;
 * any change to the set changes the digest.
 */
export function oarAuthoritySetDigest(authorities) {
  return oarDigest({ v: 1, purpose: 'oar.authorities', authorities });
}

const RFC3339_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Parse an RFC 3339 timestamp to epoch milliseconds, or null when malformed. Times are claims of the Issuer unless externally timestamped (OAR Security Considerations, "Time"). */
function oarParseTime(text) {
  if (typeof text !== 'string' || !RFC3339_RE.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Validate one authority-set entry (OAR §4): { type, issuer, digest,
 * not_before?, expires_at?, checked_at, status }. An authority
 * recorded as 'valid' MUST be inside its validity window at its
 * checked_at time. Returns { ok, reasons } — never throws.
 */
export function validateOarAuthorityEntry(entry, index = 0) {
  const reasons = [];
  const at = `authorities[${index}]`;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return { ok: false, reasons: [`${at} must be an object`] };
  }
  if (typeof entry.type !== 'string' || entry.type.length === 0) {
    reasons.push(`${at}.type must be a non-empty string`);
  }
  if (typeof entry.issuer !== 'string' || entry.issuer.length === 0) {
    reasons.push(`${at}.issuer must be a non-empty string`);
  }
  if (typeof entry.digest !== 'string' || !OAR_DIGEST_RE.test(entry.digest)) {
    reasons.push(`${at}.digest must be 'sha256:' plus 64 lowercase hex characters`);
  }
  const checkedAt = oarParseTime(entry.checked_at);
  if (checkedAt === null) {
    reasons.push(`${at}.checked_at must be an RFC 3339 timestamp`);
  }
  if (!OAR_AUTHORITY_STATUSES.includes(entry.status)) {
    reasons.push(`${at}.status must be one of ${OAR_AUTHORITY_STATUSES.join(', ')}`);
  }
  const notBefore = entry.not_before === undefined ? null : oarParseTime(entry.not_before);
  if (entry.not_before !== undefined && notBefore === null) {
    reasons.push(`${at}.not_before must be an RFC 3339 timestamp`);
  }
  const expiresAt = entry.expires_at === undefined ? null : oarParseTime(entry.expires_at);
  if (entry.expires_at !== undefined && expiresAt === null) {
    reasons.push(`${at}.expires_at must be an RFC 3339 timestamp`);
  }
  if (entry.status === 'valid' && checkedAt !== null) {
    if (notBefore !== null && checkedAt < notBefore) {
      reasons.push(`${at} recorded valid before its not_before`);
    }
    if (expiresAt !== null && checkedAt >= expiresAt) {
      reasons.push(`${at} recorded valid at or after its expires_at`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Validate a commit-time re-check (OAR §4.2/§4.3) against the
 * decision-time authority set it covers: { checked_at, set_digest,
 * result, changes?, evidence? }. Checks that set_digest recomputes
 * from the set, that a 'current' check names no authority that had
 * expired by its checked_at time, that a 'changed' check names its
 * changed authorities, and that each evidence entry names an
 * in-set authority and carries a format and a SHA-256 digest.
 * Returns { ok, result, changes, reasons } — never throws.
 */
export function validateOarAuthorityCheck(check, authorities) {
  const reasons = [];
  if (check === null || typeof check !== 'object' || Array.isArray(check)) {
    return { ok: false, result: null, changes: [], reasons: ['authority_check must be an object'] };
  }
  const checkedAt = oarParseTime(check.checked_at);
  if (checkedAt === null) {
    reasons.push('authority_check.checked_at must be an RFC 3339 timestamp');
  }
  if (check.result !== 'current' && check.result !== 'changed') {
    reasons.push("authority_check.result must be 'current' or 'changed'");
  }
  const setIsArray = Array.isArray(authorities) && authorities.length > 0;
  if (!setIsArray) {
    reasons.push('authority_check names no authority set to cover');
  } else {
    let expected = null;
    try {
      expected = oarAuthoritySetDigest(authorities);
    } catch {
      expected = null;
    }
    if (expected === null || check.set_digest !== expected) {
      reasons.push('authority_check.set_digest does not match the authorities set');
    }
    if (check.result === 'current') {
      for (let i = 0; i < authorities.length; i++) {
        const entry = authorities[i];
        if (entry && typeof entry === 'object') {
          const expiresAt =
            entry.expires_at === undefined ? null : oarParseTime(entry.expires_at);
          if (expiresAt !== null && checkedAt !== null && checkedAt >= expiresAt) {
            reasons.push(`authority_check calls authority ${i} current after its expires_at`);
          }
          if (entry.status !== 'valid') {
            reasons.push(
              `authority_check calls authority ${i} current but its decision-time status is '${entry.status}'`,
            );
          }
        }
      }
    }
  }
  const changes = [];
  if (check.result === 'changed') {
    if (!Array.isArray(check.changes) || check.changes.length === 0) {
      reasons.push("authority_check with result 'changed' must name changes");
    } else {
      for (let i = 0; i < check.changes.length; i++) {
        const change = check.changes[i];
        if (
          change === null ||
          typeof change !== 'object' ||
          !Number.isInteger(change.index) ||
          change.index < 0 ||
          (setIsArray && change.index >= authorities.length) ||
          !OAR_AUTHORITY_STATUSES.includes(change.status) ||
          change.status === 'valid'
        ) {
          reasons.push(
            `authority_check.changes[${i}] must name an in-set authority with a non-valid status`,
          );
        } else {
          changes.push({ index: change.index, status: change.status });
        }
      }
    }
  } else if (Array.isArray(check.changes) && check.changes.length > 0) {
    reasons.push("authority_check with result 'current' must not name changes");
  }
  if (check.evidence !== undefined) {
    if (!Array.isArray(check.evidence)) {
      reasons.push('authority_check.evidence must be an array');
    } else {
      for (let i = 0; i < check.evidence.length; i++) {
        const entry = check.evidence[i];
        if (
          entry === null ||
          typeof entry !== 'object' ||
          !Number.isInteger(entry.index) ||
          entry.index < 0 ||
          (setIsArray && entry.index >= authorities.length) ||
          typeof entry.format !== 'string' ||
          entry.format.length === 0 ||
          typeof entry.digest !== 'string' ||
          !OAR_DIGEST_RE.test(entry.digest)
        ) {
          reasons.push(
            `authority_check.evidence[${i}] must name an in-set authority and carry a format and a sha256 digest`,
          );
        }
      }
    }
  }
  return { ok: reasons.length === 0, result: check.result ?? null, changes, reasons };
}

function oarReasonForChangedStatus(status) {
  if (status === 'revoked') return 'authority_revoked';
  if (status === 'expired') return 'authority_expired';
  return 'authority_invalid';
}

/**
 * Verify the OAR Phase 1 fields of a signed payload (OAR §8 steps 4–6,
 * adapted to the Phase 1 single-record shape, where the decision set,
 * the re-check, the state commitments, and the outcome all live in one
 * signed payload). The signature check itself is NOT done here — this
 * runs on the payload whose signatures verifyMurphRecord already
 * checked, so a tampered re-check or state commitment fails there first.
 *
 * Returns { present, ok, reasons, warnings, authorities, authorityCheck,
 * stateCommitments, outcome, outcomeClass, reason, reasonKnown }.
 * Never throws, for any payload shape. Rules enforced:
 *   * legacy payloads (no OAR field at all): present false, ok true,
 *     outcomeClass 'unresolved' — they verify exactly as before;
 *   * every authority entry must be well formed, and a 'valid' entry
 *     must be inside its validity window at its checked_at;
 *   * an executed record (outcome 'confirmed' / class 'committed')
 *     carrying an authority set MUST carry an authority_check — an
 *     executed statement without a re-check FAILS (OAR §8 step 5);
 *   * a 'changed' re-check means the action did not run: outcomeClass
 *     'refused', with the reason code mapped from the changed status;
 *   * outcome 'confirmed' with a 'changed' re-check, or an asserted
 *     outcome_class that disagrees with the derived class, FAILS;
 *   * a decision relying on a non-valid authority while claiming a
 *     committed outcome FAILS (OAR §4: an allowed decision MUST NOT
 *     rely on an authority whose status is not 'valid');
 *   * state commitments are shape-checked here; their VALUES are
 *     checked by oarVerifyCommitment given a disclosure (salt, value);
 *   * an unknown reason code is opaque, never a failure (OAR §7).
 * The derived outcomeClass is: 'refused' when the re-check changed,
 * 'committed' when outcome is 'confirmed' and the re-check did not
 * change, 'unresolved' otherwise.
 */
export function verifyOarPhase1(payload) {
  const report = {
    present: false,
    ok: true,
    reasons: [],
    warnings: [],
    authorities: { present: false, ok: true, count: 0 },
    authorityCheck: { present: false, ok: true, result: null },
    stateCommitments: { present: false, ok: true },
    outcome: null,
    outcomeClass: 'unresolved',
    reason: null,
    reasonKnown: null,
  };
  const fail = (reason) => {
    report.ok = false;
    report.reasons.push(reason);
  };
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    fail('payload must be an object');
    return report;
  }
  const has = (key) => Object.prototype.hasOwnProperty.call(payload, key);
  const oarKeys = [
    'authorities',
    'authority_check',
    'state_before_commitment',
    'state_after_commitment',
    'target_ref_commitment',
    'outcome',
    'outcome_class',
    'reason',
  ];
  report.present = oarKeys.some(has);
  if (!report.present) return report;

  // Authorities (decision-time set, OAR §4).
  let authorities = null;
  if (has('authorities')) {
    report.authorities.present = true;
    if (!Array.isArray(payload.authorities) || payload.authorities.length === 0) {
      report.authorities.ok = false;
      fail('authorities must be a non-empty array');
    } else {
      authorities = payload.authorities;
      report.authorities.count = authorities.length;
      for (let i = 0; i < authorities.length; i++) {
        const entry = validateOarAuthorityEntry(authorities[i], i);
        if (!entry.ok) {
          report.authorities.ok = false;
          for (const reason of entry.reasons) fail(reason);
        }
      }
    }
  }

  // Commit-time re-check (OAR §4.2/§4.3).
  let checkResult = null;
  let changed = [];
  if (has('authority_check')) {
    report.authorityCheck.present = true;
    if (!report.authorities.present) {
      report.authorityCheck.ok = false;
      fail('authority_check present without an authorities set to cover');
    } else {
      const validated = validateOarAuthorityCheck(payload.authority_check, authorities);
      checkResult = validated.result;
      changed = validated.changes;
      if (!validated.ok) {
        report.authorityCheck.ok = false;
        for (const reason of validated.reasons) fail(reason);
      }
    }
    report.authorityCheck.result = checkResult;
  } else if (report.authorities.present) {
    // OAR §8 step 5, the teeth: executed + authority set + no re-check fails.
    if (payload.outcome === 'confirmed' || payload.outcome_class === 'committed') {
      fail('executed record carries an authority set but no authority_check');
    } else {
      report.warnings.push('authorities present without an authority_check; the re-check is unrecorded');
    }
  }

  // Salted state commitments (OAR §6.1): shape only — values are
  // checked by oarVerifyCommitment given a disclosure.
  const commitmentKeys = [
    'state_before_commitment',
    'state_after_commitment',
    'target_ref_commitment',
  ];
  for (const key of commitmentKeys) {
    if (has(key)) {
      report.stateCommitments.present = true;
      if (typeof payload[key] !== 'string' || !OAR_DIGEST_RE.test(payload[key])) {
        report.stateCommitments.ok = false;
        fail(`${key} must be 'sha256:' plus 64 lowercase hex characters`);
      }
    }
  }

  // Outcome and outcome class (OAR §6.2).
  if (has('outcome')) {
    if (!OAR_OUTCOMES.includes(payload.outcome)) {
      fail("outcome must be 'confirmed' or 'not_confirmed'");
    } else {
      report.outcome = payload.outcome;
    }
  }
  let assertedClass = null;
  if (has('outcome_class')) {
    if (!OAR_OUTCOME_CLASSES.includes(payload.outcome_class)) {
      fail('outcome_class must be committed, refused, or unresolved');
    } else {
      assertedClass = payload.outcome_class;
    }
  }

  // Derived outcome class (OAR §6.2).
  let derivedClass = 'unresolved';
  if (checkResult === 'changed') {
    derivedClass = 'refused';
  } else if (report.outcome === 'confirmed') {
    derivedClass = 'committed';
  }
  report.outcomeClass = derivedClass;

  // Contradictions.
  if (report.outcome === 'confirmed' && checkResult === 'changed') {
    fail("outcome 'confirmed' contradicts an authority_check with result 'changed'");
  }
  if (assertedClass !== null && assertedClass !== derivedClass) {
    fail(`outcome_class '${assertedClass}' does not match the derived class '${derivedClass}'`);
  }
  if (
    derivedClass === 'committed' &&
    Array.isArray(authorities) &&
    authorities.some(
      (entry) => entry && typeof entry === 'object' && entry.status !== 'valid',
    )
  ) {
    fail('decision relies on an authority whose status is not valid while claiming a committed outcome');
  }

  // Reason code (OAR §7): the record's own code wins; otherwise derive
  // it from the changed authority. Unknown codes are opaque, not failures.
  let reason = null;
  if (has('reason')) {
    if (typeof payload.reason !== 'string' || payload.reason.length === 0) {
      fail('reason must be a non-empty string');
    } else {
      reason = payload.reason;
    }
  } else if (checkResult === 'changed' && changed.length > 0) {
    reason = oarReasonForChangedStatus(changed[0].status);
  }
  report.reason = reason;
  report.reasonKnown = reason === null ? null : OAR_REASON_CODES.includes(reason);
  if (reason !== null && !report.reasonKnown) {
    report.warnings.push(`unknown reason code '${reason}' treated as opaque`);
  }
  return report;
}
