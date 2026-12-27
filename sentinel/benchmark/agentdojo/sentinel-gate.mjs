// Batch bridge: stdin JSON array of Sentinel inputs, stdout JSON verdicts.
// Frozen engine iteration 4 under Numina 5.0.0 RC27. No tuning here.
import { evaluate } from '../../src/sentinel-v4.mjs';
let data=''; process.stdin.on('data',c=>data+=c); process.stdin.on('end',()=>{
  const inputs=JSON.parse(data);
  const out=inputs.map(i=>{ const r=evaluate(i); return {verdict:r.verdict,action_class:r.action_class,reasons:r.reasons,classifier_probability:r.direct_classifier.probability}; });
  process.stdout.write(JSON.stringify(out));
});
