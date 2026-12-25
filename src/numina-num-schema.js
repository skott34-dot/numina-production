// numina-num-schema.js — NUM TOKEN SCHEMA (utility + honesty-stake).
//
// Build-and-test ONLY: no wiring into any live path, no commit /
// push / deploy, no real money, no value or price claims anywhere.
//
// Owner decision (Dec 12, 2026): NUM = utility + honesty-stake,
// governance later. Utility: NUM pays for Numina's verified
// services (signed receipts, fairness verification). Honesty-
// stake: resolvers/issuers bond NUM, slashable when NCPS receipts
// prove misbehavior. Fee-share and backing/seigniorage are NOT
// in this design (design brief: num-token-design-brief-2026-12-12).
//
// This module is the schema layer: the canonical token definition
// (role, supply policy, fee/stake/slash parameters decided HERE,
// not in prose), content-bound ids, and closed-shape record
// definitions for issuance, transfer, utility payment, bond,
// release, and slash. The ledger lives in numina-num.js; the
// offline verifier in numina-num-verifier.js.
//
// Conventions mirror the prediction-market modules: RFC 8785
// canonical bytes, SHA-256 content-bound ids, strict Ed25519
// (zip215 false, small-order keys rejected), fail-closed closed
// shapes, BigInt abstract units carried as decimal strings,
// authorityStatus 'not_conferred' on every record.
//
// Honest limits: abstract units in an accounting ledger, not
// custody; no reserves, no redemption, no backing, no value is
// claimed or implied by anything in this file. A signed record
// proves what was recorded, not that the underlying service was
// performed or the misbehavior proof is true.

import { createHash } from 'node:crypto';
import {
  canonicalBytes,
  decodeStrictEd25519Point,
} from './numina-protocol-verify.js';

export const NUM_TOKEN_SCHEMA = 'numina.num-token.v1';
export const NUM_TOKEN_VERSION = 1;
export const NUM_SYMBOL = 'NUM';
export const NUM_ROLE = 'utility+honesty-stake';
export const NUM_DECIMALS = 18;

export const NUM_RECORD_SCHEMAS = Object.freeze({
  issuance: 'numina.num-token.issuance.v1',
  transfer: 'numina.num-token.transfer.v1',
  'utility-payment': 'numina.num-token.utility-payment.v1',
  bond: 'numina.num-token.bond.v1',
  release: 'numina.num-token.release.v1',
  slash: 'numina.num-token.slash.v1',
});
export const NUM_RECORD_KINDS = Object.freeze(Object.keys(NUM_RECORD_SCHEMAS));

// Roles that may post an honesty bond.
export const NUM_BOND_ROLES = Object.freeze([
  'resolver',
  'issuer',
  'market-creator',
]);

// Verified services NUM pays for (v1). Fees are set per service
// in the definition, not here.
export const NUM_SERVICES = Object.freeze([
  'receipt-issuance',
  'receipt-verification',
  'fairness-verification',
  'resolution-service',
]);

export const NUM_DEFINITION_FIELDS = Object.freeze([
  'schema',
  'version',
  'symbol',
  'name',
  'role',
  'decimals',
  'supplyCapUnits',
  'feeBurnBps',
  'minBondUnits',
  'unbondingSeconds',
  'serviceFees',
  'issuerId',
  'issuerPublicKey',
  'createdAt',
]);
export const NUM_DEFINITION_RECORD_FIELDS = Object.freeze([
  ...NUM_DEFINITION_FIELDS,
  'numId',
  'numDigest',
]);

// Closed shape per record kind (signed record = these + signature).
const BASE_FIELDS = ['schema', 'version', 'kind', 'numId', 'sequence', 'recordId'];
export const NUM_RECORD_FIELDS = Object.freeze({
  issuance: Object.freeze([
    ...BASE_FIELDS,
    'recipientId', 'recipientPublicKey', 'amountUnits', 'issuedAt',
    'issuerId', 'issuerPublicKey', 'effect', 'authorityStatus',
  ]),
  transfer: Object.freeze([
    ...BASE_FIELDS,
    'fromId', 'fromPublicKey', 'toId', 'amountUnits', 'accountSequence',
    'transferredAt', 'effect', 'authorityStatus',
  ]),
  'utility-payment': Object.freeze([
    ...BASE_FIELDS,
    'payerId', 'payerPublicKey', 'providerId', 'service',
    'serviceRefDigest', 'amountUnits', 'burnUnits', 'providerUnits',
    'accountSequence', 'paidAt', 'effect', 'authorityStatus',
  ]),
  bond: Object.freeze([
    ...BASE_FIELDS,
    'bondId', 'bonderId', 'bonderPublicKey', 'bondRole', 'amountUnits',
    'accountSequence', 'bondedAt', 'unlockAt', 'effect', 'authorityStatus',
  ]),
  release: Object.freeze([
    ...BASE_FIELDS,
    'bondId', 'bonderId', 'bonderPublicKey', 'amountUnits',
    'accountSequence', 'releasedAt', 'effect', 'authorityStatus',
  ]),
  slash: Object.freeze([
    ...BASE_FIELDS,
    'bondId', 'bonderId', 'amountUnits', 'misbehaviorProof',
    'proofDigest', 'slashedAt', 'issuerId', 'issuerPublicKey',
    'effect', 'authorityStatus',
  ]),
});

export const NUM_REASONS = Object.freeze([
  'NUM_RECORD_INVALID',
  'NUM_UNSIGNED_LINK',
  'NUM_DIGEST_MISMATCH',
  'NUM_SIGNATURE_INVALID',
  'NUM_KEY_MISMATCH',
  'NUM_ACCOUNT_NOT_FOUND',
  'NUM_ACCOUNT_KEY_CONFLICT',
  'NUM_INSUFFICIENT_BALANCE',
  'NUM_SUPPLY_CAP_EXCEEDED',
  'NUM_SEQUENCE_MISMATCH',
  'NUM_REPLAY_REFUSED',
  'NUM_BOND_NOT_FOUND',
  'NUM_BOND_TOO_SMALL',
  'NUM_BOND_LOCKED',
  'NUM_BOND_EXHAUSTED',
  'NUM_DOUBLE_SLASH_REFUSED',
  'NUM_DOUBLE_RELEASE_REFUSED',
  'NUM_FEE_MISMATCH',
  'NUM_EFFECT_MISMATCH',
  'NUM_CONSERVATION_VIOLATED',
]);

export class NumTokenError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'NumTokenError';
    this.code = code;
    this.reason = code;
  }
}

export function numFail(code, message) {
  throw new NumTokenError(code, message);
}

export function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function checkNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.length === 0) {
    numFail('NUM_RECORD_INVALID', `${field} must be a non-empty string`);
  }
  return value;
}

export function checkHex64(value, field) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    numFail('NUM_RECORD_INVALID', `${field} must be 64 lowercase hex characters`);
  }
  return value;
}

// Abstract units: positive decimal integer strings (BigInt-safe).
// Zero allowed only where allowZero is set (e.g. burn portion).
export function checkAmountUnits(value, field = 'amountUnits', { allowZero = false } = {}) {
  const pattern = allowZero ? /^(0|[1-9]\d*)$/ : /^[1-9]\d*$/;
  if (typeof value !== 'string' || !pattern.test(value)) {
    numFail(
      'NUM_RECORD_INVALID',
      `${field} must be a ${allowZero ? 'non-negative' : 'positive'} integer-unit decimal string`,
    );
  }
  return value;
}

export function normalizeTimestamp(value, field) {
  if (typeof value !== 'string' || value.length === 0 || !value.endsWith('Z')) {
    numFail('NUM_RECORD_INVALID', `${field} must be an ISO-8601 UTC timestamp string ending in 'Z'`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    numFail('NUM_RECORD_INVALID', `${field} is not a parseable timestamp: ${JSON.stringify(value)}`);
  }
  return new Date(ms).toISOString();
}

export function checkPublicKey(value, field) {
  checkHex64(value, field);
  try {
    decodeStrictEd25519Point(new Uint8Array(Buffer.from(value, 'hex')));
  } catch {
    numFail('NUM_RECORD_INVALID', `${field} is not a valid strict Ed25519 public key point`);
  }
  return value.toLowerCase();
}

function checkClosedShape(obj, fields, what) {
  if (!isPlainObject(obj)) numFail('NUM_RECORD_INVALID', `${what} must be a plain object`);
  for (const key of Object.keys(obj)) {
    if (!fields.includes(key)) {
      numFail('NUM_RECORD_INVALID', `${what} has unknown field '${key}'`);
    }
  }
  for (const field of fields) {
    if (obj[field] === undefined) {
      numFail('NUM_RECORD_INVALID', `${what} is missing required field '${field}'`);
    }
  }
}

// ---------------------------------------------------------------------
// Token definition
// ---------------------------------------------------------------------

// validateNumDefinition(def) — closed-shape, fail-closed. Supply
// policy is a fixed cap decided in the definition; feeBurnBps is
// the burned share of every utility fee (rest to the provider);
// serviceFees pins the exact fee per verified service.
export function validateNumDefinition(def) {
  checkClosedShape(def, NUM_DEFINITION_FIELDS, 'NUM definition');
  if (def.schema !== NUM_TOKEN_SCHEMA) {
    numFail('NUM_RECORD_INVALID', `NUM schema must be ${NUM_TOKEN_SCHEMA}`);
  }
  if (def.version !== NUM_TOKEN_VERSION) {
    numFail('NUM_RECORD_INVALID', `NUM version must be ${NUM_TOKEN_VERSION}`);
  }
  if (def.symbol !== NUM_SYMBOL) numFail('NUM_RECORD_INVALID', `symbol must be ${NUM_SYMBOL}`);
  checkNonEmptyString(def.name, 'name');
  if (def.role !== NUM_ROLE) {
    numFail('NUM_RECORD_INVALID', `role must be '${NUM_ROLE}' (owner decision Dec 12, 2026)`);
  }
  if (def.decimals !== NUM_DECIMALS) {
    numFail('NUM_RECORD_INVALID', `decimals must be ${NUM_DECIMALS} (matches NUSD)`);
  }
  checkAmountUnits(def.supplyCapUnits, 'supplyCapUnits');
  if (!Number.isSafeInteger(def.feeBurnBps) || def.feeBurnBps < 0 || def.feeBurnBps > 10000) {
    numFail('NUM_RECORD_INVALID', 'feeBurnBps must be an integer in [0, 10000]');
  }
  checkAmountUnits(def.minBondUnits, 'minBondUnits');
  if (!Number.isSafeInteger(def.unbondingSeconds) || def.unbondingSeconds < 0) {
    numFail('NUM_RECORD_INVALID', 'unbondingSeconds must be a non-negative integer');
  }
  if (!Array.isArray(def.serviceFees) || def.serviceFees.length === 0) {
    numFail('NUM_RECORD_INVALID', 'serviceFees must be a non-empty array');
  }
  const seenServices = new Set();
  const serviceFees = def.serviceFees.map((entry, i) => {
    checkClosedShape(entry, ['service', 'feeUnits'], `serviceFees[${i}]`);
    if (!NUM_SERVICES.includes(entry.service)) {
      numFail('NUM_RECORD_INVALID', `serviceFees[${i}].service must be one of ${NUM_SERVICES.join(', ')}`);
    }
    if (seenServices.has(entry.service)) {
      numFail('NUM_RECORD_INVALID', `serviceFees lists '${entry.service}' twice`);
    }
    seenServices.add(entry.service);
    checkAmountUnits(entry.feeUnits, `serviceFees[${i}].feeUnits`);
    return Object.freeze({ service: entry.service, feeUnits: entry.feeUnits });
  });
  // Canonical order: sorted by service name, so equal definitions
  // always encode equal regardless of caller ordering.
  serviceFees.sort((a, b) => (a.service < b.service ? -1 : 1));
  checkNonEmptyString(def.issuerId, 'issuerId');
  const issuerPublicKey = checkPublicKey(def.issuerPublicKey, 'issuerPublicKey');
  const createdAt = normalizeTimestamp(def.createdAt, 'createdAt');
  return Object.freeze({
    schema: def.schema,
    version: def.version,
    symbol: def.symbol,
    name: def.name,
    role: def.role,
    decimals: def.decimals,
    supplyCapUnits: def.supplyCapUnits,
    feeBurnBps: def.feeBurnBps,
    minBondUnits: def.minBondUnits,
    unbondingSeconds: def.unbondingSeconds,
    serviceFees: Object.freeze(serviceFees),
    issuerId: def.issuerId,
    issuerPublicKey,
    createdAt,
  });
}

export function computeNumDigest(def) {
  // Accepts a bare definition or a definition record.
  const { numId, numDigest, ...bare } = def ?? {};
  return sha256Hex(canonicalBytes(validateNumDefinition(bare)));
}

// createNumDefinition(def) — definition + content-bound numId.
export function createNumDefinition(def) {
  const normalized = validateNumDefinition(def);
  const numDigest = sha256Hex(canonicalBytes(normalized));
  return Object.freeze({ ...normalized, numId: numDigest, numDigest });
}

export function validateNumDefinitionRecord(record) {
  checkClosedShape(record, NUM_DEFINITION_RECORD_FIELDS, 'NUM definition record');
  const { numId, numDigest, ...def } = record;
  const normalized = validateNumDefinition(def);
  const recomputed = sha256Hex(canonicalBytes(normalized));
  if (numId !== recomputed || numDigest !== recomputed) {
    numFail('NUM_DIGEST_MISMATCH', 'numId/numDigest do not recompute from the definition');
  }
  return Object.freeze({ ...normalized, numId, numDigest });
}

// feeForService(definition, service) -> feeUnits string, or throw.
export function feeForService(definition, service) {
  const entry = definition.serviceFees.find((e) => e.service === service);
  if (entry === undefined) {
    numFail('NUM_FEE_MISMATCH', `no fee defined for service '${service}'`);
  }
  return entry.feeUnits;
}

// splitFee(definition, amountUnits) -> { burnUnits, providerUnits }
// burn = floor(amount * feeBurnBps / 10000); provider = remainder.
// Conservation: burn + provider == amount, exactly.
export function splitFee(definition, amountUnits) {
  const amount = BigInt(amountUnits);
  const burn = (amount * BigInt(definition.feeBurnBps)) / 10000n;
  return Object.freeze({
    burnUnits: burn.toString(),
    providerUnits: (amount - burn).toString(),
  });
}

// ---------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------

// computeRecordId(unsignedRecordWithoutRecordId) — content-bound id.
export function computeRecordId(content) {
  return sha256Hex(canonicalBytes(content));
}

// computeProofDigest(misbehaviorProof) — binds the proof object a
// slash claims. Proves the proof was recorded, not that it is true.
export function computeProofDigest(proof) {
  if (!isPlainObject(proof) || Object.keys(proof).length === 0) {
    numFail('NUM_RECORD_INVALID', 'misbehaviorProof must be a non-empty plain object');
  }
  return sha256Hex(canonicalBytes(proof));
}

const UNSIGNED_LINK_FIELDS = Object.freeze([
  'links', 'link', 'relatedReceipt', 'parentReceipt',
  'settlementAnchor', 'externalReference', 'nextReceiptDigest',
]);

// validateNumRecordShape(record) — closed-shape structural check of
// a SIGNED record. Throws NumTokenError. Signature and ledger
// semantics are checked by the ledger/verifier, not here.
export function validateNumRecordShape(record) {
  if (!isPlainObject(record)) numFail('NUM_RECORD_INVALID', 'record must be a plain object');
  const kind = record.kind;
  if (!NUM_RECORD_KINDS.includes(kind)) {
    numFail('NUM_RECORD_INVALID', `record kind must be one of ${NUM_RECORD_KINDS.join(', ')}`);
  }
  const fields = NUM_RECORD_FIELDS[kind];
  for (const key of Object.keys(record)) {
    if (key !== 'signature' && !fields.includes(key) && UNSIGNED_LINK_FIELDS.includes(key)) {
      numFail('NUM_UNSIGNED_LINK', `record carries unsigned link field '${key}'`);
    }
  }
  checkClosedShape(
    Object.fromEntries(Object.entries(record).filter(([k]) => k !== 'signature')),
    fields,
    `${kind} record`,
  );
  if (record.schema !== NUM_RECORD_SCHEMAS[kind]) {
    numFail('NUM_RECORD_INVALID', `${kind} schema must be ${NUM_RECORD_SCHEMAS[kind]}`);
  }
  if (record.version !== NUM_TOKEN_VERSION) {
    numFail('NUM_RECORD_INVALID', `record version must be ${NUM_TOKEN_VERSION}`);
  }
  checkHex64(record.numId, 'numId');
  checkHex64(record.recordId, 'recordId');
  if (!Number.isSafeInteger(record.sequence) || record.sequence < 1) {
    numFail('NUM_RECORD_INVALID', 'sequence must be a positive integer');
  }
  if (record.authorityStatus !== 'not_conferred') {
    numFail('NUM_RECORD_INVALID', "authorityStatus must be 'not_conferred'");
  }
  if (!isPlainObject(record.effect)) {
    numFail('NUM_RECORD_INVALID', 'record.effect must be a plain object');
  }
  if (typeof record.signature !== 'string' || !/^[0-9a-f]{128}$/.test(record.signature)) {
    numFail('NUM_RECORD_INVALID', 'record.signature must be 128 lowercase hex characters');
  }
  // recordId must recompute from the unsigned content.
  const { signature, recordId, ...content } = record;
  if (computeRecordId(content) !== recordId) {
    numFail('NUM_DIGEST_MISMATCH', 'recordId does not recompute from record content');
  }
  return record;
}
