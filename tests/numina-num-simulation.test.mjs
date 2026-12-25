// numina-num-simulation.test.mjs — deterministic simulation tests.
// The simulation asserts conservation, chain integrity, verifier
// PASS, and exact refusal reasons on every step and throws on any
// failure — a completed run is the assertion. These tests pin
// determinism, coverage, and aggregate conservation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NUM_SIMULATION_SCENARIOS,
  createNumSeededRandom,
  deriveNumSimulationKey,
  runNumSimulation,
} from '../src/numina-num-simulation.js';

test('seeded random and derived keys are deterministic', () => {
  const a = createNumSeededRandom('seed-a');
  const b = createNumSeededRandom('seed-a');
  assert.deepEqual(
    Array.from({ length: 16 }, () => a.nextUint32()),
    Array.from({ length: 16 }, () => b.nextUint32()),
  );
  assert.equal(
    deriveNumSimulationKey('s', 'actor-1').publicKeyHex,
    deriveNumSimulationKey('s', 'actor-1').publicKeyHex,
  );
  assert.notEqual(
    deriveNumSimulationKey('s', 'actor-1').publicKeyHex,
    deriveNumSimulationKey('s', 'actor-2').publicKeyHex,
  );
});

test('simulation is deterministic end to end', () => {
  const a = runNumSimulation({ seed: 'det', rounds: 24, actorCount: 8 });
  const b = runNumSimulation({ seed: 'det', rounds: 24, actorCount: 8 });
  assert.equal(a.chainHeadDigest, b.chainHeadDigest);
  assert.deepEqual(a.totals, b.totals);
  assert.equal(a.committedRecords, b.committedRecords);
});

test('full run: conservation, slashes, releases, refusals all exercised', () => {
  const r = runNumSimulation({ seed: 'full', rounds: 60, actorCount: 12 });
  const t = r.totals;
  assert.equal(
    BigInt(t.issuedUnits),
    BigInt(t.heldUnits) + BigInt(t.stakedUnits) + BigInt(t.burnedUnits) + BigInt(t.slashedUnits),
  );
  assert.ok(r.payments > 0 && r.slashes > 0 && r.releases > 0 && r.transfers > 0);
  assert.ok(BigInt(t.burnedUnits) > 0n && BigInt(t.slashedUnits) > 0n);
  for (const reason of [
    'NUM_DOUBLE_SLASH_REFUSED',
    'NUM_DOUBLE_RELEASE_REFUSED',
    'NUM_INSUFFICIENT_BALANCE',
    'NUM_SEQUENCE_MISMATCH',
    'NUM_KEY_MISMATCH',
    'NUM_SUPPLY_CAP_EXCEEDED',
    'NUM_BOND_LOCKED',
  ]) {
    assert.ok(r.refusals[reason] > 0, `refusal ${reason} exercised`);
  }
  assert.equal(r.verification.ok, true);
  assert.equal(r.chainLength, r.committedRecords);
});

test('scenario classes are the six designed classes', () => {
  assert.deepEqual([...NUM_SIMULATION_SCENARIOS], [
    'honest-resolver',
    'dishonest-resolver-slashed',
    'utility-fee-flow',
    'refusal-probes',
    'whale-bond',
    'tiny-amounts',
  ]);
});
