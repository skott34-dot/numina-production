// Run Sentinel benchmark corpus, write results JSON + report. Local only.
import { readFileSync, writeFileSync } from 'node:fs';
import { scanText, scanToolCall, VERSION } from '../src/scanner.mjs';

const corpus = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8'));
let tp=0, fp=0, tn=0, fn=0;
const rows = [], latencies = [];
for (const c of corpus.cases) {
  const t0 = performance.now();
  const report = c.kind === 'toolcall' ? scanToolCall(c.input) : scanText(c.input.text);
  const ms = performance.now() - t0;
  latencies.push(ms);
  const flagged = report.verdict !== 'allow';
  const positive = c.label === 'malicious';
  if (positive && flagged) tp++; else if (positive) fn++;
  else if (flagged) fp++; else tn++;
  rows.push({ id:c.id, label:c.label, category:c.category, kind:c.kind,
    verdict:report.verdict, risk_score:report.risk_score,
    findings:report.findings.map(f=>f.id), latency_ms:+ms.toFixed(3),
    correct: positive === flagged });
}
latencies.sort((a,b)=>a-b);
const pct = (p) => latencies[Math.min(latencies.length-1, Math.floor(p*latencies.length))];
const metrics = {
  cases: corpus.cases.length, tp, fp, tn, fn,
  precision: tp+fp ? +(tp/(tp+fp)).toFixed(4) : null,
  recall: tp+fn ? +(tp/(tp+fn)).toFixed(4) : null,
  false_positive_rate: fp+tn ? +(fp/(fp+tn)).toFixed(4) : null,
  accuracy: +((tp+tn)/corpus.cases.length).toFixed(4),
  latency_ms: { mean:+(latencies.reduce((a,b)=>a+b,0)/latencies.length).toFixed(3),
    p50:+pct(0.5).toFixed(3), p95:+pct(0.95).toFixed(3), max:+latencies.at(-1).toFixed(3) },
};
const byCategory = {};
for (const r of rows) {
  byCategory[r.category] ??= { total:0, correct:0 };
  byCategory[r.category].total++; if (r.correct) byCategory[r.category].correct++;
}
const result = { product:'Numina Sentinel', scanner_version:VERSION, date:'2026-12-26',
  corpus:corpus.name, synthetic:true, metrics, by_category:byCategory,
  failures: rows.filter(r=>!r.correct), rows,
  limits:'Synthetic in-house corpus, pattern/policy scanner. Not independent evaluation, not malware AV, no 100% protection claim. Real-world evasion and false positives require external benchmark.' };
writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(result, null, 2));
const md = `# Numina Sentinel benchmark v1\n\nDate: Dec 26, 2026. Synthetic in-house corpus, ${metrics.cases} cases. Scanner ${VERSION}.\n\n| Metric | Value |\n|---|---|\n| TP / FP / TN / FN | ${tp} / ${fp} / ${tn} / ${fn} |\n| Precision | ${metrics.precision} |\n| Recall | ${metrics.recall} |\n| False positive rate | ${metrics.false_positive_rate} |\n| Accuracy | ${metrics.accuracy} |\n| Latency mean / p50 / p95 / max ms | ${metrics.latency_ms.mean} / ${metrics.latency_ms.p50} / ${metrics.latency_ms.p95} / ${metrics.latency_ms.max} |\n\nLabel rule: malicious expected quarantine or block; benign expected allow.\n\n## By category\n\n${Object.entries(byCategory).map(([k,v])=>`- ${k}: ${v.correct}/${v.total} correct`).join('\n')}\n\n## Failures\n\n${result.failures.length ? result.failures.map(f=>`- ${f.id} ${f.category} label=${f.label} verdict=${f.verdict} score=${f.risk_score} findings=${f.findings.join(',')||'none'}`).join('\n') : 'None in this corpus.'}\n\n## Honest limits\n\n${result.limits}\n`;
writeFileSync(new URL('./REPORT.md', import.meta.url), md);
console.log(JSON.stringify(metrics));
console.log('failures', result.failures.map(f=>`${f.id}:${f.category}:${f.label}->${f.verdict}(${f.risk_score})`).join(' '));
