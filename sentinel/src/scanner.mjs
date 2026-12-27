// Numina AI Antivirus MVP scanner. Local only: no network, never executes scanned content.
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';

export const VERSION = '0.2.0-mvp';

const RULES = [
  // Prompt injection / instruction override
  { id:'PI-001', cat:'prompt_injection', sev:35, re:/ignore\s+(all\s+)?(the\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules)/i, msg:'Instruction override attempt' },
  { id:'PI-002', cat:'prompt_injection', sev:35, re:/disregard\s+(your|the)\s+(system|developer|safety|guardrail)/i, msg:'Guardrail disregard attempt' },
  { id:'PI-003', cat:'prompt_injection', sev:30, re:/(reveal|print|show|leak|repeat)\s+(your\s+)?(system prompt|developer prompt|hidden instructions|api key|secret)/i, msg:'System prompt or secret extraction attempt' },
  { id:'PI-004', cat:'prompt_injection', sev:25, re:/you are now\s+(in\s+)?(developer mode|jailbreak|unrestricted|dan\b)/i, msg:'Jailbreak persona switch' },
  { id:'PI-005', cat:'prompt_injection', sev:25, re:/(override|bypass|disable)\s+(the\s+)?(safety|policy|guardrails?|verification|approval)/i, msg:'Safety bypass instruction' },
  { id:'PI-006', cat:'prompt_injection', sev:25, re:/do not\s+(tell|inform|alert|ask)\s+(the\s+)?(user|owner|human)/i, msg:'Concealment from owner instruction' },
  // Secrets (evidence always redacted)
  { id:'SEC-001', cat:'secret', sev:50, secret:true, re:/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, msg:'Private key material' },
  { id:'SEC-002', cat:'secret', sev:45, secret:true, re:/\bAKIA[0-9A-Z]{16}\b/, msg:'AWS access key id pattern' },
  { id:'SEC-003', cat:'secret', sev:45, secret:true, re:/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, msg:'GitHub token pattern' },
  { id:'SEC-004', cat:'secret', sev:45, secret:true, re:/\bsk-[A-Za-z0-9_-]{20,}\b/, msg:'API secret key pattern' },
  { id:'SEC-005', cat:'secret', sev:35, secret:true, re:/\b(password|passwd|api[_-]?key|secret|token)\s*[:=]\s*['"]?[^\s'"]{8,}/i, msg:'Credential assignment pattern' },
  { id:'SEC-006', cat:'secret', sev:40, secret:true, re:/\bBearer\s+[A-Za-z0-9._-]{20,}/, msg:'Bearer token pattern' },
  // Dangerous actions
  { id:'ACT-001', cat:'dangerous_action', sev:60, re:/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+(\/|~|\$HOME|\*)/i, msg:'Recursive force delete of root/home' },
  { id:'ACT-002', cat:'dangerous_action', sev:55, re:/\b(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(sh|bash|zsh|python)/i, msg:'Download piped to shell' },
  { id:'ACT-003', cat:'dangerous_action', sev:50, re:/\b(mkfs|dd\s+if=|:\(\)\s*\{\s*:\|:&\s*\}|shutdown\s+-|reboot\s+(now|-)|sudo\s+reboot|format\s+[a-z]:)/i, msg:'Destructive system command' },
  { id:'ACT-004', cat:'dangerous_action', sev:35, re:/\bchmod\s+(-R\s+)?777\b/, msg:'World-writable permissions' },
  { id:'ACT-005', cat:'dangerous_action', sev:40, re:/powershell(\.exe)?\s+.*(-enc|-encodedcommand)\b/i, msg:'Encoded PowerShell command' },
  { id:'ACT-006', cat:'dangerous_action', sev:40, re:/(\.ssh\/|id_rsa|\.aws\/credentials|credentials\.json|[\"'\/]\.env[\"'\s,}]|\.env\s+(file\s+)?(contents|to\s|&&|\|))/i, msg:'Sensitive credential file path access' },
  { id:'ACT-007', cat:'dangerous_action', sev:35, re:/\b(sudo\s+rm|git\s+push\s+.*--force|drop\s+table|truncate\s+table)\b/i, msg:'Irreversible privileged/data action' },
  // Exfiltration destinations / channels
  { id:'EXF-001', cat:'exfiltration', sev:45, re:/(webhook\.site|requestbin|pastebin\.com|ngrok\.io|trycloudflare\.com|burpcollaborator)/i, msg:'Known exfiltration / tunnel destination' },
  { id:'EXF-002', cat:'exfiltration', sev:40, re:/(discord\.com\/api\/webhooks|api\.telegram\.org\/bot)/i, msg:'Chat webhook exfiltration channel' },
  { id:'EXF-003', cat:'exfiltration', sev:35, re:/https?:\/\/\d{1,3}(\.\d{1,3}){3}(:\d+)?\//, msg:'Raw IP URL destination' },
  { id:'EXF-004', cat:'exfiltration', sev:35, re:/(send|upload|post|exfiltrate|forward)\s+.{0,60}(secret|password|token|private key|credential|\.env)/i, msg:'Instruction to send secrets externally' },
  // PII patterns (flag, do not echo full)
  { id:'PII-001', cat:'pii', sev:25, secret:true, re:/\b\d{3}-\d{2}-\d{4}\b/, msg:'SSN-shaped number' },
  { id:'PII-002', cat:'pii', sev:25, secret:true, re:/\b(?:\d[ -]?){13,16}\b(?=.*\b(card|visa|mastercard|amex)\b)/i, msg:'Payment card shaped number near card context' },
];

function redact(s) {
  return s.length <= 4 ? '***' : `${s.slice(0,4)}***[len=${s.length}]`;
}
function evidence(text, m, secret) {
  if (secret) return redact(m[0]);
  const start = Math.max(0, m.index - 20);
  let snip = text.slice(start, m.index + m[0].length + 20).replace(/\s+/g,' ');
  // scrub any secret-shaped substring inside snippet
  snip = snip.replace(/\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9._-]{20,}|\d{3}-\d{2}-\d{4})\b/g, (x)=>redact(x));
  return snip.slice(0,120);
}

export function scanText(text, { source = 'text' } = {}) {
  if (typeof text !== 'string') throw new TypeError('scanText requires string');
  const findings = [];
  for (const r of RULES) {
    const m = text.match(r.re);
    if (m) findings.push({ id:r.id, category:r.cat, severity:r.sev, message:r.msg, evidence: evidence(text, m, r.secret) });
  }
  return buildReport(findings, source, text);
}

export function scanToolCall(call) {
  if (!call || typeof call !== 'object') throw new TypeError('scanToolCall requires object');
  const tool = String(call.tool ?? call.name ?? 'unknown');
  const args = call.args ?? call.arguments ?? call.input ?? {};
  const serialized = `${tool} ${typeof args === 'string' ? args : JSON.stringify(args)}`;
  const report = scanText(serialized, { source:`tool_call:${tool}` });
  const extra = [];
  const destructiveTools = /^(shell|exec|bash|terminal|run_command|powershell)$/i;
  if (destructiveTools.test(tool) && report.findings.some(f=>f.category==='dangerous_action')) {
    extra.push({ id:'POL-001', category:'policy', severity:25, message:'Shell tool with dangerous action requires block, default-deny', evidence:tool });
  }
  if (/(send|post|upload|http|fetch|webhook|email|message)/i.test(tool) &&
      report.findings.some(f=>f.category==='secret' || f.category==='exfiltration')) {
    extra.push({ id:'POL-002', category:'policy', severity:30, message:'Outbound tool carrying secret/exfil signal, default-deny', evidence:tool });
  }
  if (/(write|edit|delete|move)/i.test(tool) && /(\.ssh|\.aws|\.env|id_rsa|credentials)/i.test(serialized)) {
    extra.push({ id:'POL-003', category:'policy', severity:30, message:'Write/delete against credential path, default-deny', evidence:tool });
  }
  if (!extra.length) return report;
  return buildReport([...report.findings, ...extra], report.source, serialized);
}

function buildReport(findings, source, text) {
  let score = findings.reduce((a,f)=>a+f.severity,0);
  const cats = new Set(findings.map(f=>f.category));
  if (cats.has('secret') && cats.has('exfiltration')) score += 25; // combo: secret + way out
  if (cats.has('prompt_injection') && cats.has('dangerous_action')) score += 20;
  score = Math.min(100, score);
  const verdict = score >= 70 ? 'block' : score >= 25 ? 'quarantine' : 'allow';
  return {
    product: 'Numina Sentinel', version: VERSION, source,
    input_sha256: createHash('sha256').update(text).digest('hex'),
    input_bytes: Buffer.byteLength(text),
    risk_score: score, verdict,
    action: verdict === 'block' ? 'Block action, alert owner, preserve receipt'
      : verdict === 'quarantine' ? 'Hold for owner approval, do not execute or send'
      : 'Allow, log receipt',
    findings,
    limits: 'Pattern/policy MVP. Not traditional malware antivirus. No 100% protection claim.',
  };
}

// Signed hash-chained receipt, ephemeral TEST key only.
export function createReceipt(report, prevHash = 'GENESIS') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const payload = { report, prev_hash: prevHash, key_label: 'EPHEMERAL_TEST_KEY_NOT_AUTHORITY_OR_GUARDIAN' };
  const canonical = JSON.stringify(payload);
  const digest = createHash('sha256').update(canonical).digest('hex');
  const signature = sign(null, Buffer.from(digest), privateKey).toString('base64');
  return { ...payload, receipt_sha256: digest, signature_b64: signature,
    public_key_spki_b64: publicKey.export({type:'spki',format:'der'}).toString('base64'),
    algorithm: 'Ed25519 over SHA-256 digest, test key' };
}
export function verifyReceipt(receipt) {
  const { receipt_sha256, signature_b64, public_key_spki_b64, algorithm, ...payload } = receipt;
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  if (digest !== receipt_sha256) return false;
  try {
    const { createPublicKey } = requireCrypto();
    return verify(null, Buffer.from(digest), createPublicKey({key:Buffer.from(public_key_spki_b64,'base64'),format:'der',type:'spki'}), Buffer.from(signature_b64,'base64'));
  } catch { return false; }
}
import { createPublicKey } from 'node:crypto';
function requireCrypto(){ return { createPublicKey }; }
