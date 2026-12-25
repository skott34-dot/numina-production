// numina-nusd-reserve.js — NUSD RESERVE accounting (JS layer).
//
// Implements the reserve rules recorded in src/nusd-http.js
// (NUSD_REDEMPTION_POLICY.reserves, policy_id
// nusd-redemption-operator-3):
//   permitted assets: US dollar cash; eligible USD demand deposits
//     with an insured depository institution; US Treasury obligations
//     with remaining maturity of no more than 93 days.
//   excluded: uncollected compute value; projected revenue;
//     internally assigned treasury entries without external asset
//     evidence; Numina-issued NUSD as its own backing; IP or
//     enterprise valuation; receivables and general Treasury claims.
//   minimum coverage: segregated eligible external USD reserves
//     cover outstanding NUSD including redemption-locked tokens, plus
//     unpaid USD claims for burned tokens not otherwise counted; no
//     claim counted twice.
//
// Recorded states (nusd-http.js) — FAIL-CLOSED, never assumed:
//   reserves.status: unverified; custodian: null;
//   verified_usd_value: null; holder_allocation: null;
//   owner_attestation: owner statement received, bank evidence NOT
//     received, independent verification NOT completed, does NOT
//     qualify as verified reserves.
// An owner statement alone never qualifies a holding. Coverage is
// computed only over a VERIFIED reserve state; computing a passing
// coverage from unverified numbers is refused.
//
// Money: all amounts are BigInt. NUSD outstanding is counted in
// whole units (1 NUSD = 1 USD = 100 USD cents). Reserve holdings
// are counted in USD cents. No floating-point math anywhere.
//
// NOTE: numina-smart-contracts/contracts/NuminaTreasuryReserve.sol
// is NOT the source for this module: it is a 6-decimal token that
// anchors to cluster root 726e35da, which is QUARANTINED
// (2026-10-23) and must never be used as a verified root. This
// module anchors to nothing but the recorded policy and the
// evidence attached to each holding.
import {NUSD_REDEMPTION_POLICY} from './nusd-http.js';
import {parseExactNonNegativeInteger} from './numina-nusd-amount.js';

export const NUSD_RESERVE_SCHEMA = 'numina.nusd.reserve.v1';
export const USD_CENTS_PER_NUSD_WHOLE_UNIT = 100n;
export const MAX_TREASURY_MATURITY_DAYS = 93;

export const PERMITTED_RESERVE_ASSETS = Object.freeze([
  'usd_cash',
  'usd_demand_deposit_insured',
  'us_treasury_le_93d',
]);

export const EXCLUDED_RESERVE_ASSETS = Object.freeze([
  'uncollected_compute_value',
  'projected_revenue',
  'internal_treasury_entry_no_external_evidence',
  'nusd_as_own_backing',
  'ip_or_enterprise_valuation',
  'receivables_or_general_treasury_claims',
]);

export const QUALIFYING_EVIDENCE_TYPES = Object.freeze([
  'bank_statement',
  'custodian_attestation',
  'treasury_auction_record',
  'independent_assurance',
]);

export const RESERVE_CLAIM_REASONS = Object.freeze([
  'burned_token_payout',
  'redemption_shortfall',
]);

export class NusdReserveError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'NusdReserveError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new NusdReserveError(code, message, details);
}

// Reserve quantities (USD cents, whole NUSD) are exact BigInt but
// are not token base units, so they are not uint256-bounded; the
// canonical-string / no-Number rules still apply in full.
function parseNonNegativeBigInt(value, code) {
  try {
    return parseExactNonNegativeInteger(value, {code, max: null});
  } catch (error) {
    fail(code, error.message);
  }
}

function requireNonEmptyString(value, code, message) {
  if (typeof value !== 'string' || value.length === 0) fail(code, message);
  return value;
}

/// The recorded reserve state: unverified, no custodian, no verified
/// value. Read from the policy record so a change to the record is
/// the only way this default moves.
export function recordedReserveState() {
  const r = NUSD_REDEMPTION_POLICY.reserves;
  return {
    schema: NUSD_RESERVE_SCHEMA,
    status: r.status ?? 'unverified',
    custodian: r.custodian ?? null,
    verifiedUsdCents: r.verified_usd_value ?? null,
    holderAllocation: r.holder_allocation ?? null,
    ownerAttestation: Object.freeze({...r.owner_attestation}),
    holdings: new Map(),
    claims: new Map(),
    verifiedAt: null,
  };
}

/// Classifies a reserve asset kind. Unknown kinds are ineligible
/// (fail-closed): an asset this module cannot name is never counted
/// as backing.
export function classifyReserveAsset(kind, holding = {}) {
  if (PERMITTED_RESERVE_ASSETS.includes(kind)) {
    if (kind === 'us_treasury_le_93d' &&
        typeof holding.remainingMaturityDays === 'number' &&
        holding.remainingMaturityDays > MAX_TREASURY_MATURITY_DAYS) {
      return {eligible: false, category: 'excluded', kind, reason: 'TREASURY_MATURITY_EXCEEDED'};
    }
    return {eligible: true, category: 'permitted', kind, reason: null};
  }
  if (EXCLUDED_RESERVE_ASSETS.includes(kind)) {
    return {eligible: false, category: 'excluded', kind, reason: 'EXCLUDED_RESERVE_ASSET'};
  }
  return {eligible: false, category: 'unknown', kind, reason: 'UNKNOWN_RESERVE_ASSET'};
}

/// Adds one segregated eligible external reserve holding. Rejects
/// excluded kinds, NUSD-as-its-own-backing, holdings without a
/// custodian, holdings whose only evidence is an owner statement,
/// duplicate holding ids, and non-positive amounts.
export function addReserveHolding(state, holding) {
  const id = requireNonEmptyString(holding?.id, 'INVALID_RESERVE_HOLDING', 'Holding id must be a non-empty string.');
  if (state.holdings.has(id)) fail('DUPLICATE_RESERVE_HOLDING', `Holding id ${id} is already recorded.`);
  const kind = holding?.kind;
  if (kind === 'nusd_as_own_backing') {
    fail('SELF_ISSUED_BACKING_REJECTED', 'Numina-issued NUSD cannot back itself.');
  }
  const classification = classifyReserveAsset(kind, holding);
  if (classification.category === 'unknown') {
    fail('UNKNOWN_RESERVE_ASSET', `Reserve asset kind is unknown and ineligible: ${String(kind)}.`);
  }
  if (!classification.eligible) {
    fail(
      classification.reason === 'TREASURY_MATURITY_EXCEEDED' ? 'TREASURY_MATURITY_EXCEEDED' : 'EXCLUDED_RESERVE_ASSET',
      `Reserve asset is excluded: ${kind}.`,
      {kind, reason: classification.reason},
    );
  }
  const custodian = requireNonEmptyString(holding?.custodian, 'RESERVE_CUSTODIAN_MISSING', 'A reserve holding must name its custodian.');
  if (!QUALIFYING_EVIDENCE_TYPES.includes(holding?.evidenceType)) {
    fail(
      'INSUFFICIENT_RESERVE_EVIDENCE',
      'A reserve holding needs qualifying evidence (bank statement, custodian attestation, treasury auction record, or independent assurance). An owner statement alone does not qualify.',
      {evidenceType: holding?.evidenceType ?? null},
    );
  }
  const amountUsdCents = parseNonNegativeBigInt(holding?.amountUsdCents, 'INVALID_RESERVE_HOLDING');
  if (amountUsdCents === 0n) fail('INVALID_RESERVE_HOLDING', 'A reserve holding must be greater than zero.');
  const record = Object.freeze({
    id,
    kind,
    amountUsdCents,
    custodian,
    evidenceType: holding.evidenceType,
    evidenceRef: requireNonEmptyString(holding?.evidenceRef, 'INVALID_RESERVE_HOLDING', 'evidenceRef must be a non-empty string.'),
    remainingMaturityDays: kind === 'us_treasury_le_93d' ? (holding.remainingMaturityDays ?? null) : null,
  });
  state.holdings.set(id, record);
  return record;
}

/// Records one unpaid USD claim against the reserves (for example a
/// payout owed for burned tokens). A claim id is counted once: a
/// duplicate is refused, never double-counted.
export function recordReserveClaim(state, claim) {
  const id = requireNonEmptyString(claim?.id, 'INVALID_RESERVE_CLAIM', 'Claim id must be a non-empty string.');
  if (state.claims.has(id)) fail('DUPLICATE_RESERVE_CLAIM', `Claim id ${id} is already recorded; no claim is counted twice.`);
  if (!RESERVE_CLAIM_REASONS.includes(claim?.reason)) {
    fail('INVALID_RESERVE_CLAIM', `Claim reason must be one of: ${RESERVE_CLAIM_REASONS.join(', ')}.`);
  }
  const usdCents = parseNonNegativeBigInt(claim?.usdCents, 'INVALID_RESERVE_CLAIM');
  if (usdCents === 0n) fail('INVALID_RESERVE_CLAIM', 'A reserve claim must be greater than zero.');
  const record = Object.freeze({id, reason: claim.reason, usdCents});
  state.claims.set(id, record);
  return record;
}

/// Total unpaid USD claims recorded against the reserves, in
/// cents. Pass this as requirements.unpaidUsdClaimsCents when
/// computing coverage so a recorded claim is never silently left
/// out of the requirement.
export function unpaidClaimsCents(state) {
  let total = 0n;
  for (const claim of state.claims.values()) total += claim.usdCents;
  return total;
}

/// Minimum coverage in USD cents: outstanding NUSD (whole units)
/// including redemption-locked tokens, converted at 100 cents per
/// whole NUSD, plus unpaid USD claims for burned tokens not
/// otherwise counted.
export function minimumCoverageCents(requirements) {
  const outstanding = parseNonNegativeBigInt(requirements?.outstandingNusdWholeUnits, 'INVALID_COVERAGE_REQUIREMENTS');
  const locked = parseNonNegativeBigInt(requirements?.redemptionLockedNusdWholeUnits ?? 0n, 'INVALID_COVERAGE_REQUIREMENTS');
  const unpaid = parseNonNegativeBigInt(requirements?.unpaidUsdClaimsCents ?? 0n, 'INVALID_COVERAGE_REQUIREMENTS');
  return (outstanding + locked) * USD_CENTS_PER_NUSD_WHOLE_UNIT + unpaid;
}

function eligibleReserveCents(state) {
  let total = 0n;
  for (const holding of state.holdings.values()) total += holding.amountUsdCents;
  return total;
}

/// Coverage over a VERIFIED reserve state only. Against an
/// unverified state this throws RESERVES_UNVERIFIED: a passing
/// number computed from unverified reserves would be a false
/// assurance.
export function computeCoverage(state, requirements) {
  if (state.status !== 'verified') {
    fail('RESERVES_UNVERIFIED', 'Reserves are unverified; coverage cannot be computed from unverified reserves.', {status: state.status});
  }
  const eligible = eligibleReserveCents(state);
  const required = minimumCoverageCents(requirements);
  const covered = eligible >= required;
  return Object.freeze({
    eligibleReserveUsdCents: eligible,
    requiredUsdCents: required,
    covered,
    shortfallUsdCents: covered ? 0n : required - eligible,
    surplusUsdCents: covered ? eligible - required : 0n,
  });
}

/// Verifies the reserve state. Every check is collected and named;
/// the first failure is the thrown code and all failures are listed
/// in details.failedChecks. Success returns a NEW frozen verified
/// state; the input state is left unverified.
export function verifyReserves(state, verification) {
  const failedChecks = [];
  const custodian = verification?.custodian ?? state.custodian;
  if (typeof custodian !== 'string' || custodian.length === 0) {
    failedChecks.push({check: 'custodian', code: 'RESERVE_CUSTODIAN_MISSING', message: 'No custodian is named.'});
  }
  if (verification?.independentVerification !== 'completed') {
    failedChecks.push({check: 'independentVerification', code: 'INDEPENDENT_VERIFICATION_INCOMPLETE', message: 'Independent verification is not completed.'});
  }
  for (const holding of state.holdings.values()) {
    if (!QUALIFYING_EVIDENCE_TYPES.includes(holding.evidenceType)) {
      failedChecks.push({check: 'holdingEvidence', code: 'INSUFFICIENT_RESERVE_EVIDENCE', message: `Holding ${holding.id} lacks qualifying evidence.`});
    }
  }
  const requirements = verification?.requirements;
  let coverage = null;
  if (requirements) {
    const eligible = eligibleReserveCents(state);
    const required = minimumCoverageCents(requirements);
    coverage = {eligibleReserveUsdCents: eligible, requiredUsdCents: required};
    if (eligible < required) {
      failedChecks.push({
        check: 'coverage',
        code: 'RESERVE_COVERAGE_SHORTFALL',
        message: `Eligible reserves ${eligible} cents are below the required ${required} cents.`,
        shortfallUsdCents: required - eligible,
      });
    }
  } else {
    failedChecks.push({check: 'requirements', code: 'INVALID_COVERAGE_REQUIREMENTS', message: 'Coverage requirements were not supplied.'});
  }
  if (failedChecks.length > 0) {
    fail('RESERVE_VERIFICATION_FAILED', `Reserve verification failed on ${failedChecks.length} check(s).`, {failedChecks});
  }
  return Object.freeze({
    ...state,
    status: 'verified',
    custodian,
    verifiedUsdCents: coverage.eligibleReserveUsdCents,
    verifiedAt: verification?.verifiedAt ?? new Date().toISOString(),
    holdings: new Map(state.holdings),
    claims: new Map(state.claims),
  });
}

/// Names the custodian for a reserve state. Naming a custodian
/// does not verify the reserves: status stays unverified until
/// verifyReserves passes.
export function setReserveCustodian(state, custodian) {
  state.custodian = requireNonEmptyString(custodian, 'RESERVE_CUSTODIAN_MISSING', 'Custodian must be a non-empty string.');
  return state.custodian;
}
