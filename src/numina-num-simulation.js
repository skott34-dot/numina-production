// numina-num-simulation.js — DETERMINISTIC SIMULATION of the NUM
// utility + honesty-stake mechanism.
//
// Build-and-test ONLY: synthetic actors, abstract units, test-only
// keys derived from the seed. No real money, no live path, no
// value claims.
//
// Seeded (mulberry32 over a SHA-256 seed hash, same construction
// as the prediction-market simulation) and reproducible byte-for-
// byte, including signatures and the chain head digest. Scenario
// classes cycle by round so coverage is guaranteed: honest
// resolvers bond/pay/release; dishonest resolvers get slashed on
// recorded misbehavior proofs; refusal probes (overdraw, replayed
// account sequence, double-slash with the same proof, double-
// release, early release, over-cap issuance, wrong-key debit)
// must throw the exact reason and change nothing.
//
// Asserted after EVERY committed step: conservation
// (issued == held + staked + burned + slashed, recomputed from
// the ledger totals) and record/chain growth by exactly one.
// At the end: whole chain verification and a full offline
// verifier PASS over the exported bundle. Any assertion failure
// is a real finding — it throws, it is never tuned away.
//
// Honest limits: simulation proves the mechanism's accounting
// under synthetic behavior. It does not prove demand, value,
// proof truth, or custody. Keys here are public to anyone who
// knows the seed; never use them as real keys.

import { createHash } from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import { hex } from './numina-protocol-verify.js';
import { createNumDefinition, sha256Hex } from './numina-num-schema.js';
import { createNumLedger } from './numina-num.js';
import { verifyNumBundle } from './numina-num-verifier.js';
import { canonicalBytes } from './numina-protocol-verify.js';

export const NUM_SIMULATION_SCHEMA = 'numina.num-token.simulation.v1';

export class NumSimulationAssertionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'NumSimulationAssertionError';
    this.code = 'NUM_SIMULATION_ASSERTION';
    this.details = details;
  }
}

function assertSim(condition, message, details) {
  if (!condition) throw new NumSimulationAssertionError(message, details);
}

function seedToUint32(seed) {
  return createHash('sha256')
    .update(`numina-num-simulation:seed:${String(seed)}`)
    .digest()
    .readUInt32LE(0);
}

export function createNumSeededRandom(seed) {
  let state = seedToUint32(seed) >>> 0;
  function nextUint32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  return Object.freeze({
    nextUint32,
    nextInt(bound) {
      if (!Number.isSafeInteger(bound) || bound <= 0) {
        throw new NumSimulationAssertionError(`nextInt bound must be positive, got ${bound}`);
      }
      return nextUint32() % bound;
    },
    nextRange(min, max) {
      return min + this.nextInt(max - min + 1);
    },
    pick(items) {
      return items[this.nextInt(items.length)];
    },
    chance(percent) {
      return this.nextInt(100) < percent;
    },
  });
}

// TEST-ONLY keypair derived from seed + label.
export function deriveNumSimulationKey(seed, label) {
  const privateKey = new Uint8Array(
    createHash('sha256')
      .update(`numina-num-simulation:key:${String(seed)}:${label}`)
      .digest(),
  );
  return Object.freeze({
    privateKey,
    publicKeyHex: hex(ed25519.getPublicKey(privateKey)),
  });
}

export const NUM_SIMULATION_SCENARIOS = Object.freeze([
  'honest-resolver',
  'dishonest-resolver-slashed',
  'utility-fee-flow',
  'refusal-probes',
  'whale-bond',
  'tiny-amounts',
]);

const BASE_TIME_MS = Date.parse('2026-12-12T00:00:00.000Z');
const UNBONDING_SECONDS = 3600;

function isoAt(offsetSeconds) {
  return new Date(BASE_TIME_MS + offsetSeconds * 1000).toISOString();
}

// runNumSimulation({ seed, rounds, actorCount }) — deterministic.
// Returns frozen summary incl. the exported bundle (for fixture /
// verifier use) and refusal counts by reason.
export function runNumSimulation({ seed = 'num-simulation-v1', rounds = 60, actorCount = 12 } = {}) {
  const rng = createNumSeededRandom(seed);
  const issuer = deriveNumSimulationKey(seed, 'issuer');
  const definition = createNumDefinition({
    schema: 'numina.num-token.v1',
    version: 1,
    symbol: 'NUM',
    name: 'Numina',
    role: 'utility+honesty-stake',
    decimals: 18,
    supplyCapUnits: '1000000000000000000000000', // 10^24 abstract units
    feeBurnBps: 2500,
    minBondUnits: '1000',
    unbondingSeconds: UNBONDING_SECONDS,
    serviceFees: [
      { service: 'receipt-issuance', feeUnits: '100' },
      { service: 'receipt-verification', feeUnits: '40' },
      { service: 'fairness-verification', feeUnits: '250' },
      { service: 'resolution-service', feeUnits: '500' },
    ],
    issuerId: 'num-simulation-issuer',
    issuerPublicKey: issuer.publicKeyHex,
    createdAt: isoAt(0),
  });
  const ledger = createNumLedger({ definition, issuerPrivateKey: issuer.privateKey });

  const actors = [];
  for (let i = 0; i < actorCount; i += 1) {
    const key = deriveNumSimulationKey(seed, `actor-${i}`);
    actors.push({
      id: `actor-${i}`,
      ...key,
      dishonest: i % 4 === 3,
    });
  }
  const provider = actors[0];

  let clock = 0;
  const tick = (seconds = 60) => {
    clock += seconds;
    return isoAt(clock);
  };
  const refusals = {};
  let committed = 0;

  function assertStep(beforeRecords, beforeChain) {
    const t = ledger.totals();
    const sum =
      BigInt(t.heldUnits) + BigInt(t.stakedUnits) +
      BigInt(t.burnedUnits) + BigInt(t.slashedUnits);
    assertSim(
      sum === BigInt(t.issuedUnits),
      `conservation violated: issued ${t.issuedUnits} != ${sum}`,
      { totals: t },
    );
    assertSim(ledger.recordCount() === beforeRecords + 1, 'record count must grow by one per commit');
    assertSim(ledger.chainLength() === beforeChain + 1, 'chain length must grow by one per commit');
    committed += 1;
  }

  function step(fn) {
    const beforeRecords = ledger.recordCount();
    const beforeChain = ledger.chainLength();
    const result = fn();
    assertStep(beforeRecords, beforeChain);
    return result;
  }

  function expectRefusal(reason, fn) {
    const beforeRecords = ledger.recordCount();
    const beforeTotals = ledger.totals();
    let thrown = null;
    try {
      fn();
    } catch (error) {
      thrown = error;
    }
    assertSim(thrown !== null, `expected refusal ${reason}, but the step succeeded`);
    assertSim(
      thrown.code === reason,
      `expected refusal ${reason}, got ${thrown.code}: ${thrown.message}`,
    );
    assertSim(ledger.recordCount() === beforeRecords, `refusal ${reason} must not commit a record`);
    assertSim(
      JSON.stringify(ledger.totals()) === JSON.stringify(beforeTotals),
      `refusal ${reason} must not change totals`,
    );
    refusals[reason] = (refusals[reason] ?? 0) + 1;
  }

  const nextSeq = (actor) => (ledger.accountSequence(actor.id) ?? 0) + 1;

  // Genesis issuance to every actor (seeded amounts).
  for (const actor of actors) {
    const amount = String(rng.nextRange(50000, 200000));
    step(() =>
      ledger.issue({
        recipientId: actor.id,
        recipientPublicKey: actor.publicKeyHex,
        amountUnits: amount,
        issuedAt: tick(),
      }),
    );
  }

  const openBonds = []; // { bondId, actor, unlockClock }
  let slashes = 0;
  let payments = 0;
  let releases = 0;
  let transfers = 0;

  for (let round = 0; round < rounds; round += 1) {
    const scenario = NUM_SIMULATION_SCENARIOS[round % NUM_SIMULATION_SCENARIOS.length];
    const actor = actors[1 + rng.nextInt(actorCount - 1)];

    if (scenario === 'honest-resolver' || scenario === 'whale-bond' || scenario === 'tiny-amounts') {
      const bondAmount =
        scenario === 'whale-bond'
          ? '40000'
          : scenario === 'tiny-amounts'
            ? '1000'
            : String(rng.nextRange(1000, 8000));
      if (BigInt(ledger.balanceOf(actor.id)) >= BigInt(bondAmount)) {
        const bondedAt = tick();
        const { record } = step(() =>
          ledger.postBond({
            bonderId: actor.id,
            privateKey: actor.privateKey,
            bondRole: rng.pick(['resolver', 'issuer', 'market-creator']),
            amountUnits: bondAmount,
            accountSequence: nextSeq(actor),
            bondedAt,
          }),
        );
        openBonds.push({ bondId: record.bondId, actor, unlockClock: clock + UNBONDING_SECONDS });
      }
    } else if (scenario === 'dishonest-resolver-slashed') {
      const target = openBonds.find((b) => b.actor.dishonest) ?? openBonds[0];
      if (target !== undefined) {
        const bond = ledger.bondOf(target.bondId);
        if (bond !== null && BigInt(bond.remainingUnits) > 0n) {
          const slashAmount = (BigInt(bond.remainingUnits) / 2n + 1n).toString();
          const proof = {
            proofSchema: 'numina.receipt-effect-proof.v1',
            subjectId: target.actor.id,
            bondId: target.bondId,
            round,
            finding: 'resolution effect did not match observed outcome',
          };
          step(() =>
            ledger.slashBond({
              bondId: target.bondId,
              amountUnits: slashAmount,
              misbehaviorProof: proof,
              slashedAt: tick(),
            }),
          );
          slashes += 1;
          // Same proof again: double-slash must refuse.
          expectRefusal('NUM_DOUBLE_SLASH_REFUSED', () =>
            ledger.slashBond({
              bondId: target.bondId,
              amountUnits: '1',
              misbehaviorProof: proof,
              slashedAt: tick(1),
            }),
          );
        }
      }
    } else if (scenario === 'utility-fee-flow') {
      const service = rng.pick([
        'receipt-issuance', 'receipt-verification',
        'fairness-verification', 'resolution-service',
      ]);
      const payer = actor.id === provider.id ? actors[1] : actor;
      step(() =>
        ledger.payForService({
          payerId: payer.id,
          privateKey: payer.privateKey,
          providerId: provider.id,
          service,
          serviceRefDigest: sha256Hex(canonicalBytes({ service, round, payer: payer.id })),
          accountSequence: nextSeq(payer),
          paidAt: tick(),
        }),
      );
      payments += 1;
      // A plain transfer alongside the fee flow.
      const to = actors[rng.nextInt(actorCount)];
      if (to.id !== payer.id && BigInt(ledger.balanceOf(payer.id)) > 100n) {
        step(() =>
          ledger.transfer({
            fromId: payer.id,
            privateKey: payer.privateKey,
            toId: to.id,
            amountUnits: String(rng.nextRange(1, 100)),
            accountSequence: nextSeq(payer),
            transferredAt: tick(1),
          }),
        );
        transfers += 1;
      }
    } else if (scenario === 'refusal-probes') {
      const rich = actor;
      // Overdraw.
      expectRefusal('NUM_INSUFFICIENT_BALANCE', () =>
        ledger.transfer({
          fromId: rich.id,
          privateKey: rich.privateKey,
          toId: provider.id,
          amountUnits: (BigInt(ledger.balanceOf(rich.id)) + 1n).toString(),
          accountSequence: nextSeq(rich),
          transferredAt: tick(1),
        }),
      );
      // Replayed account sequence (double-spend shape).
      expectRefusal('NUM_SEQUENCE_MISMATCH', () =>
        ledger.transfer({
          fromId: rich.id,
          privateKey: rich.privateKey,
          toId: provider.id,
          amountUnits: '1',
          accountSequence: nextSeq(rich) + 5,
          transferredAt: tick(1),
        }),
      );
      // Wrong key for the account.
      const other = actors[(actors.indexOf(rich) + 1) % actorCount];
      expectRefusal('NUM_KEY_MISMATCH', () =>
        ledger.transfer({
          fromId: rich.id,
          privateKey: other.privateKey,
          toId: provider.id,
          amountUnits: '1',
          accountSequence: nextSeq(rich),
          transferredAt: tick(1),
        }),
      );
      // Over-cap issuance.
      expectRefusal('NUM_SUPPLY_CAP_EXCEEDED', () =>
        ledger.issue({
          recipientId: rich.id,
          recipientPublicKey: rich.publicKeyHex,
          amountUnits: definition.supplyCapUnits,
          issuedAt: tick(1),
        }),
      );
      // Early release + double-release on any open bond.
      const locked = openBonds.find((b) => clock < b.unlockClock);
      if (locked !== undefined) {
        expectRefusal('NUM_BOND_LOCKED', () =>
          ledger.releaseBond({
            bondId: locked.bondId,
            privateKey: locked.actor.privateKey,
            amountUnits: '1',
            accountSequence: nextSeq(locked.actor),
            releasedAt: isoAt(clock),
          }),
        );
      }
    }

    // Release any bond whose unlock has passed (honest path).
    for (let i = openBonds.length - 1; i >= 0; i -= 1) {
      const open = openBonds[i];
      if (clock >= open.unlockClock) {
        const bond = ledger.bondOf(open.bondId);
        if (bond !== null && BigInt(bond.remainingUnits) > 0n) {
          step(() =>
            ledger.releaseBond({
              bondId: open.bondId,
              privateKey: open.actor.privateKey,
              amountUnits: bond.remainingUnits,
              accountSequence: nextSeq(open.actor),
              releasedAt: tick(1),
            }),
          );
          releases += 1;
          // Second full release: double-release must refuse.
          expectRefusal('NUM_DOUBLE_RELEASE_REFUSED', () =>
            ledger.releaseBond({
              bondId: open.bondId,
              privateKey: open.actor.privateKey,
              amountUnits: '1',
              accountSequence: nextSeq(open.actor),
              releasedAt: tick(1),
            }),
          );
        }
        openBonds.splice(i, 1);
      }
    }
    clock += 900; // advance toward unlocks
  }

  // Final: chain verification + offline verifier over the bundle.
  const chainResult = ledger.verifyChain(ledger.headAssertion(isoAt(clock + 1)));
  assertSim(chainResult.ok, `chain verification failed: ${chainResult.reason ?? 'unknown'}`);
  const bundle = ledger.exportBundle();
  const verification = verifyNumBundle(bundle);
  assertSim(
    verification.ok,
    `offline verifier failed: ${verification.checks.filter((c) => c.status === 'fail').map((c) => c.name).join(', ')}`,
  );

  return Object.freeze({
    schema: NUM_SIMULATION_SCHEMA,
    seed: String(seed),
    rounds,
    actorCount,
    committedRecords: committed,
    payments,
    transfers,
    slashes,
    releases,
    refusals: Object.freeze(refusals),
    totals: ledger.totals(),
    chainLength: ledger.chainLength(),
    chainHeadDigest: ledger.chainHeadDigest(),
    bundle,
    verification,
  });
}

// buildNumFixture({ seed }) — small deterministic bundle for the
// shipped fixture file + verifier CLI demo.
export function buildNumFixture({ seed = 'num-fixture-v1' } = {}) {
  const result = runNumSimulation({ seed, rounds: 12, actorCount: 6 });
  return result.bundle;
}

export function numBundleDigest(bundle) {
  return sha256Hex(canonicalBytes(bundle));
}
