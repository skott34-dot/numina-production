// numina-nusd-redemption.js — NUSD REDEMPTION state machine (JS layer).
//
// Mirrors the NuminaUSDRedemption candidate (runtime/nusd/contracts/
// NuminaUSDRedemption.sol) and the recorded redemption policy
// (src/nusd-http.js: NUSD_REDEMPTION_POLICY, policy_id
// nusd-redemption-operator-3), adapted to the RETAINED 18-decimal
// NuminaUSD deployment. The Solidity candidate is 18 decimals
// (constructor reverts unless decimals() == 18), matching the
// retained deployment, so the cent quantum here is 10^16 NUSD
// base units (nusd-http.js: nusdBaseUnitsPerUsdCent
// '10000000000000000').
//
// Recorded states (nusd-http.js) — FAIL-CLOSED, never assumed:
//   redemption_available: false
//   holder_agreement: not_activated (terms_effective: false)
//   issuer.eligibility: unverified
//   conversion workflow USD leg: initiallyPaused: true,
//     bankSubmissionImplemented: false
// A redemption request against any of those states is refused with
// the cause named. Nothing here moves funds, submits a bank payment,
// or burns tokens: a paid attestation only RECORDS the burn the
// contract would perform; the bank payout itself is a separate,
// off-chain, operator-handled step attested by a distinct confirmer.
//
// Money: all amounts are BigInt base units. NUSD has 18 decimals,
// USD has 2. The rate is 1 NUSD = 1 USD, fee 0, spread 0 bps.
// Sub-cent amounts are REJECTED, never rounded down (a holder's
// claim must not silently shrink).
import {NUSD_REDEMPTION_POLICY, NUSD_CONVERSION_WORKFLOW} from './nusd-http.js';
import {addNusdBaseUnits, multiplyNusdBaseUnits, parseNusdBaseUnits, subtractNusdBaseUnits} from './numina-nusd-amount.js';

export const NUSD_REDEMPTION_SCHEMA = 'numina.nusd.redemption.v1';
export const NUSD_DECIMALS = 18;
export const USD_DECIMALS = 2;
export const NUSD_UNITS_PER_USD_CENT = 10n ** 16n;
export const NUSD_MINIMUM_BASE_UNITS = NUSD_UNITS_PER_USD_CENT;
export const NUSD_INCREMENT_BASE_UNITS = NUSD_UNITS_PER_USD_CENT;
export const RATE_NUMERATOR = 1n;
export const RATE_DENOMINATOR = 1n;
export const PROCESSING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const PAYOUT_INITIATION_BANKING_DAYS = 2;
export const HOLD_REVIEW_BANKING_DAYS = 5;
export const CUTOFF_HOUR_NY = 17;
export const TIMEZONE_NY = 'America/New_York';
export const NUMINA_CHAIN_ID = 962421430;

export const REDEMPTION_STATUSES = Object.freeze([
  'UNUSED', 'REQUESTED', 'PROCESSING', 'PAID_ATTESTED',
  'REFUNDABLE', 'REFUNDED', 'CANCELLED', 'RECONCILIATION',
]);

export const ELIGIBILITY_CHECKS = Object.freeze([
  'holderIdentityVerified',
  'screeningPassed',
  'jurisdictionAndAccountEligible',
  'balanceClear',
]);

export const ELIGIBILITY_FAILURE_CODES = Object.freeze({
  holderIdentityVerified: 'HOLDER_NOT_VERIFIED',
  screeningPassed: 'SCREENING_NOT_PASSED',
  jurisdictionAndAccountEligible: 'JURISDICTION_OR_ACCOUNT_INELIGIBLE',
  balanceClear: 'BALANCE_ENCUMBERED_OR_REDEEMED',
});

export const PERMITTED_HOLDS = Object.freeze([
  'applicable_law_or_court_order',
  'unresolved_identity_fraud_sanctions_or_ownership_dispute',
]);

export class NusdRedemptionError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'NusdRedemptionError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new NusdRedemptionError(code, message, details);
}

function parseBaseUnits(value, code = 'INVALID_REDEMPTION_AMOUNT') {
  try {
    return parseNusdBaseUnits(value, code);
  } catch (error) {
    fail(code, error.message);
  }
}

function checkedEscrowAdd(total, amount) {
  try {
    return addNusdBaseUnits(total, amount);
  } catch (error) {
    fail('INVALID_REDEMPTION_AMOUNT', error.message);
  }
}

function checkedEscrowSubtract(total, amount) {
  try {
    return subtractNusdBaseUnits(total, amount);
  } catch (error) {
    fail('INVALID_REDEMPTION_AMOUNT', error.message);
  }
}

function requireNonEmptyString(value, code, message) {
  if (typeof value !== 'string' || value.length === 0) fail(code, message);
  return value;
}

/// Recorded activation, read from the policy record. This is the
/// state the repository actually records: redemption not available,
/// no active holder agreement, issuer eligibility unverified, and
/// the USD leg initially paused. Any code path that needs an active
/// redemption must be handed an explicit, verified activation record
/// instead; this function never invents one.
export function recordedRedemptionActivation() {
  return Object.freeze({
    redemptionAvailable: NUSD_REDEMPTION_POLICY.redemption_available === true,
    holderAgreementActive:
      NUSD_REDEMPTION_POLICY.holder_agreement?.status === 'activated' &&
      NUSD_REDEMPTION_POLICY.rights?.terms_effective === true,
    issuerEligibility: NUSD_REDEMPTION_POLICY.issuer?.eligibility ?? 'unverified',
    paused: NUSD_CONVERSION_WORKFLOW.usd?.initiallyPaused !== false,
    activationRequirementsMet: false,
    source: 'numina.nusd.redemption_policy.v2',
  });
}

/// An explicit activation record. Every field must be supplied and
/// true/verified; a partial record is a construction error, not a
/// half-active redemption layer.
export function activationForRedemption(input) {
  if (!input || typeof input !== 'object') {
    fail('INVALID_ACTIVATION', 'Activation must be an object naming every requirement.');
  }
  const missing = [];
  if (input.redemptionAvailable !== true) missing.push('redemptionAvailable');
  if (input.holderAgreementActive !== true) missing.push('holderAgreementActive');
  if (input.issuerEligibility !== 'verified') missing.push('issuerEligibility');
  if (input.activationRequirementsMet !== true) missing.push('activationRequirementsMet');
  if (missing.length > 0) {
    fail('INVALID_ACTIVATION', 'Activation record is incomplete.', {missing});
  }
  return Object.freeze({
    redemptionAvailable: true,
    holderAgreementActive: true,
    issuerEligibility: 'verified',
    paused: input.paused === true,
    activationRequirementsMet: true,
    source: input.source ?? 'owner_verified_activation',
  });
}

function emptyRoles() {
  return {holders: new Set(), operators: new Set(), confirmers: new Set(), pausers: new Set(), admins: new Set()};
}

export function createRedemptionStore(activation = recordedRedemptionActivation(), roles = {}) {
  if (!activation || typeof activation !== 'object') {
    fail('INVALID_ACTIVATION', 'Activation must be an object.');
  }
  const store = {
    schema: NUSD_REDEMPTION_SCHEMA,
    activation,
    paused: activation.paused === true,
    roles: emptyRoles(),
    records: new Map(),
    paymentReferences: new Set(),
    evidenceHashes: new Set(),
    totalEscrowedNusd: 0n,
  };
  for (const [role, ids] of Object.entries(roles)) {
    if (!Object.hasOwn(store.roles, role)) fail('UNSUPPORTED_ROLE', `Unknown role: ${role}.`);
    for (const id of ids ?? []) store.roles[role].add(id);
  }
  return store;
}

export function grantRole(store, {role, id, byAdmin}) {
  if (!store.roles.admins.has(byAdmin)) fail('ROLE_NOT_GRANTED', 'Only an admin grants roles.');
  if (!Object.hasOwn(store.roles, role)) fail('UNSUPPORTED_ROLE', `Unknown role: ${role}.`);
  requireNonEmptyString(id, 'INVALID_REQUEST', 'Role holder id must be a non-empty string.');
  store.roles[role].add(id);
  return true;
}

function requireRole(store, role, id, code = 'ROLE_NOT_GRANTED') {
  if (!store.roles[role]?.has(id)) fail(code, `Caller ${String(id)} does not hold role ${role}.`);
}

/// 1 NUSD = 1 USD. Rejects zero and any amount that is not a whole
/// number of USD cents. Sub-cent remainders are refused, never
/// rounded down: quoteUsdCents(10^16 - 1) throws.
export function quoteUsdCents(amountNusd) {
  const amount = parseBaseUnits(amountNusd);
  if (amount === 0n) fail('INVALID_REDEMPTION_AMOUNT', 'Redemption amount must be greater than zero.');
  if (amount % NUSD_UNITS_PER_USD_CENT !== 0n) {
    fail('INVALID_REDEMPTION_AMOUNT', 'Amount is not a whole number of USD cents; sub-cent amounts are rejected, never rounded down.');
  }
  return amount / NUSD_UNITS_PER_USD_CENT;
}

/// Inverse of quoteUsdCents: exact NUSD base units for a whole-cent
/// USD amount. Rejects zero and negative cents.
export function nusdBaseUnitsForUsdCents(usdCents) {
  const cents = parseBaseUnits(usdCents);
  if (cents === 0n) fail('INVALID_REDEMPTION_AMOUNT', 'USD cents must be greater than zero.');
  try {
    return multiplyNusdBaseUnits(cents, NUSD_UNITS_PER_USD_CENT);
  } catch (error) {
    fail('INVALID_REDEMPTION_AMOUNT', error.message);
  }
}

function checkEligibility(eligibility) {
  if (!eligibility || typeof eligibility !== 'object') {
    fail('HOLDER_NOT_VERIFIED', 'Eligibility evidence is missing.');
  }
  for (const check of ELIGIBILITY_CHECKS) {
    if (eligibility[check] !== true) {
      fail(
        ELIGIBILITY_FAILURE_CODES[check],
        `Eligibility check failed: ${check}.`,
        {check},
      );
    }
  }
}

function checkActivation(store) {
  const a = store.activation;
  if (a.redemptionAvailable !== true) {
    fail('REDEMPTION_NOT_AVAILABLE', 'Redemption is not available: the recorded policy has redemption_available=false.');
  }
  if (a.holderAgreementActive !== true) {
    fail('HOLDER_AGREEMENT_NOT_ACTIVE', 'No effective holder agreement: terms are not effective.');
  }
  if (a.issuerEligibility !== 'verified') {
    fail('ISSUER_ELIGIBILITY_UNVERIFIED', 'Issuer eligibility is unverified.');
  }
  if (a.activationRequirementsMet !== true) {
    fail('ACTIVATION_REQUIREMENTS_UNMET', 'One or more activation requirements are unmet.');
  }
}

function getRecord(store, holder, operationId) {
  const byHolder = store.records.get(holder);
  return byHolder?.get(operationId) ?? null;
}

function snapshot(record) {
  return Object.freeze({...record});
}

export function getRedemption(store, holder, operationId) {
  const record = getRecord(store, holder, operationId);
  return record ? snapshot(record) : null;
}

export function totalEscrowedNusd(store) {
  return store.totalEscrowedNusd;
}

/// Request a redemption: escrows NUSD for an operator-handled bank
/// payout. Idempotent on exact replay of the same operationId with
/// the same parameters; a different amount or destination under a
/// reused operationId is OPERATION_MUTATION.
export function requestRedemption(store, request) {
  checkActivation(store);
  if (store.paused) fail('REDEMPTION_PAUSED', 'The redemption layer is paused.');
  requireRole(store, 'holders', request?.holder);
  const operationId = requireNonEmptyString(request?.operationId, 'INVALID_REQUEST', 'operationId must be a non-empty string.');
  const holder = request.holder;
  const destinationCommitment = requireNonEmptyString(
    request?.destinationCommitment,
    'INVALID_REQUEST',
    'destinationCommitment must be a non-empty string (salted opaque commitment; never a raw account number).',
  );
  checkEligibility(request.eligibility);
  const amountNusd = parseBaseUnits(request?.amountNusd);
  const usdCents = quoteUsdCents(amountNusd);
  if (amountNusd < NUSD_MINIMUM_BASE_UNITS) {
    fail('INVALID_REDEMPTION_AMOUNT', `Amount is below the 0.01 NUSD minimum (${NUSD_MINIMUM_BASE_UNITS} base units).`);
  }
  const existing = getRecord(store, holder, operationId);
  if (existing) {
    if (existing.amountNusd !== amountNusd || existing.destinationCommitment !== destinationCommitment) {
      fail('OPERATION_MUTATION', 'operationId already used with different amount or destination.');
    }
    return snapshot(existing);
  }
  const record = {
    operationId,
    holder,
    amountNusd,
    usdCents,
    destinationCommitment,
    paymentOperator: null,
    paymentReference: null,
    evidenceHash: null,
    processingDeadlineMs: null,
    hold: null,
    burned: false,
    status: 'REQUESTED',
  };
  const nextTotalEscrowed = checkedEscrowAdd(store.totalEscrowedNusd, amountNusd);
  if (!store.records.has(holder)) store.records.set(holder, new Map());
  store.records.get(holder).set(operationId, record);
  store.totalEscrowedNusd = nextTotalEscrowed;
  return snapshot(record);
}

/// Holder cancellation, allowed only before the operator starts the
/// bank attempt. Returns the escrowed amount to the holder's record.
export function cancelRedemption(store, {holder, operationId}) {
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (record.status === 'CANCELLED') return snapshot(record);
  if (record.status !== 'REQUESTED') {
    fail('INVALID_STATE', `Cannot cancel a redemption in status ${record.status}.`);
  }
  record.status = 'CANCELLED';
  store.totalEscrowedNusd = checkedEscrowSubtract(store.totalEscrowedNusd, record.amountNusd);
  return snapshot(record);
}

/// Records a durable payment attempt reference before the separate
/// bank submission. This call does NOT submit a bank payment; its
/// reference must drive the bank adapter's idempotency.
export function beginPayment(store, {holder, operationId, paymentReference, operator, nowMs}) {
  requireRole(store, 'operators', operator);
  if (store.paused) fail('REDEMPTION_PAUSED', 'The redemption layer is paused.');
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (record.hold) fail('HOLD_ACTIVE', `Redemption is held (${record.hold.kind}); resolve the hold before payment.`, {hold: record.hold.kind});
  const reference = requireNonEmptyString(paymentReference, 'INVALID_REQUEST', 'paymentReference must be a non-empty string.');
  if (record.status === 'PROCESSING' && record.paymentReference === reference) return snapshot(record);
  if (record.status !== 'REQUESTED') {
    fail('INVALID_STATE', `Cannot begin payment for a redemption in status ${record.status}.`);
  }
  if (store.paymentReferences.has(reference)) fail('REFERENCE_ALREADY_USED', 'paymentReference was already used.');
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  store.paymentReferences.add(reference);
  record.paymentOperator = operator;
  record.paymentReference = reference;
  record.processingDeadlineMs = now + PROCESSING_WINDOW_MS;
  record.status = 'PROCESSING';
  return snapshot(record);
}

/// Marks an overdue payment attempt for reconciliation without
/// releasing escrow. Anyone may mark it; only a distinct confirmer
/// with terminal provider evidence can close the claim.
export function markReconciliationRequired(store, {holder, operationId, paymentReference, nowMs}) {
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (record.status === 'RECONCILIATION' && record.paymentReference === paymentReference) return snapshot(record);
  if ((record.status !== 'PROCESSING' && record.status !== 'RECONCILIATION') ||
      record.paymentReference !== paymentReference) {
    fail('INVALID_STATE', `Cannot mark reconciliation for a redemption in status ${record.status}.`);
  }
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  if (now <= record.processingDeadlineMs) {
    fail('INVALID_STATE', 'Processing deadline has not passed yet.');
  }
  record.status = 'RECONCILIATION';
  return snapshot(record);
}

/// A distinct confirmer records the bank's confirmed final outcome
/// for the exact gross amount. Paid NUSD is marked burned only
/// here; failure makes the claim refundable, never silently
/// cancelled. The confirmer is a trust boundary, not a bank oracle:
/// do not attest uncertain outcomes.
export function attestBankOutcome(store, {holder, operationId, paymentReference, evidenceHash, usdCents, paid, confirmer}) {
  requireRole(store, 'confirmers', confirmer);
  if (store.paused) fail('REDEMPTION_PAUSED', 'The redemption layer is paused.');
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (confirmer === record.paymentOperator) {
    fail('ROLE_CONFLICT', 'The confirmer must differ from the payment operator.');
  }
  if (record.hold) fail('HOLD_ACTIVE', `Redemption is held (${record.hold.kind}); resolve the hold before attestation.`, {hold: record.hold.kind});
  const reference = requireNonEmptyString(paymentReference, 'INVALID_REQUEST', 'paymentReference must be a non-empty string.');
  const evidence = requireNonEmptyString(evidenceHash, 'INVALID_REQUEST', 'evidenceHash must be a non-empty string.');
  const cents = parseBaseUnits(usdCents);
  if (cents !== record.usdCents) {
    fail('INVALID_REQUEST', 'Attested USD cents must equal the redemption\'s exact gross amount.');
  }
  if ((paid && record.status === 'PAID_ATTESTED') ||
      (!paid && (record.status === 'REFUNDABLE' || record.status === 'REFUNDED'))) {
    if (record.paymentReference !== reference || record.evidenceHash !== evidence) {
      fail('OPERATION_MUTATION', 'Replayed attestation does not match the recorded reference and evidence.');
    }
    return snapshot(record);
  }
  if ((record.status !== 'PROCESSING' && record.status !== 'RECONCILIATION') ||
      record.paymentReference !== reference) {
    fail('INVALID_STATE', `Cannot attest a bank outcome for a redemption in status ${record.status}.`);
  }
  if (store.evidenceHashes.has(evidence)) fail('REFERENCE_ALREADY_USED', 'evidenceHash was already used.');
  store.evidenceHashes.add(evidence);
  record.evidenceHash = evidence;
  record.status = paid ? 'PAID_ATTESTED' : 'REFUNDABLE';
  if (paid) {
    record.burned = true;
    store.totalEscrowedNusd = checkedEscrowSubtract(store.totalEscrowedNusd, record.amountNusd);
  }
  return snapshot(record);
}

/// Returns escrowed NUSD to the holder of a refundable claim.
/// Revoking holder eligibility or pausing does not revoke an
/// approved refund.
export function claimRefund(store, {holder, operationId}) {
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (record.status === 'REFUNDED') return snapshot(record);
  if (record.status !== 'REFUNDABLE') {
    fail('INVALID_STATE', `Cannot refund a redemption in status ${record.status}.`);
  }
  record.status = 'REFUNDED';
  store.totalEscrowedNusd = checkedEscrowSubtract(store.totalEscrowedNusd, record.amountNusd);
  return snapshot(record);
}

/// Applies one of the policy's permitted holds. A held redemption
/// cannot begin payment or be attested until the hold is released.
/// The hold review window is 5 banking days from application.
export function applyHold(store, {holder, operationId, hold, operator, nowMs}) {
  requireRole(store, 'operators', operator);
  if (!PERMITTED_HOLDS.includes(hold)) {
    fail('INVALID_HOLD', `Hold must be one of: ${PERMITTED_HOLDS.join(', ')}.`, {permitted: PERMITTED_HOLDS});
  }
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (record.status === 'PAID_ATTESTED' || record.status === 'REFUNDED' || record.status === 'CANCELLED') {
    fail('INVALID_STATE', `Cannot hold a terminal redemption in status ${record.status}.`);
  }
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  record.hold = Object.freeze({
    kind: hold,
    appliedAtMs: now,
    reviewDueMs: bankingDaysAfter(now, HOLD_REVIEW_BANKING_DAYS),
  });
  return snapshot(record);
}

export function releaseHold(store, {holder, operationId, operator}) {
  requireRole(store, 'operators', operator);
  const record = getRecord(store, holder, operationId);
  if (!record) fail('REDEMPTION_NOT_FOUND', 'No such redemption.');
  if (!record.hold) return snapshot(record);
  record.hold = null;
  return snapshot(record);
}

export function pauseRedemption(store, {by}) {
  requireRole(store, 'pausers', by);
  store.paused = true;
  return true;
}

export function unpauseRedemption(store, {by}) {
  requireRole(store, 'admins', by);
  checkActivation(store);
  store.paused = false;
  return true;
}

function isBankingDay(dateMs, isBankHoliday) {
  const day = new Date(dateMs).getUTCDay();
  if (day === 0 || day === 6) return false;
  if (typeof isBankHoliday === 'function' && isBankHoliday(new Date(dateMs))) return false;
  return true;
}

/// Advances n banking days (Monday-Friday, excluding US Federal
/// Reserve holidays supplied by the caller via isBankHoliday).
/// Without a holiday calendar only weekends are skipped; the
/// caller must supply one before this is used for a real payout
/// schedule.
export function bankingDaysAfter(startMs, n, isBankHoliday) {
  if (!Number.isInteger(n) || n < 0) fail('INVALID_REQUEST', 'Banking days must be a non-negative integer.');
  let ms = startMs;
  let remaining = n;
  while (remaining > 0) {
    ms += 24 * 60 * 60 * 1000;
    if (isBankingDay(ms, isBankHoliday)) remaining -= 1;
  }
  return ms;
}

function nyHour(ms) {
  return Number(new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE_NY, hour: 'numeric', hour12: false,
  }).format(new Date(ms)));
}

/// Start (00:00 UTC) of the next banking day strictly after the
/// request's America/New_York calendar date. Noon-UTC stepping
/// keeps the UTC weekday equal to the New York weekday.
function startOfNextBankingDay(ms, isBankHoliday) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE_NY, year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  let cursor = Date.UTC(get('year'), get('month') - 1, get('day'), 12, 0, 0, 0);
  do {
    cursor += 24 * 60 * 60 * 1000;
  } while (!isBankingDay(cursor, isBankHoliday));
  const start = new Date(cursor);
  start.setUTCHours(0, 0, 0, 0);
  return start.getTime();
}

/// Payout initiation is due 2 banking days after receipt of a
/// complete valid request. Requests received after the 17:00
/// America/New_York cutoff start on the next banking day. Returns
/// the start-of-processing instant and the due instant.
export function payoutInitiationDueAt(requestedAtMs, isBankHoliday) {
  let start = requestedAtMs;
  if (nyHour(start) >= CUTOFF_HOUR_NY) start = startOfNextBankingDay(start, isBankHoliday);
  return Object.freeze({
    startsAtMs: start,
    dueAtMs: bankingDaysAfter(start, PAYOUT_INITIATION_BANKING_DAYS, isBankHoliday),
    bankingDays: PAYOUT_INITIATION_BANKING_DAYS,
    cutoffHourNy: CUTOFF_HOUR_NY,
    timezone: TIMEZONE_NY,
  });
}
