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
- Samuel confirmed the network from his Robinhood wallet December
  24, 2026: Robinhood Chain Testnet, chain ID `46630`, currency
  ETH, RPC `https://rpc.testnet.chain.robinhood.com/rpc`, explorer
  `https://explorer.testnet.chain.robinhood.com`. This matches the
  verified facts above.

## Test token choice, December 24, 2026

Samuel chose Mock USDC for the rehearsal: "Let's do it," after the
Mock USDC versus test USDG tradeoff was laid out. Mock USDC matches
the NUSD rehearsal on symbol and 6 decimals. Test USDG remains the
choice only for a Paxos-dollar-specific test.

- Token: Mock USDC, `0x5B6C7cAF7F99f99154fD8375ec935Fcf03F326f5`,
  name "Mock USDC", symbol USDC, 6 decimals, open mint, code
  present on Robinhood Chain testnet, per December 24, 2026
  on-chain reads.
- It is not Circle-issued USDC and not an official canonical
  testnet dollar. No official USDC exists on Robinhood Chain. It
  is a rehearsal token only, passed as the immutable constructor
  parameter at deployment, never hardcoded in the contract and
  never presented as canonical USDC.
- This records the token choice only. It authorizes no deployment,
  signing, faucet claim, mint, or funds movement.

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

## Prepared deploy terms, pending Samuel confirmation

Prepared December 24, 2026. None of these is confirmed or
authorized until Samuel says so; deployment, signing, faucet claim,
and minting each still need his exact go.

- Chain: Robinhood Chain testnet `46630`, RPC
  `https://rpc.testnet.chain.robinhood.com/rpc`, explorer
  `https://explorer.testnet.chain.robinhood.com`, verify the
  contract on the explorer.
- Contract: `NuminaRobinhoodTestnetVault`, starts paused.
- Test token constructor parameter: Mock USDC
  `0x5B6C7cAF7F99f99154fD8375ec935Fcf03F326f5`, chosen above.
- Proposed single-address testnet roles, all Samuel's connected
  wallet public address
  `0xC61439240aed13684Ec8de5b4abf7A41b7598918`, supplied by Samuel
  December 24, 2026 for these deploy terms (public address only,
  no key held): deployer, admin, releaser, pauser, recipient, and
  faucet receiving address. Role sharing is testnet-only;
  production Base roles stay separate. Samuel still confirms
  whether role sharing is acceptable.
- Proposed admin delay: 60 seconds for rehearsal speed, or Samuel
  names another value.
- Faucet: claim test ETH to Samuel's address from
  `faucet.testnet.chain.robinhood.com`; amount and cooldown are
  unpublished.
- Proposed amounts: mint 10,000 Mock USDC to the vault funding
  address, first release 100, then duplicate-release,
  mutation-refusal, pause, and insufficient-liquidity checks.
- Signing: Samuel only, in his Robinhood wallet. No private key,
  seed phrase, or wallet secret in chat, GitHub, or this
  repository, ever.
- Unpause: only after constructor parameters are read back
  on-chain and Samuel approves.

## Exact terms still needed before any testnet deployment

Samuel confirms or replaces each prepared term above:

1. Single-address role sharing yes or no for the connected wallet
   address above.
2. Admin delay seconds.
3. Mint and first-release amounts, and the duplicate, mutation,
   pause, and insufficient-liquidity test amounts.
4. Faucet claim go, and the test ETH amount if the faucet offers
   a choice.

## Honest limits

Test assets have no value. A testnet vault balance is not reserves,
not redemption backing, and not a mainnet deployment. Redemption
remains unavailable and reserves unverified, per
`docs/NUSD-Open-Items-2026-12-24.md`. Base mainnet deployment
remains a separate later decision after audit, reserve evidence,
and Samuel naming exact terms.

## Executed December 24, 2026

Samuel deployed and ran the full rehearsal himself, signing in his Robinhood wallet from `0xb1590de7fa68b4d9fa4109d1ae0e4accb589daed` (the faucet-funded Robinhood wallet, chosen over the connected `0xC61439240aed13684Ec8de5b4abf7A41b7598918`). Single-address testnet roles, admin delay 60 seconds, mint 10,000, release 100, duplicate moved 0, final pause. Final verified state: vault `0x85988363c78250e444b268d436dca31c6f5832c5` holds 9,900 Mock USDC, wallet 100, paused true, release completed true. Full proof with every transaction hash: `docs/NUSD-Robinhood-Testnet-Proof-2026-12-24.md`.
