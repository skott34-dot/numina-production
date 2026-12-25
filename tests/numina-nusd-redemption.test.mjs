// numina-nusd-redemption.test.mjs — NUSD redemption state machine.
// See src/numina-nusd-redemption.js. All amounts are BigInt base
// units (NUSD 18 decimals, USD 2 decimals); 10^16 NUSD base units
// = 1 USD cent. No network, no chain, no bank call is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NUSD_UNITS_PER_USD_CENT,
  NUSD_MINIMUM_BASE_UNITS,
  PROCESSING_WINDOW_MS,
  PERMITTED_HOLDS,
  NusdRedemptionError,
  recordedRedemptionActivation,
  activationForRedemption,
  createRedemptionStore,
  grantRole,
  quoteUsdCents,
  nusdBaseUnitsForUsdCents,
  requestRedemption,
  cancelRedemption,
  beginPayment,
  markReconciliationRequired,
  attestBankOutcome,
  claimRefund,
  applyHold,
  releaseHold,
  pauseRedemption,
  unpauseRedemption,
  getRedemption,
  totalEscrowedNusd,
  bankingDaysAfter,
  payoutInitiationDueAt,
} from '../src/numina-nusd-redemption.js';

const CENT = NUSD_UNITS_PER_USD_CENT;
const NUSD = 10n ** 18n;
const NOW = Date.UTC(2026, 11, 10, 21, 0, 0, 0); // Thu 2026-12-10 16:00 NY

function activatedStore(paused = false) {
  const activation = activationForRedemption({
    redemptionAvailable: true,
    holderAgreementActive: true,
    issuerEligibility: 'verified',
    activationRequirementsMet: true,
    paused,
  });
  return createRedemptionStore(activation, {
    holders: ['holder-1'],
    operators: ['operator-1'],
    confirmers: ['confirmer-1'],
    pausers: ['pauser-1'],
    admins: ['admin-1'],
  });
}

const ELIGIBLE = Object.freeze({
  holderIdentityVerified: true,
  screeningPassed: true,
  jurisdictionAndAccountEligible: true,
  balanceClear: true,
});

function request(store, overrides = {}) {
  return requestRedemption(store, {
    operationId: 'op-1',
    holder: 'holder-1',
    amountNusd: 5n * NUSD,
    destinationCommitment: '0x' + 'ab'.repeat(32),
    eligibility: ELIGIBLE,
    ...overrides,
  });
}

function throwsCode(fn, code) {
  assert.throws(fn, (error) => error instanceof NusdRedemptionError && error.code === code);
}

test('recorded activation refuses everything: redemption not available, issuer unverified, paused', () => {
  const activation = recordedRedemptionActivation();
  assert.equal(activation.redemptionAvailable, false);
  assert.equal(activation.holderAgreementActive, false);
  assert.equal(activation.issuerEligibility, 'unverified');
  assert.equal(activation.activationRequirementsMet, false);
  assert.equal(activation.paused, true);
  const store = createRedemptionStore();
  throwsCode(() => request(store), 'REDEMPTION_NOT_AVAILABLE');
  assert.equal(totalEscrowedNusd(store), 0n);
});

test('activationForRedemption rejects a partial record and names what is missing', () => {
  throwsCode(() => activationForRedemption({redemptionAvailable: true}), 'INVALID_ACTIVATION');
  assert.throws(
    () => activationForRedemption({redemptionAvailable: true, holderAgreementActive: true}),
    (error) => error.code === 'INVALID_ACTIVATION' &&
      error.details.missing.includes('issuerEligibility') &&
      error.details.missing.includes('activationRequirementsMet'),
  );
});

test('quote: 1 cent is 10^16 base units; 1 NUSD is 100 cents; 1.5 NUSD is 150 cents', () => {
  assert.equal(quoteUsdCents(CENT), 1n);
  assert.equal(quoteUsdCents(NUSD), 100n);
  assert.equal(quoteUsdCents(15n * NUSD / 10n), 150n);
  assert.equal(nusdBaseUnitsForUsdCents(250n), 250n * CENT);
  assert.equal(nusdBaseUnitsForUsdCents(quoteUsdCents(7n * NUSD)), 7n * NUSD);
});

test('quote rejects zero and sub-cent amounts instead of rounding down', () => {
  throwsCode(() => quoteUsdCents(0n), 'INVALID_REDEMPTION_AMOUNT');
  throwsCode(() => quoteUsdCents(1n), 'INVALID_REDEMPTION_AMOUNT');
  throwsCode(() => quoteUsdCents(CENT - 1n), 'INVALID_REDEMPTION_AMOUNT');
  throwsCode(() => quoteUsdCents(15n * NUSD / 10n + 1n), 'INVALID_REDEMPTION_AMOUNT');
  throwsCode(() => nusdBaseUnitsForUsdCents(0n), 'INVALID_REDEMPTION_AMOUNT');
});

test('happy path: request escrows 5 NUSD for 500 cents and is idempotent on exact replay', () => {
  const store = activatedStore();
  const first = request(store);
  assert.equal(first.status, 'REQUESTED');
  assert.equal(first.amountNusd, 5n * NUSD);
  assert.equal(first.usdCents, 500n);
  assert.equal(first.burned, false);
  assert.equal(totalEscrowedNusd(store), 5n * NUSD);
  assert.deepEqual(request(store), first);
  assert.equal(totalEscrowedNusd(store), 5n * NUSD);
});

test('reused operationId with a different amount or destination is a mutation', () => {
  const store = activatedStore();
  request(store);
  throwsCode(() => request(store, {amountNusd: 6n * NUSD}), 'OPERATION_MUTATION');
  throwsCode(() => request(store, {destinationCommitment: '0x' + 'cd'.repeat(32)}), 'OPERATION_MUTATION');
});

test('each eligibility failure is refused with its own named code', () => {
  const store = activatedStore();
  const cases = [
    [{holderIdentityVerified: false}, 'HOLDER_NOT_VERIFIED'],
    [{screeningPassed: false}, 'SCREENING_NOT_PASSED'],
    [{jurisdictionAndAccountEligible: false}, 'JURISDICTION_OR_ACCOUNT_INELIGIBLE'],
    [{balanceClear: false}, 'BALANCE_ENCUMBERED_OR_REDEEMED'],
  ];
  for (const [patch, code] of cases) {
    throwsCode(() => request(store, {operationId: `op-${code}`, eligibility: {...ELIGIBLE, ...patch}}), code);
  }
  throwsCode(() => request(store, {operationId: 'op-noelig', eligibility: null}), 'HOLDER_NOT_VERIFIED');
});

test('amount below the 0.01 NUSD minimum and a non-holder caller are refused', () => {
  const store = activatedStore();
  throwsCode(() => request(store, {amountNusd: CENT / 10n}), 'INVALID_REDEMPTION_AMOUNT');
  throwsCode(() => request(store, {holder: 'outsider'}), 'ROLE_NOT_GRANTED');
  throwsCode(() => request(store, {operationId: ''}), 'INVALID_REQUEST');
  throwsCode(() => request(store, {destinationCommitment: ''}), 'INVALID_REQUEST');
});

test('paused store refuses requests; unpause requires an admin and a verified activation', () => {
  const store = activatedStore(true);
  throwsCode(() => request(store), 'REDEMPTION_PAUSED');
  throwsCode(() => unpauseRedemption(store, {by: 'operator-1'}), 'ROLE_NOT_GRANTED');
  assert.equal(unpauseRedemption(store, {by: 'admin-1'}), true);
  assert.equal(request(store).status, 'REQUESTED');

  const recorded = createRedemptionStore(recordedRedemptionActivation(), {admins: ['admin-1']});
  throwsCode(() => unpauseRedemption(recorded, {by: 'admin-1'}), 'REDEMPTION_NOT_AVAILABLE');
});

test('cancel returns escrow only from REQUESTED', () => {
  const store = activatedStore();
  request(store);
  const cancelled = cancelRedemption(store, {holder: 'holder-1', operationId: 'op-1'});
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(totalEscrowedNusd(store), 0n);
  assert.equal(cancelRedemption(store, {holder: 'holder-1', operationId: 'op-1'}).status, 'CANCELLED');
  throwsCode(() => cancelRedemption(store, {holder: 'holder-1', operationId: 'op-missing'}), 'REDEMPTION_NOT_FOUND');
});

test('beginPayment moves to PROCESSING with a 7-day deadline and a unique reference', () => {
  const store = activatedStore();
  request(store);
  const processing = beginPayment(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW,
  });
  assert.equal(processing.status, 'PROCESSING');
  assert.equal(processing.processingDeadlineMs, NOW + PROCESSING_WINDOW_MS);
  assert.equal(processing.paymentOperator, 'operator-1');
  assert.deepEqual(beginPayment(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW,
  }), processing);
  throwsCode(() => beginPayment(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'outsider', nowMs: NOW,
  }), 'ROLE_NOT_GRANTED');
  throwsCode(() => cancelRedemption(store, {holder: 'holder-1', operationId: 'op-1'}), 'INVALID_STATE');
});

test('reconciliation is only after the deadline and never releases escrow', () => {
  const store = activatedStore();
  request(store);
  beginPayment(store, {holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW});
  throwsCode(() => markReconciliationRequired(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', nowMs: NOW + PROCESSING_WINDOW_MS - 1,
  }), 'INVALID_STATE');
  const reconciled = markReconciliationRequired(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', nowMs: NOW + PROCESSING_WINDOW_MS + 1,
  });
  assert.equal(reconciled.status, 'RECONCILIATION');
  assert.equal(totalEscrowedNusd(store), 5n * NUSD);
});

test('paid attestation burns the escrowed NUSD; the confirmer must differ from the operator', () => {
  const store = activatedStore();
  request(store);
  beginPayment(store, {holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW});
  throwsCode(() => attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-1', usdCents: 500n, paid: true, confirmer: 'operator-1',
  }), 'ROLE_NOT_GRANTED');
  // Operator also holding the confirmer role still cannot attest its own payment.
  grantRole(store, {role: 'confirmers', id: 'operator-1', byAdmin: 'admin-1'});
  throwsCode(() => attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-1', usdCents: 500n, paid: true, confirmer: 'operator-1',
  }), 'ROLE_CONFLICT');
  throwsCode(() => attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-1', usdCents: 499n, paid: true, confirmer: 'confirmer-1',
  }), 'INVALID_REQUEST');
  const paid = attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-1', usdCents: 500n, paid: true, confirmer: 'confirmer-1',
  });
  assert.equal(paid.status, 'PAID_ATTESTED');
  assert.equal(paid.burned, true);
  assert.equal(totalEscrowedNusd(store), 0n);
  assert.deepEqual(attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-1', usdCents: 500n, paid: true, confirmer: 'confirmer-1',
  }), paid);
  throwsCode(() => attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-2', usdCents: 500n, paid: true, confirmer: 'confirmer-1',
  }), 'OPERATION_MUTATION');
});

test('failed attestation makes the claim refundable; refund returns the escrow', () => {
  const store = activatedStore();
  request(store);
  beginPayment(store, {holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW});
  const refundable = attestBankOutcome(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1',
    evidenceHash: 'ev-9', usdCents: 500n, paid: false, confirmer: 'confirmer-1',
  });
  assert.equal(refundable.status, 'REFUNDABLE');
  assert.equal(refundable.burned, false);
  assert.equal(totalEscrowedNusd(store), 5n * NUSD);
  const refunded = claimRefund(store, {holder: 'holder-1', operationId: 'op-1'});
  assert.equal(refunded.status, 'REFUNDED');
  assert.equal(totalEscrowedNusd(store), 0n);
  assert.equal(claimRefund(store, {holder: 'holder-1', operationId: 'op-1'}).status, 'REFUNDED');
  throwsCode(() => claimRefund(store, {holder: 'holder-1', operationId: 'op-missing'}), 'REDEMPTION_NOT_FOUND');
});

test('a permitted hold blocks payment and attestation until released; review is 5 banking days', () => {
  const store = activatedStore();
  request(store);
  for (const hold of PERMITTED_HOLDS) {
    const held = applyHold(store, {holder: 'holder-1', operationId: 'op-1', hold, operator: 'operator-1', nowMs: NOW});
    assert.equal(held.hold.kind, hold);
    assert.equal(new Date(held.hold.reviewDueMs).toISOString().slice(0, 10), '2026-12-17');
    throwsCode(() => beginPayment(store, {
      holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW,
    }), 'HOLD_ACTIVE');
    releaseHold(store, {holder: 'holder-1', operationId: 'op-1', operator: 'operator-1'});
    assert.equal(getRedemption(store, 'holder-1', 'op-1').hold, null);
  }
  throwsCode(() => applyHold(store, {
    holder: 'holder-1', operationId: 'op-1', hold: 'liquidity_shortfall', operator: 'operator-1', nowMs: NOW,
  }), 'INVALID_HOLD');
  assert.equal(beginPayment(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW,
  }).status, 'PROCESSING');
});

test('banking days skip weekends; payout is due 2 banking days after receipt', () => {
  assert.equal(new Date(bankingDaysAfter(NOW, 1)).toISOString().slice(0, 10), '2026-12-11');
  assert.equal(new Date(bankingDaysAfter(NOW, 2)).toISOString().slice(0, 10), '2026-12-14');
  assert.equal(new Date(bankingDaysAfter(Date.UTC(2026, 11, 11, 12), 1)).toISOString().slice(0, 10), '2026-12-14');
  assert.equal(new Date(bankingDaysAfter(Date.UTC(2026, 11, 12, 12), 1)).toISOString().slice(0, 10), '2026-12-14');
  // Thursday 16:00 NY (before the 17:00 cutoff): starts Thursday, due Monday.
  const before = payoutInitiationDueAt(NOW);
  assert.equal(new Date(before.startsAtMs).toISOString().slice(0, 10), '2026-12-10');
  assert.equal(new Date(before.dueAtMs).toISOString().slice(0, 10), '2026-12-14');
  // Thursday 18:00 NY (after cutoff): starts Friday, due Tuesday.
  const after = payoutInitiationDueAt(Date.UTC(2026, 11, 10, 23, 0));
  assert.equal(new Date(after.startsAtMs).toISOString().slice(0, 10), '2026-12-11');
  assert.equal(new Date(after.dueAtMs).toISOString().slice(0, 10), '2026-12-15');
  // Friday 10:00 NY: starts Friday, due Tuesday.
  const friday = payoutInitiationDueAt(Date.UTC(2026, 11, 11, 15, 0));
  assert.equal(new Date(friday.startsAtMs).toISOString().slice(0, 10), '2026-12-11');
  assert.equal(new Date(friday.dueAtMs).toISOString().slice(0, 10), '2026-12-15');
});

test('pause blocks new payments; only a pauser can pause', () => {
  const store = activatedStore();
  request(store);
  throwsCode(() => pauseRedemption(store, {by: 'operator-1'}), 'ROLE_NOT_GRANTED');
  assert.equal(pauseRedemption(store, {by: 'pauser-1'}), true);
  throwsCode(() => beginPayment(store, {
    holder: 'holder-1', operationId: 'op-1', paymentReference: 'pay-1', operator: 'operator-1', nowMs: NOW,
  }), 'REDEMPTION_PAUSED');
});
