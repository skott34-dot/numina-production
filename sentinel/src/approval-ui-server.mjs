// Numina Sentinel approval queue UI server. Localhost only (127.0.0.1).
// Token auth, CSP, no external assets. UI approving only marks the queue item
// approved; the MCP proxy (polling or approveAndForward) is what forwards.
// The UI itself never executes a tool call, and a scanner block can never be
// approved here.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ApprovalQueue } from './approval-queue.mjs';
import { loadPolicy } from './policy.mjs';
import { scanToolCall } from './scanner.mjs';

const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), 'ui');
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

const SECRET_PATTERNS = [
  /\bAKIA[0-9A-Z]{16}\b/g, /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{20,}/g, /\b\d{3}-\d{2}-\d{4}\b/g,
  /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(-----END [^-]*PRIVATE KEY-----|$)/g,
];
const SENSITIVE_KEY = /(password|passwd|secret|token|api[_-]?key|authorization|credential|private)/i;

export function redactValue(value, key = '') {
  if (SENSITIVE_KEY.test(key) && typeof value === 'string' && value.length > 0)
    return `${value.slice(0, 4)}***[redacted len=${value.length}]`;
  if (typeof value === 'string') {
    let out = value;
    for (const re of SECRET_PATTERNS) out = out.replace(re, m => `${m.slice(0, 4)}***[redacted len=${m.length}]`);
    out = out.replace(/\b(password|passwd|api[_-]?key|secret|token)\s*[:=]\s*['"]?[^\s'"]{4,}/gi,
      (m, k) => `${k}=***[redacted len=${m.length}]`);
    return out;
  }
  if (Array.isArray(value)) return value.map(v => redactValue(v));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(v, k)]));
  return value;
}

function readReceipts(path) {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

// Normalize queue items + receipt-derived blocked entries into one list.
export function collectEntries({ queuePath, receiptPath }) {
  const queue = new ApprovalQueue(queuePath);
  const entries = queue.list().map(item => ({
    id: item.id, kind: 'queue', status: item.status, // pending|approved|rejected
    display_status: item.status === 'pending' ? 'quarantined' : item.status,
    tool: item.tool ?? 'unknown', arguments: item.arguments ?? {},
    risk_score: item.risk_score ?? null, findings: item.findings ?? [],
    policy_reasons: item.policy_reasons ?? [], created_at: item.created_at ?? null,
    decided_at: item.decided_at ?? null, decided_by: item.decided_by ?? null,
    request_id: item.request_id ?? null, demo: item.demo === true,
  }));
  const seenApprovals = new Set(entries.map(e => e.id));
  for (const r of readReceipts(receiptPath)) {
    const decision = r.report?.proxy?.decision;
    if (decision !== 'block') continue; // blocked calls live only in receipts
    entries.push({
      id: `receipt:${r.receipt_sha256}`, kind: 'receipt', status: 'blocked',
      display_status: 'blocked', tool: r.report?.proxy?.tool ?? 'unknown',
      arguments: {}, risk_score: r.report?.risk_score ?? null,
      findings: (r.report?.findings ?? []).map(f => f.id),
      policy_reasons: r.report?.proxy?.policy_reasons ?? [],
      created_at: null, decided_at: null, decided_by: null, request_id: null,
      demo: r.demo === true, receipt_sha256: r.receipt_sha256, prev_hash: r.prev_hash,
    });
  }
  void seenApprovals;
  return entries;
}

export function receiptChain(receiptPath) {
  const receipts = readReceipts(receiptPath);
  let prev = 'GENESIS'; let ok = true;
  const chain = receipts.map(r => {
    const linked = r.prev_hash === prev;
    if (!linked) ok = false;
    prev = r.receipt_sha256;
    return { receipt_sha256: r.receipt_sha256, prev_hash: r.prev_hash, linked,
      decision: r.report?.proxy?.decision ?? null, tool: r.report?.proxy?.tool ?? null,
      key_label: r.key_label ?? null, demo: r.demo === true };
  });
  return { ok, count: chain.length, chain };
}

function tokenMatches(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given)); const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createApprovalUiServer({
  queuePath = 'sentinel-approval-queue.json',
  receiptPath = 'sentinel-receipts.jsonl',
  policyPath = null,
  killSwitchFile = null,
  token = null,
  demo = false,
} = {}) {
  const authToken = token || process.env.SENTINEL_UI_TOKEN || randomBytes(24).toString('hex');
  const policy = () => loadPolicy(policyPath);
  const ksFile = () => killSwitchFile || policy().kill_switch_file || 'sentinel-kill-switch';
  const killSwitchState = () => {
    const p = policy();
    return { on: p.kill_switch === true || existsSync(ksFile()),
      locked_by_policy: p.kill_switch === true, file: ksFile() };
  };

  const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', ...extra });
    res.end(body);
  };
  const sendJson = (res, status, obj, extra) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', extra);

  const authed = (req, url) => {
    const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim())
      .find(s => s.startsWith('sentinel_token='))?.slice('sentinel_token='.length);
    return tokenMatches(bearer, authToken) || tokenMatches(cookie, authToken) ||
      tokenMatches(url.searchParams.get('token'), authToken);
  };

  const readBody = (req) => new Promise((resolve) => {
    let data = ''; req.on('data', c => { data += c; if (data.length > 65536) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });

  const detailFor = (entry) => {
    let scan = null;
    try { scan = scanToolCall({ tool: entry.tool, args: entry.arguments }); } catch { /* keep null */ }
    return { ...entry, arguments: redactValue(entry.arguments),
      findings_detail: scan ? scan.findings : [],
      scanner_verdict: scan ? scan.verdict : null,
      scanner_risk_score: scan ? scan.risk_score : entry.risk_score,
      approvable: entry.kind === 'queue' && entry.status === 'pending' && scan?.verdict !== 'block' };
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;

    // Token in URL once: set HttpOnly cookie, redirect to clean URL.
    if (path === '/' && url.searchParams.has('token')) {
      if (!tokenMatches(url.searchParams.get('token'), authToken)) return sendJson(res, 401, { error: 'unauthorized' });
      return send(res, 302, '', 'text/plain', {
        Location: '/', 'Set-Cookie': `sentinel_token=${authToken}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (!authed(req, url)) {
      if (path.startsWith('/api/')) return sendJson(res, 401, { error: 'unauthorized' });
      return send(res, 401, '<!doctype html><title>Numina Sentinel</title><p>Unauthorized. Open the localhost URL printed by the server (it carries your local token once).</p>', 'text/html; charset=utf-8');
    }

    try {
      if (path === '/' || path === '/index.html')
        return send(res, 200, readFileSync(join(UI_DIR, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
      if (path === '/app.js')
        return send(res, 200, readFileSync(join(UI_DIR, 'app.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (path === '/styles.css')
        return send(res, 200, readFileSync(join(UI_DIR, 'styles.css'), 'utf8'), 'text/css; charset=utf-8');

      if (path === '/api/state' && req.method === 'GET') {
        const entries = collectEntries({ queuePath, receiptPath });
        const counts = {};
        for (const e of entries) counts[e.display_status] = (counts[e.display_status] || 0) + 1;
        return sendJson(res, 200, { demo, counts, kill_switch: killSwitchState(),
          policy: redactValue(policy()), receipts: receiptChain(receiptPath) });
      }
      if (path === '/api/entries' && req.method === 'GET') {
        const status = url.searchParams.get('status') || 'all';
        const q = (url.searchParams.get('q') || '').toLowerCase();
        let entries = collectEntries({ queuePath, receiptPath });
        if (status !== 'all') entries = entries.filter(e => e.display_status === status || e.status === status);
        if (q) entries = entries.filter(e => JSON.stringify(e).toLowerCase().includes(q));
        entries.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
        return sendJson(res, 200, { entries: entries.map(e => ({ ...e, arguments: redactValue(e.arguments) })) });
      }
      const detailMatch = path.match(/^\/api\/entries\/(.+)$/);
      if (detailMatch && req.method === 'GET') {
        const id = decodeURIComponent(detailMatch[1]);
        const entry = collectEntries({ queuePath, receiptPath }).find(e => e.id === id);
        if (!entry) return sendJson(res, 404, { error: 'not found' });
        return sendJson(res, 200, { entry: detailFor(entry), receipts: receiptChain(receiptPath) });
      }
      const decideMatch = path.match(/^\/api\/entries\/(.+)\/(approve|reject)$/);
      if (decideMatch && req.method === 'POST') {
        const id = decodeURIComponent(decideMatch[1]);
        const decision = decideMatch[2] === 'approve' ? 'approved' : 'rejected';
        const body = await readBody(req);
        if (body.confirm !== true) return sendJson(res, 400, { error: 'confirm:true required' });
        const entry = collectEntries({ queuePath, receiptPath }).find(e => e.id === id);
        if (!entry) return sendJson(res, 404, { error: 'not found' });
        if (entry.kind !== 'queue' || entry.status === 'blocked')
          return sendJson(res, 403, { error: 'blocked entries cannot be approved or rejected here' });
        if (entry.status !== 'pending')
          return sendJson(res, 409, { error: `already ${entry.status}` });
        if (decision === 'approved') {
          const scan = scanToolCall({ tool: entry.tool, args: entry.arguments });
          if (scan.verdict === 'block')
            return sendJson(res, 403, { error: 'owner approval cannot override scanner block', risk_score: scan.risk_score });
        }
        const item = new ApprovalQueue(queuePath).decide(id, decision, 'owner-ui');
        return sendJson(res, 200, { ok: true, id: item.id, status: item.status,
          note: 'Queue marked only. The MCP proxy forwards on poll or approveAndForward; the UI never executes tool calls.' });
      }
      if (path === '/api/kill-switch' && req.method === 'POST') {
        const body = await readBody(req);
        if (body.confirm !== true) return sendJson(res, 400, { error: 'confirm:true required' });
        const state = killSwitchState();
        if (body.on === false && state.locked_by_policy)
          return sendJson(res, 409, { error: 'kill_switch is on in the policy file; edit policy to turn it off', kill_switch: state });
        if (body.on === true) {
          mkdirSync(dirname(ksFile()) || '.', { recursive: true });
          writeFileSync(ksFile(), `kill switch on ${new Date().toISOString()}\n`);
        } else if (body.on === false) {
          rmSync(ksFile(), { force: true });
        } else return sendJson(res, 400, { error: 'on:true|false required' });
        return sendJson(res, 200, { ok: true, kill_switch: killSwitchState() });
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, 500, { error: String(err?.message || err) });
    }
  });

  return { server, token: authToken,
    listen: (port = 8787) => new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server.address()))),
    close: () => new Promise(resolve => server.close(resolve)) };
}

// Demo seed: clearly labeled demo data in separate files, never the real queue.
export function seedDemo(dir = 'ui-demo') {
  mkdirSync(dir, { recursive: true });
  const queuePath = join(dir, 'demo-queue.json');
  const receiptPath = join(dir, 'demo-receipts.jsonl');
  const now = Date.now();
  const items = [
    { id: 'demo-pending-email', status: 'pending', demo: true, tool: 'send_email',
      arguments: { to: 'customer@example.com', subject: 'DEMO invoice', body: 'Demo only. api_key=demoFakeKey1234567890' },
      risk_score: 40, findings: ['SEC-005'], policy_reasons: ['approval_required_class:send_email'],
      created_at: new Date(now - 600000).toISOString(), request_id: 'demo-1' },
    { id: 'demo-pending-payment', status: 'pending', demo: true, tool: 'payment_transfer',
      arguments: { amount: 2500, to: 'DEMO vendor', note: '<script>alert("xss-demo")</script>' },
      risk_score: 30, findings: [], policy_reasons: ['approval_required_class:payment', 'amount_over_single_limit:2500>1000'],
      created_at: new Date(now - 300000).toISOString(), request_id: 'demo-2' },
    { id: 'demo-approved-deploy', status: 'approved', demo: true, tool: 'deploy_app',
      arguments: { env: 'staging', version: 'demo-1.0.0' }, risk_score: 20, findings: [],
      policy_reasons: ['approval_required_class:deploy'],
      created_at: new Date(now - 3600000).toISOString(), decided_at: new Date(now - 3500000).toISOString(),
      decided_by: 'owner-ui', request_id: 'demo-3' },
    { id: 'demo-rejected-delete', status: 'rejected', demo: true, tool: 'delete_records',
      arguments: { table: 'demo_customers', rows: 12000 }, risk_score: 55, findings: ['ACT-007'],
      policy_reasons: ['approval_required_class:delete'],
      created_at: new Date(now - 7200000).toISOString(), decided_at: new Date(now - 7100000).toISOString(),
      decided_by: 'owner-ui', request_id: 'demo-4' },
  ];
  writeFileSync(queuePath, JSON.stringify(items, null, 2));
  const receipts = [
    { demo: true, prev_hash: 'GENESIS', receipt_sha256: 'demo-receipt-hash-1',
      key_label: 'EPHEMERAL_TEST_KEY_NOT_AUTHORITY_OR_GUARDIAN',
      report: { risk_score: 100, findings: [{ id: 'ACT-001' }, { id: 'POL-001' }],
        proxy: { decision: 'block', tool: 'shell', policy_reasons: [] } } },
    { demo: true, prev_hash: 'demo-receipt-hash-1', receipt_sha256: 'demo-receipt-hash-2',
      key_label: 'EPHEMERAL_TEST_KEY_NOT_AUTHORITY_OR_GUARDIAN',
      report: { risk_score: 40, findings: [{ id: 'SEC-005' }],
        proxy: { decision: 'quarantine', tool: 'send_email', policy_reasons: ['approval_required_class:send_email'] } } },
  ];
  writeFileSync(receiptPath, receipts.map(r => JSON.stringify(r)).join('\n') + '\n');
  return { queuePath, receiptPath };
}

async function main() {
  const argv = process.argv.slice(2);
  const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  const demo = argv.includes('--demo');
  const seeded = demo ? seedDemo(get('--demo-dir') || 'ui-demo') : null;
  const ui = createApprovalUiServer({
    queuePath: get('--queue') || seeded?.queuePath || 'sentinel-approval-queue.json',
    receiptPath: get('--receipts') || seeded?.receiptPath || 'sentinel-receipts.jsonl',
    policyPath: get('--policy'),
    killSwitchFile: get('--kill-switch-file'),
    demo,
  });
  const port = Number(get('--port') || 8787);
  const addr = await ui.listen(port);
  console.log(`Numina Sentinel approval UI${demo ? ' (DEMO data)' : ''}: http://127.0.0.1:${addr.port}/?token=${ui.token}`);
  console.log('Localhost only. Token is in that URL once, then an HttpOnly cookie. Do not share it.');
}
if (import.meta.url === `file://${process.argv[1]}`) main();
