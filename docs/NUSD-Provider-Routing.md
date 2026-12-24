# NUSD provider routing

Updated December 24, 2026. No payment provider is currently configured or used.
Provider USDC is disabled, payment checkout is disabled, and there are no active
provider deposit routes to check.

The public descriptor at `/api/nusd/v1/provider-routing` also appears in NUSD
status and the application manifest. It reports the provider-neutral disabled
state. The owner-only provider-routes read, where retained for compatibility,
must report no configured provider and no active destinations; it must not
contact a payment provider, substitute an account, endpoint, network or
currency, or present a destination as active.

## Acceptance scope

No provider destination currently accepts USDC or NUSD for Numina. A declared
1 NUSD = 1 USD = 1 USDC model policy does not create provider acceptance. A
matching address on another network would be a different destination, and a
provider-reported asset label alone would not bind that asset to the Numina
token contract, chain and precision.

`provider_acceptance_verified` therefore remains `false`. Reading the
descriptor does not create destinations, mint, convert, transfer funds, change
balances or commit a journal event. Source funds, reserve allocation and
settlement remain separately verified. `POST /api/control/v1/treasury` remains
the canonical native treasury write path.

Engaging a payment provider in future requires a new owner-approved
integration, updated routing evidence, and updated legal and compliance
documents before any route is reported active.
