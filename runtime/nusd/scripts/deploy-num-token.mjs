#!/usr/bin/env node
// deploy-num-token.mjs — GUARDED NuminaNUM (NUM) deploy script.
//
// Build-and-test ONLY (Dec 14, 2026): dry-run by default. The only
// execution path in this script is --execute-local against an
// in-process Ganache chain (chainId 1337 or 31337) with throwaway
// accounts generated inside that process. There is NO testnet or
// mainnet broadcast path, NO private-key handling (key-shaped
// args/env are refused), NO wallet creation or storage, and NO
// value/price claim. A future testnet deployment needs named owner
// authorization, owner-provisioned role addresses and custody, an
// owner-approved parameter sheet, and a signer design added under
// that authorization; none of that exists here. Audit and counsel
// remain hard gates before mainnet, any offering, or promotion.
//
// Guardrails, in order:
//   1. Mainnet chainIds are refused outright (denylist below; the
//      allowlist is the primary defense, the denylist only gives a
//      clearer error for known mainnets).
//   2. Only allowlisted chainIds pass: local 1337/31337 plus named
//      public testnets (plan/dry-run only for testnets).
//   3. All constructor parameters and all four role addresses
//      (admin/issuer/slasher/pauser) must be explicit (args or
//      NUM_DEPLOY_* env). No defaults. The one exception is the
//      explicit --local-throwaway-roles opt-in, valid only for
//      local execution, which assigns Ganache accounts 0-3.
//   4. Role addresses must be distinct and non-zero, mirroring the
//      contract's PrivilegedRoleConflict check; duplicates refuse
//      here before any deployment is attempted.
//   5. Parameters are always reported as
//      PLACEHOLDER_NOT_OWNER_APPROVED: this script has no path to
//      mark a parameter set owner-approved.
//   6. After a local deployment the script asserts the contract is
//      paused, supply is zero, cap/params match the plan, and every
//      role is held by exactly the planned address. Any mismatch
//      is a hard error, never a warning.
//
// Units mapping (canonical for this script, owner to confirm
// before any real parameter sheet): 1 JS-ledger abstract unit
// (src/numina-num.js) == 1 Solidity base unit (the smallest
// denomination). The contract has 18 decimals, so 1 whole NUM ==
// 10^18 abstract/base units. Under this mapping the simulation
// placeholder cap of 10^24 abstract units is 10^24 base units ==
// 1,000,000 whole NUM, and the placeholder min bond of 1000
// abstract units is 1000 base units. The alternative reading
// (1 abstract unit == 1 whole NUM) differs by a factor of 10^18,
// which is why every parameter here is named in base units and
// flagged as a placeholder.
//
// Usage:
//   node runtime/nusd/scripts/deploy-num-token.mjs \
//     --chain-id 1337 \
//     --supply-cap-base-units 1000000000000000000000000 \
//     --fee-burn-bps 2500 --min-bond-base-units 1000 \
//     --unbonding-seconds 3600 --admin-delay-seconds 0 \
//     --admin 0x... --issuer 0x... --slasher 0x... --pauser 0x...
//     [--dry-run]            (default; prints the plan, sends nothing)
//   ... same ... --execute-local --local-throwaway-roles
//     (local Ganache only; roles may be omitted only with
//      --local-throwaway-roles)
//
// Env equivalents: NUM_DEPLOY_CHAIN_ID, NUM_DEPLOY_SUPPLY_CAP_BASE_UNITS,
// NUM_DEPLOY_FEE_BURN_BPS, NUM_DEPLOY_MIN_BOND_BASE_UNITS,
// NUM_DEPLOY_UNBONDING_SECONDS, NUM_DEPLOY_ADMIN_DELAY_SECONDS,
// NUM_DEPLOY_ADMIN, NUM_DEPLOY_ISSUER, NUM_DEPLOY_SLASHER,
// NUM_DEPLOY_PAUSER. Args win over env.
//
// Exit codes: 0 = plan printed / local dry run verified,
//             2 = guardrail refusal or usage error (named code).

import { pathToFileURL } from 'node:url';
import {
  loadNumTokenArtifact,
  NUM_TOKEN_ARTIFACT_SHA256,
  NUM_TOKEN_SOURCE_SHA256,
  NUM_TOKEN_DECIMALS,
} from './num-token-artifact.mjs';

export const LOCAL_CHAIN_IDS = Object.freeze([1337, 31337]);

// Plan/dry-run only in this script: execution on these chainIds is
// refused (no signer/custody design, no named authorization).
export const TESTNET_CHAIN_IDS = Object.freeze({
  84532: 'Base Sepolia',
  11155111: 'Ethereum Sepolia',
  421614: 'Arbitrum Sepolia',
  11155420: 'Optimism Sepolia',
  80002: 'Polygon Amoy',
});

export const ALLOWED_CHAIN_IDS = Object.freeze([
  ...LOCAL_CHAIN_IDS,
  ...Object.keys(TESTNET_CHAIN_IDS).map(Number),
]);

// Known mainnets, refused outright with a distinct error. This list
// is not exhaustive and is not the defense; the allowlist is.
export const MAINNET_CHAIN_IDS = Object.freeze([
  1, // Ethereum
  10, // Optimism
  25, // Cronos
  56, // BNB Smart Chain
  100, // Gnosis
  137, // Polygon
  250, // Fantom
  324, // zkSync Era
  1101, // Polygon zkEVM
  1284, // Moonbeam
  1285, // Moonriver
  5000, // Mantle
  8453, // Base
  42161, // Arbitrum One
  42220, // Celo
  43114, // Avalanche C-Chain
  59144, // Linea
  81457, // Blast
  167000, // Taiko
  534352, // Scroll
  7777777, // Zora
  1313161554, // Aurora
  1666600000, // Harmony
]);

export const ROLE_NAMES = Object.freeze(['admin', 'issuer', 'slasher', 'pauser']);
export const PARAMS_STATUS = 'PLACEHOLDER_NOT_OWNER_APPROVED';
export const UNITS_MAPPING =
  '1 abstract unit (JS ledger) == 1 base unit (Solidity smallest denomination); ' +
  '1 whole NUM == 10^18 abstract/base units (18 decimals). Owner to confirm ' +
  'before any real parameter sheet; the whole-token reading differs by 10^18.';

export class NumDeployError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = 'NumDeployError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new NumDeployError(code, message); };

/** 1 abstract unit == 1 base unit (see header). Validates integer input. */
export function abstractToBaseUnits(abstractUnits) {
  return parseInteger(abstractUnits, 'abstractUnits').toString();
}

/** Render base units as a whole-NUM decimal string (18 decimals). */
export function baseUnitsToWholeNum(baseUnits) {
  const value = parseInteger(baseUnits, 'baseUnits');
  const scale = 10n ** BigInt(NUM_TOKEN_DECIMALS);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(NUM_TOKEN_DECIMALS, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function parseInteger(value, field) {
  if (typeof value === 'bigint') {
    if (value < 0n) fail('NUM_DEPLOY_INVALID_PARAM', `${field} must not be negative`);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      fail('NUM_DEPLOY_INVALID_PARAM', `${field} must be a non-negative safe integer or decimal string`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  fail('NUM_DEPLOY_INVALID_PARAM', `${field} must be a non-negative decimal integer, got ${JSON.stringify(value)}`);
}

function requireParam(input, field) {
  const value = input[field];
  if (value === undefined || value === null || value === '') {
    fail('NUM_DEPLOY_MISSING_PARAM', `${field} is required explicitly (arg or env); there is no default`);
  }
  return parseInteger(value, field);
}

function parseAddress(value, role) {
  if (value === undefined || value === null || value === '') {
    fail('NUM_DEPLOY_MISSING_ROLE', `${role} address is required explicitly (arg or env); there is no default`);
  }
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value.trim())) {
    fail('NUM_DEPLOY_INVALID_ADDRESS', `${role} must be a 0x-prefixed 20-byte address`);
  }
  const address = value.trim().toLowerCase();
  if (address === '0x0000000000000000000000000000000000000000') {
    fail('NUM_DEPLOY_INVALID_ADDRESS', `${role} must not be the zero address`);
  }
  return address;
}

/**
 * Validate a deployment plan. Pure: sends nothing, loads no signer.
 * input: { chainId, supplyCapBaseUnits, feeBurnBps, minBondBaseUnits,
 *          unbondingSeconds, adminDelaySeconds,
 *          roles: {admin, issuer, slasher, pauser} | null,
 *          localThrowawayRoles: boolean, executeLocal: boolean }
 * Returns the normalized plan (all integers as decimal strings).
 */
export function validateDeployPlan(input = {}) {
  if (input.privateKey !== undefined || input.mnemonic !== undefined || input.seed !== undefined) {
    fail('NUM_DEPLOY_PRIVATE_KEY_REFUSED', 'this script never accepts private keys, mnemonics, or seeds');
  }

  const chainIdBig = requireParam(input, 'chainId');
  if (chainIdBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('NUM_DEPLOY_INVALID_PARAM', 'chainId is out of range');
  }
  const chainId = Number(chainIdBig);
  if (MAINNET_CHAIN_IDS.includes(chainId)) {
    fail('NUM_DEPLOY_MAINNET_REFUSED', `chainId ${chainId} is a mainnet; mainnet deployment is refused outright`);
  }
  if (!ALLOWED_CHAIN_IDS.includes(chainId)) {
    fail(
      'NUM_DEPLOY_CHAIN_NOT_ALLOWLISTED',
      `chainId ${chainId} is not allowlisted (allowed: ${ALLOWED_CHAIN_IDS.join(', ')})`,
    );
  }
  const isLocal = LOCAL_CHAIN_IDS.includes(chainId);
  const executeLocal = input.executeLocal === true;
  if (executeLocal && !isLocal) {
    fail(
      'NUM_DEPLOY_TESTNET_BROADCAST_NOT_IMPLEMENTED',
      `chainId ${chainId} (${TESTNET_CHAIN_IDS[chainId]}) is plan/dry-run only in this script; ` +
      'testnet broadcast needs named owner authorization and a signer/custody design that do not exist here',
    );
  }

  const supplyCapBaseUnits = requireParam(input, 'supplyCapBaseUnits');
  const feeBurnBps = requireParam(input, 'feeBurnBps');
  const minBondBaseUnits = requireParam(input, 'minBondBaseUnits');
  const unbondingSeconds = requireParam(input, 'unbondingSeconds');
  const adminDelaySeconds = requireParam(input, 'adminDelaySeconds');
  if (supplyCapBaseUnits === 0n) fail('NUM_DEPLOY_INVALID_PARAM', 'supplyCapBaseUnits must be positive');
  if (feeBurnBps > 10_000n) fail('NUM_DEPLOY_INVALID_PARAM', 'feeBurnBps must be at most 10000');
  if (minBondBaseUnits === 0n) fail('NUM_DEPLOY_INVALID_PARAM', 'minBondBaseUnits must be positive');
  if (minBondBaseUnits > supplyCapBaseUnits) {
    fail('NUM_DEPLOY_INVALID_PARAM', 'minBondBaseUnits must not exceed supplyCapBaseUnits');
  }
  if (adminDelaySeconds > (2n ** 48n - 1n)) {
    fail('NUM_DEPLOY_INVALID_PARAM', 'adminDelaySeconds must fit uint48');
  }

  const localThrowawayRoles = input.localThrowawayRoles === true;
  let roles = null;
  let roleSource;
  if (localThrowawayRoles) {
    if (!isLocal || !executeLocal) {
      fail(
        'NUM_DEPLOY_LOCAL_ROLES_MISUSE',
        '--local-throwaway-roles is valid only with --execute-local on a local chainId (1337/31337)',
      );
    }
    if (input.roles && ROLE_NAMES.some((role) => input.roles[role])) {
      fail('NUM_DEPLOY_LOCAL_ROLES_MISUSE', 'give either explicit role addresses or --local-throwaway-roles, not both');
    }
    roleSource = 'local-throwaway-ganache-accounts-0-3';
  } else {
    roles = {};
    for (const role of ROLE_NAMES) roles[role] = parseAddress(input.roles?.[role], role);
    const seen = new Map();
    for (const role of ROLE_NAMES) {
      if (seen.has(roles[role])) {
        fail(
          'NUM_DEPLOY_DUPLICATE_ROLE',
          `${role} and ${seen.get(roles[role])} share address ${roles[role]}; ` +
          'the four privileged roles must be distinct accounts (contract PrivilegedRoleConflict)',
        );
      }
      seen.set(roles[role], role);
    }
    roleSource = 'explicit';
  }

  return {
    schema: 'numina.num-token.deploy-plan.v1',
    mode: executeLocal ? 'execute-local-ganache' : 'dry-run',
    chainId,
    chainKind: isLocal ? 'local' : 'testnet',
    chainName: isLocal ? 'local Ganache (in-process)' : TESTNET_CHAIN_IDS[chainId],
    broadcast: executeLocal ? 'local-in-process-only' : 'none',
    paramsStatus: PARAMS_STATUS,
    unitsMapping: UNITS_MAPPING,
    params: {
      supplyCapBaseUnits: supplyCapBaseUnits.toString(),
      supplyCapWholeNum: baseUnitsToWholeNum(supplyCapBaseUnits),
      feeBurnBps: feeBurnBps.toString(),
      minBondBaseUnits: minBondBaseUnits.toString(),
      unbondingSeconds: unbondingSeconds.toString(),
      adminDelaySeconds: adminDelaySeconds.toString(),
    },
    roleSource,
    roles,
    artifactSha256: NUM_TOKEN_ARTIFACT_SHA256,
    sourceSha256: NUM_TOKEN_SOURCE_SHA256,
    warnings: [
      'Parameters are placeholders, not an owner-approved parameter sheet.',
      'Contract is unaudited; audit and counsel are hard gates before mainnet, any offering, or promotion.',
      'No value or price is claimed for NUM.',
      ...(executeLocal
        ? ['Execution is an in-process local Ganache chain with throwaway accounts; nothing leaves this machine.']
        : ['Dry run: nothing is sent anywhere.']),
    ],
  };
}

/**
 * Execute a validated local plan on in-process Ganache with throwaway
 * accounts, then assert paused-at-deploy, zero supply, exact params,
 * and exact role assignment. Returns the dry-run receipt.
 * Refuses any non-local or non-execute plan.
 */
export async function runLocalDryRun(plan) {
  if (!plan || plan.mode !== 'execute-local-ganache' || !LOCAL_CHAIN_IDS.includes(plan.chainId)) {
    fail('NUM_DEPLOY_TESTNET_BROADCAST_NOT_IMPLEMENTED', 'runLocalDryRun only executes validated local plans');
  }
  const [{ default: ganache }, { BrowserProvider, ContractFactory }] = await Promise.all([
    import('../development/node_modules/ganache/dist/node/core.js'),
    import('../development/node_modules/ethers/lib.esm/index.js'),
  ]);
  const artifact = loadNumTokenArtifact();
  const engine = ganache.provider({
    logging: { quiet: true },
    chain: { chainId: plan.chainId, hardfork: 'london' },
    // Throwaway accounts generated inside this process; keys are
    // never read, exported, or stored by this script.
    wallet: { deterministic: false, totalAccounts: 5 },
  });
  try {
    const provider = new BrowserProvider(engine, undefined, { cacheTimeout: -1 });
    provider.pollingInterval = 10;
    const network = await provider.getNetwork();
    if (Number(network.chainId) !== plan.chainId) {
      fail('NUM_DEPLOY_CHAIN_MISMATCH', `Ganache reported chainId ${network.chainId}, plan says ${plan.chainId}`);
    }
    const deployer = await provider.getSigner(0);
    const deployerAddress = (await deployer.getAddress()).toLowerCase();

    let roles = plan.roles;
    if (!roles) {
      const accounts = await Promise.all(
        [0, 1, 2, 3].map(async (i) => (await (await provider.getSigner(i)).getAddress()).toLowerCase()),
      );
      roles = { admin: accounts[0], issuer: accounts[1], slasher: accounts[2], pauser: accounts[3] };
      // Re-run the distinctness guard on the resolved addresses.
      validateDeployPlan({
        chainId: plan.chainId,
        supplyCapBaseUnits: plan.params.supplyCapBaseUnits,
        feeBurnBps: plan.params.feeBurnBps,
        minBondBaseUnits: plan.params.minBondBaseUnits,
        unbondingSeconds: plan.params.unbondingSeconds,
        adminDelaySeconds: plan.params.adminDelaySeconds,
        roles,
      });
    }

    const coin = await new ContractFactory(artifact.abi, artifact.bytecode, deployer).deploy(
      BigInt(plan.params.supplyCapBaseUnits),
      BigInt(plan.params.feeBurnBps),
      BigInt(plan.params.minBondBaseUnits),
      BigInt(plan.params.unbondingSeconds),
      roles.admin,
      roles.issuer,
      roles.slasher,
      roles.pauser,
      BigInt(plan.params.adminDelaySeconds),
    );
    await coin.waitForDeployment();
    const contractAddress = (await coin.getAddress()).toLowerCase();
    const deploymentTx = coin.deploymentTransaction();

    const assertions = [];
    const check = (name, actual, expected) => {
      const ok = String(actual) === String(expected);
      assertions.push({ name, expected: String(expected), actual: String(actual), ok });
      if (!ok) fail('NUM_DEPLOY_ASSERTION_FAILED', `${name}: expected ${expected}, got ${actual}`);
    };
    check('pausedAtDeploy', await coin.paused(), true);
    check('name', await coin.name(), 'Numina');
    check('symbol', await coin.symbol(), 'NUM');
    check('decimals', await coin.decimals(), NUM_TOKEN_DECIMALS);
    check('totalSupply', await coin.totalSupply(), 0n);
    check('cap', await coin.cap(), plan.params.supplyCapBaseUnits);
    check('feeBurnBps', await coin.feeBurnBps(), plan.params.feeBurnBps);
    check('minBondUnits', await coin.minBondUnits(), plan.params.minBondBaseUnits);
    check('unbondingSeconds', await coin.unbondingSeconds(), plan.params.unbondingSeconds);
    const roleIds = {
      admin: '0x0000000000000000000000000000000000000000000000000000000000000000',
      issuer: await coin.ISSUER_ROLE(),
      slasher: await coin.SLASHER_ROLE(),
      pauser: await coin.PAUSER_ROLE(),
    };
    for (const role of ROLE_NAMES) {
      check(`hasRole:${role}`, await coin.hasRole(roleIds[role], roles[role]), true);
      // No other planned role account holds this role.
      for (const other of ROLE_NAMES) {
        if (other !== role) {
          check(`roleSeparation:${role}NotHeldBy:${other}`, await coin.hasRole(roleIds[role], roles[other]), false);
        }
      }
    }

    return {
      schema: 'numina.num-token.local-dry-run-receipt.v1',
      mode: plan.mode,
      chainId: plan.chainId,
      chainKind: 'local',
      broadcast: 'local-in-process-only',
      contractAddress,
      deploymentTxHash: deploymentTx ? deploymentTx.hash : null,
      deployer: deployerAddress,
      roleSource: plan.roleSource,
      roles,
      paramsStatus: plan.paramsStatus,
      unitsMapping: plan.unitsMapping,
      params: plan.params,
      artifactSha256: plan.artifactSha256,
      sourceSha256: plan.sourceSha256,
      assertions,
      warnings: plan.warnings,
    };
  } finally {
    await engine.disconnect();
  }
}

const ARG_TO_FIELD = {
  '--chain-id': 'chainId',
  '--supply-cap-base-units': 'supplyCapBaseUnits',
  '--fee-burn-bps': 'feeBurnBps',
  '--min-bond-base-units': 'minBondBaseUnits',
  '--unbonding-seconds': 'unbondingSeconds',
  '--admin-delay-seconds': 'adminDelaySeconds',
};
const ARG_TO_ROLE = {
  '--admin': 'admin',
  '--issuer': 'issuer',
  '--slasher': 'slasher',
  '--pauser': 'pauser',
};
const ENV_TO_FIELD = {
  NUM_DEPLOY_CHAIN_ID: 'chainId',
  NUM_DEPLOY_SUPPLY_CAP_BASE_UNITS: 'supplyCapBaseUnits',
  NUM_DEPLOY_FEE_BURN_BPS: 'feeBurnBps',
  NUM_DEPLOY_MIN_BOND_BASE_UNITS: 'minBondBaseUnits',
  NUM_DEPLOY_UNBONDING_SECONDS: 'unbondingSeconds',
  NUM_DEPLOY_ADMIN_DELAY_SECONDS: 'adminDelaySeconds',
};
const ENV_TO_ROLE = {
  NUM_DEPLOY_ADMIN: 'admin',
  NUM_DEPLOY_ISSUER: 'issuer',
  NUM_DEPLOY_SLASHER: 'slasher',
  NUM_DEPLOY_PAUSER: 'pauser',
};
const KEY_SHAPED = /private[-_]?key|mnemonic|seed[-_]?phrase/i;

export function parseArgs(argv, env = {}) {
  for (const key of Object.keys(env)) {
    if (/^NUM_DEPLOY_/.test(key) && KEY_SHAPED.test(key)) {
      fail('NUM_DEPLOY_PRIVATE_KEY_REFUSED', `${key} is set; this script never accepts private keys, mnemonics, or seeds`);
    }
  }
  const input = { roles: {}, executeLocal: false, localThrowawayRoles: false };
  for (const [envKey, field] of Object.entries(ENV_TO_FIELD)) {
    if (env[envKey] !== undefined && env[envKey] !== '') input[field] = env[envKey];
  }
  for (const [envKey, role] of Object.entries(ENV_TO_ROLE)) {
    if (env[envKey] !== undefined && env[envKey] !== '') input.roles[role] = env[envKey];
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (KEY_SHAPED.test(arg)) {
      fail('NUM_DEPLOY_PRIVATE_KEY_REFUSED', `${arg.split('=')[0]} refused; this script never accepts private keys, mnemonics, or seeds`);
    }
    if (arg === '--dry-run') { input.executeLocal = false; continue; }
    if (arg === '--execute-local') { input.executeLocal = true; continue; }
    if (arg === '--local-throwaway-roles') { input.localThrowawayRoles = true; continue; }
    const field = ARG_TO_FIELD[arg];
    const role = ARG_TO_ROLE[arg];
    if (!field && !role) fail('NUM_DEPLOY_USAGE', `unknown argument ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail('NUM_DEPLOY_USAGE', `${arg} needs a value`);
    i += 1;
    if (field) input[field] = value;
    else input.roles[role] = value;
  }
  if (Object.keys(input.roles).length === 0 && !input.localThrowawayRoles) input.roles = {};
  return input;
}

const USAGE = `Usage:
  node runtime/nusd/scripts/deploy-num-token.mjs \\
    --chain-id <id> --supply-cap-base-units <n> --fee-burn-bps <n> \\
    --min-bond-base-units <n> --unbonding-seconds <n> \\
    --admin-delay-seconds <n> \\
    --admin 0x... --issuer 0x... --slasher 0x... --pauser 0x... \\
    [--dry-run | --execute-local [--local-throwaway-roles]]

Dry-run is the default and sends nothing. --execute-local runs only
on in-process Ganache (chainId 1337/31337) with throwaway accounts.
Mainnet chainIds are refused outright; non-allowlisted chainIds are
refused; allowlisted testnets are plan-only (no broadcast path).
All parameters and role addresses must be explicit (args or
NUM_DEPLOY_* env); parameters are always flagged
PLACEHOLDER_NOT_OWNER_APPROVED. No private keys are accepted.
Exit 0 = plan/receipt printed, 2 = guardrail refusal or usage error.`;

async function main(argv, env) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    console.log(USAGE);
    return 0;
  }
  const plan = validateDeployPlan(parseArgs(argv, env));
  const output = plan.mode === 'execute-local-ganache' ? await runLocalDryRun(plan) : plan;
  console.log(JSON.stringify(output, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error(`error: ${error.message}`);
      process.exitCode = 2;
    },
  );
}
