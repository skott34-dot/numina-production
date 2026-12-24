// numina-authorization-binding.js — seed-proof-style binding for NCPS
// authorization proofs (Work B, owner directive Nov 20, 2026).
//
// Source: arXiv:2611.25663v1, "Correctable Enrollment and One-Transaction
// Seed Proofs for Ethereum's Post-Quantum Transition" (Jin et al.,
// submitted 19 Nov 2026), §III-B/III-E and Appendix A, Table V.
//
// Paper mechanism (exact): a seed proof's public input is a 198-byte
// string the node recomputes from the transaction's fields. It fixes the
// account, its migration nonce, the key commitment, an expiry, the fee
// cap and the fee terms — "so the proof applies at most once and installs
// only the owner's key". Each proof "binds the new key, a nonce and a fee
// cap, so neither a paying sponsor nor a reordering block builder can
// redirect or replay it" (abstract; §III-B). The migration nonce must
// equal the registry's and increments on apply (App. A: "must equal the
// registry's"; App. G/P2: "the nonce never decreases, so x applies at
// most once"). The key commitment is keccak256(alg || pk). The fee cap
// (R4) bounds the charge: self-paid, gas limit x max gas price must stay
// within the cap; sponsored, reimbursement is at most the cap. Fee modes
// 0-3 govern sponsors (mode 1: only the owner's named sponsor, until a
// deadline; mode 2: any sponsor, unreimbursed; mode 3: public bounty).
// Guarantee G4: under every ordering, a recovery "either binds the
// owner's key within the owner's fee cap or fails without effect and can
// be resubmitted".
//
// NCPS analogue — exact field mapping (this module's binding object):
//
//   paper field          NCPS field               NCPS source
//   -------------------  -----------------------  ---------------------------
//   account              subject                  MERF payload jobId /
//                                                  receipt-auth spec operationId
//   new key (commitment) recipient_commitment     OAR target_ref_commitment
//                                                  (D(x) digest of the exact
//                                                  recipient/target ref;
//                                                  receipt-auth spec
//                                                  baseRecipient / vault addr)
//   action (what the     action                   the authorized action
//   proof authorizes)                             (lock / release / credit /
//                                                  verify); part of the key
//                                                  analogue — a proof for one
//                                                  action must not authorize
//                                                  another
//   migration nonce      authorization_nonce      NEW: must equal the expected
//                                                  next nonce for (chain,
//                                                  subject); consumed once
//   fee cap              fee_cap, amount_cap      receipt-auth spec
//                                                  nusdAmount / usdcAmount /
//                                                  quoteUsdc, as maximum
//                                                  authorized amounts
//   expiry               expiry                   receipt-auth spec expiry
//                                                  (lock time + 24h / + 7d)
//   fee mode / named     fee_mode,                paper Table V modes 0-3
//   sponsor              sponsor_commitment
//   chain id / genesis   chain_id, genesis        pinned chain 962421430 /
//                                                  genesis 0x05b4e838...;
//                                                  same Genesis guardrail as
//                                                  checkGenesis
//   public-input digest  binding_digest           D(binding fields) — same
//                                                  construction as OAR D(x):
//                                                  "sha256:" + hex(SHA-256(
//                                                  RFC 8785 canonical bytes))
//
// What this module does NOT do: it does not sign anything and does not
// verify Ed25519/ML-DSA signatures — signatures are verified by
// numina-protocol-verify.js (verifyMurphRecord) and signing is done by
// numina-protocol-sign.js (createSignedMurphRecord). A signature proves
// WHO signed the bytes; this binding proves WHAT the signed bytes
// authorize, to WHOM, for HOW MUCH, and HOW OFTEN (once). A signed
// payload without a binding can be replayed; a binding without a
// signature can be forged. Both are needed.
//
// INTEGRATION POINT (not applied here — src/numina-protocol-sign.js is
// being edited by a parallel worker, Nov 20): in createSignedMurphRecord,
// after the OAR Phase 1 check and before any signature is made, add:
//   const b = verifyAuthorizationBinding(payload.authorization_binding,
//     expectedBinding); if (payload.authorization_binding && !b.ok)
//     throw new Error(`authorization binding fails (${b.reasons.join('; ')}) — refusing to sign`);
// and callers attach a binding first with:
//   payload = attachAuthorizationBinding(payload,
//     createAuthorizationBinding({ ... }));
// The verify call is additive: legacy payloads without an
// authorization_binding field are unaffected (same posture as OAR Phase 1).
// The nonce store is in-memory only; production use needs a
// PERSISTENT_ATOMIC store (AGENTS.md §2, keys `nusd:<key>`, 24h TTL)
// before a binding is relied on across restarts.
//
// KAT/ACVP RULE (arXiv:2611.25339): passing known-answer / ACVP vectors
// is NECESSARY, never SUFFICIENT, for NCPS crypto code — see
// docs/numina-crypto-verification-rule-2026-11-20.md. A binding digest
// that verifies is not a crypto-code proof; the sufficiency bar (negative
// controls, mutant-kill, module-scoped custody review, formal checks
// where applicable) is recorded there and demonstrated in
// tests/numina-crypto-sufficiency.test.mjs.
//
// ORDERING LIMIT (arXiv:2611.26100): this binding says nothing about
// submission order. A bound, signed, single-use authorization proves
// what was authorized — not that it was submitted before any other
// authorization. Receipt-only evidence cannot always establish
// earlier-submission priority.
//
// Fail-closed: createAuthorizationBinding throws on any malformed field;
// verifyAuthorizationBinding never throws on a malformed binding — it
// returns { ok: false, reasons: [...] }. Amounts are decimal integer
// strings compared as BigInt; no floating-point math anywhere (AGENTS.md
// §8). No private key material is ever accepted, stored, or logged by
// this module; the recipient is stored only as its SHA-256 digest.

import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';

// Fee modes, mirroring Jin et al. Table V (modes 0-3).
export const AUTHORIZATION_FEE_MODES = Object.freeze({
  SELF_PAID: 0,
  NAMED_SPONSOR: 1,
  UNREIMBURSED_CARRIER: 2,
  PUBLIC_BOUNTY: 3,
});

export const AUTHORIZATION_BINDING_FIELDS = Object.freeze([
  'subject',
  'action',
  'recipient_commitment',
  'authorization_nonce',
  'amount_cap',
  'fee_cap',
  'expiry',
  'fee_mode',
  'sponsor_commitment',
  'chain_id',
  'genesis',
]);

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const GENESIS_RE = /^0x[0-9a-fA-F]{64}$/;
const DECIMAL_INTEGER_RE = /^(0|[1-9][0-9]*)$/;
const ACTION_RE = /^[A-Za-z0-9][A-Za-z0-9:_-]*$/;

function hex(bytes) {
  return Buffer.from(bytes).toString('hex');
}

/** D(x): "sha256:" + hex(SHA-256(RFC 8785 canonical bytes of x)). Same construction as oarDigest. */
export function authorizationDigest(value) {
  const text = canonicalize(value);
  if (typeof text !== 'string') throw new Error('value is not JSON-canonicalizable');
  return `sha256:${hex(createHash('sha256').update(text, 'utf8').digest())}`;
}

/** Canonical bytes of a JSON value (RFC 8785), via the `canonicalize` package. */
export function authorizationCanonicalBytes(value) {
  const text = canonicalize(value);
  if (typeof text !== 'string') throw new Error('value is not JSON-canonicalizable');
  return new TextEncoder().encode(text);
}

function fail(message) {
  throw new Error(`authorization binding: ${message}`);
}

function checkNoUnknownFields(fields, allowed, what) {
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) fail(`${what} has unknown field '${key}'`);
  }
}

function checkNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.length === 0) fail(`${name} must be a non-empty string`);
  // No control characters: a subject/action carrying one is not a name.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) fail(`${name} contains a control character`);
}

function checkDecimalIntegerString(value, name) {
  if (typeof value !== 'string' || !DECIMAL_INTEGER_RE.test(value)) {
    fail(`${name} must be a decimal integer string (atomic units, no sign, no separators)`);
  }
}

function checkSafeNonNegativeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) fail(`${name} must be a safe non-negative integer`);
}

/**
 * Build a seed-proof-style authorization binding. `fields`:
 *   subject (string) — operation/account the authorization applies to
 *     (MERF payload jobId / receipt-auth spec operationId).
 *   action (string) — exact authorized action, e.g. 'lock', 'release',
 *     'credit', 'verify'. A binding for one action authorizes no other.
 *   recipient (string) — the exact recipient/target ref the authorization
 *     is for (receipt-auth spec baseRecipient / vault address). Stored
 *     ONLY as its SHA-256 digest, never in clear (OAR §2: digests and
 *     commitments only in statements).
 *   authorization_nonce (integer >= 0) — must equal the expected next
 *     nonce for (chain_id, subject); consumed once (see store below).
 *   amount_cap, fee_cap (decimal integer strings, atomic units) — the
 *     maximum authorized amount / charge. A charge above the cap is
 *     refused, exactly as R4 refuses a 0x7e above its fee cap.
 *   expiry (integer unix seconds) — last valid time; past it, refused.
 *   fee_mode (0-3) — 0 self-paid, 1 named sponsor only, 2 unreimbursed
 *     carrier, 3 public bounty (paper Table V).
 *   sponsor (string|null) — the named sponsor for mode 1; must be null
 *     for modes 0 and 2, and must be null for mode 3 (any sponsor).
 *     Stored only as its SHA-256 digest, like the recipient.
 *   chain_id (integer), genesis ('0x' + 64 hex) — pinned chain.
 * Returns a frozen binding object including `binding_digest`.
 * Throws on any malformed field — fail closed at construction.
 */
export function createAuthorizationBinding(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    fail('fields must be an object');
  }
  checkNoUnknownFields(fields, [
    'subject', 'action', 'recipient', 'authorization_nonce',
    'amount_cap', 'fee_cap', 'expiry', 'fee_mode', 'sponsor',
    'chain_id', 'genesis',
  ], 'binding fields');
  const {
    subject, action, recipient, authorization_nonce,
    amount_cap, fee_cap, expiry, fee_mode, sponsor,
    chain_id, genesis,
  } = fields;
  checkNonEmptyString(subject, 'subject');
  checkNonEmptyString(action, 'action');
  if (!ACTION_RE.test(action)) fail("action must match /^[A-Za-z0-9][A-Za-z0-9:_-]*$/");
  checkNonEmptyString(recipient, 'recipient');
  checkSafeNonNegativeInteger(authorization_nonce, 'authorization_nonce');
  checkDecimalIntegerString(amount_cap, 'amount_cap');
  checkDecimalIntegerString(fee_cap, 'fee_cap');
  checkSafeNonNegativeInteger(expiry, 'expiry');
  if (!Number.isSafeInteger(fee_mode) || fee_mode < 0 || fee_mode > 3) {
    fail('fee_mode must be an integer 0-3');
  }
  if (fee_mode === AUTHORIZATION_FEE_MODES.NAMED_SPONSOR) {
    checkNonEmptyString(sponsor, 'sponsor (required for fee_mode 1, named sponsor)');
  } else if (sponsor !== null && sponsor !== undefined) {
    fail('sponsor must be null unless fee_mode is 1 (named sponsor)');
  }
  checkSafeNonNegativeInteger(chain_id, 'chain_id');
  if (typeof genesis !== 'string' || !GENESIS_RE.test(genesis)) {
    fail("genesis must be '0x' followed by 64 hex characters");
  }
  const bindingFields = {
    subject,
    action,
    recipient_commitment: authorizationDigest(recipient),
    authorization_nonce,
    amount_cap,
    fee_cap,
    expiry,
    fee_mode,
    sponsor_commitment:
      sponsor === null || sponsor === undefined ? null : authorizationDigest(sponsor),
    chain_id,
    genesis: genesis.toLowerCase(),
  };
  const binding_digest = authorizationDigest(bindingFields);
  return Object.freeze({ ...bindingFields, binding_digest });
}

/**
 * Verify a binding against the relying party's expectations. Never throws
 * for a malformed binding — returns { ok, reasons }. `expected`:
 *   recipient (string) — the recipient this authorization must be for.
 *     A binding made for another recipient is a REDIRECT and fails.
 *   action, subject (strings) — must match the binding exactly.
 *   expectedNonce (integer) — the next unconsumed nonce for (chain, subject).
 *     A binding carrying any other nonce is stale or replayed and fails.
 *   chainId (integer), genesis (string) — pinned chain; a binding for
 *     another chain fails (Genesis guardrail, same rule as checkGenesis).
 *   nowUnixSeconds (integer) — verifier-supplied time; the binding is
 *     refused past its expiry. The caller supplies the clock so tests are
 *     deterministic; this function never reads a clock itself.
 *   amountCharged, feeCharged (optional decimal integer strings) — the
 *     charge actually being made; refused above the caps (BigInt compare).
 *   sponsor (optional string) — required when fee_mode is 1; the digest
 *     must match sponsor_commitment.
 */
export function verifyAuthorizationBinding(binding, expected) {
  const reasons = [];
  const reject = (reason) => { reasons.push(reason); };

  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
    return { ok: false, reasons: ['binding is not an object'] };
  }
  if (!expected || typeof expected !== 'object') {
    return { ok: false, reasons: ['expected values are not an object'] };
  }
  checkNoUnknownFieldsSilent(binding, [...AUTHORIZATION_BINDING_FIELDS, 'binding_digest'], reject);
  const {
    subject, action, recipient_commitment, authorization_nonce,
    amount_cap, fee_cap, expiry, fee_mode, sponsor_commitment,
    chain_id, genesis, binding_digest,
  } = binding;

  // 1. Digest recomputation: the binding must be exactly the fields it
  //    claims — any substituted field (redirect, tamper) breaks the digest.
  if (typeof binding_digest !== 'string' || !DIGEST_RE.test(binding_digest)) {
    reject('binding_digest is not a sha256 digest');
  } else {
    const fields = {
      subject, action, recipient_commitment, authorization_nonce,
      amount_cap, fee_cap, expiry, fee_mode, sponsor_commitment,
      chain_id, genesis,
    };
    let recomputed = null;
    try {
      recomputed = authorizationDigest(fields);
    } catch {
      recomputed = null;
    }
    if (recomputed === null) reject('binding fields are not JSON-canonicalizable');
    else if (recomputed !== binding_digest) reject('binding_digest does not match the binding fields (tampered or redirected binding)');
  }

  // 2. Recipient: the binding authorizes exactly one recipient.
  if (typeof expected.recipient !== 'string' || expected.recipient.length === 0) {
    reject('expected recipient is not a non-empty string');
  } else if (typeof recipient_commitment !== 'string' || !DIGEST_RE.test(recipient_commitment)) {
    reject('recipient_commitment is not a sha256 digest');
  } else {
    let want = null;
    try { want = authorizationDigest(expected.recipient); } catch { want = null; }
    if (want === null) reject('expected recipient is not JSON-canonicalizable');
    else if (want !== recipient_commitment) reject('binding is for a different recipient (redirected authorization)');
  }

  // 3. Action and subject must match exactly.
  if (action !== expected.action) reject('binding action does not match the expected action');
  if (subject !== expected.subject) reject('binding subject does not match the expected subject');

  // 4. Nonce: must equal the expected next nonce — any other value is
  //    stale (already applied) or not yet issued, and is refused.
  if (!Number.isSafeInteger(authorization_nonce) || authorization_nonce < 0) {
    reject('authorization_nonce is not a safe non-negative integer');
  } else if (authorization_nonce !== expected.expectedNonce) {
    reject(`authorization_nonce ${authorization_nonce} does not equal the expected next nonce ${expected.expectedNonce} (stale or replayed authorization)`);
  }

  // 5. Chain binding: pinned chain id and genesis, as in checkGenesis.
  if (chain_id !== expected.chainId) reject('binding chain_id does not match the pinned chain id');
  if (typeof genesis !== 'string' || typeof expected.genesis !== 'string'
    || genesis.toLowerCase() !== expected.genesis.toLowerCase()) {
    reject('binding genesis does not match the pinned genesis');
  }

  // 6. Expiry: refused past its last valid time.
  if (!Number.isSafeInteger(expected.nowUnixSeconds) || expected.nowUnixSeconds < 0) {
    reject('expected nowUnixSeconds is not a safe non-negative integer');
  } else if (!Number.isSafeInteger(expiry) || expiry < 0) {
    reject('expiry is not a safe non-negative integer');
  } else if (expected.nowUnixSeconds > expiry) {
    reject('binding has expired');
  }

  // 7. Caps: a charge above the cap is refused (paper R4). BigInt compare;
  //    no floating point (AGENTS.md §8).
  checkCharge(amount_cap, expected.amountCharged, 'amount', reject);
  checkCharge(fee_cap, expected.feeCharged, 'fee', reject);

  // 8. Fee mode / sponsor consistency.
  if (!Number.isSafeInteger(fee_mode) || fee_mode < 0 || fee_mode > 3) {
    reject('fee_mode is not an integer 0-3');
  } else if (fee_mode === AUTHORIZATION_FEE_MODES.NAMED_SPONSOR) {
    if (typeof expected.sponsor !== 'string' || expected.sponsor.length === 0) {
      reject('fee_mode 1 requires the expected named sponsor');
    } else if (typeof sponsor_commitment !== 'string' || !DIGEST_RE.test(sponsor_commitment)) {
      reject('sponsor_commitment is not a sha256 digest');
    } else {
      let want = null;
      try { want = authorizationDigest(expected.sponsor); } catch { want = null; }
      if (want === null) reject('expected sponsor is not JSON-canonicalizable');
      else if (want !== sponsor_commitment) reject('binding names a different sponsor');
    }
  } else if (sponsor_commitment !== null) {
    reject('sponsor_commitment must be null unless fee_mode is 1');
  }

  return { ok: reasons.length === 0, reasons };
}

function checkNoUnknownFieldsSilent(binding, allowed, reject) {
  for (const key of Object.keys(binding)) {
    if (!allowed.includes(key)) reject(`binding has unknown field '${key}'`);
  }
}

function checkCharge(cap, charged, name, reject) {
  if (charged === undefined || charged === null) return;
  if (typeof cap !== 'string' || !DECIMAL_INTEGER_RE.test(cap)) {
    reject(`${name}_cap is not a decimal integer string`);
    return;
  }
  if (typeof charged !== 'string' || !DECIMAL_INTEGER_RE.test(charged)) {
    reject(`${name} charged is not a decimal integer string`);
    return;
  }
  if (BigInt(charged) > BigInt(cap)) {
    reject(`${name} charged ${charged} exceeds the ${name} cap ${cap}`);
  }
}

/**
 * In-memory single-use nonce store. Keyed by chain + subject + nonce, so
 * the same nonce number for a different subject or chain is a different
 * key — exactly the paper's per-account migration nonce. consume()
 * returns { ok: true } the first time and { ok: false, reason } on any
 * reuse: a replayed proof is rejected even if its signatures still
 * verify, because signatures prove who signed, not how often the proof
 * was used. IN-MEMORY ONLY — a restart forgets spent nonces. Production
 * use needs a PERSISTENT_ATOMIC store (AGENTS.md §2) before relying on
 * this across restarts; until then this store is a per-process guard.
 */
export function createAuthorizationNonceStore() {
  const spent = new Map();
  const keyFor = (binding) => `${binding.chain_id}:${binding.subject}:${binding.authorization_nonce}`;
  return Object.freeze({
    isSpent(binding) {
      if (!binding || typeof binding !== 'object') return false;
      return spent.has(keyFor(binding));
    },
    consume(binding) {
      if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
        return { ok: false, reason: 'binding is not an object' };
      }
      const key = keyFor(binding);
      if (spent.has(key)) {
        return { ok: false, reason: `authorization nonce ${binding.authorization_nonce} for subject '${binding.subject}' on chain ${binding.chain_id} was already spent (replayed authorization)` };
      }
      spent.set(key, true);
      return { ok: true };
    },
    spentCount() {
      return spent.size;
    },
  });
}

/**
 * Verify a binding AND consume its nonce in one call. The nonce is
 * consumed only when verification passes: a failed verification consumes
 * nothing, so a legitimate authorization can be resubmitted (paper G4:
 * a recovery that ordering interrupts "fails without effect and can be
 * resubmitted"). A second call with the same binding fails at the nonce
 * check (already spent) — the replay case.
 */
export function verifyAndConsumeBinding(binding, expected, store) {
  const verified = verifyAuthorizationBinding(binding, expected);
  if (!verified.ok) return { ok: false, reasons: verified.reasons, consumed: false };
  if (!store || typeof store.consume !== 'function') {
    return { ok: false, reasons: ['no nonce store supplied — refusing to accept a single-use authorization without replay protection'], consumed: false };
  }
  const consumed = store.consume(binding);
  if (!consumed.ok) return { ok: false, reasons: [consumed.reason], consumed: false };
  return { ok: true, reasons: [], consumed: true };
}

/**
 * Additive integration helper: return a NEW payload object carrying the
 * binding under `authorization_binding`, without mutating the input
 * payload and without rewriting any existing payload builder. Callers
 * attach the binding before signing (see INTEGRATION POINT above).
 */
export function attachAuthorizationBinding(payload, binding) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('authorization binding: payload must be an object');
  }
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
    throw new Error('authorization binding: binding must be an object');
  }
  return { ...payload, authorization_binding: binding };
}

/** Read the binding back off a payload, or null when the payload carries none. */
export function extractAuthorizationBinding(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const binding = payload.authorization_binding;
  return binding && typeof binding === 'object' ? binding : null;
}
