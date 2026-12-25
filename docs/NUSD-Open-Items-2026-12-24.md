# NUSD and NUM open items, December 24, 2026

Status at GitHub main `f9d104fd` after PR 252, plus the Base decision
recorded December 24, 2026. This document states what is finished in code and what remains
blocked, and on what. Nothing here authorizes moving funds, signing,
deploying contracts, or promoting a token. Each of those needs Samuel
naming the exact action and terms.

## Chain decision, December 24, 2026

Samuel J. Kott decided: "Let's use base" for NUSD. Production route
is Base mainnet, chain ID `8453`. Solana is not the first NUSD
route. Later December 24, 2026 Samuel pivoted the testnet rehearsal
to Robinhood Chain testnet, chain ID `46630`, where his Robinhood
wallet already has testnet wallet and faucet access. The Base
Sepolia route, chain ID `84532`, is superseded as the rehearsal
route only and remains on file. This records the chain choices
only. It does not authorize mainnet deployment, moving funds,
signing, token promotion, redemption, or a reserve claim.

Testnet plan and exact-terms checklist:
`docs/NUSD-Robinhood-Chain-Testnet-Plan-2026-12-24.md`. Earlier
Base Sepolia plan:
`docs/NUSD-Base-Sepolia-Testnet-Plan-2026-12-24.md`.

`NuminaBaseUSDCVault` stays pinned to Base mainnet chain ID `8453`
and native Base USDC, unchanged. `NuminaRobinhoodTestnetVault` is
the separate testnet variant pinned to chain `46630`, with the test
token as an immutable constructor parameter because no
Circle-issued USDC exists on Robinhood Chain. Cross-profile
negative tests reject `8453`, `84532`, and `4663` for the testnet
vault, and `46630` for the Base vault. Do not weaken either profile
to make a test pass.

The Base Sepolia variant `NuminaBaseSepoliaUSDCVault` is also
implemented December 24, 2026, pinned only to chain `84532` and
Circle test USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`,
`IS_TESTNET = true`, starts paused, artifact compiled and
hash-pinned, cross-profile negative tests pass. Source SHA-256
`9cacc835f62826eccf5246052be64248410c44c3452e349b52d3608b83ad232e`;
artifact SHA-256
`d9873fc36effd6bb10fdc16ddce34db47e66e02a3d88376ef46bc4f0ade1a843`.
Not deployed; superseded as the rehearsal route by Robinhood Chain
testnet, kept on file. Deployment would still need Samuel naming
the exact terms in the Base Sepolia plan and signing himself.

## Finished in code

- NUM companion token imported to GitHub main from local canonical:
  schema, ledger, simulation, offline verifier, Solidity
  `NuminaNUM.sol` with pinned artifact, compile script, and guarded
  deploy script. The deploy script is dry-run by default, refuses
  mainnet chain IDs outright, refuses private keys, mnemonics, and
  seeds, and executes only against local Ganache. NUM is not deployed.
- NUSD exact-amount, bridge, redemption, and reserve modules imported
  to GitHub main from local canonical, with their tests. All amounts
  are BigInt base units; Number amounts are rejected.
- Action-receipts module and NUM verification fixture imported, the
  dependencies the NUM ledger and verifier need.
- BigInt audit P1 closed: `parseStrictJson` refuses integer values
  past `Number.MAX_SAFE_INTEGER` instead of collapsing adjacent
  integers above 2^53. Exact amounts travel as decimal strings.
- BigInt audit P1 closed: MoQ peer setup option values are bounded to
  u32, the same bound as local configuration, instead of converting
  unbounded u64 varints through `Number()`.
- Vault recipient made provider-neutral: `NuminaBaseUSDCVault` no
  longer hardcodes a Stripe Treasury recipient. The recipient is an
  immutable constructor parameter, zero address refused, artifact
  recompiled and re-pinned. The JS bridge store likewise has no
  default recipient; vault release refuses with
  `RECIPIENT_NOT_CONFIGURED` until Samuel configures one.
- tNUSD test token implemented December 24, 2026 at Samuel
  direction: `NuminaUSDTestnet`, symbol `tNUSD`, 6 decimals,
  pinned to Robinhood Chain testnet `46630`, starts paused,
  reserve-capped mint against the deployed vault Mock USDC
  balance with outstanding redemptions counting against the cap,
  burn-redeem 1:1 settled only against a completed vault release
  of exactly the burned amount. Artifact hash-pinned, tests pass.
  Design: `docs/NUSD-Testnet-Token-Design-2026-12-24.md`.
  Deployed and rehearsed end to end December 24, 2026 at
  `0x0ee2b38d0cd7d4c100a3e6cd713700d9314d7916`, Samuel signing
  every transaction: mint 100, burn 100, vault release 100,
  redemption marked paid, final supply 0, vault 9,800 Mock USDC,
  wallet 200 Mock USDC, both contracts paused. Full proof:
  `docs/NUSD-tNUSD-Testnet-Proof-2026-12-24.md`. tNUSD is not
  NUSD and carries no production reserve, redemption, price, or
  value claim.

## Blocked, exact

- Vault deployment: Robinhood Chain testnet rehearsal deployed and
  completed December 24, 2026, vault
  `0x85988363c78250e444b268d436dca31c6f5832c5`, final 9,900 Mock
  USDC in vault, 100 in Samuel wallet, paused, release completed,
  duplicate moved 0. Full proof:
  `docs/NUSD-Robinhood-Testnet-Proof-2026-12-24.md`. Production
  Base mainnet `8453` vault not deployed; separate later decision
  after audit, reserve evidence, exact terms, Samuel signing.
- Escrow lock of the full NUSD supply: directed November 6, 2026, not
  executed. Blocked on a signing method for the source treasury
  wallet and Samuel naming the exact lock transaction.
- Redemption: unavailable. The redemption policy record states
  `redemption_available: false`, reserves unverified, holder agreement
  not activated, issuer eligibility unverified. Blocked on eligible
  issuer authorization, segregated reserve evidence, signed holder
  terms, supported banking rails, and independently tested payout
  operations.
- Reserves: unverified. No custodian, no verified USD value, no holder
  allocation is recorded. Owner attestation is recorded as an owner
  statement only and does not qualify as verified reserves. Blocked on
  custodian evidence and independent verification.
- Bridge: not implemented as a live route. Contracts exist as
  candidates, escrow and vault, and the JS bridge refuses while the
  recorded workflow says `bridgeImplemented: false`. Blocked on
  deployed contract identity on both chains, canonical USDC identity
  verification, operator attestation design, vault funding, and
  Samuel naming exact deployment terms.
- NUM deployment: not deployed, no price claims, no promotion.
  Blocked on Samuel confirming whether NUM follows the Base route,
  parameters (supply cap,
  fee burn, minimum bond, unbonding period are placeholder owner
  decisions), four role addresses, audit, and counsel before any
  mainnet, offering, or promotion.
- BigInt audit P2, PairLink certificate serial safe-integer check:
  PairLink code is not in GitHub main, it exists only in the divergent
  local canonical tree. Blocked on importing PairLink or reconciling
  the local divergence; out of scope for this branch.
- Chain identity: chain ID 962421430 names two different chains, the
  Kaleido archive and the Mac Anvil chain. Current chain activity is
  unobserved; the retained deployment record is historical. Blocked
  on a fresh matching observation before any current-state claim.
- Independent security audit of the NUSD contracts: outstanding,
  recorded in the deployment request with owner-authorized risk.

## Honest limits

NUSD redemption is unavailable, reserves are unverified, the bridge is
not a live route, NUM is not deployed, and no token value is claimed.
Token issuance is not cash and not guaranteed value.
