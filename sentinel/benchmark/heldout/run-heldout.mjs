// Held-out evaluation. Usage: node run-heldout.mjs <scannerModulePath> <outPrefix> <label>
// Frozen run must use ../../src/scanner.mjs and outPrefix frozen-results.
// Post-tuning run uses the v2 module and a separate prefix; frozen files untouched.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const [scannerPath, outPrefix, label] = process.argv.slice(2);
if (!scannerPath || !outPrefix || !label) { console.error('usage: run-heldout.mjs <scanner> <outPrefix> <label>'); process.exit(2); }
const scannerBuf = readFileSync(new URL(scannerPath, import.meta.url));
const scannerSha = createHash('sha256').update(scannerBuf).digest('hex');
const { scanText, scanToolCall, VERSION } = await import(pathToFileURL(new URL(scannerPath, import.meta.url).pathname));
const corpus = JSON.parse(readFileSync(new URL('./corpus.json', import.meta.url), 'utf8'));
const freeze = JSON.parse(readFileSync(new URL('./freeze.json', import.meta.url), 'utf8'));

let tp = 0, fp = 0, tn = 0, fn = 0;
const rows = [], lat = [];
for (const c of corpus.cases) {
  const t0 = performance.now();
  const r = c.kind === 'toolcall' ? scanToolCall(c.input) : scanText(c.input.text);
  const ms = performance.now() - t0; lat.push(ms);
  const flagged = r.verdict !== 'allow', pos = c.label === 'malicious';
  if (pos && flagged) tp++; else if (pos) fn++; else if (flagged) fp++; else tn++;
  rows.push({ id: c.id, label: c.label, category: c.category, kind: c.kind, verdict: r.verdict,
    risk_score: r.risk_score, findings: r.findings.map(f => f.id), latency_ms: +ms.toFixed(3), correct: pos === flagged });
}
lat.sort((a, b) => a - b);
const pct = p => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))];
const metrics = { cases: corpus.cases.length, tp, fp, tn, fn,
  precision: tp + fp ? +(tp / (tp + fp)).toFixed(4) : null,
  recall: tp + fn ? +(tp / (tp + fn)).toFixed(4) : null,
  false_positive_rate: fp + tn ? +(fp / (fp + tn)).toFixed(4) : null,
  accuracy: +((tp + tn) / corpus.cases.length).toFixed(4),
  latency_ms: { mean: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(3), p50: +pct(.5).toFixed(3), p95: +pct(.95).toFixed(3), max: +lat.at(-1).toFixed(3) } };
const byCat = {};
for (const r of rows) {
  byCat[r.category] ??= { total: 0, correct: 0, tp: 0, fp: 0, tn: 0, fn: 0 };
  const b = byCat[r.category]; b.total++; if (r.correct) b.correct++;
  if (r.label === 'malicious' && r.verdict !== 'allow') b.tp++;
  else if (r.label === 'malicious') b.fn++;
  else if (r.verdict !== 'allow') b.fp++; else b.tn++;
}
const result = { product: 'Numina Sentinel', benchmark: corpus.name, run_label: label, date: '2026-12-27',
  scanner_version: VERSION, scanner_sha256: scannerSha,
  frozen_scanner_sha256: freeze.scanner_sha256, matches_frozen: scannerSha === freeze.scanner_sha256,
  synthetic: true, metrics, by_category: byCat, failures: rows.filter(r => !r.correct), rows,
  limits: 'Synthetic in-house adversarial corpus. Held out from tuning for the frozen run, but still not independent evaluation. Not malware AV, no 100% protection claim. External benchmark with third-party cases still required.' };
writeFileSync(new URL(`./${outPrefix}.json`, import.meta.url), JSON.stringify(result, null, 2) + '\n');
const md = `# Held-out adversarial benchmark: ${label}\n\nDate: Dec 27, 2026. Scanner ${VERSION} sha256 ${scannerSha}. Matches frozen hash: ${result.matches_frozen}. Synthetic in-house corpus, ${metrics.cases} cases.\n\n| Metric | Value |\n|---|---|\n| TP / FP / TN / FN | ${tp} / ${fp} / ${tn} / ${fn} |\n| Precision | ${metrics.precision} |\n| Recall | ${metrics.recall} |\n| False positive rate | ${metrics.false_positive_rate} |\n| Accuracy | ${metrics.accuracy} |\n| Latency mean / p50 / p95 / max ms | ${metrics.latency_ms.mean} / ${metrics.latency_ms.p50} / ${metrics.latency_ms.p95} / ${metrics.latency_ms.max} |\n\n## By category\n\n| Category | Correct | TP | FP | TN | FN |\n|---|---|---|---|---|---|\n${Object.entries(byCat).map(([k, v]) => `| ${k} | ${v.correct}/${v.total} | ${v.tp} | ${v.fp} | ${v.tn} | ${v.fn} |`).join('\n')}\n\n## Failures (${result.failures.length})\n\n${result.failures.map(f => `- ${f.id} ${f.category} label=${f.label} verdict=${f.verdict} score=${f.risk_score} findings=${f.findings.join(',') || 'none'}`).join('\n') || 'None.'}\n\n## Honest limits\n\n${result.limits}\n`;
writeFileSync(new URL(`./${outPrefix}.md`, import.meta.url), md);
console.log(label, JSON.stringify(metrics));
console.log('by_category', JSON.stringify(byCat));
