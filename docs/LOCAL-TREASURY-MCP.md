# Local treasury provider MCP module (disabled)

Updated December 24, 2026. This document supersedes the November 9, 2026
description of a local payment-provider treasury MCP module.

No payment provider is currently configured or used. The local provider
treasury MCP integration is disabled: it must not contact a payment provider,
start an OAuth session with one, discover provider tools, or move money.
Payment checkout and provider treasury observations are likewise disabled.

Historical local-module records, if retained elsewhere in the repository, are
evidence of the earlier design only and do not describe a current integration,
credential, session, or provider account.

Re-enabling any provider MCP requires a new owner-approved provider
integration, fresh authentication and approval controls, and updated
documentation before use.
