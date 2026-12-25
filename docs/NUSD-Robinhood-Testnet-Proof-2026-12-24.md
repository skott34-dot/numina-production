# NUSD Robinhood Chain testnet proof, December 24, 2026

Verified Dec 24, 2026 by direct JSON-RPC reads from `https://rpc.testnet.chain.robinhood.com/rpc`, chain ID 46630, at block 168790538.

Samuel signed every transaction in his Robinhood wallet. Muse signed nothing and held no key.

## Final state, read on-chain

- Vault: `0x85988363c78250e444b268d436dca31c6f5832c5`
- Wallet / recipient: `0xb1590de7fa68b4d9fa4109d1ae0e4accb589daed`
- Token: Mock USDC `0x5b6c7caf7f99f99154fd8375ec935fcf03f326f5`, 6 decimals, rehearsal only, not Circle USDC
- Vault balance: 9,900 Mock USDC (raw 9900000000)
- Wallet balance: 100 Mock USDC (raw 100000000)
- `paused()`: true
- Release record for operation `0xae02ffb2d8db475e1fe0ff23af5bca365a6746453b96fd5e062d4935702f1bf9`: source `0x79f0f9973fcea3e79797d9357f622e2b1a129c30401d068122a8c7483c0a4fb2`, amount 100 Mock USDC (raw 100000000), completed true
- Wallet nonce after sequence: 6
- Wallet test ETH balance at verification: 0.01998232827

## Sequence, all receipts success, value 0 ETH

1. Deploy, nonce 0, block 168788153, Dec 24, 2026 6:57:50 PM CST
   `0x2f7931721f6eb6444abfd53d09c82bf20cd8fc58a1c563b987ae734a239708f4`
2. Mint 10,000 Mock USDC to vault, nonce 1, block 168790116, 7:06:16 PM CST, gas used 51,297
   `0x621a5858af191bb9a40b26cdfa60c26c0801087c72822dab49c6f3fb261b2a89`
   Transfer log: zero address to vault, raw 10000000000.
3. Unpause, nonce 2, block 168790327, 7:07:08 PM CST, gas used 25,103
   `0xd580e4cadcad9c826bb264000feb8a879dcccd06775a7f717b0f60f856abc7b2`
4. Release 100 Mock USDC to wallet, nonce 3, block 168790350, 7:07:15 PM CST, gas used 134,934
   `0x04b5c6ffbfd57ed369d3f18d0df3964a29a8975cd9a0e0e8b58458993ba64914`
   Transfer log vault to wallet raw 100000000, plus vault release event raw 100000000.
5. Duplicate same release, nonce 4, block 168790368, 7:07:21 PM CST, gas used 36,667, zero logs
   `0xcbbf2266495e2a8abea1da6c430734a6af3a89fffd6905ee4701a7964102b0e2`
   Idempotency held: no transfer, final balances unchanged at vault 9,900 and wallet 100.
6. Pause, nonce 5, block 168790388, 7:07:28 PM CST, gas used 47,069
   `0x21ab553a143e722b991bba3f4c037d3e8cb084593e0f6fcffb6357ddf665fa53`
   Paused event from vault naming wallet. Receipt status success.

Explorer: https://explorer.testnet.chain.robinhood.com/tx/0x21ab553a143e722b991bba3f4c037d3e8cb084593e0f6fcffb6357ddf665fa53

## Honest limits

Testnet rehearsal only. Mock USDC has no value and is not Circle USDC. No NUSD token was minted. No reserves, redemption, mainnet deployment, or promotion. Production route remains Base mainnet after audit, exact terms, and Samuel signed approval.

## Faucet proof

- Faucet transaction `0x22b737c379869b21a1e026e8158588d73d2a98acbcb530306b15409db6b48555`, success, block 168785471, Dec 24, 2026 6:46:53 PM CST, 0.01 test ETH plus 5 each of five Stock Tokens to wallet `0xb1590de7fa68b4d9fa4109d1ae0e4accb589daed`.
- Deployment payload data SHA-256 `8a8486b687ff6cd15264c726310aafa6741dc187cec8c825a8f4174117ddab49`, CREATE2 predicted and actual vault `0x85988363c78250e444b268d436dca31c6f5832c5`, runtime code 5,694 bytes SHA-256 `80a2347c77ea435b68ea6f1a907c130bf867844297bc55bbd999f3623ebc6fac`.
- Constructor read-back: admin, releaser, pauser, recipient all wallet above, token Mock USDC, admin delay 60 seconds, profile `robinhood-chain-testnet`, `IS_TESTNET` true, required chain 46630, starts paused.
