// numina-nusd-bridge.test.mjs — NUSD↔USDC bridge (same-chain
// conversion, cross-chain escrow, vault release). See
// src/numina-nusd-bridge.js. All amounts are BigInt base units:
// NUSD 18 decimals, USDC 6 decimals; 10^12 NUSD base units per
// USDC base unit. No network or chain call is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NUSD_PER_USDC_BASE_UNIT,
  NUMINA_CHAIN_ID,
  BASE_CHAIN_ID,
  NATIVE_BASE_USDC,
  VAULT_RECIPIENT_CONFIGURED,
  UINT256_MAX,
  NusdBridgeError,
  recordedBridgeActivation,
  activationForBridge,
  createBridgeStore,
  grantBridgeRole,
  quoteConversion,
  quoteUsdc,
  liquidityOf,
  addLiquidity,
  removeLiquidity,
  convert,
  pauseBridge,
  unpauseBridge,
  lockEscrow,
  attestBaseRelease,
  attestFailure,
  refundEscrow,
  getEscrow,
  fundVaultUsdc,
  releaseBaseUsdc,
} from '../src/numina-nusd-bridge.js';

const UNIT = NUSD_PER_USDC_BASE_UNIT; // 10^12 NUSD base units = 1 USDC base unit
const NUSD = 10n ** 18n;
const USDC = 10n ** 6n;
const VAULT_RECIPIENT = '0x1111111111111111111111111111111111111111';

function throwsCode(fn, code) {
  assert.throws(fn, (error) => error instanceof NusdBridgeError && error.code === code);
}

function liveStore() {
  const activation = activationForBridge({
    bridgeImplemented: true,
    canonicalUsdcIdentityVerified: true,
    paused: false,
    usdcIdentity: NATIVE_BASE_USDC,
  });
  return createBridgeStore(activation, {
    participants: ['alice'],
    liquidityManagers: ['lm-1'],
    pausers: ['pauser-1'],
    admins: ['admin-1'],
    operators: ['op-1'],
    releasers: ['rel-1'],
  }, {vaultRecipient: VAULT_RECIPIENT});
}

test('recorded bridge activation is not implemented, identity unverified, and paused', () => {
  const activation = recordedBridgeActivation();
  assert.equal(activation.bridgeImplemented, false);
  assert.equal(activation.canonicalUsdcIdentityVerified, false);
  assert.equal(activation.paused, true);
  assert.equal(activation.participantAuthorizationRequired, true);
  assert.equal(activation.sameChainRequired, true);
  const store = createBridgeStore();
  throwsCode(() => convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  }), 'BRIDGE_NOT_IMPLEMENTED');
  throwsCode(() => lockEscrow(store, {
    operationId: 'op-1', sender: 'alice', nusdAmount: NUSD, baseRecipient: '0xbase',
  }), 'BRIDGE_NOT_IMPLEMENTED');
});

test('activationForBridge rejects a partial record and names what is missing', () => {
  throwsCode(() => activationForBridge({bridgeImplemented: true}), 'INVALID_ACTIVATION');
  assert.throws(
    () => activationForBridge({bridgeImplemented: true}),
    (error) => error.details.missing.includes('canonicalUsdcIdentityVerified'),
  );
});

test('quotes are exact 1:1 whole-unit with no rounding and no fee', () => {
  assert.equal(quoteConversion('NUSD_TO_USDC', UNIT), 1n);
  assert.equal(quoteConversion('NUSD_TO_USDC', NUSD), USDC);
  assert.equal(quoteConversion('NUSD_TO_USDC', 2n * NUSD), 2n * USDC);
  assert.equal(quoteConversion('USDC_TO_NUSD', 1n), UNIT);
  assert.equal(quoteConversion('USDC_TO_NUSD', USDC), NUSD);
  assert.equal(quoteUsdc(NUSD), USDC);
});

test('quotes reject zero, sub-micro-USDC remainders, and uint256 overflow', () => {
  throwsCode(() => quoteConversion('NUSD_TO_USDC', 0n), 'INVALID_BRIDGE_AMOUNT');
  throwsCode(() => quoteConversion('NUSD_TO_USDC', 1n), 'INEXACT_CONVERSION_AMOUNT');
  throwsCode(() => quoteConversion('NUSD_TO_USDC', UNIT - 1n), 'INEXACT_CONVERSION_AMOUNT');
  throwsCode(() => quoteConversion('NUSD_TO_USDC', NUSD + 1n), 'INEXACT_CONVERSION_AMOUNT');
  throwsCode(() => quoteConversion('USDC_TO_NUSD', 0n), 'INVALID_BRIDGE_AMOUNT');
  throwsCode(() => quoteConversion('USDC_TO_NUSD', UINT256_MAX / UNIT + 1n), 'INVALID_BRIDGE_AMOUNT');
  assert.equal(quoteConversion('USDC_TO_NUSD', UINT256_MAX / UNIT), (UINT256_MAX / UNIT) * UNIT);
  throwsCode(() => quoteConversion('NUSD_TO_BASE', NUSD), 'INVALID_BRIDGE_AMOUNT');
});

test('conversion needs liquidity actually held; balances move exactly', () => {
  const store = liveStore();
  throwsCode(() => convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  }), 'INSUFFICIENT_LIQUIDITY');
  assert.equal(addLiquidity(store, {token: 'USDC', amount: USDC, by: 'lm-1'}), USDC);
  const done = convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  });
  assert.equal(done.completed, true);
  assert.equal(done.outputAmount, USDC);
  assert.equal(liquidityOf(store, 'USDC'), 0n);
  assert.equal(liquidityOf(store, 'NUSD'), NUSD);
  const back = convert(store, {
    operationId: 'op-2', participant: 'alice', direction: 'USDC_TO_NUSD',
    inputAmount: USDC / 2n, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  });
  assert.equal(back.outputAmount, NUSD / 2n);
  assert.equal(liquidityOf(store, 'NUSD'), NUSD / 2n);
  assert.equal(liquidityOf(store, 'USDC'), USDC / 2n);
});

test('conversion refuses the wrong chain, unauthorized participants, and mutated replays', () => {
  const store = liveStore();
  addLiquidity(store, {token: 'USDC', amount: 10n * USDC, by: 'lm-1'});
  throwsCode(() => convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: BASE_CHAIN_ID,
  }), 'CHAIN_MISMATCH');
  throwsCode(() => convert(store, {
    operationId: 'op-1', participant: 'mallory', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  }), 'ROLE_NOT_GRANTED');
  const first = convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  });
  assert.deepEqual(convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  }), first);
  throwsCode(() => convert(store, {
    operationId: 'op-1', participant: 'alice', direction: 'NUSD_TO_USDC',
    inputAmount: 2n * NUSD, recipient: 'alice', chainId: NUMINA_CHAIN_ID,
  }), 'OPERATION_MUTATION');
});

test('liquidity can only be removed while paused; unpause needs an implemented bridge', () => {
  const store = liveStore();
  addLiquidity(store, {token: 'USDC', amount: USDC, by: 'lm-1'});
  throwsCode(() => removeLiquidity(store, {token: 'USDC', amount: USDC, recipient: 'lm-1', by: 'lm-1'}), 'INVALID_STATE');
  throwsCode(() => removeLiquidity(store, {token: 'USDC', amount: USDC, recipient: 'lm-1', by: 'alice'}), 'ROLE_NOT_GRANTED');
  assert.equal(pauseBridge(store, {by: 'pauser-1'}), true);
  assert.equal(removeLiquidity(store, {token: 'USDC', amount: USDC, recipient: 'lm-1', by: 'lm-1'}), 0n);
  assert.equal(unpauseBridge(store, {by: 'admin-1'}), true);

  const recorded = createBridgeStore(recordedBridgeActivation(), {admins: ['admin-1']});
  throwsCode(() => unpauseBridge(recorded, {by: 'admin-1'}), 'BRIDGE_NOT_IMPLEMENTED');
});

test('escrow lock quotes exactly and is idempotent on exact replay', () => {
  const store = liveStore();
  const locked = lockEscrow(store, {
    operationId: 'esc-1', sender: 'alice', nusdAmount: 2n * NUSD, baseRecipient: '0xbase1',
  });
  assert.equal(locked.status, 'PENDING');
  assert.equal(locked.nusdAmount, 2n * NUSD);
  assert.equal(locked.usdcAmount, 2n * USDC);
  assert.equal(locked.destinationChainId, BASE_CHAIN_ID);
  assert.deepEqual(lockEscrow(store, {
    operationId: 'esc-1', sender: 'alice', nusdAmount: 2n * NUSD, baseRecipient: '0xbase1',
  }), locked);
  throwsCode(() => lockEscrow(store, {
    operationId: 'esc-1', sender: 'alice', nusdAmount: 3n * NUSD, baseRecipient: '0xbase1',
  }), 'OPERATION_MUTATION');
  throwsCode(() => lockEscrow(store, {
    operationId: 'esc-2', sender: 'alice', nusdAmount: UNIT - 1n, baseRecipient: '0xbase1',
  }), 'INEXACT_CONVERSION_AMOUNT');
  throwsCode(() => lockEscrow(store, {
    operationId: 'esc-2', sender: 'mallory', nusdAmount: NUSD, baseRecipient: '0xbase1',
  }), 'ROLE_NOT_GRANTED');
});

test('attested Base release closes the escrow; failure and refund need a paused bridge', () => {
  const store = liveStore();
  lockEscrow(store, {operationId: 'esc-1', sender: 'alice', nusdAmount: NUSD, baseRecipient: '0xbase1'});
  throwsCode(() => attestFailure(store, {operationId: 'esc-1', evidenceHash: 'ev-1', by: 'op-1'}), 'INVALID_STATE');
  const released = attestBaseRelease(store, {operationId: 'esc-1', baseTxHash: '0xbasetx', by: 'op-1'});
  assert.equal(released.status, 'RELEASED');
  assert.equal(released.baseTxHash, '0xbasetx');
  assert.deepEqual(attestBaseRelease(store, {operationId: 'esc-1', baseTxHash: '0xbasetx', by: 'op-1'}), released);
  throwsCode(() => attestBaseRelease(store, {operationId: 'esc-1', baseTxHash: '0xother', by: 'op-1'}), 'INVALID_STATE');
  throwsCode(() => attestBaseRelease(store, {operationId: 'esc-missing', baseTxHash: '0xbasetx', by: 'op-1'}), 'ESCROW_NOT_FOUND');

  lockEscrow(store, {operationId: 'esc-2', sender: 'alice', nusdAmount: NUSD, baseRecipient: '0xbase1'});
  pauseBridge(store, {by: 'pauser-1'});
  const failed = attestFailure(store, {operationId: 'esc-2', evidenceHash: 'ev-2', by: 'op-1'});
  assert.equal(failed.status, 'FAILED');
  throwsCode(() => refundEscrow(store, {operationId: 'esc-2', sender: 'mallory'}), 'ROLE_NOT_GRANTED');
  const refunded = refundEscrow(store, {operationId: 'esc-2', sender: 'alice'});
  assert.equal(refunded.status, 'REFUNDED');
  assert.equal(refundEscrow(store, {operationId: 'esc-2', sender: 'alice'}).status, 'REFUNDED');
  assert.equal(getEscrow(store, 'esc-missing'), null);
});

test('vault releases only pre-funded Base USDC, only for a RELEASED escrow, always to the configured vault recipient', () => {
  const store = liveStore();
  lockEscrow(store, {operationId: 'esc-1', sender: 'alice', nusdAmount: 2n * NUSD, baseRecipient: '0xbase1'});
  throwsCode(() => releaseBaseUsdc(store, {
    operationId: 'esc-1', sourceTxHash: '0xsrc', usdcAmount: 2n * USDC, by: 'rel-1',
  }), 'INVALID_STATE');
  attestBaseRelease(store, {operationId: 'esc-1', baseTxHash: '0xbasetx', by: 'op-1'});
  throwsCode(() => releaseBaseUsdc(store, {
    operationId: 'esc-1', sourceTxHash: '0xsrc', usdcAmount: 2n * USDC, by: 'alice',
  }), 'ROLE_NOT_GRANTED');
  throwsCode(() => releaseBaseUsdc(store, {
    operationId: 'esc-1', sourceTxHash: '0xsrc', usdcAmount: 2n * USDC, by: 'rel-1',
  }), 'INSUFFICIENT_LIQUIDITY');
  assert.equal(fundVaultUsdc(store, {amount: 2n * USDC, by: 'lm-1'}), 2n * USDC);
  throwsCode(() => releaseBaseUsdc(store, {
    operationId: 'esc-1', sourceTxHash: '0xsrc', usdcAmount: USDC, by: 'rel-1',
  }), 'INVALID_REQUEST');
  const released = releaseBaseUsdc(store, {
    operationId: 'esc-1', sourceTxHash: '0xsrc', usdcAmount: 2n * USDC, by: 'rel-1',
  });
  assert.equal(released.completed, true);
  assert.equal(released.recipient, VAULT_RECIPIENT);
  assert.equal(released.usdcContract, NATIVE_BASE_USDC);
  assert.equal(released.destinationChainId, BASE_CHAIN_ID);
  assert.deepEqual(releaseBaseUsdc(store, {
    operationId: 'esc-1', sourceTxHash: '0xsrc', usdcAmount: 2n * USDC, by: 'rel-1',
  }), released);
});

test('end-to-end: lock, attest, fund, release moves the exact amounts', () => {
  const store = liveStore();
  grantBridgeRole(store, {role: 'liquidityManagers', id: 'lm-1', byAdmin: 'admin-1'});
  lockEscrow(store, {operationId: 'esc-9', sender: 'alice', nusdAmount: 5n * NUSD, baseRecipient: '0xbase9'});
  attestBaseRelease(store, {operationId: 'esc-9', baseTxHash: '0xbasetx9', by: 'op-1'});
  fundVaultUsdc(store, {amount: 5n * USDC, by: 'lm-1'});
  const released = releaseBaseUsdc(store, {
    operationId: 'esc-9', sourceTxHash: '0xsrc9', usdcAmount: 5n * USDC, by: 'rel-1',
  });
  assert.equal(released.usdcAmount, 5n * USDC);
  assert.equal(getEscrow(store, 'esc-9').status, 'RELEASED');
});

test('vault release refuses when no recipient is configured (provider-neutral default)', () => {
  assert.equal(VAULT_RECIPIENT_CONFIGURED, false);
  const activation = activationForBridge({
    bridgeImplemented: true, canonicalUsdcIdentityVerified: true,
    paused: false, usdcIdentity: NATIVE_BASE_USDC,
  });
  const store = createBridgeStore(activation, {
    participants: ['alice'], liquidityManagers: ['lm-1'],
    operators: ['op-1'], releasers: ['rel-1'],
  });
  lockEscrow(store, {operationId: 'esc-x', sender: 'alice', nusdAmount: NUSD, baseRecipient: '0xbase1'});
  attestBaseRelease(store, {operationId: 'esc-x', baseTxHash: '0xbasetx', by: 'op-1'});
  fundVaultUsdc(store, {amount: USDC, by: 'lm-1'});
  throwsCode(() => releaseBaseUsdc(store, {
    operationId: 'esc-x', sourceTxHash: '0xsrc', usdcAmount: USDC, by: 'rel-1',
  }), 'RECIPIENT_NOT_CONFIGURED');
  throwsCode(() => createBridgeStore(activation, {}, {vaultRecipient: '0x0000000000000000000000000000000000000000'}), 'INVALID_REQUEST');
});
