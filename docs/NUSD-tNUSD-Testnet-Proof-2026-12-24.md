# tNUSD Robinhood Chain testnet proof, December 24, 2026

Verified December 24, 2026 by direct JSON-RPC reads from
`https://rpc.testnet.chain.robinhood.com/rpc`, chain ID 46630, at
block 168795325. Samuel signed every transaction in his Robinhood
wallet. Muse signed nothing and held no key.

## Final state, read on-chain

- tNUSD: `0x0ee2b38d0cd7d4c100a3e6cd713700d9314d7916`
- Vault: `0x85988363c78250e444b268d436dca31c6f5832c5`
- Wallet / recipient: `0xb1590de7fa68b4d9fa4109d1ae0e4accb589daed`
- Reserve token: Mock USDC
  `0x5b6c7caf7f99f99154fd8375ec935fcf03f326f5`, 6 decimals,
  rehearsal only, not Circle USDC
- tNUSD total supply: 0 (raw 0)
- Wallet tNUSD balance: 0 (raw 0)
- tNUSD `paused()`: true
- Vault Mock USDC balance: 9,800 (raw 9800000000)
- Wallet Mock USDC balance: 200 (raw 200000000)
- Vault `paused()`: true
- `reserveBalance()`: 9,800 Mock USDC (raw 9800000000)
- `outstandingRedemptions()`: 0 (raw 0)
- `mintable()`: 9,800 (raw 9800000000)
- Wallet nonce after sequence: 15
- Wallet test ETH balance at verification: 0.01995328224

## Mint and redemption records

- Mint operation
  `0x30c6428c5335b4a1a474ad3a4795a1074eef5aa27dfbbc9aed8df0dfbbac1548`:
  recipient wallet above, amount 100 tNUSD (raw 100000000),
  completed true.
- Redemption
  `0x21ec89f547cfcebfe29bf4ec7ffab0f072377797aaf0f3e7b3278c2d4c1caef5`:
  holder wallet above, amount 100 tNUSD (raw 100000000),
  burned true, paid true.
- Redemption vault operation
  `0xd31af6af5e04bd4c963a5a2a54e6b95458192788511051a80cdf0f967903bc5f`:
  settled true on tNUSD.
- Vault release record for that operation: source
  `0xfad8272f455cfe3c09688b6281291615bae0a1fa7dd1313de1151cc6e7eed377`,
  amount 100 Mock USDC (raw 100000000), completed true.

The full loop is proven on testnet: 100 tNUSD minted against a
9,900 Mock USDC vault reserve, verified, burned for redemption,
paid by a 100 Mock USDC vault release, marked paid against that
exact release, and both contracts paused again. Final supply is
0 and no redemption remains outstanding.

## Sequence, all receipts success, value 0 ETH

Times are America/Chicago, December 24, 2026.

1. Deploy tNUSD through CREATE2 proxy, nonce 6, block 168793553,
   7:21:32 PM CST, gas used 2,268,338
   `0x634c2a1a1fc6b0636c93853494682e6ade085f1d3a72f74eff4dc89f9ecae143`
2. Unpause tNUSD, nonce 7, block 168794603, 7:25:53 PM CST,
   gas used 25,150
   `0xb9131c58dd7cc23d5856dd808705c5901549b6cf87811623b42d6cd3fa420497`
3. Mint 100 tNUSD, nonce 8, block 168794638, 7:26:03 PM CST,
   gas used 153,355
   `0x9600092f5e43d5f625e3bf34e08cba34e941da2c06c8aade17932aacfddc4926`
4. Burn 100 tNUSD for redemption, nonce 9, block 168794901,
   7:27:19 PM CST, gas used 126,389
   `0xbdbeefd2b29ac704e75415b5fd386b7b9f9205d156d16e26500d7270eadd03f0`
5. Unpause vault, nonce 10, block 168794923, 7:27:25 PM CST,
   gas used 25,103
   `0x118edc499e03834e84846472912366d2bf0bc7f135ef6bb29fae26e7069fa55c`
6. Vault release 100 Mock USDC, nonce 11, block 168794951,
   7:27:31 PM CST, gas used 117,834
   `0x70dec4200c24939bcdb61083d771106ad15baf749a85e57b588e533f14cae043`
7. Mark redemption paid, nonce 12, block 168794978,
   7:27:37 PM CST, gas used 94,314
   `0xa4927d4d5fb48da435e23212bef75538feaeacfc6974d36ae011b1000bbb3737`
8. Pause vault, nonce 13, block 168795002, 7:27:43 PM CST,
   gas used 47,069
   `0x1079279e377b34e15c72edbd041d6e13d676e8968228d8c112ede2e6a8f4a0fe`
9. Pause tNUSD, nonce 14, block 168795024, 7:27:49 PM CST,
   gas used 47,051
   `0xdabec42ba101ff0662f42a528f8ff0615a67286e24f538763dbd845b5373c72d`

Explorer contract:
https://explorer.testnet.chain.robinhood.com/address/0x0ee2b38d0cd7d4c100a3e6cd713700d9314d7916

The tNUSD source and ABI are explorer-verified. Verification
proves published source matches deployed bytecode. It is not an
audit.

## Honest limits

Testnet rehearsal only. Mock USDC has no value and is not Circle
USDC. tNUSD is not NUSD and carries no production reserve,
redemption, price, or value claim. Production NUSD remains Base
mainnet after independent audit, reserve evidence, issuer and
redemption terms, counsel, exact terms, and Samuel signed
approval.
