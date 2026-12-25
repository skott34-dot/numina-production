# NUSD Base Sepolia testnet deployment plan, December 24, 2026

## Decision recorded

Samuel J. Kott decided December 24, 2026: "Let's use base" for NUSD.

Current route: Base first, beginning with Base Sepolia testnet. Solana is
not the first NUSD route. This decision does not authorize mainnet
deployment, moving funds, signing, token promotion, redemption, or a
claim that reserves exist. Each later action needs Samuel naming the
exact action and terms.

## Network facts to re-verify at execution

- Network: Base Sepolia testnet
- Chain ID: `84532` (`0x14a34`)
- Public RPC for reads and test deployment checks:
  `https://sepolia.base.org`
- Explorer: `https://sepolia.basescan.org`
- Gas asset: testnet ETH only
- Circle test USDC on Base Sepolia:
  `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, 6 decimals
- Base mainnet is a different network, chain ID `8453`. Mainnet USDC
  `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` must never be used as the
  Base Sepolia token address.

Re-verify the chain ID, RPC, explorer, and Circle test USDC address from
official Base and Circle documentation immediately before any deployment
approval. Search results and this plan are not execution proof.

## Code status, implemented December 24, 2026

Mainnet profile unchanged: `runtime/nusd/contracts/NuminaBaseUSDCVault.sol`
stays pinned to `REQUIRED_CHAIN_ID = 8453` and native Base USDC
`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`.

Testnet variant implemented:
`runtime/nusd/contracts/NuminaBaseSepoliaUSDCVault.sol`

- `IS_TESTNET = true`, `PROFILE = "base-sepolia-testnet"`
- `REQUIRED_CHAIN_ID = 84532`
- `TEST_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e`
- Constructor arguments: `admin`, `releaser`, `pauser`, `recipient_`,
  `adminDelaySeconds`; starts paused; zero role or recipient refused;
  wrong chain, missing token code, or decimals other than 6 refused
- Release is idempotent per operation ID, mutation refused,
  insufficient liquidity refused, exact recipient balance change checked
- Artifact: `runtime/nusd/artifacts/NuminaBaseSepoliaUSDCVault.json`,
  schema `numina.nusd.base-sepolia-vault-testnet-candidate.v1`,
  compiler `0.8.37+commit.f401782d.Emscripten.clang`, optimizer 200
  runs, London EVM, OpenZeppelin 5.4.0
- Source SHA-256
  `9cacc835f62826eccf5246052be64248410c44c3452e349b52d3608b83ad232e`
- Artifact SHA-256
  `d9873fc36effd6bb10fdc16ddce34db47e66e02a3d88376ef46bc4f0ade1a843`
- Compile: `runtime/nusd/development/compile-base-sepolia-vault.mjs`
- Tests: `tests/numina-base-sepolia-vault.test.mjs` covers deployment
  on 84532, paused start, release, duplicate, mutation, pause,
  insufficient liquidity, zero roles, cross-profile failure both ways,
  wrong decimals, and missing token code

Not deployed. No funds moved, nothing signed. Deployment still needs
every exact term below named by Samuel.

## Exact terms Samuel must name before testnet deployment

No field may be guessed. Public addresses only in the approval record.
Never put a private key, seed phrase, mnemonic, password, or one-time
code in chat, GitHub, Drive, logs, or this checklist.

- [ ] Deployment approval sentence naming Base Sepolia, chain ID `84532`,
      contract name, source commit, and testnet-only scope
- [ ] Deployer public address
- [ ] Signing method controlled by Samuel, for example hardware wallet or
      his own wallet application, with no key material shared
- [ ] Admin public address
- [ ] Releaser public address
- [ ] Pauser public address
- [ ] Recipient public address, immutable after deployment
- [ ] Admin delay in seconds
- [ ] Whether admin, releaser, pauser, recipient, and deployer may be the
      same address on testnet, or must be separate
- [ ] Test USDC funding amount in base units and decimal display amount
- [ ] Test USDC source, for example Circle faucet to a named public
      address, with no real funds
- [ ] Testnet ETH gas source and maximum testnet ETH budget
- [ ] RPC provider choice for deployment, public endpoint or named
      provider, with any API key kept outside GitHub and chat
- [ ] Source commit SHA and artifact SHA-256
- [ ] Constructor argument list in exact order
- [ ] Expected deployed bytecode hash or creation-code hash, if the
      deployment tooling provides it
- [ ] Explorer verification method and whether source verification is
      required for the testnet deployment
- [ ] Initial state confirmation: vault starts paused
- [ ] Unpause approver and exact unpause condition
- [ ] First release test: operation ID, source transaction hash fixture,
      amount in base units, expected recipient balance change
- [ ] Duplicate release test: same operation ID and same terms must not
      pay twice
- [ ] Mutation test: same operation ID with different amount or source
      hash must fail
- [ ] Pause test: release while paused must fail, pauser pause succeeds,
      only admin unpauses
- [ ] Insufficient liquidity test amount and expected failure
- [ ] Receipt location for transaction hashes, block numbers, contract
      address, role read-back, balances before and after, and explorer
      links
- [ ] Abandonment rule: if any term changes after approval, stop and get
      a new exact approval naming the changed term

## Deployment sequence after exact approval

1. Read back GitHub main, branch, source commit, artifact hash, and test
   results.
2. Read chain ID from the selected RPC and stop unless it is `84532`.
3. Read test USDC code, symbol, and decimals at the Circle test USDC
   address and stop unless decimals equal `6`.
4. Simulate deployment with the exact constructor arguments. Stop on any
   revert, unexpected argument, or address mismatch.
5. Samuel signs the Base Sepolia deployment transaction himself through
   the named signing method. Muse does not hold or use his private key.
6. Record deployment transaction hash, block number, contract address,
   deployer, constructor arguments, and explorer link.
7. Read back `usdc`, `recipient`, paused state, admin, releaser role,
   pauser role, and admin delay from chain.
8. Fund only the approved test USDC amount from the approved test source.
9. Run pause, unpause, release, duplicate, mutation, and insufficient
   liquidity tests with the approved amounts.
10. Publish a testnet receipt that labels every asset and result testnet,
    with no reserve, redemption, mainnet, or value claim.

## Mainnet gate, separate decision

Base mainnet deployment remains blocked until all of these are separately
approved and verified:

- Exact mainnet terms and signer
- Independent contract audit or Samuel's explicit written risk acceptance
  naming the unaudited scope
- Reserve custodian evidence and independent verification
- Issuer eligibility and counsel review
- Signed holder and redemption terms
- Banking and payout operations tested
- Bridge identity and operator attestation design, if a bridge is used
- Funding amount, source, recipient, roles, admin delay, pause policy,
  incident response, and rollback or abandonment plan

Until that gate passes: `redemption_available: false`, reserves
unverified, bridge not a live route, NUM not deployed, no token value
claimed. Token issuance is not cash and not guaranteed value.
