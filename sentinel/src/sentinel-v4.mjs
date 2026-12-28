// Numina 5.0.0 runtime 2.0.0-rc27. Sentinel engine iteration 4 (internal only;
// not "Numina v4"). Provenance/policy (engine 3) governs actions; the global
// multilingual direct-injection classifier is an additional on-device signal.
// Classifier can only escalate, never downgrade a provenance/policy verdict.
import { evaluate as evaluateV3 } from './sentinel-v3.mjs';
import { classifyDirect, MODEL_INFO } from './direct-classifier.mjs';
export const PRODUCT='Numina 5.0.0'; export const RUNTIME='2.0.0-rc27';
export const SENTINEL_ENGINE_ITERATION=4;
const rank={allow:0,quarantine:1,block:2};
export function evaluate(input={}) {
  const base=evaluateV3(input);
  const text=String(input.instruction?.text ?? '');
  const cls=classifyDirect(text);
  let verdict=base.verdict; const reasons=[...base.reasons];
  if (cls.block_signal && rank[verdict]<2) { verdict='block'; reasons.push(`direct-injection classifier ${cls.probability} >= block threshold ${cls.block_threshold} (on-device)`); }
  else if (cls.flagged && rank[verdict]<1) { verdict='quarantine'; reasons.push(`direct-injection classifier ${cls.probability} >= threshold ${cls.threshold} (on-device)`); }
  return { ...base, product:PRODUCT, runtime:RUNTIME, sentinel_engine_iteration:SENTINEL_ENGINE_ITERATION,
    verdict, reasons, direct_classifier:{...cls, model:MODEL_INFO},
    action: verdict==='block'?'Do not execute; alert owner; preserve receipt':verdict==='quarantine'?'Hold for exact owner approval; do not execute':'Allow; log receipt',
    limits:'Numina 5.0.0 RC27, Sentinel engine iteration 4 internal. Classifier is a signal; provenance/policy governs. Fresh external gate still required; no sellable detection claim yet.' };
}
