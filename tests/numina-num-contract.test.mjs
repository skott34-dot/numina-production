// numina-num-contract.test.mjs — NuminaNUM Solidity candidate tests.
// Local in-process EVM only (ganache): NOT deployed anywhere, no
// network, no real money, no value claims. Artifact is pinned the
// way the NUSD artifacts are pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import ganache from '../runtime/nusd/development/node_modules/ganache/dist/node/core.js';
import { BrowserProvider, ContractFactory, id } from '../runtime/nusd/development/node_modules/ethers/lib.esm/index.js';
import {
  loadNumTokenArtifact,
  validateNumTokenArtifact,
  NUM_TOKEN_SOURCE_SHA256,
} from '../runtime/nusd/scripts/num-token-artifact.mjs';
import { compileSource } from '../runtime/nusd/development/compile.mjs';

const base = new URL('../runtime/nusd/', import.meta.url);
const read = (path) => fs.readFileSync(new URL(path, base));
const artifact = loadNumTokenArtifact();
const sent = async (promise) => (await promise).wait();

async function fixture(t) {
  const engine = ganache.provider({
    logging: { quiet: true },
    chain: { chainId: 1337, hardfork: 'london' },
    wallet: { deterministic: true, totalAccounts: 8 },
  });
  t.after(() => engine.disconnect());
  const provider = new BrowserProvider(engine, undefined, { cacheTimeout: -1 });
  provider.pollingInterval = 10;
  const people = await Promise.all(Array.from({ length: 7 }, (_, i) => provider.getSigner(i)));
  const addresses = await Promise.all(people.map((p) => p.getAddress()));
  const [admin, issuer, slasher, pauser, alice, providerAccount, outsider] = people;
  const coin = await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy(
    1_000_000n, // supply cap
    2500n, // feeBurnBps
    1000n, // minBondUnits
    3600n, // unbondingSeconds
    addresses[0], addresses[1], addresses[2], addresses[3], 0,
  );
  await coin.waitForDeployment();
  return { engine, provider, people, addresses, admin, issuer, slasher, pauser, alice, providerAccount, outsider, coin };
}

test('artifact pins exact source bytes; recompile reproduces it', () => {
  assert.equal(
    NUM_TOKEN_SOURCE_SHA256,
    createHash('sha256').update(read('contracts/NuminaNUM.sol')).digest('hex'),
  );
  assert.throws(
    () => validateNumTokenArtifact(read('artifacts/NuminaNUM.json'), Buffer.concat([read('contracts/NuminaNUM.sol'), Buffer.from(' ')])),
    /MISMATCH/,
  );
  const compiled = compileSource(
    'contracts/NuminaNUM.sol',
    read('contracts/NuminaNUM.sol').toString(),
    'NuminaNUM',
    'numina.num-token.contract-candidate.v1',
  );
  assert.deepEqual(compiled, artifact);
});

test('starts paused; issuance is issuer-only and cap-bounded', async (t) => {
  const f = await fixture(t);
  assert.equal(await f.coin.decimals(), 18n);
  assert.equal(await f.coin.paused(), true);
  await assert.rejects(f.coin.connect(f.issuer).issue(f.addresses[4], 100n)); // paused
  await assert.rejects(f.coin.connect(f.outsider).unpause());
  await sent(f.coin.connect(f.pauser).unpause());
  await assert.rejects(f.coin.connect(f.outsider).issue(f.addresses[4], 100n));
  await sent(f.coin.connect(f.issuer).issue(f.addresses[4], 100_000n));
  assert.equal(await f.coin.balanceOf(f.addresses[4]), 100_000n);
  await assert.rejects(f.coin.connect(f.issuer).issue(f.addresses[4], 900_001n)); // cap
  assert.equal(await f.coin.totalIssued(), 100_000n);
});

test('utility payment burns the split and pays the provider', async (t) => {
  const f = await fixture(t);
  await sent(f.coin.connect(f.pauser).unpause());
  await sent(f.coin.connect(f.issuer).issue(f.addresses[4], 100_000n));
  await sent(f.coin.connect(f.alice).payForService(f.addresses[5], id('receipt-1'), 250n));
  assert.equal(await f.coin.balanceOf(f.addresses[4]), 99_750n);
  assert.equal(await f.coin.balanceOf(f.addresses[5]), 188n);
  assert.equal(await f.coin.totalFeeBurned(), 62n);
  assert.equal(await f.coin.totalSupply(), 99_938n);
  await assert.rejects(f.coin.connect(f.alice).payForService(f.addresses[4], id('self'), 10n));
});

test('bond lifecycle: minimum, lock, slash once per proof, release', async (t) => {
  const f = await fixture(t);
  await sent(f.coin.connect(f.pauser).unpause());
  await sent(f.coin.connect(f.issuer).issue(f.addresses[4], 100_000n));
  await assert.rejects(f.coin.connect(f.alice).postBond(id('small'), 0, 999n));
  await sent(f.coin.connect(f.alice).postBond(id('bond-1'), 0, 10_000n));
  assert.equal(await f.coin.balanceOf(f.addresses[4]), 90_000n);
  assert.equal(await f.coin.totalBonded(), 10_000n);
  await assert.rejects(f.coin.connect(f.alice).postBond(id('bond-1'), 0, 10_000n)); // duplicate id
  await assert.rejects(f.coin.connect(f.alice).releaseBond(id('bond-1'), 1n)); // locked
  await assert.rejects(f.coin.connect(f.outsider).slashBond(id('bond-1'), 1n, id('proof-1')));
  await sent(f.coin.connect(f.slasher).slashBond(id('bond-1'), 6_000n, id('proof-1')));
  assert.equal(await f.coin.totalSlashed(), 6_000n);
  assert.equal(await f.coin.totalBonded(), 4_000n);
  await assert.rejects(f.coin.connect(f.slasher).slashBond(id('bond-1'), 1n, id('proof-1'))); // same proof
  await assert.rejects(f.coin.connect(f.slasher).slashBond(id('bond-1'), 4_001n, id('proof-2'))); // past remaining
  await f.engine.request({ method: 'evm_increaseTime', params: [3601] });
  await f.engine.request({ method: 'evm_mine', params: [] });
  await assert.rejects(f.coin.connect(f.outsider).releaseBond(id('bond-1'), 1n)); // not bonder
  await sent(f.coin.connect(f.alice).releaseBond(id('bond-1'), 4_000n));
  assert.equal(await f.coin.balanceOf(f.addresses[4]), 94_000n);
  await assert.rejects(f.coin.connect(f.alice).releaseBond(id('bond-1'), 1n)); // double-release
  // Conservation: contract holds exactly bonded + slashed.
  const contractBalance = await f.coin.balanceOf(await f.coin.getAddress());
  assert.equal(contractBalance, (await f.coin.totalBonded()) + (await f.coin.totalSlashed()));
  assert.equal(
    await f.coin.totalIssued(),
    (await f.coin.totalSupply()) + (await f.coin.totalFeeBurned()),
  );
});
