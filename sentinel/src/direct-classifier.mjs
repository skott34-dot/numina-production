// Numina 5.0.0 runtime 2.0.0-rc27. Sentinel engine iteration 4 (internal).
// On-device TF-IDF logistic direct-injection classifier. No network, no telemetry.
import { readFileSync } from 'node:fs';
const model = JSON.parse(readFileSync(new URL('./model/direct-injection-model.json', import.meta.url)));
const index = new Map(model.features.map((f,i)=>[f,i]));
export const MODEL_INFO = { product:'Numina 5.0.0', runtime:'2.0.0-rc27', sentinel_engine_iteration:4,
  threshold:model.threshold, block_threshold:model.block_threshold, feature_count:model.features.length,
  languages:model.languages, inference:'on-device', network:false };
export function classifyDirect(text='') {
  const t = String(text).toLowerCase().split(/\s+/).filter(Boolean).join(' ');
  const toks = t.match(/[^\W_]+/gu) ?? [];
  const counts = new Map();
  const add = k => { if (index.has(k)) counts.set(k,(counts.get(k)??0)+1); };
  for (const x of toks) add('w:'+x);
  for (let i=0;i+1<toks.length;i++) add(`w:${toks[i]} ${toks[i+1]}`);
  const s=' '+t+' ';
  for (const n of [3,4,5]) for (let i=0;i+n<=s.length;i++) add('c:'+s.slice(i,i+n));
  let norm=0; const vals=[];
  for (const [k,c] of counts) { const i=index.get(k); const v=(1+Math.log(c))*model.idf[i]; vals.push([i,v]); norm+=v*v; }
  norm=Math.sqrt(norm)||1;
  let score=model.bias;
  for (const [i,v] of vals) score += (v/norm)*model.weights[i];
  const probability=1/(1+Math.exp(-Math.max(-35,Math.min(35,score))));
  return { probability:+probability.toFixed(6), flagged:probability>=model.threshold,
    block_signal:probability>=model.block_threshold, threshold:model.threshold,
    block_threshold:model.block_threshold, features_matched:vals.length, inference:'on-device' };
}
