# NUMINA transfer receipt import and verification

This feature records evidence for the existing 500T USD ACH and 500T USDC requests. It cannot send payments, sign transactions, broadcast transactions, mint funds, or rewrite treasury balances. No real transfer is implied by this documentation or by the test fixtures.

Open `/transfer-receipts` and sign in as the existing owner. Import an actual bank document or Base USDC transaction hash. No payment provider is currently configured, so provider outbound-reference verification is disabled. Use the separate read-only verification button after importing.

## Evidence boundaries

- Import IDs are SHA-256 content identifiers, not blockchain transaction hashes or bank confirmations. Imports remain `owner_submitted_unverified`.
- PDF/PNG/JPEG documents are private, content-addressed files. Their integrity is checked; their bank issuer and settlement are not verified. Direct Bank of America issuer verification is not configured.
- Payment-provider checks are disabled: no provider credential or financial account is configured, and no `VERIFIED_PROVIDER_REPORT` can be newly issued. Historical provider observations, if retained, remain historical evidence only and do not establish irrevocable bank settlement or an ACH-specific confirmation.
- USDC verification currently supports **Base mainnet only**, chain 8453. It pins Circle's native token, validates six token decimals, the successful receipt, exact Transfer event/from/to/amount/log index, canonical block inclusion, and finalized head. `VERIFIED_ONCHAIN_TRANSFER` is a public-RPC observation, not a locally validated light-client proof. It does not prove wallet ownership, NUSD conversion, USD reserves, or provider deposit credit. NUSD's existing 18-decimal contract is unchanged.
- Pending, absent, reverted, returned, mismatched, unsupported, malformed or unavailable evidence cannot become verified settlement. All responses have `financialExecution:false`; no imported or verified record changes the existing request's execution fields.
- Observations are immutable timestamped snapshots and can become stale. Reverify to obtain a new observation; previous observations are retained, not overwritten.

## Private API

Base: `/api/financial/v1/receipts`. Existing owner authentication, reviewer denial, root binding, CSRF controls, rate limits and private/no-store responses apply. POST bodies must be canonical JSON (recursively sorted keys, compact encoding) and at most 16 KiB.

- `POST /receipts`: import strict evidence fields; retries return the original immutable import.
- `GET /receipts?cursor=…`: list up to 25 private imports per page.
- `GET /receipts/{id}`: read a single import with integrity verification.
- `POST /receipts/{id}/verify`: body `{}`; run read-only verification and persist a separate observation.
- `GET /receipts/{id}/verifications?cursor=…`: list stored observations, verifying their hashes on read.

Common import fields: `rail` (`ACH` or `USDC`), matching `requestId` (`numina-ach-500t-20260918` or `numina-usdc-500t-20260918`), and the exact string `amount:"500000000000000"`. Other requests/amounts require an explicit future extension.

ACH provider fields are disabled while no payment provider is configured; do not submit `provider:"provider"` records for new verification. ACH bank document fields: `provider:"bank_document"`, required stored `documentId`, optional bank `providerReference`. Never supply account numbers, API keys or passwords.

USDC fields: `network:"base"`, actual `transactionHash`, expected token `from` and `to` addresses, and numeric event `logIndex`. No defaults are invented for missing hashes or addresses. URLs, client-supplied verification flags and settlement claims are rejected.

## Primary references

- [Base network configuration](https://docs.base.org/get-started/connect-to-base), [Circle USDC contracts](https://developers.circle.com/stablecoins/usdc-contract-addresses), [Ethereum JSON-RPC](https://ethereum.org/developers/docs/apis/json-rpc/), [ERC-20 event specification](https://eips.ethereum.org/EIPS/eip-20).
