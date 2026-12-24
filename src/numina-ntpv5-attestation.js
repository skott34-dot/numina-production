// numina-ntpv5-attestation.js — two-level attestation for NCPS receipts,
// adapted from draft-qiu-ntpv5-root-time-source-alignment-00 (X. Qiu,
// "Root Time Source Alignment Signature and Transport Protocol for NTPv5",
// 20 November 2026, https://datatracker.ietf.org/doc/draft-qiu-ntpv5-root-time-source-alignment/).
//
// ADAPTATION MAP (draft role -> NCPS role):
//   Root Time Source (RTS)            -> NCPS Authority (SKOTT34-Ed25519,
//                                        pinned in numina-protocol.json; the
//                                        root public key is pre-provisioned,
//                                        exactly as the draft requires, §3.1).
//   Root-Anchored Time Service
//   Instance (RATSI)                  -> the NCPS receipt-signing instance
//                                        whose public key the Authority
//                                        attests (in practice the Guardian
//                                        key, or any instance key the
//                                        Authority attests for a receipt).
//   Proven Time (PT)                  -> the receipt's proven instant: the
//                                        signing instant, carried INSIDE the
//                                        attestation, never referenced from
//                                        the outer payload (draft §2.2).
//   RTSAP (280 octets)                -> the `ntpv5_attestation` JSON field
//                                        in the signed Murph payload,
//                                        alongside the OAR Phase 1 fields,
//                                        under the same Authority + Guardian
//                                        signatures and RFC 8785
//                                        canonicalization. The two-level
//                                        signatures themselves are over the
//                                        draft's EXACT byte payloads
//                                        (§4.5 118 octets, §4.6 94 octets),
//                                        carried as lowercase hex — so the
//                                        construction is byte-identical to
//                                        the draft; only the carriage is JSON.
//
// This module NEVER signs: it builds the draft's signing payloads, assembles
// an RTSAA from caller-supplied signatures (signing is the owner's act
// alone), verifies a two-level attestation, and attaches the attestation
// field to a receipt payload. No private key is held, derived, or emitted
// here. The test file signs fixtures with @noble/curves using the draft's
// own published §10 public test values, for vector reproduction only.
//
// VERIFICATION PATH: verifySignature() in numina-protocol-verify.js
// canonicalizes a JSON payload (RFC 8785), so it cannot take the draft's
// raw byte payloads. The raw-byte signatures below are verified through
// the IDENTICAL strict path that function uses: the module's exported
// decodeStrictEd25519Point + validateEd25519SignatureBytes pre-checks,
// then ed25519.verify(..., { zip215: false }). See verifyRawEd25519().
// A verification that skips those pre-checks is not the NCPS verifier.
//
// INTEGRATION (recorded, NOT applied here — parallel workers own the
// target files; apply after their work lands):
//   1. src/numina-protocol-verify.js, verifyMurphRecord() return object,
//      alongside `oar: verifyOarPhase1(payload)`:
//        ntpv5: verifyNtpv5Attestation(payload.ntpv5_attestation,
//          { rootPublicKey: protocol.authority.rawPublicKey }),
//      with `import { verifyNtpv5Attestation } from './numina-ntpv5-attestation.js';`
//   2. src/numina-protocol-sign.js, createSignedMurphRecord(), directly
//      after the OAR fail-closed gate, the parallel gate:
//        const ntpv5 = verifyNtpv5Attestation(payload.ntpv5_attestation,
//          { rootPublicKey: protocol.authority.rawPublicKey });
//        if (ntpv5.present && !ntpv5.ok) {
//          throw new Error(
//            `payload NTPv5 two-level attestation fails verification ` +
//            `(${ntpv5.reasons.join('; ')}) — refusing to sign`,
//          );
//        }
//      A refused attestation (present, !ok) is refused BEFORE any signature
//      is made, exactly like the OAR gate. Legacy payloads without the
//      field are unaffected (present: false, ok: true).
//   3. Receipt builders: use attachNtpv5Attestation(payload, attestation)
//      to add the field; do NOT rewrite the builder.
//
// BOUNDARY (draft §1.3, quoted verbatim in NTPV5_BOUNDARY_STATEMENT):
// verification states ONLY that the proven instant was issued by an
// authenticated instance and not modified after signing. It MUST NOT state
// that the value is still anchored to a physical source at signing time,
// and MUST NOT state that the currently delivered value was signed. Proof
// is not verdict: this module NEVER decides trust — every report carries
// verdict: null and trustDecision: 'client-call'.
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  decodeStrictEd25519Point,
  hex,
  unhex,
  validateEd25519SignatureBytes,
} from './numina-protocol-verify.js';

export const NTPV5_DRAFT = Object.freeze({
  id: 'draft-qiu-ntpv5-root-time-source-alignment-00',
  title: 'Root Time Source Alignment Signature and Transport Protocol for NTPv5',
  author: 'X. Qiu',
  date: '20 November 2026',
  url: 'https://datatracker.ietf.org/doc/draft-qiu-ntpv5-root-time-source-alignment/',
});

// Draft §1.3, Trust Model and Boundary — quoted verbatim. The NCPS reading
// follows in NTPV5_BOUNDARY_NCPS_READING; the quote itself is never paraphrased.
export const NTPV5_BOUNDARY_STATEMENT = Object.freeze({
  redLine:
    'an implementation or description of this protocol MUST say only that ' +
    '"the Proven Time was issued by an authenticated RATSI and not modified ' +
    'after signing". It MUST NOT say that "the time value is still anchored ' +
    'to a physical source at signing time", and MUST NOT say that "the current ' +
    'NTP time value delivered to the client was signed by the RATSI".',
  proofIsNotVerdict:
    'The protocol supplies evidence (the RTSAP); it does not decide whether ' +
    'the client should trust it. Trusting, choosing an upstream, switching on ' +
    'divergence -- these are the client\'s call. The protocol has no referee.',
  boundaryIsThePoint:
    'The boundary is the point of the design: the signature proves _who signed_ ' +
    'and _that nothing was altered_; it does not prove _that the signer was honest_.',
});

// NCPS reading of the §1.3 boundary (stated, not a draft quote): "Proven
// Time" is the receipt's proven instant, "RATSI" is the attested instance,
// "RTSAP" is the ntpv5_attestation field. A verified attestation states
// only that the proven instant was issued by the authenticated instance
// and not modified after signing; it does not state that the instance's
// clock was still aligned at signing time, and it does not state that any
// currently delivered value was signed. Trust is the relying party's call.
export const NTPV5_BOUNDARY_NCPS_READING = Object.freeze({
  claims: Object.freeze([
    'the proven instant was issued by an authenticated instance',
    'the proven instant was not modified after signing',
  ]),
  doesNotClaim: Object.freeze([
    'the instance clock was still anchored to a physical source at signing time',
    'the currently delivered value was signed by the instance',
    'the instance reported time honestly within the validity window',
    'the root key was not compromised',
    'the physical source or the measurement was correct',
  ]),
  verdict: null,
  trustDecision: 'client-call',
});

// Draft §4.4 / §5 Step 1: algorithm identifier, 8 octets. Octet 0 = 0x01
// Ed25519 (this module implements Ed25519 only; 0x02 ECDSA and 0x03 SM2
// are rejected as unsupported, never treated as "no signature" — §10.4 N1).
// Octet 1 = RTSAA Era, MUST be 0 in this version. Octets 2-7 MUST be zero.
export const NTPV5_ALGORITHM_ED25519 = '0100000000000000';
// Draft §3.4 / §5 Step 1: response mode 0x01 = proof (octets 1-7 zero).
// Receipts carry proofs only; notice (0x02) and fault (0x03) are rejected.
export const NTPV5_RESPONSE_MODE_PROOF = '0100000000000000';

const CALIB_DOMAIN = 'RTSAS-Calib-v1'; // 14 bytes, draft §4.5
const TRUST_DOMAIN = 'RTSAS-Trust-v1'; // 14 bytes, draft §4.6
const TIMESTAMP64_RE = /^[0-9a-f]{16}$/;
const KEY32_RE = /^[0-9a-f]{64}$/;
const SIGNATURE_RE = /^[0-9a-f]{128}$/;

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function ascii(text) {
  return new TextEncoder().encode(text);
}

function toBytes(value, label) {
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'string') return unhex(value);
  throw new Error(`${label} must be hex text or bytes`);
}

function requireTimestamp64(value, label) {
  if (typeof value !== 'string' || !TIMESTAMP64_RE.test(value.toLowerCase())) {
    throw new Error(`${label} must be 8 bytes as 16 lowercase hex characters`);
  }
  return unhex(value.toLowerCase());
}

function requireKey32(value, label) {
  if (typeof value !== 'string' || !KEY32_RE.test(value.toLowerCase())) {
    throw new Error(`${label} must be 32 bytes as 64 lowercase hex characters`);
  }
  return unhex(value.toLowerCase());
}

function requireSignature64(value, label) {
  if (typeof value !== 'string' || !SIGNATURE_RE.test(value.toLowerCase())) {
    throw new Error(`${label} must be 64 bytes as 128 lowercase hex characters`);
  }
  return unhex(value.toLowerCase());
}

function isZero8(bytes) {
  return bytes.length === 8 && bytes.every((b) => b === 0);
}

function toBigIntBe(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n;
}

/**
 * The 64-octet RTSAA public-key field for Ed25519 (draft §4.5): the raw
 * 32-byte key left-aligned, followed by 32 zero bytes. The trailing half
 * MUST be zero — §10.4 N3 rejects a non-zero trailing half.
 */
export function instancePublicKeyField64(raw32) {
  const raw = toBytes(raw32, 'instance public key');
  if (raw.length !== 32) throw new Error('instance public key must be 32 bytes');
  const field = new Uint8Array(64);
  field.set(raw, 0);
  return field;
}

function checkPublicKeyField64(field64) {
  const field = toBytes(field64, 'RATSI public key field');
  if (field.length !== 64) throw new Error('RATSI public key field must be 64 bytes');
  if (!field.subarray(32).every((b) => b === 0)) {
    throw new Error(
      'Ed25519 public-key field trailing 32 octets must be zero (draft §10.4 N3)',
    );
  }
  return field;
}

/**
 * Draft §4.5: the 118-octet RTSAA signing payload —
 * "RTSAS-Calib-v1"(14) | Algorithm Identifier(8) | RATSI Public Key(64) |
 * delta(8) | Issued At(8) | valid_from(8) | valid_until(8).
 * `instancePublicKey64` is the 64-octet field (raw 32B + 32B zero); use
 * instancePublicKeyField64() to build it from a raw key.
 */
export function buildRtsaaSigningPayload({
  algorithmId,
  instancePublicKey64,
  deltaNs,
  issuedAt,
  validFrom,
  validUntil,
}) {
  const alg = toBytes(algorithmId, 'algorithm identifier');
  if (alg.length !== 8) throw new Error('algorithm identifier must be 8 bytes');
  const pubkey = checkPublicKeyField64(instancePublicKey64);
  return concat(
    ascii(CALIB_DOMAIN),
    alg,
    pubkey,
    requireTimestamp64(deltaNs, 'delta'),
    requireTimestamp64(issuedAt, 'issued_at'),
    requireTimestamp64(validFrom, 'valid_from'),
    requireTimestamp64(validUntil, 'valid_until'),
  );
}

/**
 * Draft §4.5: the complete 168-octet RTSAA —
 * Algorithm Identifier(8) | RATSI Public Key(64) | delta(8) | Issued At(8) |
 * valid_from(8) | valid_until(8) | Root Signature(64).
 */
export function buildRtsaa({
  algorithmId,
  instancePublicKey64,
  deltaNs,
  issuedAt,
  validFrom,
  validUntil,
  rootSignature,
}) {
  const alg = toBytes(algorithmId, 'algorithm identifier');
  if (alg.length !== 8) throw new Error('algorithm identifier must be 8 bytes');
  const pubkey = checkPublicKeyField64(instancePublicKey64);
  return concat(
    alg,
    pubkey,
    requireTimestamp64(deltaNs, 'delta'),
    requireTimestamp64(issuedAt, 'issued_at'),
    requireTimestamp64(validFrom, 'valid_from'),
    requireTimestamp64(validUntil, 'valid_until'),
    requireSignature64(rootSignature, 'root signature'),
  );
}

/** Draft §5 Step 1: RATSI-PKF = SHA-256 of the Ed25519 raw 32-byte key. */
export function ratsiPkf(instancePublicKeyRaw32) {
  const raw = toBytes(instancePublicKeyRaw32, 'instance public key');
  if (raw.length !== 32) throw new Error('instance public key must be 32 bytes');
  return hex(sha256(raw));
}

/** Draft §5 Step 3: RTSAA fingerprint = SHA-256 of the complete 168-octet RTSAA. */
export function rtsaaFingerprint(rtsaa168) {
  const rtsaa = toBytes(rtsaa168, 'RTSAA');
  if (rtsaa.length !== 168) throw new Error('RTSAA must be 168 bytes');
  return hex(sha256(rtsaa));
}

/**
 * Draft §4.6: the 94-octet RTSIS signing payload —
 * "RTSAS-Trust-v1"(14) | Response Mode(8) | RATSI-PKF(32) |
 * RTSAA fingerprint(32) | Proven Time(8). The response mode entering the
 * payload prevents a proof from being relabeled as a notice or fault.
 */
export function buildRtsisSigningPayload({
  responseMode,
  ratsiPkf: pkf,
  rtsaaFingerprint: fingerprint,
  provenTime,
}) {
  const mode = toBytes(responseMode, 'response mode');
  if (mode.length !== 8) throw new Error('response mode must be 8 bytes');
  return concat(
    ascii(TRUST_DOMAIN),
    mode,
    requireKey32(pkf, 'RATSI-PKF'),
    requireKey32(fingerprint, 'RTSAA fingerprint'),
    requireTimestamp64(provenTime, 'proven_time'),
  );
}

/**
 * Verify one Ed25519 signature over raw message bytes through the NCPS
 * strict path (numina-protocol-verify.js): canonical, torsion-free point
 * and signature pre-checks, then ed25519.verify with { zip215: false }.
 * Malformed keys or signatures verify as false; they do not throw.
 * This is the same call verifySignature() makes — verifySignature itself
 * takes a JSON payload and canonicalizes it (RFC 8785), so it cannot take
 * the draft's raw byte payloads; this function is its raw-byte twin.
 */
export function verifyRawEd25519({ publicKey, signature, message }) {
  let pub;
  let sig;
  try {
    pub = publicKey instanceof Uint8Array ? publicKey : unhex(publicKey);
    sig = signature instanceof Uint8Array ? signature : unhex(signature);
    if (pub.length !== 32 || sig.length !== 64) return false;
    decodeStrictEd25519Point(pub);
    validateEd25519SignatureBytes(sig);
  } catch {
    return false;
  }
  try {
    return ed25519.verify(sig, message, pub, { zip215: false });
  } catch {
    return false;
  }
}

/**
 * Verify a two-level NTPv5 attestation (draft §5 Steps 1-4, adapted: the
 * transport steps — request/response legality, Client Cookie — are out of
 * scope for a receipt field and are NOT checked here).
 *
 * attestation (all hex, lowercase):
 *   algorithm_id, response_mode, instance_public_key (32B raw; a 64B
 *   field form is also accepted and its trailing half must be zero, §10.4
 *   N3), delta_ns, issued_at, valid_from, valid_until, proven_time
 *   (8B timestamp64 each), root_signature (Level 1, 64B),
 *   instance_signature (Level 2, 64B), ratsi_pkf, rtsaa_fingerprint (32B).
 * options.rootPublicKey: the pre-provisioned root public key (hex or
 * bytes); in NCPS this is protocol.authority.rawPublicKey.
 *
 * Returns a report; `ok` is true only if every checked step passes.
 * Absent attestation (legacy receipt) reports present: false, ok: true.
 * The report NEVER decides trust: verdict is always null.
 */
export function verifyNtpv5Attestation(attestation, { rootPublicKey } = {}) {
  const report = {
    present: false,
    ok: true,
    reasons: [],
    warnings: [],
    algorithm: null,
    level1: { ok: false, checked: false, reasons: [] },
    level2: { ok: false, checked: false, reasons: [] },
    window: { ok: false, checked: false, provenTimeWithinWindow: false, reasons: [] },
    boundary: {
      statement: NTPV5_BOUNDARY_STATEMENT,
      claims: [...NTPV5_BOUNDARY_NCPS_READING.claims],
      doesNotClaim: [...NTPV5_BOUNDARY_NCPS_READING.doesNotClaim],
      verdict: null,
      trustDecision: 'client-call',
    },
  };
  const fail = (reason) => {
    report.ok = false;
    report.reasons.push(reason);
  };
  if (attestation === null || attestation === undefined) return report;
  report.present = true;
  if (typeof attestation !== 'object' || Array.isArray(attestation)) {
    fail('ntpv5_attestation must be an object');
    return report;
  }

  // Step 1 — field checks (draft §5 Step 1).
  let alg;
  try {
    alg = toBytes(attestation.algorithm_id, 'algorithm_id');
  } catch {
    fail('algorithm_id must be 8 bytes as hex');
    return report;
  }
  if (alg.length !== 8) {
    fail('algorithm_id must be 8 bytes');
    return report;
  }
  if (alg[0] === 0x00) {
    fail('algorithm_id octet 0 = 0x00 rejected: an RTSAA always carries a root signature (draft §10.4 N2)');
    return report;
  }
  if (alg[0] !== 0x01) {
    fail(`algorithm_id octet 0 = 0x${alg[0].toString(16).padStart(2, '0')} unsupported (Ed25519 0x01 only; draft §10.4 N1)`);
    return report;
  }
  if (alg[1] !== 0x00) {
    fail('RTSAA Era (algorithm_id octet 1) must be 0 in this version');
    return report;
  }
  if (!alg.subarray(2).every((b) => b === 0)) {
    fail('algorithm_id octets 2-7 must be zero');
    return report;
  }
  report.algorithm = 'ed25519';

  let mode;
  try {
    mode = toBytes(attestation.response_mode, 'response_mode');
  } catch {
    fail('response_mode must be 8 bytes as hex');
    return report;
  }
  if (mode.length !== 8 || mode[0] !== 0x01 || !mode.subarray(1).every((b) => b === 0)) {
    fail('response_mode must be 0x01 (proof) with octets 1-7 zero');
    return report;
  }

  // Instance public key: 32B raw form, or 64B field form (N3 enforced).
  let rawKey;
  try {
    const supplied = toBytes(attestation.instance_public_key, 'instance_public_key');
    if (supplied.length === 32) {
      rawKey = supplied;
    } else if (supplied.length === 64) {
      const field = checkPublicKeyField64(supplied);
      rawKey = field.subarray(0, 32);
    } else {
      fail('instance_public_key must be 32 bytes raw (or the 64-byte field form)');
      return report;
    }
  } catch (error) {
    fail(error.message);
    return report;
  }

  let timeFields;
  try {
    timeFields = {
      deltaNs: requireTimestamp64(attestation.delta_ns, 'delta_ns'),
      issuedAt: requireTimestamp64(attestation.issued_at, 'issued_at'),
      validFrom: requireTimestamp64(attestation.valid_from, 'valid_from'),
      validUntil: requireTimestamp64(attestation.valid_until, 'valid_until'),
      provenTime: requireTimestamp64(attestation.proven_time, 'proven_time'),
    };
  } catch (error) {
    fail(error.message);
    return report;
  }

  let rootSig;
  let instanceSig;
  try {
    rootSig = requireSignature64(attestation.root_signature, 'root_signature');
    instanceSig = requireSignature64(attestation.instance_signature, 'instance_signature');
  } catch (error) {
    fail(error.message);
    return report;
  }

  // Step 1 (continued) — RATSI-PKF association check: recompute and
  // compare byte-for-byte with the carried value.
  const computedPkf = ratsiPkf(rawKey);
  const carriedPkf =
    typeof attestation.ratsi_pkf === 'string' ? attestation.ratsi_pkf.toLowerCase() : null;
  if (carriedPkf === null || !KEY32_RE.test(carriedPkf)) {
    fail('ratsi_pkf must be 32 bytes as 64 lowercase hex characters');
    return report;
  }
  if (carriedPkf !== computedPkf) {
    fail('ratsi_pkf does not match SHA-256 of the instance public key carried in the RTSAA');
    return report;
  }

  // Rebuild the RTSAA and its fingerprint; compare with the carried value.
  let rtsaa;
  let computedFingerprint;
  try {
    rtsaa = buildRtsaa({
      algorithmId: attestation.algorithm_id,
      instancePublicKey64: instancePublicKeyField64(rawKey),
      deltaNs: attestation.delta_ns,
      issuedAt: attestation.issued_at,
      validFrom: attestation.valid_from,
      validUntil: attestation.valid_until,
      rootSignature: attestation.root_signature,
    });
    computedFingerprint = rtsaaFingerprint(rtsaa);
  } catch (error) {
    fail(error.message);
    return report;
  }
  const carriedFingerprint =
    typeof attestation.rtsaa_fingerprint === 'string'
      ? attestation.rtsaa_fingerprint.toLowerCase()
      : null;
  if (carriedFingerprint === null || !KEY32_RE.test(carriedFingerprint)) {
    fail('rtsaa_fingerprint must be 32 bytes as 64 lowercase hex characters');
    return report;
  }
  if (carriedFingerprint !== computedFingerprint) {
    fail('rtsaa_fingerprint does not match SHA-256 of the rebuilt 168-octet RTSAA');
    return report;
  }

  // Step 2 — verify the RTSAA root signature over the rebuilt 118-octet
  // Calib payload, with the pre-provisioned root public key.
  report.level1.checked = true;
  let calibPayload;
  try {
    calibPayload = buildRtsaaSigningPayload({
      algorithmId: attestation.algorithm_id,
      instancePublicKey64: instancePublicKeyField64(rawKey),
      deltaNs: attestation.delta_ns,
      issuedAt: attestation.issued_at,
      validFrom: attestation.valid_from,
      validUntil: attestation.valid_until,
    });
  } catch (error) {
    report.level1.reasons.push(error.message);
    fail(error.message);
    return report;
  }
  let rootKeyBytes = null;
  try {
    rootKeyBytes = toBytes(rootPublicKey, 'root public key');
    if (rootKeyBytes.length !== 32) throw new Error('root public key must be 32 bytes');
  } catch (error) {
    report.level1.reasons.push(error.message);
    fail(error.message);
    return report;
  }
  report.level1.ok = verifyRawEd25519({
    publicKey: rootKeyBytes,
    signature: rootSig,
    message: calibPayload,
  });
  if (!report.level1.ok) {
    report.level1.reasons.push('root signature failed verification over the rebuilt 118-octet RTSAA signing payload');
    fail('level 1 (RTSAA root signature) failed verification');
    return report;
  }

  // Step 3 — verify the RTSIS over the rebuilt 94-octet Trust payload,
  // with the instance public key extracted from the RTSAA.
  report.level2.checked = true;
  let trustPayload;
  try {
    trustPayload = buildRtsisSigningPayload({
      responseMode: attestation.response_mode,
      ratsiPkf: computedPkf,
      rtsaaFingerprint: computedFingerprint,
      provenTime: attestation.proven_time,
    });
  } catch (error) {
    report.level2.reasons.push(error.message);
    fail(error.message);
    return report;
  }
  report.level2.ok = verifyRawEd25519({
    publicKey: rawKey,
    signature: instanceSig,
    message: trustPayload,
  });
  if (!report.level2.ok) {
    report.level2.reasons.push('instance signature failed verification over the rebuilt 94-octet RTSIS signing payload');
    fail('level 2 (RTSIS instance signature) failed verification');
    return report;
  }

  // Step 4 — zero-value and window checks (draft §5 Step 4). This proves
  // the signing instant fell within the attested window — it does NOT
  // prove the proof is still current.
  report.window.checked = true;
  const { issuedAt, validFrom, validUntil, provenTime } = timeFields;
  if (isZero8(issuedAt) || isZero8(validFrom) || isZero8(validUntil) || isZero8(provenTime)) {
    report.window.reasons.push('issued_at, valid_from, valid_until, and proven_time must all be non-zero');
    fail('zero-value time field rejected (draft §5 Step 4)');
    return report;
  }
  const from = toBigIntBe(validFrom);
  const until = toBigIntBe(validUntil);
  const proven = toBigIntBe(provenTime);
  report.window.provenTimeWithinWindow = from <= proven && proven <= until;
  report.window.ok = report.window.provenTimeWithinWindow;
  if (!report.window.ok) {
    report.window.reasons.push('proven_time is outside the attested validity window (valid_from <= proven_time <= valid_until)');
    fail('proven_time outside the attested validity window');
    return report;
  }

  return report;
}

/**
 * Additive integration helper: return a NEW payload object carrying the
 * two-level attestation alongside any OAR Phase 1 fields already present.
 * The input payload is NOT mutated and no existing field is touched, so
 * this can be applied to the receipt builder's output without rewriting
 * the builder. The attestation itself is NOT verified here — verification
 * happens in verifyNtpv5Attestation (and, once integrated, in the
 * createSignedMurphRecord fail-closed gate before signing).
 */
export function attachNtpv5Attestation(payload, attestation) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('payload must be an object');
  }
  if (attestation === null || typeof attestation !== 'object' || Array.isArray(attestation)) {
    throw new Error('attestation must be an object');
  }
  return { ...payload, ntpv5_attestation: attestation };
}
