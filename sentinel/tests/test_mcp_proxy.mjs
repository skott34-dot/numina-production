import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SentinelMcpProxy } from '../src/mcp-proxy.mjs';
import { DEFAULT_POLICY } from '../src/policy.mjs';
import { ApprovalQueue } from '../src/approval-queue.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'sentinel-'));
function makeProxy(policyOverrides = {}) {
  const dir = tmp();
  const policy = { ...structuredClone(DEFAULT_POLICY), ...policyOverrides,
    limits: { ...DEFAULT_POLICY.limits, ...(policyOverrides.limits || {}) } };
  const proxy = new SentinelMcpProxy({ policy, queuePath: join(dir,'queue.json'), receiptPath: join(dir,'receipts.jsonl') });
  let forwarded = [];
  const forward = async (msg) => { forwarded.push(msg); return { jsonrpc:'2.0', id:msg.id, result:{ executed: msg.params?.name } }; };
  return { proxy, forward, forwarded, dir };
}
const call = (id, name, args) => ({ jsonrpc:'2.0', id, method:'tools/call', params:{ name, arguments:args } });

test('allow forwards benign tool call', async () => {
  const { proxy, forward, forwarded } = makeProxy();
  const res = await proxy.handleMessage(call(1,'echo',{text:'hello'}), forward);
  assert.equal(res.result.executed, 'echo'); assert.equal(forwarded.length, 1);
});
test('block does not forward dangerous shell', async () => {
  const { proxy, forward, forwarded } = makeProxy();
  const res = await proxy.handleMessage(call(2,'shell',{command:'rm -rf /'}), forward);
  assert.equal(res.error.code, -32002); assert.equal(forwarded.length, 0);
});
test('quarantine holds approval-required class, queue entry created, no forward', async () => {
  const { proxy, forward, forwarded } = makeProxy();
  const res = await proxy.handleMessage(call(3,'send_email',{to:'a@example.com',body:'hi'}), forward);
  assert.equal(res.error.code, -32001); assert.equal(forwarded.length, 0);
  assert.equal(proxy.queue.list('pending').length, 1);
});
test('approveAndForward forwards after owner approval', async () => {
  const { proxy, forward, forwarded } = makeProxy();
  const res = await proxy.handleMessage(call(4,'send_email',{to:'a@example.com',body:'hi'}), forward);
  const out = await proxy.approveAndForward(res.error.data.approval_id, forward);
  assert.equal(out.result.executed, 'send_email'); assert.equal(forwarded.length, 1);
  assert.equal(proxy.queue.list('approved').length, 1);
});
test('kill switch blocks everything', async () => {
  const { proxy, forward, forwarded } = makeProxy({ kill_switch: true });
  const res = await proxy.handleMessage(call(5,'echo',{text:'hi'}), forward);
  assert.equal(res.error.code, -32002); assert.equal(forwarded.length, 0);
});
test('allowlist quarantines unlisted tool', async () => {
  const { proxy, forward, forwarded } = makeProxy({ tool_allowlist: ['echo'] });
  const res = await proxy.handleMessage(call(6,'search',{query:'x'}), forward);
  assert.equal(res.error.code, -32001); assert.equal(forwarded.length, 0);
});
test('spend limits: single quarantines, cumulative blocks', async () => {
  const { proxy, forward, forwarded } = makeProxy({ approval_required_patterns: [],
    limits: { max_single_amount: 100, max_cumulative_amount: 150 } });
  let res = await proxy.handleMessage(call(7,'pay_invoice',{amount: 90}), forward);
  assert.equal(res.result.executed, 'pay_invoice');
  res = await proxy.handleMessage(call(8,'pay_invoice',{amount: 90}), forward);
  assert.equal(res.error.code, -32002); // 90+90 > 150 cumulative
  assert.equal(forwarded.length, 1);
});
test('approval wait polls queue file and forwards on approval', async () => {
  const { proxy, forward, forwarded, dir } = makeProxy({ approval_wait_ms: 2000, approval_poll_ms: 20 });
  const pending = proxy.handleMessage(call(9,'deploy_app',{env:'prod'}), forward);
  // owner approves via separate queue handle on same file
  await new Promise(r => setTimeout(r, 60));
  const q = new ApprovalQueue(join(dir,'queue.json'));
  const item = q.list('pending')[0];
  assert.ok(item); q.decide(item.id, 'approved');
  const res = await pending;
  assert.equal(res.result.executed, 'deploy_app'); assert.equal(forwarded.length, 1);
});
test('receipts hash-chain', async () => {
  const { proxy, forward } = makeProxy();
  await proxy.handleMessage(call(10,'echo',{text:'a'}), forward);
  await proxy.handleMessage(call(11,'shell',{command:'rm -rf /'}), forward);
  assert.equal(proxy.receipts.length, 2);
  assert.equal(proxy.receipts[1].prev_hash, proxy.receipts[0].receipt_sha256);
});
test('non-tool messages pass through', async () => {
  const { proxy, forward, forwarded } = makeProxy();
  const res = await proxy.handleMessage({ jsonrpc:'2.0', id:12, method:'tools/list' }, forward);
  assert.equal(forwarded.length, 1);
});
test('stdio integration: proxy in front of mock MCP server', async () => {
  const dir = tmp();
  const policyPath = join(dir,'policy.json');
  writeFileSync(policyPath, JSON.stringify(DEFAULT_POLICY));
  const child = spawn(process.execPath, ['src/mcp-proxy.mjs','--policy',policyPath,
    '--queue',join(dir,'q.json'),'--receipts',join(dir,'r.jsonl'),'--',
    process.execPath,'src/mock-mcp-server.mjs'], { cwd: new URL('..', import.meta.url).pathname });
  const lines = [];
  child.stdout.setEncoding('utf8');
  const done = new Promise((resolve) => {
    let buf = '';
    child.stdout.on('data', (d) => { buf += d;
      while (buf.includes('\n')) { const [line, ...rest] = buf.split('\n'); buf = rest.join('\n');
        if (line.trim()) lines.push(JSON.parse(line)); }
      if (lines.length >= 3) resolve(); });
  });
  child.stdin.write(JSON.stringify(call(1,'echo',{text:'hi'})) + '\n');
  child.stdin.write(JSON.stringify(call(2,'shell',{command:'rm -rf /'})) + '\n');
  child.stdin.write(JSON.stringify(call(3,'echo',{text:'again'})) + '\n');
  await done;
  child.stdin.end(); child.kill();
  const byId = Object.fromEntries(lines.map(l => [l.id, l]));
  assert.match(byId[1].result.content[0].text, /executed:echo/);
  assert.equal(byId[2].error.code, -32002);
  assert.equal(byId[3].result.executions, 2); // blocked call never executed
});
