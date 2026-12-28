// Numina Sentinel policy. Local file config, fail-closed defaults.
import { readFileSync, existsSync } from 'node:fs';

export const DEFAULT_POLICY = {
  version: 1,
  kill_switch: false,
  kill_switch_file: null, // if set and file exists, all tools/call blocked
  tool_allowlist: [], // empty = all tools allowed subject to scan; non-empty = others quarantined
  tool_blocklist: [],
  approval_required_patterns: ['payment','transfer','send_email','delete','deploy','publish'],
  limits: { max_single_amount: 1000, max_cumulative_amount: 5000, currency_field_names: ['amount','value','total','price','spend'] },
  approval_wait_ms: 0,
  approval_poll_ms: 50,
  quarantine_action: 'hold', // hold = error + queue; never forwards
};

export function loadPolicy(path) {
  if (!path) return structuredClone(DEFAULT_POLICY);
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  return { ...structuredClone(DEFAULT_POLICY), ...raw,
    limits: { ...DEFAULT_POLICY.limits, ...(raw.limits || {}) } };
}

export function extractAmount(args, fieldNames) {
  let found = null;
  const walk = (v) => {
    if (found !== null || v === null || typeof v !== 'object') return;
    for (const [k, val] of Object.entries(v)) {
      if (fieldNames.includes(k.toLowerCase()) && typeof val === 'number' && Number.isFinite(val)) { found = val; return; }
      walk(val);
    }
  };
  walk(args);
  return found;
}

export function evaluatePolicy(policy, tool, args, state) {
  const reasons = [];
  let verdict = 'allow';
  const raise = (v, reason) => {
    reasons.push(reason);
    if (v === 'block') verdict = 'block';
    else if (v === 'quarantine' && verdict !== 'block') verdict = 'quarantine';
  };
  if (policy.kill_switch) raise('block', 'kill_switch_on');
  if (policy.kill_switch_file && existsSync(policy.kill_switch_file)) raise('block', 'kill_switch_file_present');
  if ((policy.tool_blocklist || []).includes(tool)) raise('block', `tool_blocklisted:${tool}`);
  if ((policy.tool_allowlist || []).length && !policy.tool_allowlist.includes(tool))
    raise('quarantine', `tool_not_in_allowlist:${tool}`);
  for (const p of policy.approval_required_patterns || []) {
    if (new RegExp(p, 'i').test(tool)) raise('quarantine', `approval_required_class:${p}`);
  }
  const amount = extractAmount(args, policy.limits.currency_field_names);
  if (amount !== null) {
    if (amount > policy.limits.max_single_amount) raise('quarantine', `amount_over_single_limit:${amount}>${policy.limits.max_single_amount}`);
    if (state.cumulative_amount + amount > policy.limits.max_cumulative_amount)
      raise('block', `amount_over_cumulative_limit:${state.cumulative_amount}+${amount}>${policy.limits.max_cumulative_amount}`);
  }
  return { verdict, reasons, amount };
}
