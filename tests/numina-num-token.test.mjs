// numina-num-token.test.mjs — NUM schema + ledger tests
// (utility + honesty-stake). Build-and-test ONLY: abstract units,
// test keys, no live path, no value claims.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  computeNumDigest,
  createNumDefinition,
  feeForService,
  splitFee,
  validateNumDefinition,
  validateNumRecordShape,
} from '../src/numina-num-schema.js';
import { createNumLedger } from '../src/numina-num.js';
import { deriveNumSimulationKey } from '../src/numina-num-simulation.js';

const issuer = deriveNumSimulationKey('test', 'issuer');
const alice = deriveNumSimulationKey('test', 'alice');
const bob = deriveNumSimulationKey('test', 'bob');
const provider = deriveNumSimulationKey('test', 'provider');

function definition(overrides = {}) {
  return createNumDefinition({
    schema: 'numina.num-token.v1',
    version: 1,
    symbol: 'NUM',
    name: 'Numina',
    role: 'utility+honesty-stake',
    decimals: 18,
    supplyCapUnits: '1000000',
    feeBurnBps: 2500,
    minBondUnits: '1000',
    unbondingSeconds: 3600,
    serviceFees: [
      { service: 'receipt-issuance', feeUnits: '100' },
      { service: 'fairness-verification', feeUnits: '250' },
    ],
    issuerId: 'test-issuer',
    issuerPublicKey: issuer.publicKeyHex,
    createdAt: '2026-12-12T00:00:00.000Z',
    ...overrides,
  });
}

function ledgerWithFunds() {
  const ledger = createNumLedger({ definition: definition(), issuerPrivateKey: issuer.privateKey });
  ledger.issue({ recipientId: 'alice', recipientPublicKey: alice.publicKeyHex, amountUnits: '100000', issuedAt: '2026-12-12T00:01:00.000Z' });
  ledger.issue({ recipientId: 'bob', recipientPublicKey: bob.publicKeyHex, amountUnits: '50000', issuedAt: '2026-12-12T00:02:00.000Z' });
  ledger.issue({ recipientId: 'provider', recipientPublicKey: provider.publicKeyHex, amountUnits: '1', issuedAt: '2026-12-12T00:03:00.000Z' });
  return ledger;
}

const refDigest = createHash('sha256').update('service-receipt').digest('hex');

test('definition is content-bound and order-canonical', () => {
  const a = definition();
  const b = definition({
    serviceFees: [
      { service: 'fairness-verification', feeUnits: '250' },
      { service: 'receipt-issuance', feeUnits: '100' },
    ],
  });
  assert.equal(a.numId, b.numId);
  assert.equal(computeNumDigest(a), a.numDigest);
  const { numId, numDigest, ...bare } = a;
  assert.throws(() => validateNumDefinition({ ...bare, role: 'governance' }), /role must be/);
  assert.throws(() => definition({ feeBurnBps: 10001 }), /feeBurnBps/);
  assert.throws(() => definition({ supplyCapUnits: '0' }), /supplyCapUnits/);
});

test('fee lookup and split conserve exactly', () => {
  const def = definition();
  assert.equal(feeForService(def, 'receipt-issuance'), '100');
  assert.throws(() => feeForService(def, 'resolution-service'), /no fee defined/);
  assert.deepEqual(splitFee(def, '250'), { burnUnits: '62', providerUnits: '188' });
  assert.deepEqual(splitFee(def, '1'), { burnUnits: '0', providerUnits: '1' });
});

test('issuance registers accounts, enforces cap and key pinning', () => {
  const ledger = ledgerWithFunds();
  assert.equal(ledger.balanceOf('alice'), '100000');
  assert.throws(
    () => ledger.issue({ recipientId: 'alice', recipientPublicKey: bob.publicKeyHex, amountUnits: '1', issuedAt: '2026-12-12T00:04:00.000Z' }),
    (e) => e.code === 'NUM_ACCOUNT_KEY_CONFLICT',
  );
  assert.throws(
    () => ledger.issue({ recipientId: 'alice', recipientPublicKey: alice.publicKeyHex, amountUnits: '900000', issuedAt: '2026-12-12T00:04:00.000Z' }),
    (e) => e.code === 'NUM_SUPPLY_CAP_EXCEEDED',
  );
  assert.throws(
    () => createNumLedger({ definition: definition(), issuerPrivateKey: alice.privateKey }),
    (e) => e.code === 'NUM_KEY_MISMATCH',
  );
});

test('utility payment burns the split, pays provider, conserves', () => {
  const ledger = ledgerWithFunds();
  const { record, totals } = ledger.payForService({
    payerId: 'alice', privateKey: alice.privateKey, providerId: 'provider',
    service: 'fairness-verification', serviceRefDigest: refDigest,
    accountSequence: 1, paidAt: '2026-12-12T01:00:00.000Z',
  });
  validateNumRecordShape(record);
  assert.equal(record.amountUnits, '250');
  assert.equal(record.burnUnits, '62');
  assert.equal(record.providerUnits, '188');
  assert.equal(ledger.balanceOf('alice'), '99750');
  assert.equal(ledger.balanceOf('provider'), '189');
  assert.equal(totals.burnedUnits, '62');
  ledger.assertConservation();
});

test('transfer refuses replay, wrong key, overdraw, unknown account', () => {
  const ledger = ledgerWithFunds();
  ledger.transfer({
    fromId: 'alice', privateKey: alice.privateKey, toId: 'bob',
    amountUnits: '500', accountSequence: 1, transferredAt: '2026-12-12T01:00:00.000Z',
  });
  assert.equal(ledger.balanceOf('bob'), '50500');
  const base = { fromId: 'alice', toId: 'bob', amountUnits: '1', transferredAt: '2026-12-12T01:01:00.000Z' };
  assert.throws(() => ledger.transfer({ ...base, privateKey: alice.privateKey, accountSequence: 1 }),
    (e) => e.code === 'NUM_SEQUENCE_MISMATCH');
  assert.throws(() => ledger.transfer({ ...base, privateKey: bob.privateKey, accountSequence: 2 }),
    (e) => e.code === 'NUM_KEY_MISMATCH');
  assert.throws(() => ledger.transfer({ ...base, privateKey: alice.privateKey, accountSequence: 2, amountUnits: '999999' }),
    (e) => e.code === 'NUM_INSUFFICIENT_BALANCE');
  assert.throws(() => ledger.transfer({ ...base, privateKey: alice.privateKey, accountSequence: 2, toId: 'nobody' }),
    (e) => e.code === 'NUM_ACCOUNT_NOT_FOUND');
});

test('bond lifecycle: minimum, lock, partial release, double-release refused', () => {
  const ledger = ledgerWithFunds();
  assert.throws(
    () => ledger.postBond({ bonderId: 'alice', privateKey: alice.privateKey, bondRole: 'resolver', amountUnits: '999', accountSequence: 1, bondedAt: '2026-12-12T01:00:00.000Z' }),
    (e) => e.code === 'NUM_BOND_TOO_SMALL',
  );
  const { record } = ledger.postBond({
    bonderId: 'alice', privateKey: alice.privateKey, bondRole: 'resolver',
    amountUnits: '10000', accountSequence: 1, bondedAt: '2026-12-12T01:00:00.000Z',
  });
  assert.equal(record.unlockAt, '2026-12-12T02:00:00.000Z');
  assert.equal(ledger.balanceOf('alice'), '90000');
  assert.throws(
    () => ledger.releaseBond({ bondId: record.bondId, privateKey: alice.privateKey, amountUnits: '1', accountSequence: 2, releasedAt: '2026-12-12T01:30:00.000Z' }),
    (e) => e.code === 'NUM_BOND_LOCKED',
  );
  ledger.releaseBond({ bondId: record.bondId, privateKey: alice.privateKey, amountUnits: '4000', accountSequence: 2, releasedAt: '2026-12-12T02:00:00.000Z' });
  assert.equal(ledger.bondOf(record.bondId).remainingUnits, '6000');
  ledger.releaseBond({ bondId: record.bondId, privateKey: alice.privateKey, amountUnits: '6000', accountSequence: 3, releasedAt: '2026-12-12T02:01:00.000Z' });
  assert.throws(
    () => ledger.releaseBond({ bondId: record.bondId, privateKey: alice.privateKey, amountUnits: '1', accountSequence: 4, releasedAt: '2026-12-12T02:02:00.000Z' }),
    (e) => e.code === 'NUM_DOUBLE_RELEASE_REFUSED',
  );
  ledger.assertConservation();
});

test('slash needs proof, one proof one slash, never past remaining', () => {
  const ledger = ledgerWithFunds();
  const { record } = ledger.postBond({
    bonderId: 'bob', privateKey: bob.privateKey, bondRole: 'resolver',
    amountUnits: '10000', accountSequence: 1, bondedAt: '2026-12-12T01:00:00.000Z',
  });
  const proof = { proofSchema: 'numina.receipt-effect-proof.v1', subjectId: 'bob', finding: 'effect mismatch' };
  assert.throws(
    () => ledger.slashBond({ bondId: record.bondId, amountUnits: '10001', misbehaviorProof: proof, slashedAt: '2026-12-12T01:10:00.000Z' }),
    (e) => e.code === 'NUM_BOND_EXHAUSTED',
  );
  const { totals } = ledger.slashBond({
    bondId: record.bondId, amountUnits: '6000', misbehaviorProof: proof,
    slashedAt: '2026-12-12T01:10:00.000Z',
  });
  assert.equal(totals.slashedUnits, '6000');
  assert.equal(ledger.bondOf(record.bondId).remainingUnits, '4000');
  assert.throws(
    () => ledger.slashBond({ bondId: record.bondId, amountUnits: '1', misbehaviorProof: proof, slashedAt: '2026-12-12T01:11:00.000Z' }),
    (e) => e.code === 'NUM_DOUBLE_SLASH_REFUSED',
  );
  assert.throws(
    () => ledger.slashBond({ bondId: record.bondId, amountUnits: '4001', misbehaviorProof: { other: 'proof' }, slashedAt: '2026-12-12T01:12:00.000Z' }),
    (e) => e.code === 'NUM_BOND_EXHAUSTED',
  );
  ledger.assertConservation();
});

test('every commit lands on the receipt chain; bundle exports', () => {
  const ledger = ledgerWithFunds();
  ledger.payForService({
    payerId: 'alice', privateKey: alice.privateKey, providerId: 'provider',
    service: 'receipt-issuance', serviceRefDigest: refDigest,
    accountSequence: 1, paidAt: '2026-12-12T01:00:00.000Z',
  });
  assert.equal(ledger.recordCount(), 4);
  assert.equal(ledger.chainLength(), 4);
  const head = ledger.headAssertion('2026-12-12T03:00:00.000Z');
  assert.equal(ledger.verifyChain(head).ok, true);
  const bundle = ledger.exportBundle();
  assert.equal(bundle.records.length, 4);
  assert.equal(bundle.claimedTotals.issuedUnits, '150001');
});
