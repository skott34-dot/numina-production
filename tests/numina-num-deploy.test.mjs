// numina-num-deploy.test.mjs — guardrail tests for the NUM deploy
// script (runtime/nusd/scripts/deploy-num-token.mjs).
// Local in-process EVM only: NOT deployed anywhere, no network, no
// real money, no keys, no value claims. Dry-run is the default;
// the only execution path tested is in-process Ganache.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  abstractToBaseUnits,
  baseUnitsToWholeNum,
  parseArgs,
  runLocalDryRun,
  validateDeployPlan,
} from '../runtime/nusd/scripts/deploy-num-token.mjs';

const execFileAsync = promisify(execFile);
const CLI = new URL('../runtime/nusd/scripts/deploy-num-token.mjs', import.meta.url).pathname;

const ROLES = {
  admin: '0x1111111111111111111111111111111111111111',
  issuer: '0x2222222222222222222222222222222222222222',
  slasher: '0x3333333333333333333333333333333333333333',
  pauser: '0x4444444444444444444444444444444444444444',
};

const validInput = (overrides = {}) => ({
  chainId: 1337,
  supplyCapBaseUnits: '1000000000000000000000000',
  feeBurnBps: 2500,
  minBondBaseUnits: '1000',
  unbondingSeconds: 3600,
  adminDelaySeconds: 0,
  roles: { ...ROLES },
  ...overrides,
});

const refuses = (input, code) => assert.throws(
  () => validateDeployPlan(input),
  (error) => error.code === code,
  `expected refusal ${code}`,
);

test('dry-run is the default mode and sends nothing', () => {
  const plan = validateDeployPlan(validInput());
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.broadcast, 'none');
  assert.equal(plan.paramsStatus, 'PLACEHOLDER_NOT_OWNER_APPROVED');
  assert.equal(plan.params.supplyCapWholeNum, '1000000');
  assert.deepEqual(plan.roles, ROLES);
});

test('mainnet chainIds are refused outright', () => {
  for (const chainId of [1, 10, 137, 8453, 42161, 43114]) {
    refuses(validInput({ chainId }), 'NUM_DEPLOY_MAINNET_REFUSED');
    refuses(validInput({ chainId, executeLocal: true }), 'NUM_DEPLOY_MAINNET_REFUSED');
  }
});

test('non-allowlisted chainIds are refused', () => {
  for (const chainId of [999999, 56_000, 31338]) {
    // 56000/31338/999999: neither mainnet-listed nor allowlisted.
    refuses(validInput({ chainId }), 'NUM_DEPLOY_CHAIN_NOT_ALLOWLISTED');
  }
});

test('allowlisted testnet is plan-only; execution is refused', () => {
  const plan = validateDeployPlan(validInput({ chainId: 84532 }));
  assert.equal(plan.chainKind, 'testnet');
  assert.equal(plan.chainName, 'Base Sepolia');
  assert.equal(plan.broadcast, 'none');
  refuses(validInput({ chainId: 84532, executeLocal: true }), 'NUM_DEPLOY_TESTNET_BROADCAST_NOT_IMPLEMENTED');
});

test('missing parameters and missing roles refuse (no defaults)', () => {
  for (const field of ['chainId', 'supplyCapBaseUnits', 'feeBurnBps', 'minBondBaseUnits', 'unbondingSeconds', 'adminDelaySeconds']) {
    const input = validInput();
    delete input[field];
    refuses(input, 'NUM_DEPLOY_MISSING_PARAM');
  }
  for (const role of Object.keys(ROLES)) {
    const input = validInput();
    delete input.roles[role];
    refuses(input, 'NUM_DEPLOY_MISSING_ROLE');
  }
  refuses(validInput({ roles: null }), 'NUM_DEPLOY_MISSING_ROLE');
  refuses(validInput({ roles: { ...ROLES, admin: '0x0000000000000000000000000000000000000000' } }), 'NUM_DEPLOY_INVALID_ADDRESS');
  refuses(validInput({ roles: { ...ROLES, issuer: 'not-an-address' } }), 'NUM_DEPLOY_INVALID_ADDRESS');
});

test('duplicate role addresses refuse, case-insensitively', () => {
  refuses(
    validInput({ roles: { ...ROLES, pauser: ROLES.admin } }),
    'NUM_DEPLOY_DUPLICATE_ROLE',
  );
  refuses(
    validInput({ roles: { ...ROLES, slasher: ROLES.issuer.toUpperCase().replace('0X', '0x') } }),
    'NUM_DEPLOY_DUPLICATE_ROLE',
  );
});

test('invalid parameters refuse', () => {
  refuses(validInput({ supplyCapBaseUnits: '0' }), 'NUM_DEPLOY_INVALID_PARAM');
  refuses(validInput({ feeBurnBps: 10_001 }), 'NUM_DEPLOY_INVALID_PARAM');
  refuses(validInput({ minBondBaseUnits: '0' }), 'NUM_DEPLOY_INVALID_PARAM');
  refuses(validInput({ minBondBaseUnits: '1000000000000000000000001' }), 'NUM_DEPLOY_INVALID_PARAM');
  refuses(validInput({ supplyCapBaseUnits: '1.5' }), 'NUM_DEPLOY_INVALID_PARAM');
  refuses(validInput({ supplyCapBaseUnits: '-5' }), 'NUM_DEPLOY_INVALID_PARAM');
});

test('private keys, mnemonics, and seeds are refused everywhere', () => {
  refuses(validInput({ privateKey: '0xabc' }), 'NUM_DEPLOY_PRIVATE_KEY_REFUSED');
  assert.throws(
    () => parseArgs(['--private-key', '0xabc'], {}),
    (error) => error.code === 'NUM_DEPLOY_PRIVATE_KEY_REFUSED',
  );
  assert.throws(
    () => parseArgs([], { NUM_DEPLOY_PRIVATE_KEY: '0xabc' }),
    (error) => error.code === 'NUM_DEPLOY_PRIVATE_KEY_REFUSED',
  );
});

test('local throwaway roles require local execution and no explicit roles', () => {
  refuses(
    validInput({ roles: null, localThrowawayRoles: true }),
    'NUM_DEPLOY_LOCAL_ROLES_MISUSE',
  );
  refuses(
    validInput({ chainId: 84532, roles: null, localThrowawayRoles: true, executeLocal: true }),
    'NUM_DEPLOY_TESTNET_BROADCAST_NOT_IMPLEMENTED',
  );
  refuses(
    validInput({ localThrowawayRoles: true, executeLocal: true }),
    'NUM_DEPLOY_LOCAL_ROLES_MISUSE',
  );
  const plan = validateDeployPlan(validInput({ roles: null, localThrowawayRoles: true, executeLocal: true }));
  assert.equal(plan.roleSource, 'local-throwaway-ganache-accounts-0-3');
  assert.equal(plan.roles, null);
});

test('units mapping: 1 abstract unit == 1 base unit, 18 decimals', () => {
  assert.equal(abstractToBaseUnits('1000'), '1000');
  assert.equal(abstractToBaseUnits('1000000000000000000000000'), '1000000000000000000000000');
  assert.equal(baseUnitsToWholeNum('1000000000000000000000000'), '1000000');
  assert.equal(baseUnitsToWholeNum('1000000000000000000'), '1');
  assert.equal(baseUnitsToWholeNum('1500000000000000000'), '1.5');
  assert.equal(baseUnitsToWholeNum('1000'), '0.000000000000001');
  assert.throws(() => abstractToBaseUnits('1.5'), (error) => error.code === 'NUM_DEPLOY_INVALID_PARAM');
});

test('env supplies explicit values; args win over env', () => {
  const input = parseArgs(['--chain-id', '31337'], {
    NUM_DEPLOY_CHAIN_ID: '1337',
    NUM_DEPLOY_SUPPLY_CAP_BASE_UNITS: '1000000000000000000000000',
    NUM_DEPLOY_FEE_BURN_BPS: '2500',
    NUM_DEPLOY_MIN_BOND_BASE_UNITS: '1000',
    NUM_DEPLOY_UNBONDING_SECONDS: '3600',
    NUM_DEPLOY_ADMIN_DELAY_SECONDS: '0',
    NUM_DEPLOY_ADMIN: ROLES.admin,
    NUM_DEPLOY_ISSUER: ROLES.issuer,
    NUM_DEPLOY_SLASHER: ROLES.slasher,
    NUM_DEPLOY_PAUSER: ROLES.pauser,
  });
  const plan = validateDeployPlan(input);
  assert.equal(plan.chainId, 31337);
  assert.deepEqual(plan.roles, ROLES);
});

test('local Ganache dry run deploys paused with exact roles and params', async () => {
  const plan = validateDeployPlan(validInput({ roles: null, localThrowawayRoles: true, executeLocal: true }));
  const receipt = await runLocalDryRun(plan);
  assert.equal(receipt.schema, 'numina.num-token.local-dry-run-receipt.v1');
  assert.equal(receipt.chainId, 1337);
  assert.equal(receipt.broadcast, 'local-in-process-only');
  assert.equal(receipt.paramsStatus, 'PLACEHOLDER_NOT_OWNER_APPROVED');
  assert.match(receipt.contractAddress, /^0x[0-9a-f]{40}$/);
  const roleAddresses = Object.values(receipt.roles);
  assert.equal(new Set(roleAddresses).size, 4);
  assert.equal(receipt.roles.admin, receipt.deployer);
  assert.ok(receipt.assertions.length >= 20);
  assert.ok(receipt.assertions.every((a) => a.ok));
  const paused = receipt.assertions.find((a) => a.name === 'pausedAtDeploy');
  assert.deepEqual(paused, { name: 'pausedAtDeploy', expected: 'true', actual: 'true', ok: true });
  assert.equal(receipt.assertions.find((a) => a.name === 'totalSupply').actual, '0');
  assert.equal(receipt.assertions.find((a) => a.name === 'cap').actual, '1000000000000000000000000');
});

test('local Ganache dry run with explicit role addresses', async () => {
  const plan = validateDeployPlan(validInput({ executeLocal: true }));
  const receipt = await runLocalDryRun(plan);
  assert.deepEqual(receipt.roles, ROLES);
  assert.ok(receipt.assertions.every((a) => a.ok));
});

test('runLocalDryRun refuses a dry-run plan and a testnet plan', async () => {
  await assert.rejects(
    runLocalDryRun(validateDeployPlan(validInput())),
    (error) => error.code === 'NUM_DEPLOY_TESTNET_BROADCAST_NOT_IMPLEMENTED',
  );
  await assert.rejects(
    runLocalDryRun(validateDeployPlan(validInput({ chainId: 84532 }))),
    (error) => error.code === 'NUM_DEPLOY_TESTNET_BROADCAST_NOT_IMPLEMENTED',
  );
});

test('CLI defaults to dry-run and refuses mainnet with exit 2', async () => {
  const baseArgs = [
    '--supply-cap-base-units', '1000000000000000000000000',
    '--fee-burn-bps', '2500',
    '--min-bond-base-units', '1000',
    '--unbonding-seconds', '3600',
    '--admin-delay-seconds', '0',
    '--admin', ROLES.admin,
    '--issuer', ROLES.issuer,
    '--slasher', ROLES.slasher,
    '--pauser', ROLES.pauser,
  ];
  const { stdout } = await execFileAsync(process.execPath, [CLI, '--chain-id', '1337', ...baseArgs]);
  const plan = JSON.parse(stdout);
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.broadcast, 'none');
  await assert.rejects(
    execFileAsync(process.execPath, [CLI, '--chain-id', '1', ...baseArgs]),
    (error) => error.code === 2 && /NUM_DEPLOY_MAINNET_REFUSED/.test(error.stderr),
  );
  await assert.rejects(
    execFileAsync(process.execPath, [CLI, '--chain-id', '1337']),
    (error) => error.code === 2 && /NUM_DEPLOY_MISSING_PARAM/.test(error.stderr),
  );
});
