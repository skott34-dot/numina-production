import test from "node:test";
import assert from "node:assert/strict";
import { TradingReadinessGate, walkForwardSplits, auditEnvNames, sha256Hex } from "../src/numina-trading-readiness-gate.js";

const T0 = 1_800_000_000_000;
const gate = () => new TradingReadinessGate({ now: () => T0 });
const quote = (over = {}) => ({ symbol: "BTC-USD", priceCents: 4_800_000, quotedAtMs: T0 - 1000, source: "test-mock", ...over });
const order = (over = {}) => ({ idempotencyKey: "k1", symbol: "BTC-USD", side: "buy", qtyUnits: 1_000_000, dayKey: "2026-12-24", rationale: "test", ...over });

test("live mode is not constructible, default deny", () => {
  assert.throws(() => new TradingReadinessGate({ config: { mode: "live" } }), /default deny/);
});
test("paper fill passes gate with signed receipt chain", () => {
  const g = gate(); const r = g.submitPaperOrder(order(), quote());
  assert.equal(r.type, "paper_fill_gated"); assert.equal(r.liveOrderPlaced, false);
  assert.equal(g.verifyChain().ok, true); assert.equal(g.account.verifyChain().ok, true);
});
test("duplicate idempotency key refused", () => {
  const g = gate(); g.submitPaperOrder(order(), quote());
  assert.match(g.submitPaperOrder(order(), quote()).reason, /duplicate/);
});
test("missing idempotency key refused", () => {
  assert.match(gate().submitPaperOrder(order({ idempotencyKey: "" }), quote()).reason, /idempotencyKey required/);
});
test("stale quote halts", () => {
  assert.match(gate().submitPaperOrder(order(), quote({ quotedAtMs: T0 - 120_000 })).reason, /stale data halt/);
});
test("future quote beyond skew refused", () => {
  assert.match(gate().submitPaperOrder(order(), quote({ quotedAtMs: T0 + 60_000 })).reason, /future/);
});
test("kill switch blocks paper and live, exact release only", () => {
  const g = gate(); g.engageKillSwitch("test");
  assert.match(g.submitPaperOrder(order(), quote()).reason, /kill switch/);
  assert.equal(g.releaseKillSwitch("please").type, "kill_switch_release_refused");
  g.releaseKillSwitch("RELEASE_KILL_SWITCH");
  assert.equal(g.submitPaperOrder(order(), quote()).type, "paper_fill_gated");
});
test("derivatives and SHIB refused", () => {
  const g = gate();
  assert.match(g.submitPaperOrder(order({ symbol: "BTC-PERP" }), quote({ symbol: "BTC-PERP" })).reason, /forbidden/);
  assert.match(g.submitPaperOrder(order({ symbol: "SHIB-USD", idempotencyKey: "k2" }), quote({ symbol: "SHIB-USD" })).reason, /forbidden/);
});
test("live intent refused without exact Samuel approval", () => {
  const r = gate().requestLiveIntent({ venue: "coinbase", symbol: "BTC-USD", side: "buy", dollarAmountCents: 500, orderType: "limit", limitPriceCents: 4_700_000 }, null);
  assert.equal(r.type, "live_intent_refused"); assert.match(r.reason, /default deny/);
});
test("live intent with bound approval is unexecuted and single use", () => {
  const g = gate();
  const terms = { venue: "coinbase", symbol: "BTC-USD", side: "buy", dollarAmountCents: 500, orderType: "limit", limitPriceCents: 4_700_000 };
  const termsHash = sha256Hex({ ...terms, qtyUnits: null });
  const approval = { approvedBy: "Samuel J. Kott", approvedAtMs: T0 - 1000, termsHash };
  const r = g.requestLiveIntent(terms, approval);
  assert.equal(r.type, "live_intent_unexecuted"); assert.equal(r.executed, false);
  assert.match(g.requestLiveIntent(terms, approval).reason, /already used/);
});
test("approval for different terms refused, expired refused", () => {
  const g = gate();
  const terms = { venue: "robinhood", symbol: "ETH-USD", side: "buy", dollarAmountCents: 500, orderType: "market" };
  assert.match(g.requestLiveIntent(terms, { approvedBy: "Samuel J. Kott", approvedAtMs: T0, termsHash: "nope" }).reason, /does not bind/);
  const termsHash = sha256Hex({ venue: "robinhood", symbol: "ETH-USD", side: "buy", qtyUnits: null, dollarAmountCents: 500, orderType: "market", limitPriceCents: null });
  assert.match(g.requestLiveIntent(terms, { approvedBy: "Samuel J. Kott", approvedAtMs: T0 - 999_999, termsHash }).reason, /expired/);
});
test("receipt tampering breaks chain and signature", () => {
  const g = gate(); g.submitPaperOrder(order(), quote());
  g.receipts[0].symbol = "ETH-USD";
  assert.equal(g.verifyChain().ok, false);
});
test("walk-forward splits have no lookahead overlap", () => {
  const s = walkForwardSplits(349);
  assert.ok(s.length >= 4);
  for (const x of s) assert.ok(x.trainEnd <= x.testStart && x.testEnd <= 349);
});
test("env audit flags credential names, values never read", () => {
  assert.equal(auditEnvNames({ PATH: "x" }).ok, true);
  assert.equal(auditEnvNames({ COINBASE_API_SECRET: "redacted-in-test" }).ok, false);
});
test("oversize paper order rejected by inner risk limits", () => {
  const r = gate().submitPaperOrder(order({ qtyUnits: 100_000_000 }), quote());
  assert.equal(r.type, "paper_rejected_gated");
});

import { readFileSync } from "node:fs";
test("integrated modules contain no execution or network wiring", () => {
  for (const f of ["../src/numina-trading-paper.js", "../src/numina-trading-readiness-gate.js"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /fetch\(|https?:\/\/|placeOrder|submitOrder|cancelOrder|WebSocket/);
  }
});
test("readiness report is paper only with verified chains", () => {
  const g = gate(); g.submitPaperOrder(order(), quote());
  const r = g.readinessReport();
  assert.equal(r.mode, "paper"); assert.equal(r.liveExecutionPath, false);
  assert.equal(r.chain.ok, true); assert.equal(r.paperChain.ok, true);
});
