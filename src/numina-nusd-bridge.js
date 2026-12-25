// numina-nusd-bridge.js — NUSD↔USDC BRIDGE (JS layer).
//
// Two legs, mirroring the candidate contracts in
// runtime/nusd/contracts/:
//   1. Same-chain conversion (NuminaUSDCConversion): fixed 1:1
//      whole-unit exchange of NUSD and USDC on the same chain, from
//      output liquidity already held. No mint, no fiat transfer.
//      The Solidity candidate is 18 decimals, matching the retained
//      deployment; this module follows
//      src/nusd-http.js (NUSD_CONVERSION_WORKFLOW.usdc): NUSD 18
//      decimals, USDC 6 decimals, 10^12 NUSD base units per USDC
//      base unit, same-chain required, initially paused, participant
//      authorization required.
//   2. Cross-chain escrow + vault release (NuminaBaseBridgeEscrow +
//      NuminaBaseUSDCVault): locks 18-decimal NUSD on Numina for a
//      corresponding Base USDC release to the configured vault
//      recipient. The escrow never mints USDC and cannot verify Base
//      by itself; an operator attests the Base release, and the
//      vault releases only pre-funded USDC.
//
// Recorded states (nusd-http.js) — FAIL-CLOSED, never assumed:
//   conversion workflow: bridgeImplemented: false,
//     canonicalUsdcIdentityVerified: false, initiallyPaused: true,
//     participantAuthorizationRequired: true,
//     liquiditySource: actual_contract_held_output_tokens.
// A conversion, lock, or release against an unimplemented, paused,
// or identity-unverified bridge is refused with the cause named.
//
// Money: all amounts are BigInt base units. No floating-point math.
// Sub-micro-USDC remainders are rejected, never rounded.
import {NUSD_CONVERSION_WORKFLOW} from './nusd-http.js';
import {addNusdBaseUnits, parseNusdBaseUnits, subtractNusdBaseUnits, UINT256_MAX as AMOUNT_UINT256_MAX} from './numina-nusd-amount.js';

export const NUSD_BRIDGE_SCHEMA = 'numina.nusd.bridge.v1';
export const NUSD_DECIMALS = 18;
export const USDC_DECIMALS = 6;
export const NUSD_PER_USDC_BASE_UNIT = 10n ** 12n;
export const NUMINA_CHAIN_ID = 962421430;
export const BASE_CHAIN_ID = 8453;
export const NATIVE_BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
// No default vault recipient: Stripe was removed Dec 24, 2026 and no
// payment provider is configured. The recipient is an explicit
// owner-supplied configuration value; release refuses without it.
export const VAULT_RECIPIENT_CONFIGURED = false;
export const UINT256_MAX = AMOUNT_UINT256_MAX;

export const CONVERSION_DIRECTIONS = Object.freeze(['NUSD_TO_USDC', 'USDC_TO_NUSD']);
export const ESCROW_STATUSES = Object.freeze(['NONE', 'PENDING', 'RELEASED', 'FAILED', 'REFUNDED']);

export class NusdBridgeError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'NusdBridgeError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details) {
  throw new NusdBridgeError(code, message, details);
}

function parseBaseUnits(value, code = 'INVALID_BRIDGE_AMOUNT') {
  try {
    return parseNusdBaseUnits(value, code);
  } catch (error) {
    fail(code, error.message);
  }
}

function checkedAdd(a, b) {
  try {
    return addNusdBaseUnits(a, b);
  } catch (error) {
    fail('INVALID_BRIDGE_AMOUNT', error.message);
  }
}

function checkedSubtract(a, b) {
  try {
    return subtractNusdBaseUnits(a, b);
  } catch (error) {
    fail('INVALID_BRIDGE_AMOUNT', error.message);
  }
}

function requireNonEmptyString(value, code, message) {
  if (typeof value !== 'string' || value.length === 0) fail(code, message);
  return value;
}

/// Recorded bridge activation, read from the conversion workflow.
/// The repository records the bridge as not implemented, the
/// canonical USDC identity as unverified, and the layer as paused.
export function recordedBridgeActivation() {
  const usdc = NUSD_CONVERSION_WORKFLOW.usdc;
  return Object.freeze({
    bridgeImplemented: usdc?.bridgeImplemented === true,
    canonicalUsdcIdentityVerified: usdc?.canonicalUsdcIdentityVerified === true,
    paused: usdc?.initiallyPaused !== false,
    participantAuthorizationRequired: usdc?.participantAuthorizationRequired !== false,
    sameChainRequired: usdc?.sameChainRequired !== false,
    source: 'numina.nusd.conversion-workflow.v1',
  });
}

/// An explicit activation record. Every field must be supplied;
/// a partial record is a construction error, not a half-live bridge.
export function activationForBridge(input) {
  if (!input || typeof input !== 'object') {
    fail('INVALID_ACTIVATION', 'Activation must be an object naming every requirement.');
  }
  const missing = [];
  if (input.bridgeImplemented !== true) missing.push('bridgeImplemented');
  if (input.canonicalUsdcIdentityVerified !== true) missing.push('canonicalUsdcIdentityVerified');
  if (missing.length > 0) {
    fail('INVALID_ACTIVATION', 'Activation record is incomplete.', {missing});
  }
  return Object.freeze({
    bridgeImplemented: true,
    canonicalUsdcIdentityVerified: true,
    paused: input.paused === true,
    participantAuthorizationRequired: input.participantAuthorizationRequired !== false,
    sameChainRequired: input.sameChainRequired !== false,
    usdcIdentity: input.usdcIdentity ?? null,
    source: input.source ?? 'owner_verified_activation',
  });
}

function emptyRoles() {
  return {
    participants: new Set(), liquidityManagers: new Set(),
    pausers: new Set(), admins: new Set(), operators: new Set(), releasers: new Set(),
  };
}

export function createBridgeStore(activation = recordedBridgeActivation(), roles = {}, config = {}) {
  const vaultRecipient = config?.vaultRecipient ?? null;
  if (vaultRecipient !== null && !/^0x[0-9a-fA-F]{40}$/.test(vaultRecipient)) {
    fail('INVALID_REQUEST', 'vaultRecipient must be an EVM address.');
  }
  if (typeof vaultRecipient === 'string' && /^0x0{40}$/i.test(vaultRecipient)) {
    fail('INVALID_REQUEST', 'vaultRecipient must not be the zero address.');
  }
  if (!activation || typeof activation !== 'object') {
    fail('INVALID_ACTIVATION', 'Activation must be an object.');
  }
  const store = {
    schema: NUSD_BRIDGE_SCHEMA,
    activation,
    paused: activation.paused === true,
    roles: emptyRoles(),
    conversions: new Map(),
    escrows: new Map(),
    vaultReleases: new Map(),
    liquidity: {NUSD: 0n, USDC: 0n},
    vaultUsdcLiquidity: 0n,
    vaultRecipient,
  };
  for (const [role, ids] of Object.entries(roles)) {
    if (!Object.hasOwn(store.roles, role)) fail('UNSUPPORTED_ROLE', `Unknown role: ${role}.`);
    for (const id of ids ?? []) store.roles[role].add(id);
  }
  return store;
}

export function grantBridgeRole(store, {role, id, byAdmin}) {
  if (!store.roles.admins.has(byAdmin)) fail('ROLE_NOT_GRANTED', 'Only an admin grants roles.');
  if (!Object.hasOwn(store.roles, role)) fail('UNSUPPORTED_ROLE', `Unknown role: ${role}.`);
  requireNonEmptyString(id, 'INVALID_REQUEST', 'Role holder id must be a non-empty string.');
  store.roles[role].add(id);
  return true;
}

function requireRole(store, role, id) {
  if (!store.roles[role]?.has(id)) fail('ROLE_NOT_GRANTED', `Caller ${String(id)} does not hold role ${role}.`);
}

function checkBridgeLive(store) {
  if (store.activation.bridgeImplemented !== true) {
    fail('BRIDGE_NOT_IMPLEMENTED', 'The bridge is not implemented: the recorded workflow has bridgeImplemented=false.');
  }
  if (store.paused) fail('BRIDGE_PAUSED', 'The bridge is paused.');
}

function checkUsdcIdentity(store) {
  if (store.activation.canonicalUsdcIdentityVerified !== true) {
    fail('USDC_IDENTITY_UNVERIFIED', 'The canonical USDC identity is unverified; conversion cannot authenticate Circle USDC.');
  }
}

// ---------------------------------------------------------------------------
// Same-chain conversion
// ---------------------------------------------------------------------------

/// No rounding and no fee: 1 whole NUSD exchanges for 1 whole USDC.
/// NUSD→USDC input must be a whole number of USDC base units
/// (multiples of 10^12 NUSD base units); a remainder is rejected,
/// never rounded. USDC→NUSD multiplies by 10^12 with a uint256
/// overflow guard.
export function quoteConversion(direction, inputBaseUnits) {
  if (!CONVERSION_DIRECTIONS.includes(direction)) {
    fail('INVALID_BRIDGE_AMOUNT', `Direction must be one of: ${CONVERSION_DIRECTIONS.join(', ')}.`);
  }
  const input = parseBaseUnits(inputBaseUnits);
  if (input === 0n) fail('INVALID_BRIDGE_AMOUNT', 'Conversion input must be greater than zero.');
  if (direction === 'NUSD_TO_USDC') {
    if (input % NUSD_PER_USDC_BASE_UNIT !== 0n) {
      fail('INEXACT_CONVERSION_AMOUNT', 'NUSD input is not a whole number of USDC base units; sub-micro-USDC remainders are rejected, never rounded.');
    }
    return input / NUSD_PER_USDC_BASE_UNIT;
  }
  if (input > UINT256_MAX / NUSD_PER_USDC_BASE_UNIT) {
    fail('INVALID_BRIDGE_AMOUNT', 'USDC input would overflow uint256 when scaled to NUSD base units.');
  }
  return input * NUSD_PER_USDC_BASE_UNIT;
}

/// Quote for the escrow leg: NUSD base units to USDC base units.
export function quoteUsdc(nusdAmount) {
  return quoteConversion('NUSD_TO_USDC', nusdAmount);
}

export function liquidityOf(store, token) {
  if (token !== 'NUSD' && token !== 'USDC') fail('INVALID_REQUEST', "Token must be 'NUSD' or 'USDC'.");
  return store.liquidity[token];
}

/// Liquidity is inventory, not a token mint or proof of backing for
/// all NUSD supply.
export function addLiquidity(store, {token, amount, by}) {
  requireRole(store, 'liquidityManagers', by);
  if (token !== 'NUSD' && token !== 'USDC') fail('INVALID_REQUEST', "Token must be 'NUSD' or 'USDC'.");
  const value = parseBaseUnits(amount);
  if (value === 0n) fail('INVALID_BRIDGE_AMOUNT', 'Liquidity amount must be greater than zero.');
  store.liquidity[token] = checkedAdd(store.liquidity[token], value);
  return store.liquidity[token];
}

/// Only paused inventory can be withdrawn. No outstanding
/// conversion is asynchronous.
export function removeLiquidity(store, {token, amount, recipient, by}) {
  requireRole(store, 'liquidityManagers', by);
  if (!store.paused) fail('INVALID_STATE', 'Liquidity can only be removed while the bridge is paused.');
  if (token !== 'NUSD' && token !== 'USDC') fail('INVALID_REQUEST', "Token must be 'NUSD' or 'USDC'.");
  const value = parseBaseUnits(amount);
  if (value === 0n) fail('INVALID_BRIDGE_AMOUNT', 'Liquidity amount must be greater than zero.');
  requireNonEmptyString(recipient, 'INVALID_REQUEST', 'Recipient must be a non-empty string.');
  if (store.liquidity[token] < value) fail('INSUFFICIENT_LIQUIDITY', `Not enough ${token} liquidity held.`);
  store.liquidity[token] = checkedSubtract(store.liquidity[token], value);
  return store.liquidity[token];
}

function conversionsFor(store, participant) {
  if (!store.conversions.has(participant)) store.conversions.set(participant, new Map());
  return store.conversions.get(participant);
}

/// Converts between NUSD and USDC on the Numina chain. Both
/// transfers succeed atomically in the record, or neither does.
/// Operation ids belong to the caller: an exact replay returns the
/// recorded conversion; a mutated replay is refused.
export function convert(store, request) {
  checkBridgeLive(store);
  if (store.activation.participantAuthorizationRequired !== false) {
    requireRole(store, 'participants', request?.participant);
  }
  const chainId = request?.chainId;
  if (store.activation.sameChainRequired !== false && chainId !== NUMINA_CHAIN_ID) {
    fail('CHAIN_MISMATCH', `Conversion requires the Numina chain (${NUMINA_CHAIN_ID}); got ${String(chainId)}.`);
  }
  checkUsdcIdentity(store);
  const operationId = requireNonEmptyString(request?.operationId, 'INVALID_REQUEST', 'operationId must be a non-empty string.');
  const direction = request?.direction;
  const inputAmount = parseBaseUnits(request?.inputAmount);
  const recipient = requireNonEmptyString(request?.recipient, 'INVALID_REQUEST', 'Recipient must be a non-empty string.');
  const outputAmount = quoteConversion(direction, inputAmount);
  const byParticipant = conversionsFor(store, request.participant);
  const previous = byParticipant.get(operationId);
  if (previous) {
    if (previous.direction !== direction || previous.inputAmount !== inputAmount ||
        previous.outputAmount !== outputAmount || previous.recipient !== recipient) {
      fail('OPERATION_MUTATION', 'operationId already used with different conversion parameters.');
    }
    return Object.freeze({...previous});
  }
  const outputToken = direction === 'NUSD_TO_USDC' ? 'USDC' : 'NUSD';
  if (store.liquidity[outputToken] < outputAmount) {
    fail('INSUFFICIENT_LIQUIDITY', `Not enough ${outputToken} liquidity held for the output amount.`, {outputToken, outputAmount});
  }
  const inputToken = direction === 'NUSD_TO_USDC' ? 'NUSD' : 'USDC';
  const nextInputLiquidity = checkedAdd(store.liquidity[inputToken], inputAmount);
  const nextOutputLiquidity = checkedSubtract(store.liquidity[outputToken], outputAmount);
  store.liquidity[inputToken] = nextInputLiquidity;
  store.liquidity[outputToken] = nextOutputLiquidity;
  const record = Object.freeze({
    operationId, participant: request.participant, direction,
    inputAmount, outputAmount, recipient, chainId, completed: true,
  });
  byParticipant.set(operationId, record);
  return record;
}

export function pauseBridge(store, {by}) {
  requireRole(store, 'pausers', by);
  store.paused = true;
  return true;
}

export function unpauseBridge(store, {by}) {
  requireRole(store, 'admins', by);
  if (store.activation.bridgeImplemented !== true) {
    fail('BRIDGE_NOT_IMPLEMENTED', 'The bridge is not implemented; it cannot be unpaused.');
  }
  store.paused = false;
  return true;
}

// ---------------------------------------------------------------------------
// Cross-chain escrow leg (Numina -> Base USDC)
// ---------------------------------------------------------------------------

/// Locks 18-decimal NUSD on Numina for a corresponding Base USDC
/// release. Idempotent on exact replay; mutated replay is refused.
export function lockEscrow(store, request) {
  checkBridgeLive(store);
  requireRole(store, 'participants', request?.sender);
  const operationId = requireNonEmptyString(request?.operationId, 'INVALID_REQUEST', 'operationId must be a non-empty string.');
  const baseRecipient = requireNonEmptyString(request?.baseRecipient, 'INVALID_REQUEST', 'baseRecipient must be a non-empty string.');
  const nusdAmount = parseBaseUnits(request?.nusdAmount);
  const usdcAmount = quoteUsdc(nusdAmount);
  const existing = store.escrows.get(operationId);
  if (existing) {
    if (existing.sender !== request.sender || existing.baseRecipient !== baseRecipient ||
        existing.nusdAmount !== nusdAmount || existing.usdcAmount !== usdcAmount) {
      fail('OPERATION_MUTATION', 'operationId already used with different escrow parameters.');
    }
    return Object.freeze({...existing});
  }
  const record = {
    operationId,
    sender: request.sender,
    baseRecipient,
    nusdAmount,
    usdcAmount,
    baseTxHash: null,
    status: 'PENDING',
    destinationChainId: BASE_CHAIN_ID,
  };
  store.escrows.set(operationId, record);
  return Object.freeze({...record});
}

/// An operator attests the Base release for a pending lock. The
/// attestation is a reference, not verification of Base by itself.
export function attestBaseRelease(store, {operationId, baseTxHash, by}) {
  requireRole(store, 'operators', by);
  const record = store.escrows.get(operationId);
  if (!record) fail('ESCROW_NOT_FOUND', 'No such escrow deposit.');
  const hash = requireNonEmptyString(baseTxHash, 'INVALID_REQUEST', 'baseTxHash must be a non-empty string.');
  if (record.status === 'RELEASED' && record.baseTxHash === hash) return Object.freeze({...record});
  if (record.status !== 'PENDING') {
    fail('INVALID_STATE', `Cannot attest a Base release for an escrow in status ${record.status}.`);
  }
  record.baseTxHash = hash;
  record.status = 'RELEASED';
  return Object.freeze({...record});
}

/// Marks a pending lock failed. Only while the bridge is paused:
/// a failure is a halt-and-reconcile event, not a live-path outcome.
export function attestFailure(store, {operationId, evidenceHash, by}) {
  requireRole(store, 'operators', by);
  if (!store.paused) fail('INVALID_STATE', 'Failure can only be attested while the bridge is paused.');
  const record = store.escrows.get(operationId);
  if (!record) fail('ESCROW_NOT_FOUND', 'No such escrow deposit.');
  const evidence = requireNonEmptyString(evidenceHash, 'INVALID_REQUEST', 'evidenceHash must be a non-empty string.');
  if (record.status !== 'PENDING') {
    fail('INVALID_STATE', `Cannot mark failure for an escrow in status ${record.status}.`);
  }
  record.baseTxHash = evidence;
  record.status = 'FAILED';
  return Object.freeze({...record});
}

/// Returns locked NUSD to the sender of a failed lock. Only while
/// paused, only the sender, only from FAILED.
export function refundEscrow(store, {operationId, sender}) {
  if (!store.paused) fail('INVALID_STATE', 'Refunds are only available while the bridge is paused.');
  const record = store.escrows.get(operationId);
  if (!record) fail('ESCROW_NOT_FOUND', 'No such escrow deposit.');
  if (record.status === 'REFUNDED') return Object.freeze({...record});
  if (record.status !== 'FAILED') {
    fail('INVALID_STATE', `Cannot refund an escrow in status ${record.status}.`);
  }
  if (record.sender !== sender) fail('ROLE_NOT_GRANTED', 'Only the escrow sender can claim the refund.');
  record.status = 'REFUNDED';
  return Object.freeze({...record});
}

export function getEscrow(store, operationId) {
  const record = store.escrows.get(operationId);
  return record ? Object.freeze({...record}) : null;
}

// ---------------------------------------------------------------------------
// Vault release leg (Base USDC to the configured vault recipient)
// ---------------------------------------------------------------------------

/// Funds the vault's pre-funded Base USDC inventory. The vault never
/// mints USDC.
export function fundVaultUsdc(store, {amount, by}) {
  requireRole(store, 'liquidityManagers', by);
  const value = parseBaseUnits(amount);
  if (value === 0n) fail('INVALID_BRIDGE_AMOUNT', 'Vault funding amount must be greater than zero.');
  store.vaultUsdcLiquidity = checkedAdd(store.vaultUsdcLiquidity, value);
  return store.vaultUsdcLiquidity;
}

/// Releases pre-funded native Base USDC to the configured vault
/// recipient after an authorized Numina lock attestation. The release
/// is bound to a RELEASED escrow by operationId; the recipient is
/// always the configured vault recipient, never a caller-supplied
/// address, and release refuses when none is configured.
export function releaseBaseUsdc(store, {operationId, sourceTxHash, usdcAmount, by}) {
  requireRole(store, 'releasers', by);
  if (store.paused) fail('BRIDGE_PAUSED', 'The bridge is paused.');
  if (store.activation.bridgeImplemented !== true) {
    fail('BRIDGE_NOT_IMPLEMENTED', 'The bridge is not implemented.');
  }
  if (!store.vaultRecipient) {
    fail('RECIPIENT_NOT_CONFIGURED', 'No vault recipient is configured; no payment provider is currently configured.');
  }
  const id = requireNonEmptyString(operationId, 'INVALID_REQUEST', 'operationId must be a non-empty string.');
  const source = requireNonEmptyString(sourceTxHash, 'INVALID_REQUEST', 'sourceTxHash must be a non-empty string.');
  const amount = parseBaseUnits(usdcAmount);
  if (amount === 0n) fail('INVALID_BRIDGE_AMOUNT', 'Release amount must be greater than zero.');
  const previous = store.vaultReleases.get(id);
  if (previous) {
    if (previous.sourceTxHash !== source || previous.usdcAmount !== amount) {
      fail('OPERATION_MUTATION', 'operationId already used with a different release.');
    }
    return Object.freeze({...previous});
  }
  const escrow = store.escrows.get(id);
  if (!escrow || escrow.status !== 'RELEASED') {
    fail('INVALID_STATE', 'No RELEASED escrow backs this vault release.');
  }
  if (escrow.usdcAmount !== amount) {
    fail('INVALID_REQUEST', 'Release amount must equal the escrow\'s attested USDC amount.');
  }
  if (store.vaultUsdcLiquidity < amount) {
    fail('INSUFFICIENT_LIQUIDITY', 'Not enough pre-funded Base USDC in the vault.');
  }
  store.vaultUsdcLiquidity = checkedSubtract(store.vaultUsdcLiquidity, amount);
  const record = Object.freeze({
    operationId: id, sourceTxHash: source, usdcAmount: amount,
    recipient: store.vaultRecipient, usdcContract: NATIVE_BASE_USDC,
    destinationChainId: BASE_CHAIN_ID, completed: true,
  });
  store.vaultReleases.set(id, record);
  return record;
}
