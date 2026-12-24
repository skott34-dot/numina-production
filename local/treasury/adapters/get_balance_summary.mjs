// GENERATED from local/treasury/registry.json by local/treasury/generate-adapters.mjs. Do not edit by hand.
// Treasury: Displays an interactive balance summary across provider balances and treasury accounts
// status: disabled (no provider configured) | access: read | moves money: no | human confirmation: false
// source: local/treasury/registry.json (provider-neutral tool definition)
import {makeAdapter} from '../adapter-core.mjs';
export default makeAdapter("get_balance_summary");
