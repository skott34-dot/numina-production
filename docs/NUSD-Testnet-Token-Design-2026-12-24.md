# NUSD test token (tNUSD) design, December 24, 2026

Samuel directed December 24, 2026: design the NUSD test token mint
against the Robinhood Chain testnet vault. Implemented in code and
tests, then deployed and rehearsed December 24, 2026 with Samuel
signing every transaction in his own wallet. Full proof:
`docs/NUSD-tNUSD-Testnet-Proof-2026-12-24.md`. Final state: supply
0, vault 9,800 Mock USDC, wallet 200 Mock USDC, redemption paid,
both contracts paused.

## What exists

- Contract: `runtime/nusd/contracts/NuminaUSDTestnet.sol`
  (`NuminaUSDTestnet`, name "Numina USD Testnet", symbol `tNUSD`,
  6 decimals matching Mock USDC 1:1 in base units).
- Compile script:
  `runtime/nusd/development/compile-nusd-testnet-token.mjs`, same
  pinned solc 0.8.37 and settings as the other NUSD artifacts.
- Artifact: `runtime/nusd/artifacts/NuminaUSDTestnet.json`,
  hash-pinned to source, chain 46630 recorded with the intended
  vault and reserve token references.
- Tests: `tests/numina-usd-testnet-token.test.mjs`.

## Design

- Pinned to Robinhood Chain testnet, chain ID `46630`,
  `IS_TESTNET = true`, profile `robinhood-chain-testnet`. Refuses
  Base mainnet `8453`, Base Sepolia `84532`, and Robinhood mainnet
  `4663` at construction.
- Immutable vault and reserve token constructor parameters. The
  constructor verifies on-chain that the vault is a testnet vault
  for chain 46630, that the vault token equals the reserve token,
  that the reserve token has code and exactly 6 decimals, and that
  every role address is non-zero. Intended deployment references:
  vault `0x85988363c78250e444b268d436dca31c6f5832c5` (deployed and
  explorer-verified December 24, 2026, paused, holding 9,900 Mock
  USDC at last verification) and Mock USDC
  `0x5B6C7cAF7F99f99154fD8375ec935Fcf03F326f5`.
- Starts paused. Admin unpauses, pauser pauses, mint, burn, and
  transfer all refuse while paused.
- Roles via AccessControlDefaultAdminRules with admin delay:
  minter, pauser, redeemer, separate from admin. Role addresses
  may share one address on testnet only if Samuel names that in
  the deployment terms; production Base roles stay separate.

## Reserve-capped mint

Invariant checked on-chain at every mint:

    totalSupply + outstandingRedemptions + amount
      <= reserveToken.balanceOf(vault)

`reserveBalance()` and `mintable()` expose the live numbers.
Outstanding redemption claims count against the cap, so reserves
owed to a redeemer can never be re-minted against. If the vault
balance falls, minting stops until supply plus outstanding claims
is below reserves again. Mint is minter-only and idempotent per
operation id: repeating identical terms moves nothing, changing
recipient or amount under the same id reverts.

## Burn and redeem

The holder burns tNUSD 1:1, recording a redemption claim. This
contract never holds or moves reserves. Payout goes through the
vault's existing idempotent `release` path, which pays the
vault's immutable recipient, so burn is refused unless the holder
is that recipient; nobody can burn expecting a payout to someone
else. Burn is idempotent per redemption id and refused while
paused.

`markRedemptionPaid` (redeemer role) settles a claim only against
a completed vault release record of exactly the burned amount,
verified on-chain through `vault.releases(operationId)`. One
vault release settles at most one redemption. Marking paid is
allowed while paused because it records a settled payout; it
moves no tokens.

Rehearsal sequence completed December 24, 2026, Samuel signing
each step: deploy paused, verify constructor read-back, unpause
token, mint 100 under the 9,900 cap, verify supply against
reserve, burn 100, unpause vault, release 100, mark redemption
paid against that release, pause both contracts. Proof:
`docs/NUSD-tNUSD-Testnet-Proof-2026-12-24.md`.

## Honest limits

Testnet rehearsal only. Mock USDC has no value and is not Circle
USDC. tNUSD is not NUSD and carries no production reserve,
redemption, price, or value claim. Production NUSD remains Base
mainnet after independent audit, reserve evidence, issuer and
redemption terms, counsel, and Samuel signed approval. This
contract has not received an independent security audit.
