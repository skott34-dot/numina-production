// numina-action-receipts.js — SIGNED, HASH-CHAINED ACTION RECEIPTS for AI agents.
//
// NCPS module 1 of 18. Build-and-test ONLY: new file, no wiring into
// the Worker or any live request path, no commit/push/deploy/sign/fund.
//
// Source: draft-sahu-agent-action-receipts-01 (N. Sahu, 2026-11-29),
// "Signed, Hash-Chained Action Receipts for AI Agents", as summarized
// in weekly-review edition 2026-12-03, item 18. The draft text itself
// was NOT re-read here; the shape below follows the edition summary
// (compact, individually signed JSON records: agent, action, time,
// policy decision, outcome; append-only hash chain; canonical signed
// bytes; chain linkage rule; verification procedure; signed head
// assertion) plus the three Worth-evaluating rules from that edition:
//   (1) bind the exact call — the receipt carries the SHA-256 digest
//       of the canonical call, and the proof of possession (the
//       signature) covers the whole signed body including that digest,
//       so an observed proof cannot authorize a different call
//       (arXiv:2612.03586 / arXiv:2612.00103);
//   (2) every link in a receipt must be covered by a signature — an
//       unsigned link is a DEFECT and verification FAILS, it is not
//       merely warned about (the draft-xg-payment-dispute-profile-03
//       settlement-anchor lesson);
//   (3) commit decisions to the hash chain before answering, and
//       separate information exchange from authority — a receipt
//       records a decision, it never confers permission, and a
//       fallible component's judgment never confers permission on the
//       strength of that judgment alone (arXiv:2611.40782;
//       draft-decisium-authorization-disposition-01).
//
// What this module implements:
//   1. Individually signed action receipts. The signed body is a
//      closed field set (version, agentId, action, actionTime,
//      policyDecision, outcome, callDigest, prevReceiptDigest, plus
//      optional links / requestId / sessionId / taskId). The
//      signature covers exactly the RFC 8785 (JCS) canonical bytes
//      of that body — the repo's existing canonicalization (the
//      `canonicalize` package, as used by numina-audit-chain.js and
//      numina-protocol-verify.js). No new canonicalizer is invented.
//      receiptDigest = SHA-256 hex over those same canonical bytes.
//   2. Hash-chain linkage. Each receipt carries prevReceiptDigest:
//      the receiptDigest of the previous receipt, or 64 hex zeros
//      for the chain head (ACTION_RECEIPT_GENESIS_PREV). A signed
//      head assertion {agentId, headReceiptDigest, length, issuedAt}
//      names the expected head and length, so a verifier can check
//      completeness, not just integrity.
//   3. Offline verification. verifyActionReceipt /
//      verifyActionReceiptChain need only the records and the
//      signer's public key (via a caller-supplied sync verify
//      callback). No network call is made. The module holds no
//      keys and signs nothing itself: the caller supplies sync
//      sign / verify callbacks, exactly like numina-audit-chain.js.
//   4. Tamper detection. Deletion, insertion, reordering, or
//      modification of any receipt breaks the prevReceiptDigest
//      link, the recomputed receiptDigest, or the signature, and is
//      reported with a named reason and the index of the first
//      failing record. Forks (two receipts claiming the same
//      parent) are detected and reported, never silently linearized.
//   5. Completeness, checked independently of integrity
//      (arXiv:2611.40782: a chain that lost its newest entries still
//      verifies for integrity). verifyActionReceiptChain returns
//      integrity and completeness separately: a tail dropped from a
//      chain whose head assertion still names the old head verifies
//      for integrity but reports completeness 'outstanding' and
//      ok:false. Without a head assertion completeness is
//      'unknown' and ok:false — integrity alone is never reported
//      as verified-complete.
//   6. Commit-then-answer. recordAndAnswer appends the receipt to
//      the chain FIRST and only then calls the answer function with
//      the stored receipt; if the append throws, the answer
//      function never runs, so no decision is ever answered before
//      it is committed to the chain.
//   7. Fail-closed policy/outcome rules. A policy decision of
//      'outstanding' (authorization still outstanding, not yet
//      granted) or 'deny' can only be recorded with outcome
//      'denied': an outstanding authorization is not permission,
//      and a denied action did not proceed. A 'succeeded' outcome
//      requires 'allow' or 'allow_with_conditions'.
//
// ADAPTATIONS / DEVIATIONS (recorded honestly; the draft text was
// not re-read, only the edition-2026-12-03 summary):
//   * Chain head: the first receipt's prevReceiptDigest is 64 hex
//     zeros. This is the conventional hash-chain head marker. It
//     DIFFERS from numina-audit-chain.js, whose first record is
//     anchored to a genesis-document digest and which never accepts
//     64 zeros. The two modules anchor differently on purpose and
//     their head markers must not be mixed: an action receipt's
//     prevReceiptDigest is a receipt digest (or the zero head), never
//     an audit-chain genesis digest.
//   * The draft's record fields, canonical byte sequence, linkage
//     rule, verification procedure, head assertion, and test vectors
//     are taken from the edition summary, not from the draft text,
//     so byte-level conformance with a draft verifier is NOT
//     claimed. Field names here are the repo's camelCase NCPS
//     convention, not the draft's (unverified) wire spellings.
//   * No transparency-log inclusion (cf. audit-chain §8.8 limit):
//     a holder that re-signs a modified history from the head
//     presents a self-consistent chain. Tamper evidence here is
//     against a holder that does NOT hold the signing key, and
//     against modification of a chain whose head assertion was
//     already published. Log inclusion is a later NCPS concern.
//   * Links carried in a receipt body (links[].digest) must resolve
//     to a receiptDigest inside the presented chain. A link to a
//     receipt in another chain cannot be resolved by an offline
//     verifier holding only this chain and is reported as
//     LINK_UNRESOLVED. Cross-chain link resolution is out of scope.
//   * actionTime is shape-checked (RFC 3339, parseable) but NOT
//     checked for monotonicity along the chain: agent clocks skew,
//     and a time-order rule would fail honest chains. A verifier
//     that needs time order must check it itself.
//   * The chain proves integrity, not that the recorded action was
//     authorized (the draft's own limit, per the edition summary).
//     Verification never returns an authorization verdict: see
//     receiptAuthorizationStatus().
//
// EVIDENCE CLASS (b) for the implementation — the tests prove only
// that THIS implementation refuses its own failure cases (tampered
// record, dropped/inserted/reordered receipt, bad signature, fork,
// unsigned link, unresolvable link, outstanding-authorization
// success, missing tail) and accepts its well-formed inputs.
// Evidence class (c) for the profile: draft-sahu-agent-action-
// receipts-01 is an individual draft with test vectors and no
// machine-checked proof. NOTHING here is class (a): no claim of a
// machine-checked proof is made anywhere in this module or its
// tests.
//
// Fail-closed: append throws on any invalid body, policy/outcome
// violation, broken link, or unverifiable fresh signature — nothing
// is appended and, via recordAndAnswer, nothing is answered.
// verifyActionReceiptChain returns ok:false unless integrity is
// valid AND completeness is 'complete' (which requires a verified
// head assertion matching the presented chain). No private key
// material is ever accepted, stored, or logged by this module.

import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';

export const ACTION_RECEIPT_DRAFT = 'draft-sahu-agent-action-receipts-01';
export const ACTION_RECEIPT_VERSION = '1';

// Chain-head marker: the first receipt's prevReceiptDigest. 64 hex
// zeros — the conventional hash-chain head. Deliberately DIFFERENT
// from numina-audit-chain.js (genesis-document digest; zeros never
// accepted there). Do not mix the two modules' head markers.
export const ACTION_RECEIPT_GENESIS_PREV = '0'.repeat(64);

export const POLICY_DECISIONS = Object.freeze([
  'allow',
  'deny',
  'allow_with_conditions',
  'outstanding',
]);

export const ACTION_OUTCOMES = Object.freeze([
  'attempted',
  'succeeded',
  'failed',
  'denied',
]);

// Closed shape of the signed receipt body. Required: version,
// agentId, action, actionTime, policyDecision, outcome,
// callDigest, prevReceiptDigest. Optional: links, requestId,
// sessionId, taskId. No other member is admitted inside the signed
// bytes: anything else on the receipt is unsigned, and an unsigned
// LINK-like member is a defect (see UNSIGNED_LINK below).
export const ACTION_RECEIPT_REQUIRED_FIELDS = Object.freeze([
  'version',
  'agentId',
  'action',
  'actionTime',
  'policyDecision',
  'outcome',
  'callDigest',
  'prevReceiptDigest',
]);
export const ACTION_RECEIPT_OPTIONAL_FIELDS = Object.freeze([
  'links',
  'requestId',
  'sessionId',
  'taskId',
]);

// Top-level member names that LOOK like links/references. When one
// appears on a receipt OUTSIDE the signed body (i.e. as an extra
// top-level member), verification fails with
// ACTION_RECEIPT_UNSIGNED_LINK — the settlement-anchor lesson: a
// link nothing signed covers is a defect, not a gap to document.
// Any other extra top-level member fails as RECORD_INVALID.
export const UNSIGNED_LINK_FIELD_NAMES = Object.freeze([
  'links',
  'link',
  'relatedReceipt',
  'relatedReceiptDigest',
  'parentReceipt',
  'parentReceiptDigest',
  'settlementAnchor',
  'mandateHash',
  'proofOfPossession',
  'headAssertion',
  'nextReceiptDigest',
  'externalReference',
]);

export const ACTION_RECEIPT_REASONS = Object.freeze([
  'ACTION_RECEIPT_VERIFY_MISSING',
  'ACTION_RECEIPT_SIGN_MISSING',
  'ACTION_RECEIPT_VERIFY_ASYNC_UNSUPPORTED',
  'ACTION_RECEIPT_SIGN_ASYNC_UNSUPPORTED',
  'ACTION_RECEIPT_RECORD_INVALID',
  'ACTION_RECEIPT_UNSIGNED_LINK',
  'ACTION_RECEIPT_LINK_UNRESOLVED',
  'ACTION_RECEIPT_DIGEST_MISMATCH',
  'ACTION_RECEIPT_SIGNATURE_INVALID',
  'ACTION_RECEIPT_BROKEN',
  'ACTION_RECEIPT_GENESIS_MISMATCH',
  'ACTION_RECEIPT_AGENT_MISMATCH',
  'ACTION_RECEIPT_POLICY_OUTCOME_VIOLATION',
  'ACTION_RECEIPT_CALL_DIGEST_MISMATCH',
  'ACTION_RECEIPT_FORK',
  'ACTION_RECEIPT_MALFORMED',
  'ACTION_RECEIPT_HEAD_ASSERTION_INVALID',
  'ACTION_RECEIPT_HEAD_MISMATCH',
  'ACTION_RECEIPT_TAIL_MISSING',
  'ACTION_RECEIPT_COMPLETENESS_UNKNOWN',
]);

export class ActionReceiptError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ActionReceiptError';
    this.code = code;
    this.reason = code;
  }
}

function fail(code, message) {
  throw new ActionReceiptError(code, message);
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isThenable(value) {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof value.then === 'function'
  );
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function canonicalText(value) {
  const text = canonicalize(value);
  if (typeof text !== 'string') {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'value is not JSON-canonicalizable');
  }
  return text;
}

function checkNonEmptyString(value, name, code = 'ACTION_RECEIPT_RECORD_INVALID') {
  if (typeof value !== 'string' || value.length === 0) {
    fail(code, `${name} must be a non-empty string`);
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    fail(code, `${name} contains a control character`);
  }
  return value;
}

const HEX64 = /^[0-9a-f]{64}$/;

function checkHex64(value, name, code = 'ACTION_RECEIPT_RECORD_INVALID') {
  if (typeof value !== 'string' || !HEX64.test(value)) {
    fail(code, `${name} must be 64 lowercase hex characters`);
  }
  return value;
}

// RFC 3339 timestamp: full date + time + offset/Z. Date.parse must
// also accept it (rejects e.g. month 13, which the regex alone
// would pass).
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function checkActionTime(value) {
  if (typeof value !== 'string' || !RFC3339.test(value) || Number.isNaN(Date.parse(value))) {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'actionTime must be an RFC 3339 timestamp');
  }
  return value;
}

// ---------------------------------------------------------------------
// Call digest (Worth-evaluating rule 1)
// ---------------------------------------------------------------------
//
// computeCallDigest(call): SHA-256 hex over the RFC 8785 canonical
// bytes of the call object (the exact tool call: tool name,
// arguments, and any caller-supplied call fields). The receipt
// carries this digest, and the signature covers the body that
// carries it — so the proof of possession covers the body, and an
// observed proof cannot authorize a different call. The call
// itself is NOT stored in the receipt; a verifier that is given
// the call recomputes the digest and compares (see
// verifyActionReceipt's `call` option).

export function computeCallDigest(call) {
  if (!isPlainObject(call)) {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'call must be a plain object');
  }
  return sha256Hex(new TextEncoder().encode(canonicalText(call)));
}

// ---------------------------------------------------------------------
// Receipt body: validation, canonical bytes, digest
// ---------------------------------------------------------------------

function validateLinks(links) {
  if (!Array.isArray(links)) {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'body.links must be an array');
  }
  for (let i = 0; i < links.length; i += 1) {
    const entry = links[i];
    if (!isPlainObject(entry)) {
      fail('ACTION_RECEIPT_RECORD_INVALID', `body.links[${i}] must be an object`);
    }
    checkNonEmptyString(entry.kind, `body.links[${i}].kind`);
    checkHex64(entry.digest, `body.links[${i}].digest`);
    for (const key of Object.keys(entry)) {
      if (!['kind', 'digest'].includes(key)) {
        fail('ACTION_RECEIPT_RECORD_INVALID', `body.links[${i}] has unknown field '${key}'`);
      }
    }
  }
}

function validatePolicyDecision(policyDecision) {
  if (!isPlainObject(policyDecision)) {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'body.policyDecision must be a plain object');
  }
  if (!POLICY_DECISIONS.includes(policyDecision.decision)) {
    fail(
      'ACTION_RECEIPT_RECORD_INVALID',
      `body.policyDecision.decision must be one of ${POLICY_DECISIONS.join(', ')}`,
    );
  }
  checkNonEmptyString(policyDecision.policyId, 'body.policyDecision.policyId');
  checkNonEmptyString(policyDecision.policyVersion, 'body.policyDecision.policyVersion');
  for (const key of Object.keys(policyDecision)) {
    if (!['decision', 'policyId', 'policyVersion'].includes(key)) {
      fail('ACTION_RECEIPT_RECORD_INVALID', `body.policyDecision has unknown field '${key}'`);
    }
  }
}

// Fail-closed policy/outcome consistency (Worth-evaluating rule 3):
// 'outstanding' or 'deny' may only be recorded with outcome
// 'denied' — an authorization that is still outstanding is not
// permission, and a denied action did not proceed. 'succeeded'
// requires 'allow' or 'allow_with_conditions'.
export function checkPolicyOutcome(policyDecision, outcome) {
  const decision = policyDecision?.decision;
  if (decision === 'outstanding' || decision === 'deny') {
    if (outcome !== 'denied') {
      fail(
        'ACTION_RECEIPT_POLICY_OUTCOME_VIOLATION',
        `policy decision '${decision}' can only be recorded with outcome 'denied', not '${outcome}'`,
      );
    }
  }
  if (outcome === 'succeeded' && decision !== 'allow' && decision !== 'allow_with_conditions') {
    fail(
      'ACTION_RECEIPT_POLICY_OUTCOME_VIOLATION',
      `outcome 'succeeded' requires policy decision 'allow' or 'allow_with_conditions', not '${decision}'`,
    );
  }
}

export function validateActionReceiptBody(body) {
  if (!isPlainObject(body)) {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'receipt body must be a plain object');
  }
  if (
    Object.prototype.hasOwnProperty.call(body, 'receiptDigest') ||
    Object.prototype.hasOwnProperty.call(body, 'signature')
  ) {
    fail(
      'ACTION_RECEIPT_RECORD_INVALID',
      'receiptDigest and signature are computed by the module and must not be supplied in the body',
    );
  }
  for (const field of ACTION_RECEIPT_REQUIRED_FIELDS) {
    if (body[field] === undefined) {
      fail('ACTION_RECEIPT_RECORD_INVALID', `body is missing required field '${field}'`);
    }
  }
  if (body.version !== ACTION_RECEIPT_VERSION) {
    fail(
      'ACTION_RECEIPT_RECORD_INVALID',
      `body.version must be '${ACTION_RECEIPT_VERSION}'`,
    );
  }
  checkNonEmptyString(body.agentId, 'body.agentId');
  checkNonEmptyString(body.action, 'body.action');
  checkActionTime(body.actionTime);
  validatePolicyDecision(body.policyDecision);
  if (!ACTION_OUTCOMES.includes(body.outcome)) {
    fail(
      'ACTION_RECEIPT_RECORD_INVALID',
      `body.outcome must be one of ${ACTION_OUTCOMES.join(', ')}`,
    );
  }
  checkPolicyOutcome(body.policyDecision, body.outcome);
  checkHex64(body.callDigest, 'body.callDigest');
  checkHex64(body.prevReceiptDigest, 'body.prevReceiptDigest');
  if (body.links !== undefined) validateLinks(body.links);
  for (const field of ['requestId', 'sessionId', 'taskId']) {
    if (body[field] !== undefined) checkNonEmptyString(body[field], `body.${field}`);
  }
  const allowed = [...ACTION_RECEIPT_REQUIRED_FIELDS, ...ACTION_RECEIPT_OPTIONAL_FIELDS];
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) {
      fail('ACTION_RECEIPT_RECORD_INVALID', `body has unknown field '${key}'`);
    }
  }
  return body;
}

// Canonical bytes of the receipt body — exactly what the signature
// covers and what the receiptDigest hashes. Exported so the caller
// can sign exactly the bytes the module will verify.
export function canonicalActionReceiptBytes(body) {
  validateActionReceiptBody(body);
  return new TextEncoder().encode(canonicalText(body));
}

export function computeReceiptDigest(body) {
  return sha256Hex(canonicalActionReceiptBytes(body));
}

// ---------------------------------------------------------------------
// Sign / verify callback plumbing (module holds no keys)
// ---------------------------------------------------------------------

function normalizeVerifyResult(result) {
  if (result === true) return true;
  if (result === false) return false;
  if (isPlainObject(result)) return result.ok === true;
  return false;
}

// Strict base64url signature decode: 64 bytes (Ed25519), or null
// when malformed. A malformed signature verifies as false, never
// throws.
function decodeSignature(signature) {
  if (typeof signature !== 'string' || signature.length === 0) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  try {
    const bytes = Buffer.from(signature, 'base64url');
    // Round-trip check: strict base64url, no padding, no aliases.
    if (bytes.toString('base64url') !== signature) return null;
    return bytes.length === 64 ? bytes : null;
  } catch {
    return null;
  }
}

function runVerify({ verify, kind, body, signature, messageBytes, receiptDigest }) {
  let result;
  try {
    result = verify({ kind, body, signature, messageBytes, receiptDigest });
  } catch {
    return false;
  }
  if (isThenable(result)) {
    fail(
      'ACTION_RECEIPT_VERIFY_ASYNC_UNSUPPORTED',
      'verify must be synchronous: a Promise return cannot gate a receipt append or verification',
    );
  }
  return normalizeVerifyResult(result);
}

function runSign({ sign, kind, body, messageBytes, receiptDigest }) {
  let signature;
  try {
    signature = sign({ kind, body, messageBytes, receiptDigest });
  } catch (error) {
    if (error instanceof ActionReceiptError) throw error;
    fail('ACTION_RECEIPT_SIGN_MISSING', `sign callback failed: ${error.message}`);
  }
  if (isThenable(signature)) {
    fail(
      'ACTION_RECEIPT_SIGN_ASYNC_UNSUPPORTED',
      'sign must be synchronous: a Promise return cannot produce a receipt',
    );
  }
  if (typeof signature !== 'string' || signature.length === 0) {
    fail('ACTION_RECEIPT_SIGN_MISSING', 'sign callback must return a non-empty signature string');
  }
  return signature;
}

// ---------------------------------------------------------------------
// Issuance
// ---------------------------------------------------------------------
//
// buildActionReceipt(body, sign): validate the body, compute the
// receiptDigest, sign the canonical bytes, re-verify the fresh
// signature is well-formed, and return the frozen receipt
// {...body, receiptDigest, signature}. The sign callback receives
// {kind: 'action-receipt', body, messageBytes, receiptDigest} and
// returns a base64url Ed25519 signature string. Throws on any
// failure — no receipt is returned.

export function buildActionReceipt(body, sign) {
  if (typeof sign !== 'function') {
    fail('ACTION_RECEIPT_SIGN_MISSING', 'buildActionReceipt needs a sign function');
  }
  validateActionReceiptBody(body);
  const messageBytes = canonicalActionReceiptBytes(body);
  const receiptDigest = computeReceiptDigest(body);
  const signature = runSign({ sign, kind: 'action-receipt', body, messageBytes, receiptDigest });
  if (decodeSignature(signature) === null) {
    fail('ACTION_RECEIPT_SIGNATURE_INVALID', 'sign callback returned a malformed signature');
  }
  return Object.freeze({ ...body, receiptDigest, signature });
}

// ---------------------------------------------------------------------
// Single-receipt verification (offline)
// ---------------------------------------------------------------------
//
// verifyActionReceipt(receipt, {verify, call?}) -> frozen
// {ok, reason, receiptDigest, index?}. Checks, in order:
//   1. shape: the receipt is exactly {body fields..., receiptDigest,
//      signature} — no extra top-level member. An extra member
//      whose name looks like a link/reference fails as
//      ACTION_RECEIPT_UNSIGNED_LINK (defect, not a warning); any
//      other extra member fails as ACTION_RECEIPT_RECORD_INVALID.
//   2. policy/outcome consistency (fail-closed rules above).
//   3. call binding: when `call` is supplied, its digest must
//      equal the receipt's callDigest, else
//      ACTION_RECEIPT_CALL_DIGEST_MISMATCH.
//   4. receiptDigest recomputation from the body.
//   5. signature: strict base64url of 64 bytes, and the
//      caller-supplied verify callback must accept it over the
//      canonical body bytes.
// Never throws on a malformed receipt; throws only on caller
// errors (no verify function, async verify). The verifier needs
// only the receipt and the signer's public key (via verify).

export function verifyActionReceipt(receipt, { verify, call } = {}) {
  if (typeof verify !== 'function') {
    fail('ACTION_RECEIPT_VERIFY_MISSING', 'verifyActionReceipt needs a verify function');
  }
  const invalid = (reason) => Object.freeze({ ok: false, reason, receiptDigest: null });
  if (!isPlainObject(receipt)) return invalid('ACTION_RECEIPT_MALFORMED');
  // Unsigned-link defect check: only members OUTSIDE the signed
  // body are candidates. A link-like name that IS a signed body
  // field (e.g. `links`) is covered by the signature and is not a
  // defect; a link-like name outside the body is a defect, named
  // as such before the generic shape check runs.
  const allowedTop = [...ACTION_RECEIPT_REQUIRED_FIELDS, ...ACTION_RECEIPT_OPTIONAL_FIELDS, 'receiptDigest', 'signature'];
  for (const key of Object.keys(receipt)) {
    if (!allowedTop.includes(key) && UNSIGNED_LINK_FIELD_NAMES.includes(key)) {
      return invalid('ACTION_RECEIPT_UNSIGNED_LINK');
    }
  }
  if (typeof receipt.receiptDigest !== 'string' || typeof receipt.signature !== 'string') {
    return invalid('ACTION_RECEIPT_MALFORMED');
  }
  const { receiptDigest, signature, ...body } = receipt;
  for (const key of Object.keys(receipt)) {
    if (!allowedTop.includes(key)) return invalid('ACTION_RECEIPT_RECORD_INVALID');
  }
  try {
    validateActionReceiptBody(body);
  } catch (error) {
    if (error instanceof ActionReceiptError) return invalid(error.code);
    return invalid('ACTION_RECEIPT_RECORD_INVALID');
  }
  if (call !== undefined) {
    let actual;
    try {
      actual = computeCallDigest(call);
    } catch {
      return invalid('ACTION_RECEIPT_CALL_DIGEST_MISMATCH');
    }
    if (actual !== body.callDigest) return invalid('ACTION_RECEIPT_CALL_DIGEST_MISMATCH');
  }
  let recomputed;
  try {
    recomputed = computeReceiptDigest(body);
  } catch {
    return invalid('ACTION_RECEIPT_RECORD_INVALID');
  }
  if (recomputed !== receiptDigest) return invalid('ACTION_RECEIPT_DIGEST_MISMATCH');
  if (decodeSignature(signature) === null) return invalid('ACTION_RECEIPT_SIGNATURE_INVALID');
  let verified;
  try {
    verified = runVerify({
      verify,
      kind: 'action-receipt',
      body,
      signature,
      messageBytes: canonicalActionReceiptBytes(body),
      receiptDigest,
    });
  } catch (error) {
    if (error instanceof ActionReceiptError && error.code === 'ACTION_RECEIPT_VERIFY_ASYNC_UNSUPPORTED') {
      throw error;
    }
    verified = false;
  }
  if (!verified) return invalid('ACTION_RECEIPT_SIGNATURE_INVALID');
  return Object.freeze({ ok: true, reason: null, receiptDigest });
}

// A receipt records a decision; it NEVER confers permission.
// Verification establishes integrity only. Authorization — whether
// the recorded decision makes an action actionable now — is a
// separate question for the authorization-disposition module
// (module 4, numina-authorization-disposition) and for the policy
// decision point at enforcement time. A fallible component's
// judgment (a checker, an inspector, a model) recorded in a
// receipt confers nothing on the strength of that judgment alone.
export function receiptAuthorizationStatus(_receipt) {
  return Object.freeze({
    authorization: 'not_conferred',
    reason: 'ACTION_RECEIPT_NEVER_AUTHORIZES',
    note: 'A verified action receipt proves the record is intact and signed; it does not authorize any action.',
  });
}

// ---------------------------------------------------------------------
// Head assertion
// ---------------------------------------------------------------------
//
// A signed head assertion names the chain's expected head and
// length: {agentId, headReceiptDigest, length, issuedAt}, signed
// over its RFC 8785 canonical bytes with the same key as the
// receipts (kind 'head-assertion' in the sign/verify callbacks).
// It is what makes completeness checkable: a verifier holding the
// assertion can tell a chain that lost its tail from a complete
// one. The assertion itself carries no receipt content.

export function canonicalHeadAssertionBytes(assertionBody) {
  if (!isPlainObject(assertionBody)) {
    fail('ACTION_RECEIPT_HEAD_ASSERTION_INVALID', 'head assertion body must be a plain object');
  }
  for (const field of ['agentId', 'headReceiptDigest', 'length', 'issuedAt']) {
    if (assertionBody[field] === undefined) {
      fail('ACTION_RECEIPT_HEAD_ASSERTION_INVALID', `head assertion is missing field '${field}'`);
    }
  }
  checkNonEmptyString(assertionBody.agentId, 'headAssertion.agentId', 'ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  checkHex64(assertionBody.headReceiptDigest, 'headAssertion.headReceiptDigest', 'ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  if (!Number.isSafeInteger(assertionBody.length) || assertionBody.length < 0) {
    fail('ACTION_RECEIPT_HEAD_ASSERTION_INVALID', 'headAssertion.length must be a non-negative safe integer');
  }
  checkActionTime(assertionBody.issuedAt);
  for (const key of Object.keys(assertionBody)) {
    if (!['agentId', 'headReceiptDigest', 'length', 'issuedAt'].includes(key)) {
      fail('ACTION_RECEIPT_HEAD_ASSERTION_INVALID', `head assertion has unknown field '${key}'`);
    }
  }
  return new TextEncoder().encode(canonicalText(assertionBody));
}

export function buildHeadAssertion({ agentId, headReceiptDigest, length, issuedAt }, sign) {
  if (typeof sign !== 'function') {
    fail('ACTION_RECEIPT_SIGN_MISSING', 'buildHeadAssertion needs a sign function');
  }
  const body = { agentId, headReceiptDigest, length, issuedAt };
  const messageBytes = canonicalHeadAssertionBytes(body);
  const signature = runSign({ sign, kind: 'head-assertion', body, messageBytes, receiptDigest: headReceiptDigest });
  if (decodeSignature(signature) === null) {
    fail('ACTION_RECEIPT_SIGNATURE_INVALID', 'sign callback returned a malformed head-assertion signature');
  }
  return Object.freeze({ ...body, signature });
}

// verifyHeadAssertion(assertion, {verify, agentId?, expectedHeadDigest?, expectedLength?})
// -> frozen {ok, reason}. Checks shape, the signature over the
// canonical assertion bytes, and — when expectations are supplied
// — that the assertion names the expected head/length. A bad
// signature is HEAD_ASSERTION_INVALID; a well-signed assertion
// naming a different head/length than expected is HEAD_MISMATCH.
export function verifyHeadAssertion(assertion, { verify, agentId, expectedHeadDigest, expectedLength } = {}) {
  if (typeof verify !== 'function') {
    fail('ACTION_RECEIPT_VERIFY_MISSING', 'verifyHeadAssertion needs a verify function');
  }
  const invalid = (reason) => Object.freeze({ ok: false, reason });
  if (!isPlainObject(assertion) || typeof assertion.signature !== 'string') {
    return invalid('ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  }
  const { signature, ...body } = assertion;
  let messageBytes;
  try {
    messageBytes = canonicalHeadAssertionBytes(body);
  } catch {
    return invalid('ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  }
  if (agentId !== undefined && body.agentId !== agentId) {
    return invalid('ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  }
  if (expectedHeadDigest !== undefined && body.headReceiptDigest !== expectedHeadDigest) {
    return invalid('ACTION_RECEIPT_HEAD_MISMATCH');
  }
  if (expectedLength !== undefined && body.length !== expectedLength) {
    return invalid('ACTION_RECEIPT_HEAD_MISMATCH');
  }
  if (decodeSignature(signature) === null) return invalid('ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  let verified;
  try {
    verified = runVerify({
      verify,
      kind: 'head-assertion',
      body,
      signature,
      messageBytes,
      receiptDigest: body.headReceiptDigest,
    });
  } catch (error) {
    if (error instanceof ActionReceiptError && error.code === 'ACTION_RECEIPT_VERIFY_ASYNC_UNSUPPORTED') {
      throw error;
    }
    verified = false;
  }
  if (!verified) return invalid('ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  return Object.freeze({ ok: true, reason: null });
}

// ---------------------------------------------------------------------
// Fork detection
// ---------------------------------------------------------------------

export function detectActionReceiptForks(entries) {
  const forks = [];
  if (!Array.isArray(entries)) return Object.freeze(forks);
  const byPrev = new Map();
  const byDigest = new Map();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!isPlainObject(entry)) continue;
    if (typeof entry.prevReceiptDigest !== 'string' || typeof entry.receiptDigest !== 'string') continue;
    if (!byPrev.has(entry.prevReceiptDigest)) byPrev.set(entry.prevReceiptDigest, []);
    byPrev.get(entry.prevReceiptDigest).push({ index: i, receiptDigest: entry.receiptDigest });
    const content = canonicalize(entry);
    if (!byDigest.has(entry.receiptDigest)) byDigest.set(entry.receiptDigest, []);
    byDigest.get(entry.receiptDigest).push({ index: i, content });
  }
  for (const [prevReceiptDigest, children] of byPrev) {
    const distinct = [...new Set(children.map((child) => child.receiptDigest))];
    if (distinct.length > 1) {
      forks.push(Object.freeze({
        kind: 'same-parent',
        prevReceiptDigest,
        receiptDigests: Object.freeze(distinct),
        indexes: Object.freeze(children.map((child) => child.index)),
      }));
    }
  }
  for (const [receiptDigest, claims] of byDigest) {
    const distinct = [...new Set(claims.map((claim) => claim.content))];
    if (distinct.length > 1) {
      forks.push(Object.freeze({
        kind: 'same-receipt-digest',
        prevReceiptDigest: null,
        receiptDigest,
        receiptDigests: Object.freeze([receiptDigest]),
        indexes: Object.freeze(claims.map((claim) => claim.index)),
      }));
    }
  }
  return Object.freeze(forks);
}

// ---------------------------------------------------------------------
// Chain verification: integrity AND completeness
// ---------------------------------------------------------------------
//
// verifyActionReceiptChain(entries, {verify, headAssertion?}) ->
// frozen {ok, integrity, completeness, reason, index, records,
// headDigest, expectedHeadDigest, fork}.
//   integrity: 'valid' | 'invalid' — every receipt's shape,
//     digest, signature, link, and agent; every body link
//     resolves inside the presented chain; no fork.
//   completeness: 'complete' | 'outstanding' | 'unknown'.
//     'complete' requires a verified head assertion whose head
//     digest and length match the presented chain. 'outstanding'
//     means the chain is intact as far as presented but its head
//     (or length) falls short of the asserted head — the tail is
//     missing, and the chain is NOT reported as verified (ok:false).
//     'unknown' means no head assertion was supplied, so
//     completeness cannot be checked at all — also ok:false.
//     Integrity alone is never reported as verified-complete.
// ok is true ONLY when integrity is 'valid' AND completeness is
// 'complete'. Never throws on a malformed chain; throws only on
// caller errors (no verify function, async verify).

export function verifyActionReceiptChain(entries, { verify, headAssertion } = {}) {
  if (typeof verify !== 'function') {
    fail('ACTION_RECEIPT_VERIFY_MISSING', 'verifyActionReceiptChain needs a verify function');
  }
  const result = (overrides) => Object.freeze({
    ok: false,
    integrity: 'invalid',
    completeness: 'unknown',
    reason: null,
    index: null,
    records: Array.isArray(entries) ? entries.length : 0,
    headDigest: null,
    expectedHeadDigest: null,
    fork: null,
    ...overrides,
  });
  if (!Array.isArray(entries)) {
    return result({ reason: 'ACTION_RECEIPT_MALFORMED' });
  }
  const forks = detectActionReceiptForks(entries);
  if (forks.length > 0) {
    return result({ reason: 'ACTION_RECEIPT_FORK', index: forks[0].indexes[1], fork: forks[0] });
  }
  let expectedPrev = ACTION_RECEIPT_GENESIS_PREV;
  let agentId = null;
  const digests = new Set();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!isPlainObject(entry)) {
      return result({ reason: 'ACTION_RECEIPT_MALFORMED', index: i });
    }
    const single = verifyActionReceipt(entry, { verify });
    if (!single.ok) {
      return result({ reason: single.reason, index: i });
    }
    if (agentId === null) agentId = entry.agentId;
    if (entry.agentId !== agentId) {
      return result({ reason: 'ACTION_RECEIPT_AGENT_MISMATCH', index: i });
    }
    if (entry.prevReceiptDigest !== expectedPrev) {
      return result({
        reason: i === 0 ? 'ACTION_RECEIPT_GENESIS_MISMATCH' : 'ACTION_RECEIPT_BROKEN',
        index: i,
      });
    }
    digests.add(entry.receiptDigest);
    expectedPrev = entry.receiptDigest;
  }
  // Every link inside a signed body must resolve to a receipt in
  // the presented chain (unsigned links were already refused by
  // verifyActionReceipt; a signed link to a missing receipt is a
  // defect of the presented chain, not a warning).
  for (let i = 0; i < entries.length; i += 1) {
    const links = entries[i].links ?? [];
    for (const link of links) {
      if (!digests.has(link.digest)) {
        return result({ reason: 'ACTION_RECEIPT_LINK_UNRESOLVED', index: i });
      }
    }
  }
  const headDigest = entries.length === 0 ? null : entries[entries.length - 1].receiptDigest;
  // Integrity holds. Completeness is a separate question.
  if (headAssertion === undefined || headAssertion === null) {
    return result({
      integrity: 'valid',
      completeness: 'unknown',
      reason: 'ACTION_RECEIPT_COMPLETENESS_UNKNOWN',
      headDigest,
    });
  }
  const assertion = verifyHeadAssertion(headAssertion, { verify, agentId });
  if (!assertion.ok) {
    return result({
      integrity: 'valid',
      completeness: 'unknown',
      reason: assertion.reason,
      headDigest,
      expectedHeadDigest: headAssertion?.headReceiptDigest ?? null,
    });
  }
  if (headAssertion.length !== entries.length || headAssertion.headReceiptDigest !== headDigest) {
    return result({
      integrity: 'valid',
      completeness: 'outstanding',
      reason: 'ACTION_RECEIPT_TAIL_MISSING',
      headDigest,
      expectedHeadDigest: headAssertion.headReceiptDigest,
    });
  }
  return result({
    ok: true,
    integrity: 'valid',
    completeness: 'complete',
    reason: null,
    headDigest,
    expectedHeadDigest: headAssertion.headReceiptDigest,
  });
}

// ---------------------------------------------------------------------
// Append-only chain
// ---------------------------------------------------------------------
//
// createActionReceiptChain({agentId, sign, verify}) returns an
// append-only chain bound to one agent. append(bodyFields) builds
// the body with the correct prevReceiptDigest, signs it, verifies
// the fresh signature, and stores the frozen receipt — throwing on
// any failure, so nothing invalid is ever appended. headAssertion
// (issuedAt) signs the current head and length with the same key.

export function createActionReceiptChain({ agentId, sign, verify }) {
  if (typeof sign !== 'function') {
    fail('ACTION_RECEIPT_SIGN_MISSING', 'createActionReceiptChain needs a sign function');
  }
  if (typeof verify !== 'function') {
    fail('ACTION_RECEIPT_VERIFY_MISSING', 'createActionReceiptChain needs a verify function');
  }
  checkNonEmptyString(agentId, 'agentId', 'ACTION_RECEIPT_RECORD_INVALID');
  const entries = [];

  const chain = {
    agentId() {
      return agentId;
    },

    length() {
      return entries.length;
    },

    headDigest() {
      return entries.length === 0 ? null : entries[entries.length - 1].receiptDigest;
    },

    nextPrevDigest() {
      return entries.length === 0
        ? ACTION_RECEIPT_GENESIS_PREV
        : entries[entries.length - 1].receiptDigest;
    },

    append(bodyFields) {
      if (!isPlainObject(bodyFields)) {
        fail('ACTION_RECEIPT_RECORD_INVALID', 'append needs a receipt body object');
      }
      if (bodyFields.agentId !== undefined && bodyFields.agentId !== agentId) {
        fail(
          'ACTION_RECEIPT_AGENT_MISMATCH',
          `body.agentId ${JSON.stringify(bodyFields.agentId)} does not match the chain agent ${JSON.stringify(agentId)}`,
        );
      }
      const body = { ...bodyFields, agentId, prevReceiptDigest: chain.nextPrevDigest() };
      const receipt = buildActionReceipt(body, sign);
      // Re-verify the fresh signature before storing: the chain
      // never stores a receipt its own verify callback rejects.
      const checked = verifyActionReceipt(receipt, { verify });
      if (!checked.ok) {
        fail(
          'ACTION_RECEIPT_SIGNATURE_INVALID',
          `fresh receipt failed re-verification: ${checked.reason}`,
        );
      }
      const stored = Object.freeze({ ...receipt });
      entries.push(stored);
      return stored;
    },

    entries() {
      return Object.freeze(entries.map((entry) => Object.freeze({ ...entry })));
    },

    detectForks() {
      return detectActionReceiptForks(chain.entries());
    },

    headAssertion(issuedAt) {
      checkActionTime(issuedAt);
      return buildHeadAssertion(
        {
          agentId,
          headReceiptDigest: chain.headDigest() ?? ACTION_RECEIPT_GENESIS_PREV,
          length: entries.length,
          issuedAt,
        },
        sign,
      );
    },

    verify(headAssertion) {
      return verifyActionReceiptChain(chain.entries(), { verify, headAssertion });
    },
  };

  return chain;
}

// ---------------------------------------------------------------------
// Commit-then-answer
// ---------------------------------------------------------------------
//
// recordAndAnswer(chain, bodyFields, answerFn): append the receipt
// FIRST, then call answerFn(storedReceipt) and return its result.
// If the append throws, answerFn never runs — no decision is ever
// answered before it is committed to the hash chain (arXiv:
// 2611.40782). answerFn receives the stored (frozen) receipt, so
// the answer is bound to exactly the committed record.

export function recordAndAnswer(chain, bodyFields, answerFn) {
  if (typeof answerFn !== 'function') {
    fail('ACTION_RECEIPT_RECORD_INVALID', 'recordAndAnswer needs an answer function');
  }
  const stored = chain.append(bodyFields);
  return answerFn(stored);
}
