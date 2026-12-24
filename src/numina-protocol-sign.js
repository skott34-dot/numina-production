// numina-protocol-sign.js — signing for the Singularity Protocol.
// Samuel J. Kott, SK Consulting LLC, operating under Numina Labs.
//
// The counterpart to numina-protocol-verify.js. This module SIGNS Ed25519
// signatures over RFC 8785 canonical bytes. It completes the signing
// functionality the Murph check needs (step 3: Authority and Guardian sign
// the same record over the same canonical payload).
//
// THE PRIVATE KEY IS NEVER IN THIS CODEBASE. It is supplied at runtime by
// the caller — the owner, from his own secure key file — and used only in
// memory. This module fails closed: before signing as a role, it derives
// the public key from the supplied private key and requires it to equal the
// pinned public key for that role in numina-protocol.json. A key that does
// not belong to the pinned identity cannot sign as that identity. No key
// substitution, ever. Nothing here prints, logs, or stores a private key.
//
// The owner runs signing through scripts/sign-murph-record.mjs, with his own
// key file. No signature as the Authority exists until he does.
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  canonicalBytes,
  hex,
  unhex,
  loadProtocol,
  verifySignature,
  verifyMurphRecord,
  verifyOarPhase1,
} from './numina-protocol-verify.js';
import { defaultMetrology } from './numina-metrology.js';
import { verifyNtpv5Attestation } from './numina-ntpv5-attestation.js';
import {
  createAuthorizationNonceStore,
  extractAuthorizationBinding,
  verifyAndConsumeBinding,
} from './numina-authorization-binding.js';

// Default single-use nonce store for the authorization-binding gate.
// IN-MEMORY ONLY — a restart forgets spent nonces. Production use needs
// a PERSISTENT_ATOMIC store (AGENTS.md §2) before a binding is relied on
// across restarts; until then this store is a per-process guard. Callers
// that need isolation (e.g. tests) pass their own store via
// `authorizationNonceStore`.
const defaultAuthorizationNonceStore = createAuthorizationNonceStore();

/**
 * Parse a private key supplied at runtime into 32 seed bytes.
 * Accepted forms: a 32-byte Uint8Array; a 64-character hex string; or a
 * PEM PKCS#8 private key ("-----BEGIN PRIVATE KEY-----"), whose Ed25519
 * seed is the trailing 32 bytes of the DER encoding. Anything else throws.
 * The returned bytes are the caller's secret — never log or store them.
 */
export function parsePrivateKey(input) {
  if (input instanceof Uint8Array) {
    if (input.length !== 32) throw new Error('Ed25519 private key must be 32 bytes');
    return new Uint8Array(input);
  }
  if (typeof input !== 'string') throw new Error('private key must be 32 bytes, hex, or PEM PKCS#8');
  const trimmed = input.trim();
  if (trimmed.startsWith('-----BEGIN')) {
    const body = trimmed
      .replace(/-----BEGIN [^-]+-----/g, '')
      .replace(/-----END [^-]+-----/g, '')
      .replace(/\s+/g, '');
    const der = new Uint8Array(Buffer.from(body, 'base64'));
    if (der.length < 32) throw new Error('PEM private key too short');
    return der.slice(-32);
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return unhex(trimmed);
  throw new Error('private key must be 32 bytes, 64 hex characters, or PEM PKCS#8');
}

export function derivePublicKey(privateKey) {
  const secret = parsePrivateKey(privateKey);
  return hex(ed25519.getPublicKey(secret));
}

/**
 * Sign the RFC 8785 canonical bytes of a payload with a runtime-supplied
 * private key. When expectedPublicKey is given, the derived public key must
 * equal it or signing is refused. Returns { signatureHex, publicKeyHex,
 * canonicalBytesHex }. The signature is re-verified before it is returned.
 * Telemetry only: the canonical byte count is recorded and the sign (and
 * the re-verification, via verifySignature) is counted on `meter`.
 * Counting never changes the result.
 */
export function signPayload({ privateKey, payload, expectedPublicKey, meter = defaultMetrology }) {
  const secret = parsePrivateKey(privateKey);
  const publicKeyHex = hex(ed25519.getPublicKey(secret));
  if (
    typeof expectedPublicKey === 'string' &&
    publicKeyHex !== expectedPublicKey.toLowerCase()
  ) {
    throw new Error('supplied key does not match the expected public key — refusing to sign');
  }
  const bytes = canonicalBytes(payload);
  meter.recordCanonical(bytes.length);
  const signature = ed25519.sign(bytes, secret);
  meter.record('ed25519Sign');
  const signatureHex = hex(signature);
  if (!verifySignature({ publicKey: publicKeyHex, signature: signatureHex, payload, meter })) {
    throw new Error('fresh signature failed re-verification — refusing to return it');
  }
  return { signatureHex, publicKeyHex, canonicalBytesHex: hex(bytes) };
}

/**
 * Sign a payload as one role of the protocol. The supplied private key must
 * derive to the pinned public key for that role, or signing is refused.
 * Returns { role, publicKeyHex, signatureHex, canonicalBytesHex, verified }.
 */
export function signAsRole({ role, privateKey, payload, meter = defaultMetrology }, protocol = loadProtocol()) {
  if (role !== 'authority' && role !== 'guardian') {
    throw new Error("role must be 'authority' or 'guardian'");
  }
  const pinned = protocol[role].rawPublicKey;
  const signed = signPayload({ privateKey, payload, expectedPublicKey: pinned, meter });
  return { role, ...signed, verified: true };
}

/**
 * Build a signed Murph record: the same payload signed by both Authority
 * and Guardian, each with the private key supplied at runtime for that role.
 * Returns the record plus its verification (both signatures over the same
 * canonical bytes). Either role failing its pinned-key check throws and no
 * record is returned.
 *
 * OAR Phase 1 fail-closed: a payload carrying OAR fields that fail
 * verification (e.g. an authority set with no commit-time re-check on an
 * executed record) is refused BEFORE any signature is made — signing is
 * the commit for a MERF record, and an action whose authorities could
 * not be re-checked at commit MUST NOT be recorded as executed (OAR
 * §2/§4.2). A refused record (authority_check result 'changed',
 * outcome_class 'refused') IS signable: the signatures attest the
 * refusal. Legacy payloads without OAR fields are unaffected.
 *
 * NTPv5 fail-closed (parallel gate, directly after the OAR gate): a
 * payload carrying an ntpv5_attestation field that fails two-level
 * verification is refused BEFORE any signature is made. Legacy payloads
 * without the field are unaffected (present: false, ok: true).
 *
 * Authorization-binding fail-closed (after the OAR check, before any
 * signature is made): a payload carrying an authorization_binding field
 * is verified against the caller's `expectedBinding` (recipient, action,
 * subject, expected nonce, pinned chain, expiry, caps, sponsor) and its
 * nonce is consumed from the nonce store in the same call, so the
 * authorization applies at most once. A binding that fails verification
 * — or whose nonce was already spent (replayed authorization) — is
 * refused BEFORE any signature is made. Legacy payloads without the
 * field are unaffected. `expectedBinding` must be supplied by the caller
 * whenever the payload carries a binding; without it the gate fails
 * closed and signing is refused. The nonce store is in-memory only (see
 * defaultAuthorizationNonceStore above); a persistent atomic store is
 * still an open owner decision.
 */
export function createSignedMurphRecord(
  { payload, authorityPrivateKey, guardianPrivateKey, meter = defaultMetrology, expectedBinding, authorizationNonceStore },
  protocol = loadProtocol(),
) {
  const oar = verifyOarPhase1(payload);
  if (oar.present && !oar.ok) {
    throw new Error(
      `payload OAR Phase 1 fields fail verification (${oar.reasons.join('; ')}) — refusing to sign`,
    );
  }
  const ntpv5 = verifyNtpv5Attestation(payload.ntpv5_attestation, {
    rootPublicKey: protocol.authority.rawPublicKey,
  });
  if (ntpv5.present && !ntpv5.ok) {
    throw new Error(
      `payload NTPv5 two-level attestation fails verification ` +
      `(${ntpv5.reasons.join('; ')}) — refusing to sign`,
    );
  }
  const authorizationBinding = extractAuthorizationBinding(payload);
  if (authorizationBinding) {
    const binding = verifyAndConsumeBinding(
      authorizationBinding,
      expectedBinding,
      authorizationNonceStore ?? defaultAuthorizationNonceStore,
    );
    if (!binding.ok) {
      throw new Error(
        `authorization binding fails (${binding.reasons.join('; ')}) — refusing to sign`,
      );
    }
  }
  const authority = signAsRole({ role: 'authority', privateKey: authorityPrivateKey, payload, meter }, protocol);
  const guardian = signAsRole({ role: 'guardian', privateKey: guardianPrivateKey, payload, meter }, protocol);
  const verified = verifyMurphRecord(
    {
      payload,
      authoritySignature: authority.signatureHex,
      guardianSignature: guardian.signatureHex,
      meter,
    },
    protocol,
  );
  if (!verified.complete) {
    throw new Error(
      verified.both
        ? 'signed Murph record is not chain-bound (Genesis guardrail) — refusing to return it'
        : 'signed Murph record failed verification — refusing to return it',
    );
  }
  return {
    payload,
    canonicalBytesHex: verified.canonicalBytesHex,
    authority: { publicKey: authority.publicKeyHex, signature: authority.signatureHex },
    guardian: { publicKey: guardian.publicKeyHex, signature: guardian.signatureHex },
    verified,
  };
}
