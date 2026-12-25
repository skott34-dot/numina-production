// numina-nusd-reserve.test.mjs — NUSD reserve accounting.
// See src/numina-nusd-reserve.js. All amounts are BigInt: NUSD
// outstanding in whole units, reserves and claims in USD cents
// (100 cents per whole NUSD). No network or chain call is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TREASURY_MATURITY_DAYS,
  PERMITTED_RESERVE_ASSETS,
  EXCLUDED_RESERVE_ASSETS,
  NusdReserveError,
  recordedReserveState,
  classifyReserveAsset,
  addReserveHolding,
  recordReserveClaim,
  minimumCoverageCents,
  unpaidClaimsCents,
  computeCoverage,
  verifyReserves,
  setReserveCustodian,
} from '../src/numina-nusd-reserve.js';

function throwsCode(fn, code) {
  assert.throws(fn, (error) => error instanceof NusdReserveError && error.code === code);
}

function holding(overrides = {}) {
  return {
    id: 'hold-1',
    kind: 'usd_cash',
    amountUsdCents: 10_000_000n,
    custodian: 'Bank of America',
    evidenceType: 'bank_statement',
    evidenceRef: 'stmt-2026-12-01',
    ...overrides,
  };
}

function requirements(overrides = {}) {
  return {outstandingNusdWholeUnits: 1000n, redemptionLockedNusdWholeUnits: 0n, unpaidUsdClaimsCents: 0n, ...overrides};
}

test('recorded reserve state is unverified with no custodian and no verified value', () => {
  const state = recordedReserveState();
  assert.equal(state.status, 'unverified');
  assert.equal(state.custodian, null);
  assert.equal(state.verifiedUsdCents, null);
  assert.equal(state.holderAllocation, null);
  assert.equal(state.ownerAttestation.status, 'received');
  assert.equal(state.ownerAttestation.bank_evidence_received, false);
  assert.equal(state.ownerAttestation.independent_verification, 'not_completed');
  assert.equal(state.ownerAttestation.qualified_as_verified_reserves, false);
});

test('classification: permitted assets eligible, every excluded kind ineligible, unknown kinds fail closed', () => {
  for (const kind of PERMITTED_RESERVE_ASSETS) {
    assert.equal(classifyReserveAsset(kind).eligible, true);
  }
  assert.equal(classifyReserveAsset('us_treasury_le_93d', {remainingMaturityDays: 93}).eligible, true);
  assert.equal(classifyReserveAsset('us_treasury_le_93d', {remainingMaturityDays: MAX_TREASURY_MATURITY_DAYS}).eligible, true);
  const over = classifyReserveAsset('us_treasury_le_93d', {remainingMaturityDays: 94});
  assert.equal(over.eligible, false);
  assert.equal(over.reason, 'TREASURY_MATURITY_EXCEEDED');
  for (const kind of EXCLUDED_RESERVE_ASSETS) {
    const result = classifyReserveAsset(kind);
    assert.equal(result.eligible, false);
    assert.equal(result.category, 'excluded');
  }
  const unknown = classifyReserveAsset('tokenized_real_estate');
  assert.equal(unknown.eligible, false);
  assert.equal(unknown.category, 'unknown');
  assert.equal(unknown.reason, 'UNKNOWN_RESERVE_ASSET');
});

test('happy path: an eligible holding with qualifying evidence is recorded', () => {
  const state = recordedReserveState();
  const record = addReserveHolding(state, holding());
  assert.equal(record.id, 'hold-1');
  assert.equal(record.amountUsdCents, 10_000_000n);
  assert.equal(state.holdings.size, 1);
  const bill = addReserveHolding(state, holding({
    id: 'hold-2', kind: 'us_treasury_le_93d', amountUsdCents: 5_000_000n,
    evidenceType: 'treasury_auction_record', evidenceRef: 'auction-2026-12-02', remainingMaturityDays: 90,
  }));
  assert.equal(bill.remainingMaturityDays, 90);
});

test('excluded kinds are refused, including NUSD as its own backing', () => {
  const state = recordedReserveState();
  for (const kind of EXCLUDED_RESERVE_ASSETS) {
    const code = kind === 'nusd_as_own_backing' ? 'SELF_ISSUED_BACKING_REJECTED' : 'EXCLUDED_RESERVE_ASSET';
    throwsCode(() => addReserveHolding(state, holding({id: `h-${kind}`, kind})), code);
  }
  assert.equal(state.holdings.size, 0);
});

test('a holding without a custodian, with only an owner statement, or with a duplicate id is refused', () => {
  const state = recordedReserveState();
  throwsCode(() => addReserveHolding(state, holding({custodian: ''})), 'RESERVE_CUSTODIAN_MISSING');
  throwsCode(() => addReserveHolding(state, holding({evidenceType: 'owner_statement'})), 'INSUFFICIENT_RESERVE_EVIDENCE');
  throwsCode(() => addReserveHolding(state, holding({evidenceType: 'owner_attestation'})), 'INSUFFICIENT_RESERVE_EVIDENCE');
  throwsCode(() => addReserveHolding(state, holding({evidenceRef: ''})), 'INVALID_RESERVE_HOLDING');
  throwsCode(() => addReserveHolding(state, holding({amountUsdCents: 0n})), 'INVALID_RESERVE_HOLDING');
  throwsCode(() => addReserveHolding(state, holding({kind: 'us_treasury_le_93d', remainingMaturityDays: 120})), 'TREASURY_MATURITY_EXCEEDED');
  addReserveHolding(state, holding());
  throwsCode(() => addReserveHolding(state, holding()), 'DUPLICATE_RESERVE_HOLDING');
});

test('minimum coverage: outstanding plus locked NUSD at 100 cents, plus unpaid claims', () => {
  assert.equal(minimumCoverageCents(requirements()), 100_000n);
  assert.equal(minimumCoverageCents(requirements({
    outstandingNusdWholeUnits: 1000n, redemptionLockedNusdWholeUnits: 50n, unpaidUsdClaimsCents: 2500n,
  })), 107_500n);
  assert.equal(minimumCoverageCents(requirements({outstandingNusdWholeUnits: 0n})), 0n);
});

test('coverage at the 1.5 quadrillion whole-NUSD scale is exact BigInt, never float', () => {
  const required = minimumCoverageCents(requirements({outstandingNusdWholeUnits: 1_500_000_000_000_000n}));
  assert.equal(required, 150_000_000_000_000_000n);
  assert.equal(required.toString(), '150000000000000000');
});

test('coverage cannot be computed from an unverified reserve state', () => {
  const state = recordedReserveState();
  addReserveHolding(state, holding());
  throwsCode(() => computeCoverage(state, requirements()), 'RESERVES_UNVERIFIED');
});

test('claims are counted once: a duplicate claim id is refused and claims feed the requirement', () => {
  const state = recordedReserveState();
  const claim = recordReserveClaim(state, {id: 'claim-1', reason: 'burned_token_payout', usdCents: 2500n});
  assert.equal(claim.usdCents, 2500n);
  assert.equal(unpaidClaimsCents(state), 2500n);
  throwsCode(() => recordReserveClaim(state, {id: 'claim-1', reason: 'burned_token_payout', usdCents: 1n}), 'DUPLICATE_RESERVE_CLAIM');
  throwsCode(() => recordReserveClaim(state, {id: 'claim-2', reason: 'goodwill', usdCents: 1n}), 'INVALID_RESERVE_CLAIM');
  throwsCode(() => recordReserveClaim(state, {id: 'claim-3', reason: 'burned_token_payout', usdCents: 0n}), 'INVALID_RESERVE_CLAIM');
  recordReserveClaim(state, {id: 'claim-4', reason: 'redemption_shortfall', usdCents: 500n});
  assert.equal(unpaidClaimsCents(state), 3000n);
});

test('verification fails closed and names every failed check', () => {
  const state = recordedReserveState();
  addReserveHolding(state, holding({amountUsdCents: 50_000n}));
  assert.throws(
    () => verifyReserves(state, {independentVerification: 'completed', requirements: requirements()}),
    (error) => error.code === 'RESERVE_VERIFICATION_FAILED' &&
      error.details.failedChecks.some((c) => c.code === 'RESERVE_CUSTODIAN_MISSING') &&
      error.details.failedChecks.some((c) => c.code === 'RESERVE_COVERAGE_SHORTFALL'),
  );
  setReserveCustodian(state, 'Bank of America');
  assert.throws(
    () => verifyReserves(state, {independentVerification: 'not_completed', requirements: requirements()}),
    (error) => error.code === 'RESERVE_VERIFICATION_FAILED' &&
      error.details.failedChecks.some((c) => c.code === 'INDEPENDENT_VERIFICATION_INCOMPLETE'),
  );
  assert.equal(state.status, 'unverified');
});

test('verification succeeds only with custodian, completed independent verification, and full coverage', () => {
  const state = recordedReserveState();
  addReserveHolding(state, holding({amountUsdCents: 100_000n}));
  setReserveCustodian(state, 'Bank of America');
  const verified = verifyReserves(state, {
    custodian: 'Bank of America',
    independentVerification: 'completed',
    requirements: requirements(),
    verifiedAt: '2026-12-10T12:00:00.000Z',
  });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.custodian, 'Bank of America');
  assert.equal(verified.verifiedUsdCents, 100_000n);
  assert.equal(verified.verifiedAt, '2026-12-10T12:00:00.000Z');
  assert.equal(state.status, 'unverified');
  const coverage = computeCoverage(verified, requirements());
  assert.equal(coverage.covered, true);
  assert.equal(coverage.shortfallUsdCents, 0n);
  assert.equal(coverage.surplusUsdCents, 0n);
});

test('verified coverage reports the exact shortfall and surplus in cents', () => {
  const state = recordedReserveState();
  addReserveHolding(state, holding({amountUsdCents: 107_499n}));
  setReserveCustodian(state, 'Bank of America');
  const verified = verifyReserves(state, {
    independentVerification: 'completed',
    requirements: requirements(),
  });
  const short = computeCoverage(verified, requirements({
    outstandingNusdWholeUnits: 1000n, redemptionLockedNusdWholeUnits: 50n, unpaidUsdClaimsCents: 2500n,
  }));
  assert.equal(short.covered, false);
  assert.equal(short.shortfallUsdCents, 1n);
  assert.equal(short.eligibleReserveUsdCents, 107_499n);
  assert.equal(short.requiredUsdCents, 107_500n);

  const state2 = recordedReserveState();
  addReserveHolding(state2, holding({amountUsdCents: 200_000n}));
  setReserveCustodian(state2, 'Bank of America');
  const verified2 = verifyReserves(state2, {
    independentVerification: 'completed',
    requirements: requirements(),
  });
  const surplus = computeCoverage(verified2, requirements());
  assert.equal(surplus.covered, true);
  assert.equal(surplus.surplusUsdCents, 100_000n);
});

test('naming a custodian does not verify the reserves', () => {
  const state = recordedReserveState();
  setReserveCustodian(state, 'Bank of America');
  assert.equal(state.custodian, 'Bank of America');
  assert.equal(state.status, 'unverified');
  throwsCode(() => computeCoverage(state, requirements()), 'RESERVES_UNVERIFIED');
});
