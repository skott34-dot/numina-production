# NUSD Robinhood Chain testnet plan, December 24, 2026

Samuel J. Kott decided December 24, 2026 to pivot the NUSD testnet
rehearsal to Robinhood Chain testnet, where his Robinhood wallet
already has a testnet wallet and faucet access. Production trust
route stays Base mainnet. Testnet rehearsal, mainnet showtime: the
same EVM contract pattern, a different chain profile, token, and
roles, redeployed on Base after audit. This document authorizes no
deployment, signing, funds movement, redemption, reserve claim, or
token promotion. Each of those needs Samuel naming the exact action
and terms.

## Verified network facts, December 24, 2026

- Robinhood Chain testnet chain ID `46630`, gas token ETH, public
  RPC `https://rpc.testnet.chain.robinhood.com` (rate-limited, not
  for production), explorer `explorer.testnet.chain.robinhood.com`,
  per official docs at docs.robinhood.com/chain/connecting. Live RPC
  check returned chain `0xb626` = 46630.
- Faucet `faucet.testnet.chain.robinhood.com` drips native test ETH
  for gas. No published amount or cooldown found.
- Robinhood Chain mainnet is chain `4663`. This plan never targets
  it.
- There is no Circle-issued USDC on Robinhood Chain, mainnet or
  testnet. Official token contracts list WETH and USDG (Paxos Global
  Dollar) on mainnet, no USDC row. Anything named USDC on the chain
  is a third-party mock or impostor and must not be presented as
  canonical.
- On-chain testnet reads found a Mock USDC and a test USDG, both 6
  decimals with code present. Neither is an official canonical
  testnet dollar, so neither is hardcoded in the contract.

## Implemented in code

- `runtime/nusd/contracts/NuminaRobinhoodTestnetVault.sol`: testnet
  only, pinned chain ID `46630`, `IS_TESTNET = true`, profile
  `robinhood-chain-testnet`, starts paused,
  AccessControlDefaultAdminRules, releaser and pauser roles,
  idempotent release with mutation refusal, exact-transfer check,
  insufficient-liquidity refusal. The test token and the recipient
  are immutable constructor parameters; the token must have code and
  exactly 6 decimals. No token address is hardcoded.
- `runtime/nusd/development/compile-robinhood-testnet-vault.mjs`
  compiles the artifact with the same pinned solcjs and settings as
  the other NUSD artifacts. Build and test only.
- `runtime/nusd/artifacts/NuminaRobinhoodTestnetVault.json`:
  hash-pinned artifact with network metadata, chain `46630`,
  testnet true, test token null by design.
- `tests/numina-robinhood-testnet-vault.test.mjs`: artifact pin,
  deploy and release flow, idempotency, mutation, pause, wrong
  decimals, zero configuration, and cross-profile negative tests
  rejecting chains `8453`, `84532`, and `4663`, with the Base vault
  rejecting `46630`.
- `NuminaBaseUSDCVault` is unchanged: Base mainnet `8453`, native
  Base USDC, production profile. The Base Sepolia plan remains on
  file as the earlier route; Robinhood Chain testnet supersedes it
  as the rehearsal route only.

## Exact terms still needed before any testnet deployment

Samuel names each of these; none is assumed:

1. Deployer, admin, releaser, pauser, and recipient public
   addresses, and whether roles may share an address on testnet.
2. Test token choice: the exact token contract address to pass to
   the constructor, chosen knowing no official canonical test
   dollar exists on this chain.
3. Admin delay seconds for AccessControlDefaultAdminRules.
4. Faucet receiving address and test ETH amount for gas, plus test
   token amount to pre-fund the vault.
5. Signing method Samuel controls. No private key, seed phrase, or
   wallet secret in chat, GitHub, or this repository, ever.
6. RPC choice: public testnet RPC or a provider endpoint, with any
   key kept outside chat and GitHub.
7. Explorer verification choice, unpause approver and condition,
   and the first release, duplicate, mutation, pause, and
   insufficient-liquidity test amounts.

## Honest limits

Test assets have no value. A testnet vault balance is not reserves,
not redemption backing, and not a mainnet deployment. Redemption
remains unavailable and reserves unverified, per
`docs/NUSD-Open-Items-2026-12-24.md`. Base mainnet deployment
remains a separate later decision after audit, reserve evidence,
and Samuel naming exact terms.
