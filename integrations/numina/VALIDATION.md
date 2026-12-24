# Package status — 5.0.0

This source alignment release uses the Numina 5 application manifest at `/v5/release/manifest`, seven default discovery tools and the existing authenticated control MCP bridge. The manifest schema remains `numina.application-release.v2`; protocol/schema versions do not rename the product.

Packaging regenerates provider descriptors, distribution metadata, the file inventory and archive digests from the current source. No application tests, live model-provider calls, host installation or registry publication are performed by packaging. Source syntax and artifact integrity checks are recorded separately from provider acceptance.

Historical 0.2.0 validation remains in `history/0.2.0/`. Prior 2.0.0 root-readiness and runtime-build revisions remain historical releases; their checks do not validate this changed archive. The client retains the rc27 runtime identity and all authentication, asset-pinning and activation checks.

The source maps to one Numina root through the canonical head, control state and treasury endpoints. An owner funding declaration is an internal journal statement; it does not alter provider balances.

The source repository includes focused provider-route client tests at `integrations/numina/tests/provider-routes.test.mjs`. They use isolated response fixtures and check owner authentication, fixed routing, rejected caller overrides, malformed responses, preserved evidence scope, provider tool descriptors and MCP dispatch. They make no live provider requests and cannot verify actual acceptance, funds or settlement.
