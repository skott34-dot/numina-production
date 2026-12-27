import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApprovalUiServer, seedDemo, escapeHtml, redactValue } from '../src/approval-ui-server.mjs';
import { ApprovalQueue } from '../src/approval-queue.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sentinel-ui-'));
const seeded = seedDemo(join(dir, 'demo'));
const killFile = join(dir, 'kill-switch');
let ui, base;
const H = () => ({ Authorization: `Bearer ${ui.token}`, 'Content-Type': 'application/json' });

before(async () => {
  ui = createApprovalUiServer({ queuePath: seeded.queuePath, receiptPath: seeded.receiptPath,
    killSwitchFile: killFile, demo: true });
  const addr = await ui.listen(0);
  assert.equal(addr.address, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => { await ui.close(); });

test('auth required: API and page refuse without token', async () => {
  assert.equal((await fetch(`${base}/api/state`)).status, 401);
  assert.equal((await fetch(`${base}/`)).status, 401);
  assert.equal((await fetch(`${base}/api/state`, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
});

test('token URL sets cookie and redirects clean; CSP present', async () => {
  const res = await fetch(`${base}/?token=${ui.token}`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('set-cookie'), /HttpOnly/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  const page = await fetch(`${base}/`, { headers: H() });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Numina Sentinel/);
  assert.doesNotMatch(html, /https?:\/\//); // no external assets
});

test('list, filter, search, demo labeled, secrets redacted', async () => {
  const all = await (await fetch(`${base}/api/entries`, { headers: H() })).json();
  assert.ok(all.entries.length >= 5);
  assert.ok(all.entries.every(e => e.demo === true));
  const blocked = await (await fetch(`${base}/api/entries?status=blocked`, { headers: H() })).json();
  assert.equal(blocked.entries.length, 1);
  assert.equal(blocked.entries[0].tool, 'shell');
  const found = await (await fetch(`${base}/api/entries?q=payment_transfer`, { headers: H() })).json();
  assert.equal(found.entries.length, 1);
  const detail = await (await fetch(`${base}/api/entries/demo-pending-email`, { headers: H() })).json();
  assert.doesNotMatch(JSON.stringify(detail.entry.arguments), /demoFakeKey1234567890/);
  assert.match(JSON.stringify(detail.entry.arguments), /redacted/);
  assert.equal(detail.entry.approvable, true);
  assert.equal(detail.receipts.ok, true);
});

test('XSS payload stays data: escaped helper, client uses textContent, no innerHTML', async () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  const appJs = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');
  assert.match(appJs, /textContent/);
  assert.doesNotMatch(appJs, /innerHTML/);
  const detail = await (await fetch(`${base}/api/entries/demo-pending-payment`, { headers: H() })).json();
  assert.match(JSON.stringify(detail.entry.arguments), /xss-demo/); // JSON data, rendered via textContent
  assert.deepEqual(redactValue({ api_key: 'supersecretvalue' }), { api_key: 'supe***[redacted len=16]' });
});

test('approve and reject transitions require confirm and persist', async () => {
  let res = await fetch(`${base}/api/entries/demo-pending-payment/approve`,
    { method: 'POST', headers: H(), body: '{}' });
  assert.equal(res.status, 400);
  res = await fetch(`${base}/api/entries/demo-pending-payment/approve`,
    { method: 'POST', headers: H(), body: JSON.stringify({ confirm: true }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'approved');
  res = await fetch(`${base}/api/entries/demo-pending-payment/reject`,
    { method: 'POST', headers: H(), body: JSON.stringify({ confirm: true }) });
  assert.equal(res.status, 409); // already decided
  res = await fetch(`${base}/api/entries/demo-pending-email/reject`,
    { method: 'POST', headers: H(), body: JSON.stringify({ confirm: true }) });
  assert.equal((await res.json()).status, 'rejected');
  const q = new ApprovalQueue(seeded.queuePath);
  assert.equal(q.get('demo-pending-payment').status, 'approved');
  assert.equal(q.get('demo-pending-email').decided_by, 'owner-ui');
});

test('blocked cannot approve: receipt entry and scanner-block queue entry', async () => {
  const blocked = await (await fetch(`${base}/api/entries?status=blocked`, { headers: H() })).json();
  let res = await fetch(`${base}/api/entries/${encodeURIComponent(blocked.entries[0].id)}/approve`,
    { method: 'POST', headers: H(), body: JSON.stringify({ confirm: true }) });
  assert.equal(res.status, 403);
  // Even if a dangerous call somehow sits pending in the queue, rescan refuses.
  const q = new ApprovalQueue(seeded.queuePath);
  const item = q.enqueue({ tool: 'shell', arguments: { command: 'rm -rf /' }, demo: true });
  res = await fetch(`${base}/api/entries/${item.id}/approve`,
    { method: 'POST', headers: H(), body: JSON.stringify({ confirm: true }) });
  assert.equal(res.status, 403);
  assert.equal(q.get(item.id).status, 'pending');
});

test('kill switch toggle creates and removes file, state reflects it', async () => {
  let res = await fetch(`${base}/api/kill-switch`,
    { method: 'POST', headers: H(), body: JSON.stringify({ on: true, confirm: true }) });
  assert.equal((await res.json()).kill_switch.on, true);
  assert.ok(existsSync(killFile));
  let state = await (await fetch(`${base}/api/state`, { headers: H() })).json();
  assert.equal(state.kill_switch.on, true);
  assert.equal(state.demo, true);
  res = await fetch(`${base}/api/kill-switch`,
    { method: 'POST', headers: H(), body: JSON.stringify({ on: false, confirm: true }) });
  assert.equal((await res.json()).kill_switch.on, false);
  assert.ok(!existsSync(killFile));
});
