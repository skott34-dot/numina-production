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

## Current code limit

`runtime/nusd/contracts/NuminaBaseUSDCVault.sol` at GitHub main
`f9d104fd` is mainnet-pinned:

- `REQUIRED_CHAIN_ID = 8453`
- `NATIVE_BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
- Constructor arguments: `admin`, `releaser`, `pauser`, `recipient_`,
  `adminDelaySeconds`
- Constructor starts paused and refuses zero role or recipient addresses

That contract cannot deploy correctly on Base Sepolia as written. Do not
weaken the mainnet profile to make a test pass.

Required code step before testnet deployment:

1. Add a separate Base Sepolia deployment profile or testnet contract
   variant that accepts only chain ID `84532` and Circle test USDC
   `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.
2. Keep the Base mainnet profile pinned only to chain ID `8453` and
   native Base USDC.
3. Add negative tests proving cross-profile deployment fails: mainnet
   profile on Base Sepolia, testnet profile on Base mainnet, wrong token,
   wrong decimals, zero admin, zero releaser, zero pauser, and zero
   recipient.
4. Recompile, re-pin source and artifact hashes, and record compiler
   version and settings.
5. Run the NUSD targeted tests and build on Node 26 before deployment
   approval.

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
