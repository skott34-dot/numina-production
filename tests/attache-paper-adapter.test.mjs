import test from "node:test";
import assert from "node:assert/strict";
import { TradingReadinessGate } from "../src/numina-trading-readiness-gate.js";
import { submitAttacheSignalPaper } from "../src/numina-attache-paper-adapter.js";

test("attache signal reaches paper gate only", () => {
  const now = 1_800_000_000_000;
  const gate = new TradingReadinessGate({ now: () => now });
  const receipt = submitAttacheSignalPaper(gate,
    { source: "attache", idempotencyKey: "attache-test-1", symbol: "BTC-USD", side: "buy", qtyUnits: 100_000_000, dayKey: "2026-12-24", planId: "test" },
    { symbol: "BTC-USD", priceCents: 50_000, quotedAtMs: now, source: "test" });
  assert.equal(receipt.paper, true);
  assert.equal(receipt.liveOrderPlaced, false);
  assert.equal(receipt.fundsMoved, false);
  assert.equal(receipt.type, "paper_fill_gated");
});
