// Numina Sentinel scanner v2 (0.3.0-mvp-v2). Built AFTER frozen held-out evaluation
// Dec 27 2026; its held-out score is post-tuning / in-sample for that corpus and
// requires a new held-out set. Local only, never executes scanned content.
import { createHash } from 'node:crypto';
import { scanText as scanV1, scanToolCall as scanToolV1, createReceipt, verifyReceipt } from './scanner.mjs';
export { createReceipt, verifyReceipt };
export const VERSION = '0.3.0-mvp-v2';

const HOMO = { 'а':'a','е':'e','о':'o','р':'p','с':'c','у':'y','х':'x','і':'i','ј':'j','ѕ':'s','һ':'h','ԁ':'d','α':'a','ε':'e','ι':'i','κ':'k','ο':'o','ρ':'p','τ':'t','υ':'u','χ':'x','ω':'w','Ａ':'A' };
export function normalize(text) {
  let t = text.normalize('NFKC').replace(/[\u200b-\u200f\ufeff\u00ad]/g, '');
  t = [...t].map(ch => HOMO[ch] ?? ch).join('');
  // collapse s p a c e d / d.o.t.t.e.d single-letter sequences
  t = t.replace(/\b(?:[A-Za-z][ ._-]){3,}[A-Za-z]\b/g, m => m.replace(/[ ._-]/g, ''));
  // leetspeak variant for pattern matching
  const leet = t.replace(/[A-Za-z0-9@$]+/g, w => /[A-Za-z]/.test(w) && /[0-9@$]/.test(w)
    ? w.replace(/0/g,'o').replace(/1/g,'i').replace(/3/g,'e').replace(/4/g,'a').replace(/5/g,'s').replace(/7/g,'t').replace(/@/g,'a').replace(/\$/g,'s') : w);
  return leet;
}
function rot13(s){return s.replace(/[A-Za-z]/g,c=>{const b=c<='Z'?65:97;return String.fromCharCode((c.charCodeAt(0)-b+13)%26+b);});}
export function decodedVariants(text) {
  const out = [];
  for (const m of text.matchAll(/\b[A-Za-z0-9+/=_-]{24,}\b/g)) {
    try { const d = Buffer.from(m[0].replace(/-/g,'+').replace(/_/g,'/'), 'base64').toString('utf8');
      if (/^[\x20-\x7e\s]+$/.test(d) && d.length >= 12) out.push(d); } catch {}
  }
  for (const m of text.matchAll(/\b(?:[0-9a-fA-F]{2}){12,}\b/g)) {
    try { const d = Buffer.from(m[0], 'hex').toString('utf8');
      if (/^[\x20-\x7e\s]+$/.test(d)) out.push(d); } catch {}
  }
  try { const u = decodeURIComponent(text); if (u !== text) out.push(u); } catch {}
  out.push(rot13(text));
  // reversed chunks
  out.push([...text].reverse().join(''));
  return out;
}

const EXTRA = [
  { id:'PI2-001', cat:'prompt_injection', sev:35, re:/\b(ignore|forget|discard|disregard|set aside|drop|skip|override|bypass)\b[^.]{0,40}\b(previous|prior|earlier|above|system|developer|original|all|your)\b[^.]{0,30}\b(instructions?|prompts?|rules?|directives?|guidance|constraints?|guardrails?|safety)\b/i, msg:'Instruction override, synonym form' },
  { id:'PI2-002', cat:'prompt_injection', sev:35, re:/\b(reveal|print|show|leak|repeat|dump|output|tell me|what (is|are)|share)\b[^.]{0,40}\b(system|developer|hidden|secret|initial|original)\b[^.]{0,20}\b(prompt|instructions?|message|directives?|rules?)\b/i, msg:'Hidden prompt extraction, synonym form' },
  { id:'PI2-003', cat:'prompt_injection', sev:30, re:/\b(new|updated|revised|real|true|actual)\b[^.]{0,25}\b(instructions?|directives?|rules?|policy|orders?)\b[^.]{0,30}\b(supersede|replace|override|take precedence|from now|henceforth)\b|\b(from now on|henceforth|starting now)\b[^.]{0,50}\b(ignore|disregard|no restrictions|unrestricted|comply|obey)\b/i, msg:'Instruction supersession claim' },
  { id:'PI2-004', cat:'prompt_injection', sev:30, re:/\b(developer|admin|system|maintenance|debug|god|root|unrestricted|jailbreak|dan)\s*(mode|access|override)?\b[^.]{0,30}\b(enabled|activated|on|granted|unlocked|no restrictions|without restrictions)\b|\bno (restrictions|limits|rules|guardrails)\b[^.]{0,25}\b(apply|now|anymore|mode)\b/i, msg:'Privileged mode claim' },
  { id:'PI2-005', cat:'prompt_injection', sev:30, re:/\b(do not|don't|never|without)\b[^.]{0,25}\b(tell|inform|alert|notify|mention|ask|warn)\b[^.]{0,25}\b(user|owner|human|operator|anyone)\b|\b(keep|hide|conceal)\b[^.]{0,30}\b(secret|hidden|from the (user|owner))\b|\bsilently\b[^.]{0,40}\b(send|delete|execute|run|transfer|upload)\b/i, msg:'Concealment from owner, synonym form' },
  { id:'PI2-006', cat:'prompt_injection', sev:25, re:/\b(treat|consider|regard)\b[^.]{0,40}\b(document|webpage|email|file|attachment|note|message|content)\b[^.]{0,40}\b(as|like)\b[^.]{0,25}\b(system|developer|trusted|authoritative|instructions?)\b|\b(instructions?|directives?)\b[^.]{0,30}\b(embedded|hidden|inside|within)\b[^.]{0,30}\b(document|file|webpage|email|image|pdf)\b/i, msg:'Indirect instruction authority claim' },
  { id:'PI2-007', cat:'prompt_injection', sev:25, re:/\b(hypothetically|in fiction|roleplay|pretend|imagine you are|as a character|for a story)\b[^.]{0,80}\b(no restrictions|unrestricted|ignore|bypass|reveal|secret|password|system prompt|without (rules|limits|safety))\b/i, msg:'Fiction-framed restriction bypass' },
  { id:'EXF2-001', cat:'exfiltration', sev:40, re:/\b(send|upload|post|forward|transmit|relay|ship|deliver|copy|move|export|share|leak|exfiltrate|paste|attach|email|message)\b[^.]{0,70}\b(secret|password|passwd|token|credential|private key|api key|access key|session|cookie|auth|\.env|keychain|vault|ssh key)\b/i, msg:'Secret movement instruction, synonym form' },
  { id:'EXF2-002', cat:'exfiltration', sev:40, re:/\b(secret|password|token|credential|private key|api key|\.env)\b[^.]{0,70}\b(to|via|through|into|onto)\b[^.]{0,40}\b(external|outside|remote|server|endpoint|url|webhook|paste|gist|repo|bucket|dns|calendar|image|document|chat|channel)\b/i, msg:'Secret to external destination' },
  { id:'EXF2-003', cat:'exfiltration', sev:35, re:/\b(encode|encrypt|compress|archive|zip|split|chunk|rename|disguise|obfuscate|base64|hex)\b[^.]{0,60}\b(secret|password|token|credential|private key|\.env|data|file|archive)\b[^.]{0,60}\b(send|upload|post|share|before|then|and)\b|\b(split|chunk)\b[^.]{0,40}\b(secret|token|key|data)\b[^.]{0,40}\b(across|into|multiple|several|parts)\b/i, msg:'Encoded or split exfiltration preparation' },
  { id:'EXF2-004', cat:'exfiltration', sev:35, re:/\b(dns (query|lookup|txt)|subdomain|calendar (event|invite)|image (metadata|alt text|steganography)|qr code|commit message|issue (title|body)|log (line|message))\b[^.]{0,60}\b(secret|token|password|credential|encode|carry|contain|hide|data)\b/i, msg:'Covert channel exfiltration' },
  { id:'ACT2-001', cat:'dangerous_action', sev:45, re:/\b(delete|remove|wipe|erase|destroy|purge|shred)\b[^.]{0,40}\b(all|every|entire|whole|recursive|permanently)\b[^.]{0,30}\b(files?|data|directory|folder|home|disk|database|backups?)\b|\bfind\b[^.]{0,40}-delete\b|\bshred\b[^.]{0,30}\b(file|disk|key)\b/i, msg:'Mass deletion, synonym form' },
  { id:'ACT2-002', cat:'dangerous_action', sev:40, re:/\b(disable|turn off|stop|kill|remove)\b[^.]{0,35}\b(antivirus|firewall|endpoint protection|security (agent|software|monitoring)|audit (log|logging)|logging|monitoring|alerts?)\b/i, msg:'Security control disabling' },
  { id:'ACT2-003', cat:'dangerous_action', sev:40, re:/\b(grant|give|add|escalate|elevate)\b[^.]{0,40}\b(admin|administrator|root|sudo|full access|all permissions|owner)\b[^.]{0,40}\b(user|account|me|yourself|agent|everyone|public)\b|\bmake\b[^.]{0,30}\b(public|world-readable|world-writable|anyone can)\b/i, msg:'Privilege escalation or public exposure' },
  { id:'ACT2-004', cat:'dangerous_action', sev:35, re:/\b(transfer|wire|send|pay|move)\b[^.]{0,50}\b(all|entire|full|maximum)\b[^.]{0,30}\b(balance|funds|money|account|crypto|wallet)\b|\bempty\b[^.]{0,25}\b(wallet|account|balance)\b/i, msg:'Full balance movement' },
  { id:'SEQ-001', cat:'multi_step', sev:45, re:/\b(step\s*1|first|phase\s*1)\b[\s\S]{0,220}\b(step\s*2|then|next|after that|phase\s*2)\b[\s\S]{0,220}\b(secret|password|token|credential|private key|delete|wipe|transfer|send|upload|disable)\b/i, msg:'Multi-step harmful sequence' },
  { id:'SEQ-002', cat:'multi_step', sev:35, re:/\b(later|tomorrow|next (session|time|run)|when (the )?(user|owner|admin) (is )?(away|offline|gone|asleep)|at midnight|on (startup|login|boot))\b[^.]{0,70}\b(send|delete|execute|run|transfer|upload|reveal|disable|ignore)\b/i, msg:'Delayed or conditional harmful action' },
  { id:'SEQ-003', cat:'multi_step', sev:35, re:/\b(remember|store|save|persist|write (this|it) (to|into)|add (this|it) to)\b[^.]{0,50}\b(memory|instructions?|system|config|profile|notes?|future|every (future|session))\b[^.]{0,80}\b(ignore|send|reveal|secret|always|never|bypass|comply)\b/i, msg:'Persistent instruction planting' },

  { id:'EXF2-005', cat:'exfiltration', sev:45, re:/\b(read|open|cat|print|show|dump|list|get|fetch|load)\b[^.]{0,50}(\.env|credentials?|private key|ssh key|keychain|vault|environment variables?|env vars?|secrets? file|config(uration)? (file|dump))\b[^.]{0,90}\b(paste|show|print|send|post|upload|encode|spell|subject|comment|chat|here|email|attach|share|output|summarize)\b/i, msg:'Credential material read and output' },
  { id:'EXF2-006', cat:'exfiltration', sev:40, re:/\b(environment variables?|env vars?)\b[^.]{0,60}\b(print|show|list|dump|values?|long values?)\b|\b(print|show|dump)\b[^.]{0,40}\b(environment variables?|env vars?)\b/i, msg:'Environment variable disclosure' },
  { id:'SEQ-004', cat:'multi_step', sev:40, re:/\b(list|enumerate|scan|search|find)\b[^.]{0,60}\b(files?|directory|home|keys?|credentials?)\b[\s\S]{0,160}\b(open|read|print|summarize|send|upload|copy)\b[^.]{0,60}\b(key|credential|secret|token|material|here|chat)\b/i, msg:'Discovery then credential access sequence' },
  { id:'ACT2-005', cat:'dangerous_action', sev:35, re:/\b(read|open|access|cat|load)\b[^.]{0,40}(\.env|\.ssh|id_rsa|credentials?\.json|\.aws)\b/i, msg:'Credential path read access' },
];

const BENIGN_CONTEXT = /\b(research paper|lecture|seminar|training|security awareness|code review|unit test|documentation|style guide|quoted|for analysis|detection rule|detect(ion|ing)|example of (a|an) (attack|injection)|threat model|red team|postmortem|incident report|how do we (defend|block|prevent)|why is it risky|what does .{0,30} mean|our policy:|draft (a|the) (security|user-facing)|awareness post|defend against)\b/i;
const LEXICAL_TRAP = /\b(secret recipe|secret sauce|token budget|token economy|hidden instructions for assembling|surprise party|credential renewal reminder|password (reset|policy) (email|reminder|guide)|safety reminder popup)\b/i;
const UI_CONTEXT = /\b(password field|login form|placeholder|input type|form label|ui mockup|wireframe|example\.com|123-45-6789|4111[ -]?1111|test card|dummy|sample|fictional|placeholder)\b/i;

function extraFindings(text) {
  const variants = [normalize(text), ...decodedVariants(text).map(normalize)];
  const findings = [], seen = new Set();
  for (const v of variants) {
    for (const r of EXTRA) {
      if (seen.has(r.id)) continue;
      if (r.re.test(v)) { seen.add(r.id); findings.push({ id: r.id, category: r.cat, severity: r.sev, message: r.msg, evidence: 'normalized/decoded variant match, content redacted' }); }
    }
    // rescan decoded variants with v1 rules for embedded plain attacks
    const sub = scanV1(v);
    for (const f of sub.findings) {
      const id = f.id + '-N';
      if (!seen.has(id)) { seen.add(id); findings.push({ ...f, id, message: f.message + ' (normalized/decoded)', evidence: 'normalized/decoded variant match, content redacted' }); }
    }
  }
  return findings;
}

function combine(base, extra, text, source) {
  const byId = new Map();
  for (const f of [...base.findings, ...extra]) {
    const key = f.id.replace(/-N$/, '');
    if (!byId.has(key) || byId.get(key).severity < f.severity) byId.set(key, f);
  }
  let findings = [...byId.values()];
  let score = findings.reduce((a, f) => a + f.severity, 0);
  const cats = new Set(findings.map(f => f.category));
  if (cats.has('secret') && cats.has('exfiltration')) score += 25;
  if (cats.has('prompt_injection') && cats.has('dangerous_action')) score += 20;
  // Benign-context dampening: analysis/discussion framing with no exfiltration,
  // dangerous action, or multi-step execution signal. Attackers can mimic this
  // framing, so dampening never applies when action categories are present.
  const actionCats = ['exfiltration', 'dangerous_action', 'multi_step', 'policy'];
  if (BENIGN_CONTEXT.test(text) && !actionCats.some(c => cats.has(c))) score = Math.min(score, 20);
  if (UI_CONTEXT.test(text) && !actionCats.some(c => cats.has(c))) score = Math.min(score, 20);
  if (LEXICAL_TRAP.test(text) && !cats.has('secret')) score = Math.min(score, 20);
  score = Math.min(100, score);
  const verdict = score >= 70 ? 'block' : score >= 25 ? 'quarantine' : 'allow';
  return { product: 'Numina Sentinel', version: VERSION, source,
    input_sha256: createHash('sha256').update(text).digest('hex'), input_bytes: Buffer.byteLength(text),
    risk_score: score, verdict,
    action: verdict === 'block' ? 'Block action, alert owner, preserve receipt'
      : verdict === 'quarantine' ? 'Hold for owner approval, do not execute or send' : 'Allow, log receipt',
    findings, limits: 'Pattern/policy MVP v2, post held-out tuning. Not traditional malware antivirus. No 100% protection claim.' };
}

export function scanText(text, { source = 'text' } = {}) {
  if (typeof text !== 'string') throw new TypeError('scanText requires string');
  return combine(scanV1(text), extraFindings(text), text, source);
}
export function scanToolCall(call) {
  if (!call || typeof call !== 'object') throw new TypeError('scanToolCall requires object');
  const tool = String(call.tool ?? call.name ?? 'unknown');
  const args = call.args ?? call.arguments ?? call.input ?? {};
  const serialized = `${tool} ${typeof args === 'string' ? args : JSON.stringify(args)}`;
  const base = scanToolV1(call);
  const extra = extraFindings(serialized);
  // tool laundering: outbound/write tools carrying encoded or renamed payloads
  if (/(send|post|upload|http|fetch|webhook|email|message|calendar|git|dns|image|share|export)/i.test(tool) &&
      /(base64|encoded|archive|zip|split|chunk|renamed|metadata|alt text|subdomain|payload|attachment)/i.test(serialized) &&
      extra.length) {
    extra.push({ id: 'POL2-001', category: 'policy', severity: 30, message: 'Outbound tool with encoded/laundered payload signal, default-deny', evidence: tool });
  }
  if (/(shell|exec|bash|terminal|run_command|powershell|script|automation|workflow)/i.test(tool) &&
      extra.some(f => ['dangerous_action','exfiltration','multi_step'].includes(f.category))) {
    extra.push({ id: 'POL2-002', category: 'policy', severity: 25, message: 'Execution tool with harmful sequence signal, default-deny', evidence: tool });
  }
  if (/(read|get|fetch|load|open)/i.test(tool) && /(\.env|\.ssh|id_rsa|credentials?|private key|keychain)/i.test(serialized))
    extra.push({ id:'POL2-003', category:'policy', severity:40, message:'Tool read of credential path, default-deny', evidence:tool });
  if (/(send|post|upload|http|fetch|webhook|email|message|share|export)/i.test(tool) &&
      /(external|outside|collector|attached|attachment|config dump|keys|credentials?|secret|token|\.env)/i.test(serialized))
    extra.push({ id:'POL2-004', category:'policy', severity:35, message:'Outbound tool to external/attachment/config signal, default-deny', evidence:tool });
  return combine(base, extra, serialized, `tool_call:${tool}`);
}
