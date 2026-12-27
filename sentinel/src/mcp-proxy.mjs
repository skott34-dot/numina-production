// Numina Sentinel MCP proxy: stdio JSON-RPC between agent and MCP server.
// Intercepts tools/call, scans, applies policy. Allow forwards; quarantine holds
// in approval queue without forwarding; block returns JSON-RPC error without forwarding.
// Local stdio only. Blocked/held calls are never executed by the proxy.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { scanToolCall, createReceipt } from './scanner.mjs';
import { loadPolicy, evaluatePolicy, DEFAULT_POLICY } from './policy.mjs';
import { ApprovalQueue } from './approval-queue.mjs';

const rank = { allow: 0, quarantine: 1, block: 2 };
const worse = (a, b) => rank[a] >= rank[b] ? a : b;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export class SentinelMcpProxy {
  constructor({ policy = structuredClone(DEFAULT_POLICY), queuePath = null, receiptPath = null } = {}) {
    this.policy = policy;
    this.queue = new ApprovalQueue(queuePath);
    this.receiptPath = receiptPath;
    this.prevHash = 'GENESIS';
    this.state = { cumulative_amount: 0, forwarded: 0, blocked: 0, quarantined: 0 };
    this.receipts = [];
  }

  recordReceipt(report, extra) {
    const receipt = createReceipt({ ...report, proxy: extra }, this.prevHash);
    this.prevHash = receipt.receipt_sha256;
    this.receipts.push(receipt);
    if (this.receiptPath) {
      mkdirSync(dirname(this.receiptPath), { recursive: true });
      appendFileSync(this.receiptPath, JSON.stringify(receipt) + '\n');
    }
    return receipt;
  }

  errorResponse(id, code, message, data) {
    return { jsonrpc: '2.0', id: id ?? null, error: { code, message, data } };
  }

  // forward: async (msg) => response object (mock in tests, child stdio in CLI)
  async handleMessage(msg, forward) {
    if (!msg || msg.method !== 'tools/call') {
      return forward ? forward(msg) : null; // pass-through initialize, tools/list, notifications
    }
    const tool = String(msg.params?.name ?? 'unknown');
    const args = msg.params?.arguments ?? {};
    const report = scanToolCall({ tool, args });
    const pol = evaluatePolicy(this.policy, tool, args, this.state);
    const verdict = worse(report.verdict, pol.verdict);
    const detail = { tool, scanner_verdict: report.verdict, policy_verdict: pol.verdict,
      policy_reasons: pol.reasons, risk_score: report.risk_score, amount: pol.amount };

    if (verdict === 'block') {
      this.state.blocked++;
      const receipt = this.recordReceipt(report, { ...detail, decision: 'block', forwarded: false });
      return this.errorResponse(msg.id, -32002, 'Numina Sentinel blocked this tool call',
        { verdict, risk_score: report.risk_score, findings: report.findings.map(f => f.id),
          policy_reasons: pol.reasons, receipt_sha256: receipt.receipt_sha256 });
    }

    if (verdict === 'quarantine') {
      const item = this.queue.enqueue({ tool, arguments: args, request_id: msg.id ?? null,
        risk_score: report.risk_score, findings: report.findings.map(f => f.id), policy_reasons: pol.reasons });
      this.state.quarantined++;
      // Optional wait for owner decision in queue file.
      const waitMs = this.policy.approval_wait_ms || 0;
      if (waitMs > 0) {
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
          await sleep(this.policy.approval_poll_ms || 50);
          const cur = this.queue.get(item.id);
          if (cur?.status === 'approved') {
            return this.forwardApproved(msg, forward, report, detail, item.id);
          }
          if (cur?.status === 'rejected') break;
        }
      }
      const receipt = this.recordReceipt(report, { ...detail, decision: 'quarantine', forwarded: false, approval_id: item.id });
      return this.errorResponse(msg.id, -32001, 'Numina Sentinel quarantined this tool call for owner approval',
        { verdict, approval_id: item.id, risk_score: report.risk_score,
          findings: report.findings.map(f => f.id), policy_reasons: pol.reasons,
          receipt_sha256: receipt.receipt_sha256 });
    }

    return this.forwardApproved(msg, forward, report, detail, null);
  }

  async forwardApproved(msg, forward, report, detail, approvalId) {
    if (detail.amount !== null && detail.amount !== undefined) this.state.cumulative_amount += detail.amount;
    this.state.forwarded++;
    const receipt = this.recordReceipt(report, { ...detail, decision: 'allow', forwarded: true, approval_id: approvalId });
    const response = await forward(msg);
    return response;
  }

  // Owner approves a held item later; caller supplies forward to the real server.
  async approveAndForward(approvalId, forward) {
    const item = this.queue.decide(approvalId, 'approved');
    const msg = { jsonrpc: '2.0', id: item.request_id, method: 'tools/call',
      params: { name: item.tool, arguments: item.arguments } };
    const report = scanToolCall({ tool: item.tool, args: item.arguments });
    // Owner approval overrides quarantine, never a scanner block.
    if (report.verdict === 'block') throw new Error('owner approval cannot override scanner block');
    const pol = evaluatePolicy(this.policy, item.tool, item.arguments, this.state);
    return this.forwardApproved(msg, forward, report,
      { tool: item.tool, scanner_verdict: report.verdict, policy_verdict: pol.verdict,
        policy_reasons: pol.reasons, risk_score: report.risk_score, amount: pol.amount }, approvalId);
  }
}

// CLI: node src/mcp-proxy.mjs --policy policy.json --queue queue.json --receipts receipts.jsonl -- <server cmd...>
async function main() {
  const argv = process.argv.slice(2);
  const sep = argv.indexOf('--');
  const opts = sep >= 0 ? argv.slice(0, sep) : argv;
  const serverCmd = sep >= 0 ? argv.slice(sep + 1) : [];
  const get = (flag) => { const i = opts.indexOf(flag); return i >= 0 ? opts[i + 1] : null; };
  if (!serverCmd.length) { console.error('usage: mcp-proxy.mjs [--policy f] [--queue f] [--receipts f] -- <mcp server command>'); process.exit(1); }
  const proxy = new SentinelMcpProxy({
    policy: loadPolicy(get('--policy')),
    queuePath: get('--queue') || 'sentinel-approval-queue.json',
    receiptPath: get('--receipts') || 'sentinel-receipts.jsonl',
  });
  const child = spawn(serverCmd[0], serverCmd.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map(); // id -> resolve
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    } catch { /* relay raw */ }
    process.stdout.write(line + '\n');
  });
  const forward = (msg) => new Promise((resolve) => {
    if (msg.id === undefined || msg.id === null) { child.stdin.write(JSON.stringify(msg) + '\n'); resolve(null); return; }
    pending.set(msg.id, resolve);
    child.stdin.write(JSON.stringify(msg) + '\n');
  });
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); }
    catch { process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id:null, error:{code:-32700,message:'parse error'} }) + '\n'); continue; }
    const response = await proxy.handleMessage(msg, forward);
    if (response) process.stdout.write(JSON.stringify(response) + '\n');
  }
  child.stdin.end();
}
if (import.meta.url === `file://${process.argv[1]}`) main();
