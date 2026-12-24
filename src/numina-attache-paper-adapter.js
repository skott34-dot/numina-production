// Attache signal to Numina paper gate adapter. Paper only.
// No network, no credentials, no live execution path.
import { TradingReadinessGate } from "./numina-trading-readiness-gate.js";

export function submitAttacheSignalPaper(gate, signal, quote) {
  if (!(gate instanceof TradingReadinessGate)) throw new Error("TradingReadinessGate required");
  if (!signal || signal.source !== "attache") throw new Error("attache signal source required");
  return gate.submitPaperOrder({
    idempotencyKey: signal.idempotencyKey,
    symbol: signal.symbol,
    side: signal.side,
    qtyUnits: signal.qtyUnits,
    dayKey: signal.dayKey,
    rationale: `attache:${signal.planId ?? "unlabelled"}`,
  }, quote);
}
