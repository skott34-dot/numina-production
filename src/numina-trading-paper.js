// Numina paper-trading practice module.
// PAPER ONLY. This file contains no live-order execution path, no credential
// handling, and no network calls. Prices are injected by the caller (for
// example from a read-only Coinbase price read). Simulated fills never move
// funds and never touch a real account.
//
// Money is integer cents. Quantity is integer 1e-8 units. Prices are integer
// cents per whole unit. This keeps ledger math exact and auditable.

import { createHash } from "node:crypto";

export const QTY_SCALE = 100_000_000n;

export const DEFAULT_RISK = Object.freeze({
  startingCashCents: 1_000_000, // $10,000 paper
  maxOrderNotionalCents: 100_000, // $1,000 per simulated order
  maxPositionPctEquity: 20, // one symbol at most 20% of equity
  maxDailyLossPct: 2, // halt new buys after -2% day equity
  maxDrawdownPct: 10, // halt all trading after -10% from peak equity
  maxTradesPerDay: 20,
  feeBps: 60, // 0.60% assumed taker fee, configurable
  slippageBps: 10, // 0.10% adverse slippage assumption
  allowedSymbols: Object.freeze(["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "ADA-USD"]),
});

const FORBIDDEN = /(PERP|FUTURE|FUT-|LEVER|MARGIN|SHORT|OPTION|SWAP)/i;

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
}

export function hashReceiptBody(body) {
  return createHash("sha256").update(canonical(body)).digest("hex");
}

function notionalCents(qtyUnits, priceCents) {
  // qtyUnits (1e-8) * priceCents / 1e8, rounded to nearest cent.
  const raw = BigInt(qtyUnits) * BigInt(priceCents);
  const rounded = (raw + QTY_SCALE / 2n) / QTY_SCALE;
  return Number(rounded);
}

export class PaperTradingAccount {
  constructor(risk = {}) {
    this.risk = { ...DEFAULT_RISK, ...risk };
    this.cashCents = this.risk.startingCashCents;
    this.positions = new Map(); // symbol -> { qtyUnits:Number, avgCostCents:Number }
    this.receipts = [];
    this.lastHash = "GENESIS";
    this.peakEquityCents = this.cashCents;
    this.dayKey = null;
    this.dayStartEquityCents = this.cashCents;
    this.tradesToday = 0;
    this.halted = null; // string reason once halted
    this.realizedPnlCents = 0;
    this.seq = 0;
  }

  #receipt(type, fields) {
    const body = {
      seq: ++this.seq,
      type,
      paper: true,
      liveOrderPlaced: false,
      fundsMoved: false,
      prevHash: this.lastHash,
      ...fields,
    };
    const hash = hashReceiptBody(body);
    const receipt = { ...body, hash };
    this.receipts.push(receipt);
    this.lastHash = hash;
    return receipt;
  }

  verifyChain() {
    let prev = "GENESIS";
    for (const r of this.receipts) {
      const { hash, ...body } = r;
      if (body.prevHash !== prev) return { ok: false, atSeq: r.seq, reason: "prevHash mismatch" };
      if (hashReceiptBody(body) !== hash) return { ok: false, atSeq: r.seq, reason: "hash mismatch" };
      prev = hash;
    }
    return { ok: true, receipts: this.receipts.length, head: prev };
  }

  equityCents(priceCentsBySymbol = {}) {
    let total = this.cashCents;
    for (const [symbol, pos] of this.positions) {
      const px = priceCentsBySymbol[symbol] ?? pos.avgCostCents;
      total += notionalCents(pos.qtyUnits, px);
    }
    return total;
  }

  #rollDay(dayKey, priceCentsBySymbol) {
    if (this.dayKey !== dayKey) {
      this.dayKey = dayKey;
      this.tradesToday = 0;
      this.dayStartEquityCents = this.equityCents(priceCentsBySymbol);
    }
  }

  #checkHalts(priceCentsBySymbol) {
    const equity = this.equityCents(priceCentsBySymbol);
    if (equity > this.peakEquityCents) this.peakEquityCents = equity;
    const drawdownPct = ((this.peakEquityCents - equity) / this.peakEquityCents) * 100;
    if (drawdownPct >= this.risk.maxDrawdownPct) {
      this.halted = `max drawdown ${drawdownPct.toFixed(2)}% >= ${this.risk.maxDrawdownPct}%`;
    }
    return { equity, drawdownPct };
  }

  // order: { symbol, side: "buy"|"sell", qtyUnits, priceCents, dayKey, rationale }
  // Returns a receipt. Rejections are receipts too, never silent.
  submitPaperOrder(order, priceCentsBySymbol = {}) {
    const { symbol, side, qtyUnits, priceCents, dayKey, rationale = "" } = order ?? {};
    const reject = (reason) =>
      this.#receipt("paper_order_rejected", { symbol, side, qtyUnits, priceCents, dayKey, rationale, reason });

    if (typeof symbol !== "string" || FORBIDDEN.test(symbol)) {
      return reject("forbidden instrument: perpetual futures, futures, leverage, margin, shorts, options and swaps are off limits");
    }
    if (!this.risk.allowedSymbols.includes(symbol)) return reject(`symbol not in allowlist: ${symbol}`);
    if (side !== "buy" && side !== "sell") return reject("side must be buy or sell (spot only, no shorts)");
    if (!Number.isInteger(qtyUnits) || qtyUnits <= 0) return reject("qtyUnits must be a positive integer of 1e-8 units");
    if (!Number.isInteger(priceCents) || priceCents <= 0) return reject("priceCents must be a positive integer");
    if (typeof dayKey !== "string" || !dayKey) return reject("dayKey (YYYY-MM-DD) required for daily risk limits");

    if (!priceCentsBySymbol || typeof priceCentsBySymbol !== "object" || Array.isArray(priceCentsBySymbol)) return reject("priceCentsBySymbol must be a symbol-to-price object");
    const marks = { ...priceCentsBySymbol, [symbol]: priceCents };
    for (const [markSymbol, markPrice] of Object.entries(marks)) {
      if (!this.risk.allowedSymbols.includes(markSymbol) || !Number.isInteger(markPrice) || markPrice <= 0) return reject(`invalid portfolio mark for ${markSymbol}`);
    }
    this.#rollDay(dayKey, marks);
    const { equity } = this.#checkHalts(marks);
    if (this.halted) return reject(`halted: ${this.halted}`);
    if (this.tradesToday >= this.risk.maxTradesPerDay) return reject("max trades per day reached");

    const dayLossPct = ((this.dayStartEquityCents - equity) / this.dayStartEquityCents) * 100;
    if (side === "buy" && dayLossPct >= this.risk.maxDailyLossPct) {
      return reject(`daily loss limit: down ${dayLossPct.toFixed(2)}% today, buys halted (sells still allowed)`);
    }

    // Adverse slippage: buys fill higher, sells fill lower.
    const slip = Math.round((priceCents * this.risk.slippageBps) / 10_000);
    const fillPriceCents = side === "buy" ? priceCents + slip : Math.max(1, priceCents - slip);
    const notional = notionalCents(qtyUnits, fillPriceCents);
    if (notional > this.risk.maxOrderNotionalCents) {
      return reject(`order notional $${(notional / 100).toFixed(2)} exceeds max $${(this.risk.maxOrderNotionalCents / 100).toFixed(2)}`);
    }
    const feeCents = Math.round((notional * this.risk.feeBps) / 10_000);
    const pos = this.positions.get(symbol) ?? { qtyUnits: 0, avgCostCents: 0 };

    if (side === "buy") {
      if (notional + feeCents > this.cashCents) return reject("insufficient paper cash");
      const newQty = pos.qtyUnits + qtyUnits;
      const positionValueAfter = notionalCents(newQty, fillPriceCents);
      if (positionValueAfter > (equity * this.risk.maxPositionPctEquity) / 100) {
        return reject(`position would exceed ${this.risk.maxPositionPctEquity}% of equity`);
      }
      const totalCost = notionalCents(pos.qtyUnits, pos.avgCostCents) + notional + feeCents;
      pos.avgCostCents = newQty === 0 ? 0 : Math.round((totalCost * Number(QTY_SCALE)) / newQty);
      pos.qtyUnits = newQty;
      this.cashCents -= notional + feeCents;
    } else {
      if (qtyUnits > pos.qtyUnits) return reject("cannot sell more than held (no shorts)");
      const proceeds = notional - feeCents;
      const costBasis = notionalCents(qtyUnits, pos.avgCostCents);
      this.realizedPnlCents += proceeds - costBasis;
      pos.qtyUnits -= qtyUnits;
      if (pos.qtyUnits === 0) pos.avgCostCents = 0;
      this.cashCents += proceeds;
    }

    this.positions.set(symbol, pos);
    this.tradesToday += 1;
    return this.#receipt("paper_fill", {
      symbol, side, qtyUnits, quotedPriceCents: priceCents, fillPriceCents,
      notionalCents: notional, feeCents, dayKey, rationale,
      cashCentsAfter: this.cashCents,
      positionQtyUnitsAfter: pos.qtyUnits,
      realizedPnlCents: this.realizedPnlCents,
    });
  }

  snapshot(priceCentsBySymbol = {}) {
    const equity = this.equityCents(priceCentsBySymbol);
    const positions = [...this.positions.entries()]
      .filter(([, p]) => p.qtyUnits > 0)
      .map(([symbol, p]) => ({
        symbol,
        qtyUnits: p.qtyUnits,
        avgCostCents: p.avgCostCents,
        markCents: priceCentsBySymbol[symbol] ?? p.avgCostCents,
        valueCents: notionalCents(p.qtyUnits, priceCentsBySymbol[symbol] ?? p.avgCostCents),
      }));
    return {
      paper: true,
      cashCents: this.cashCents,
      equityCents: equity,
      totalReturnPct: ((equity - this.risk.startingCashCents) / this.risk.startingCashCents) * 100,
      realizedPnlCents: this.realizedPnlCents,
      halted: this.halted,
      positions,
      receipts: this.receipts.length,
      chain: this.verifyChain(),
    };
  }
}

// Read-only price adapter. The caller injects a fetcher (for example a
// Coinbase connector price read in the parent agent, or a mock in tests).
// There is deliberately no order, cancel, transfer, or credential method.
export function makeReadOnlyPriceSource(fetchPriceCents) {
  if (typeof fetchPriceCents !== "function") throw new Error("fetchPriceCents function required");
  return Object.freeze({
    readOnly: true,
    async priceCents(symbol) {
      if (FORBIDDEN.test(symbol)) throw new Error("forbidden instrument");
      const px = await fetchPriceCents(symbol);
      if (!Number.isInteger(px) || px <= 0) throw new Error(`bad price for ${symbol}`);
      return px;
    },
  });
}

// A live order, if Samuel ever wants one, starts as an unsigned intent only.
// This function cannot execute anything. Execution would require Samuel to
// approve the exact read-back (venue, symbol, side, quantity or dollar
// amount, order type, limit price, estimated fees) in that moment, and then
// a separate connector call by the parent agent under that approval.
export function buildLiveOrderIntent({ venue, symbol, side, qtyUnits, dollarAmountCents, orderType, limitPriceCents }) {
  if (venue !== "coinbase" && venue !== "robinhood") throw new Error("venue must be coinbase or robinhood");
  if (FORBIDDEN.test(symbol ?? "")) throw new Error("perpetual futures and derivatives are off limits");
  if (side !== "buy" && side !== "sell") throw new Error("side must be buy or sell");
  if (!qtyUnits && !dollarAmountCents) throw new Error("exact quantity or dollar amount required");
  if (orderType !== "market" && orderType !== "limit") throw new Error("orderType must be market or limit");
  if (orderType === "limit" && !limitPriceCents) throw new Error("limit price required for limit orders");
  return Object.freeze({
    intentOnly: true,
    executed: false,
    venue, symbol, side, qtyUnits: qtyUnits ?? null,
    dollarAmountCents: dollarAmountCents ?? null,
    orderType, limitPriceCents: limitPriceCents ?? null,
    requiresExactApprovalReadBack: true,
    approvalChecklist: [
      "Samuel names venue, symbol, side, exact quantity or dollar amount, order type, and limit price if any",
      "Agent previews the order and reads back estimated fees and total before submitting",
      "Samuel approves that exact read-back in the same conversation",
      "Agent submits once, then verifies the order state and reports the receipt",
      "No autonomous, scaled, repeated, or perpetual-futures orders",
    ],
  });
}
