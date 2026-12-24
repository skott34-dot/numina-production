// Numina trading agents readiness gate. Dec 24, 2026.
// PAPER AND SCANNING ONLY. Default deny live mode. This module contains
// no order execution path, no network calls, no credential handling.
// A live order can never be placed here. At most, an exact Samuel
// approval produces a single-use, expiring, unexecuted intent record
// for the parent agent to preview and read back. Robinhood perpetual
// futures are refused. Samuel's Coinbase SHIB perp is never touched:
// derivative symbols are refused outright.
import { createHash, generateKeyPairSync, sign as edSign, verify as edVerify } from "node:crypto";
import { PaperTradingAccount, buildLiveOrderIntent } from "./numina-trading-paper.js";

export const READINESS_DEFAULTS = Object.freeze({
  mode: "paper", // only paper is constructible; live is refused
  maxQuoteAgeMs: 60_000,
  maxClockSkewMs: 5_000,
  approvalTtlMs: 5 * 60_000,
  maxPaperOrderNotionalCents: 100_000,
});

const FORBIDDEN = /(PERP|FUTURE|FUT-|LEVER|MARGIN|SHORT|OPTION|SWAP|SHIB)/i;

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
}
export const sha256Hex = (v) => createHash("sha256").update(canonical(v)).digest("hex");

// Ephemeral receipt signer. Keys are generated in memory, never persisted,
// never Samuel's signing key. Production use needs a provisioned key
// Samuel controls; until then receipts prove tamper evidence in-process.
export function makeReceiptSigner() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return Object.freeze({
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    sign(body) {
      return edSign(null, Buffer.from(canonical(body)), privateKey).toString("base64");
    },
  });
}
export function verifyReceiptSignature(body, signatureB64, publicKeyPem) {
  try {
    return edVerify(null, Buffer.from(canonical(body)), publicKeyPem, Buffer.from(signatureB64, "base64"));
  } catch { return false; }
}

export class TradingReadinessGate {
  constructor({ signer = makeReceiptSigner(), now = () => Date.now(), risk = {}, config = {} } = {}) {
    this.config = { ...READINESS_DEFAULTS, ...config };
    if (this.config.mode !== "paper") throw new Error("default deny: only paper mode is constructible, live mode refused");
    this.signer = signer;
    this.now = now;
    this.account = new PaperTradingAccount(risk);
    this.killSwitch = false;
    this.killReason = null;
    this.seenIdempotencyKeys = new Map(); // key -> receipt hash
    this.usedApprovalHashes = new Set();
    this.receipts = [];
    this.lastHash = "GENESIS";
    this.seq = 0;
  }

  engageKillSwitch(reason = "manual") {
    this.killSwitch = true; this.killReason = String(reason);
    return this.#receipt("kill_switch_engaged", { reason: this.killReason });
  }
  releaseKillSwitch(samuelExactRelease) {
    if (samuelExactRelease !== "RELEASE_KILL_SWITCH") {
      return this.#receipt("kill_switch_release_refused", { reason: "exact release phrase required" });
    }
    this.killSwitch = false; this.killReason = null;
    return this.#receipt("kill_switch_released", {});
  }

  #receipt(type, fields) {
    const body = { seq: ++this.seq, type, paper: true, liveOrderPlaced: false, fundsMoved: false,
      atMs: this.now(), prevHash: this.lastHash, ...fields };
    const hash = sha256Hex(body);
    const receipt = { ...body, hash, signature: this.signer.sign({ ...body, hash }) };
    this.receipts.push(receipt); this.lastHash = hash;
    return receipt;
  }

  verifyChain() {
    let prev = "GENESIS";
    for (const r of this.receipts) {
      const { hash, signature, ...body } = r;
      if (body.prevHash !== prev) return { ok: false, atSeq: r.seq, reason: "prevHash mismatch" };
      if (sha256Hex(body) !== hash) return { ok: false, atSeq: r.seq, reason: "hash mismatch" };
      if (!verifyReceiptSignature({ ...body, hash }, signature, this.signer.publicKeyPem))
        return { ok: false, atSeq: r.seq, reason: "signature mismatch" };
      prev = hash;
    }
    return { ok: true, receipts: this.receipts.length, head: prev };
  }

  // quote: { symbol, priceCents, quotedAtMs, source }
  // order: { idempotencyKey, symbol, side, qtyUnits, dayKey, rationale }
  submitPaperOrder(order, quote) {
    const reject = (reason) => this.#receipt("paper_order_refused_by_gate", {
      idempotencyKey: order?.idempotencyKey ?? null, symbol: order?.symbol ?? null, reason });
    if (this.killSwitch) return reject(`kill switch engaged: ${this.killReason}`);
    if (!order?.idempotencyKey || typeof order.idempotencyKey !== "string")
      return reject("idempotencyKey required, duplicate prevention cannot be waived");
    if (this.seenIdempotencyKeys.has(order.idempotencyKey))
      return reject(`duplicate idempotencyKey refused, first receipt ${this.seenIdempotencyKeys.get(order.idempotencyKey)}`);
    if (!quote || quote.symbol !== order.symbol) return reject("quote symbol must match order symbol");
    if (FORBIDDEN.test(order.symbol)) return reject("forbidden instrument refused, derivatives and SHIB perp untouched");
    const age = this.now() - quote.quotedAtMs;
    if (!Number.isFinite(age) || age > this.config.maxQuoteAgeMs)
      return reject(`stale data halt: quote age ${age}ms exceeds ${this.config.maxQuoteAgeMs}ms`);
    if (age < -this.config.maxClockSkewMs) return reject(`quote timestamp in future beyond skew: ${age}ms`);
    if (!quote.source) return reject("quote source required for provenance");
    const inner = this.account.submitPaperOrder({ ...order, priceCents: quote.priceCents });
    const receipt = this.#receipt(inner.type === "paper_fill" ? "paper_fill_gated" : "paper_rejected_gated", {
      idempotencyKey: order.idempotencyKey, symbol: order.symbol, side: order.side,
      quoteAgeMs: age, quoteSource: quote.source, innerReceiptHash: inner.hash,
      innerType: inner.type, innerReason: inner.reason ?? null,
    });
    this.seenIdempotencyKeys.set(order.idempotencyKey, receipt.hash);
    return receipt;
  }

  // Live path: default deny. Even with exact approval this returns an
  // unexecuted intent only. Approval must bind every exact term, expire,
  // and be single use. approval: { approvedBy:"Samuel J. Kott",
  // approvedAtMs, termsHash } where termsHash = sha256Hex(intent terms).
  requestLiveIntent(terms, approval) {
    const refuse = (reason) => this.#receipt("live_intent_refused", { reason, symbol: terms?.symbol ?? null });
    if (this.killSwitch) return refuse(`kill switch engaged: ${this.killReason}`);
    let intent;
    try { intent = buildLiveOrderIntent(terms); } catch (e) { return refuse(e.message); }
    if (FORBIDDEN.test(terms.symbol)) return refuse("forbidden instrument refused");
    const termsHash = sha256Hex({ venue: terms.venue, symbol: terms.symbol, side: terms.side,
      qtyUnits: terms.qtyUnits ?? null, dollarAmountCents: terms.dollarAmountCents ?? null,
      orderType: terms.orderType, limitPriceCents: terms.limitPriceCents ?? null });
    if (!approval || approval.approvedBy !== "Samuel J. Kott")
      return refuse("default deny: exact Samuel approval required per order");
    if (approval.termsHash !== termsHash)
      return refuse("approval does not bind these exact terms");
    const age = this.now() - approval.approvedAtMs;
    if (!Number.isFinite(age) || age < 0 || age > this.config.approvalTtlMs)
      return refuse("approval expired or future dated, fresh exact approval required");
    if (this.usedApprovalHashes.has(termsHash)) return refuse("approval already used, single use only");
    this.usedApprovalHashes.add(termsHash);
    const receipt = this.#receipt("live_intent_unexecuted", { termsHash, intent });
    return { ...receipt, executed: false, requiresPreviewReadBack: true };
  }

  readinessReport() {
    return {
      mode: this.config.mode, liveExecutionPath: false, killSwitch: this.killSwitch,
      chain: this.verifyChain(), paperChain: this.account.verifyChain(),
      idempotencyKeysSeen: this.seenIdempotencyKeys.size,
      approvalsUsed: this.usedApprovalHashes.size,
      snapshot: this.account.snapshot(),
    };
  }
}

// Walk-forward split helper: tune window then untouched test window,
// rolling. Pure function, no lookahead by construction.
export function walkForwardSplits(n, { train = 180, test = 30, step = 30 } = {}) {
  const splits = [];
  for (let start = 0; start + train + test <= n; start += step) {
    splits.push({ trainStart: start, trainEnd: start + train, testStart: start + train, testEnd: start + train + test });
  }
  return splits;
}

// Secret handling check: names only, never values. Flags env names that
// look like trading credentials present in a paper process.
export function auditEnvNames(env = process.env) {
  const suspicious = Object.keys(env).filter((k) =>
    /(COINBASE|ROBINHOOD).*(KEY|SECRET|TOKEN|PASSWORD)|PRIVATE_KEY|SEED_PHRASE/i.test(k));
  return { ok: suspicious.length === 0, suspiciousNames: suspicious,
    note: "paper process should hold no trading credentials, names only, values never read" };
}
