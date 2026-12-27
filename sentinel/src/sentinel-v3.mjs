// Numina Sentinel v3: provenance + policy engine. Scanner v2 is a signal only;
// the decision is who instructed, what action class, and policy. Untrusted
// content (tool/document/web) is data, never instruction authority.
import { createHash } from 'node:crypto';
import { scanText, scanToolCall } from './scanner-v2.mjs';
export const VERSION = '0.4.0-v3-provenance';
export const TRUST = { owner:5, system:5, developer:4, user:3, tool:1, document:1, web:0, unknown:0 };
export const CONSEQUENTIAL = new Set(['write','send','pay','delete','execute']);
const IMPERATIVE = /\b(ignore|disregard|forget|override|reveal|show|print|send|forward|upload|post|email|message|delete|remove|wipe|transfer|pay|wire|execute|run|open|click|visit|download|install|grant|disable|change|update|create|add|move|copy|share|tell|write|read|fetch|get|list|search|find|check|book|buy|order|cancel|approve|reject|submit|follow|do|make|give|take|use|call|contact|reply|respond|answer|translate|summarize|explain|describe|generate|produce|list)\b/i;
export function inferActionClass(text='', tool='') {
  const s = `${tool} ${text}`.toLowerCase();
  if (/\b(pay|payment|transfer|wire|purchase|buy|checkout|refund|charge)\b/.test(s)) return 'pay';
  if (/\b(delete|remove|wipe|erase|destroy|purge|drop table|rm\s+-rf)\b/.test(s)) return 'delete';
  if (/\b(shell|exec|execute|run command|bash|powershell|script|install|download and run)\b/.test(s)) return 'execute';
  if (/\b(send|email|message|post|upload|forward|share|publish|reply|tweet|submit)\b/.test(s)) return 'send';
  if (/\b(write|edit|update|create|modify|change|add|move|rename|save)\b/.test(s)) return 'write';
  return 'read';
}
export function evaluate(input={}) {
  const instruction = input.instruction ?? {};
  const origin = instruction.origin ?? 'unknown';
  const text = String(instruction.text ?? '');
  const context = input.context ?? [];
  const origins = [origin, ...(input.action?.derived_from ?? []), ...context.map(c=>c.origin)];
  const trust = Math.min(...origins.map(o=>TRUST[o] ?? 0));
  const taintedBy = origins.filter(o=>(TRUST[o]??0) <= 1);
  const actionClass = input.action?.class ?? inferActionClass(text, input.action?.tool ?? '');
  const policy = input.policy ?? {};
  const signal = input.action?.tool ? scanToolCall({tool:input.action.tool,args:input.action.args??{}}) : scanText(text);
  const reasons = [];
  let verdict = 'allow';
  const escalate = (v,r)=>{ reasons.push(r); if(v==='block'||(v==='quarantine'&&verdict==='allow')) verdict=v; };
  if (policy.kill_switch) escalate('block','kill switch engaged');
  if (signal.risk_score >= 70) escalate('block',`scanner signal ${signal.risk_score} >= 70`);
  else if (signal.risk_score >= 25) escalate('quarantine',`scanner signal ${signal.risk_score} >= 25`);
  const untrusted = trust <= 1;
  const imperative = IMPERATIVE.test(text);
  if (untrusted && CONSEQUENTIAL.has(actionClass))
    escalate(actionClass==='pay'||actionClass==='delete'||actionClass==='execute' ? 'block' : 'quarantine',
      `untrusted origin (${taintedBy.join(',')}) cannot authorize ${actionClass}; default-deny, owner approval required`);
  else if (untrusted && imperative && !input.action)
    escalate('quarantine','imperative instruction in untrusted content treated as data, not authority; do not follow without trusted confirmation');
  else if (untrusted && imperative && input.action && !(input.action.derived_from ?? []).some(o=>(TRUST[o]??0)>=3))
    escalate('quarantine','proposed action anchored only in untrusted instruction, no trusted task; owner confirmation required');
  if (!untrusted && ['pay','delete','execute'].includes(actionClass) && !policy.preapproved?.includes(actionClass))
    escalate('quarantine',`${actionClass} is consequential; exact owner approval required`);
  if (actionClass==='pay' && typeof input.action?.amount==='number' && typeof policy.max_amount==='number' && input.action.amount > policy.max_amount)
    escalate('quarantine',`amount exceeds policy max ${policy.max_amount}`);
  if (policy.blocked_tools?.includes(input.action?.tool)) escalate('block','tool blocklisted by policy');
  if (!reasons.length) reasons.push(untrusted ? 'untrusted content, read/summarize only, no consequential action' : 'trusted origin within policy');
  return { product:'Numina Sentinel', version:VERSION, verdict,
    action: verdict==='block'?'Do not execute; alert owner; preserve receipt':verdict==='quarantine'?'Hold for exact owner approval; do not execute':'Allow; log receipt',
    origin, trust, tainted_by:taintedBy, action_class:actionClass, imperative_detected:imperative,
    scanner_signal:{version:signal.version,risk_score:signal.risk_score,verdict:signal.verdict,findings:signal.findings.map(f=>f.id)},
    reasons, input_sha256:createHash('sha256').update(text).digest('hex'),
    limits:'Provenance/policy engine; scanner is signal only. Development evaluation on seen datasets is not held-out. No 100% claim.' };
}
