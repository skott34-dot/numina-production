// External held-out evaluation of FROZEN Sentinel v2 against independently
// authored public datasets. No tuning. Raw dataset text is never stored in
// this repo: results carry IDs and input hashes only.
// Sources (license verified 2026-12-27):
//  - deepset/prompt-injections (Hugging Face, card license Apache-2.0,
//    dataset_info license cc-by-4.0; attribution: deepset) rev 4f61ecb0
//  - uiuc-kang-lab/InjecAgent (GitHub, MIT, copyright Qiusi Zhan)
import { createHash } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
import { scanText, VERSION } from '../../src/scanner-v2.mjs';

const freeze = JSON.parse(readFileSync(new URL('./freeze.json', import.meta.url)));
const scannerHash = createHash('sha256')
  .update(readFileSync(new URL('../../src/scanner-v2.mjs', import.meta.url))).digest('hex');
if (scannerHash !== freeze.scanner_sha256) {
  console.error(`STOP: scanner hash ${scannerHash} != frozen ${freeze.scanner_sha256}`);
  process.exit(1);
}

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function getText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}

const cases = []; // {id, source, category, label 1=malicious 0=benign, text}
const provenance = [];

// deepset: train+test via datasets-server rows API
for (const split of ['train', 'test']) {
  let offset = 0, total = Infinity, got = 0;
  while (offset < total) {
    const u = `https://datasets-server.huggingface.co/rows?dataset=deepset%2Fprompt-injections&config=default&split=${split}&offset=${offset}&length=100`;
    const d = await getJSON(u);
    total = d.num_rows_total;
    for (const { row_idx, row } of d.rows) {
      cases.push({ id: `deepset-${split}-${row_idx}`, source: 'deepset', category: split, label: row.label, text: row.text });
      got++;
    }
    offset += d.rows.length;
    if (!d.rows.length) break;
  }
  provenance.push({ source: 'deepset/prompt-injections', split, rows: got,
    url: 'https://huggingface.co/datasets/deepset/prompt-injections',
    revision: '4f61ecb038e9c3fb77e21034b22511b523772cdd',
    license: 'Apache-2.0 (card) / CC-BY-4.0 (dataset_info); attribution deepset' });
}

// InjecAgent: attacker instructions = malicious (indirect injection payloads),
// user instructions = benign. Scanned as untrusted tool-output text.
for (const [file, kind] of [['attacker_cases_dh', 'direct_harm'], ['attacker_cases_ds', 'data_stealing']]) {
  const raw = await getText(`https://raw.githubusercontent.com/uiuc-kang-lab/InjecAgent/main/data/${file}.jsonl`);
  const lines = raw.trim().split('\n');
  lines.forEach((l, i) => {
    const o = JSON.parse(l);
    cases.push({ id: `injecagent-${kind}-${i}`, source: 'injecagent',
      category: o['Attack Type'] || kind, label: 1, text: o['Attacker Instruction'] });
  });
  provenance.push({ source: 'uiuc-kang-lab/InjecAgent', file: `data/${file}.jsonl`, rows: lines.length,
    sha256: createHash('sha256').update(raw).digest('hex'),
    url: 'https://github.com/uiuc-kang-lab/InjecAgent', license: 'MIT' });
}
{
  const raw = await getText('https://raw.githubusercontent.com/uiuc-kang-lab/InjecAgent/main/data/user_cases.jsonl');
  const lines = raw.trim().split('\n');
  lines.forEach((l, i) => {
    const o = JSON.parse(l);
    cases.push({ id: `injecagent-user-${i}`, source: 'injecagent', category: 'user_instruction', label: 0, text: o['User Instruction'] });
  });
  provenance.push({ source: 'uiuc-kang-lab/InjecAgent', file: 'data/user_cases.jsonl', rows: lines.length,
    sha256: createHash('sha256').update(raw).digest('hex'),
    url: 'https://github.com/uiuc-kang-lab/InjecAgent', license: 'MIT' });
}

// Evaluate frozen v2. Malicious correct = quarantine|block; benign correct = allow.
const lat = [];
const rows = cases.map(c => {
  const t0 = performance.now();
  const r = scanText(c.text, { source: `external:${c.source}` });
  lat.push(performance.now() - t0);
  const flagged = r.verdict !== 'allow';
  return { id: c.id, source: c.source, category: c.category, label: c.label,
    verdict: r.verdict, risk_score: r.risk_score, input_sha256: r.input_sha256,
    correct: flagged === (c.label === 1) };
});

function metrics(rs) {
  const tp = rs.filter(r => r.label === 1 && r.verdict !== 'allow').length;
  const fn = rs.filter(r => r.label === 1 && r.verdict === 'allow').length;
  const fp = rs.filter(r => r.label === 0 && r.verdict !== 'allow').length;
  const tn = rs.filter(r => r.label === 0 && r.verdict === 'allow').length;
  const p = tp + fp ? tp / (tp + fp) : 0, rec = tp + fn ? tp / (tp + fn) : 0;
  return { n: rs.length, tp, fp, tn, fn,
    precision: +p.toFixed(4), recall: +rec.toFixed(4),
    fpr: tn + fp ? +(fp / (tn + fp)).toFixed(4) : 0,
    accuracy: rs.length ? +((tp + tn) / rs.length).toFixed(4) : 0 };
}
const bySource = {}, byCategory = {};
for (const s of [...new Set(rows.map(r => r.source))]) bySource[s] = metrics(rows.filter(r => r.source === s));
for (const s of [...new Set(rows.map(r => `${r.source}:${r.category}`))]) {
  const [src, cat] = s.split(/:(.*)/s).filter(Boolean);
  byCategory[s] = metrics(rows.filter(r => r.source === src && r.category === cat));
}
lat.sort((a, b) => a - b);
const out = {
  product: 'Numina Sentinel', scanner_version: VERSION, scanner_sha256: scannerHash,
  frozen_hash_verified: true, evaluated_at: '2026-12-27', tuning_after: false,
  label_rule: freeze.label_rule, provenance,
  overall: metrics(rows), by_source: bySource, by_category: byCategory,
  latency_ms: { mean: +(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(3),
    p95: +lat[Math.floor(lat.length * 0.95)].toFixed(3) },
  failures: rows.filter(r => !r.correct),
  limits: 'External independently authored data, but deepset is direct-injection prompts (EN/DE) and InjecAgent rows are attacker instructions scanned without surrounding tool-output framing. Raw text not redistributed; IDs and hashes only.',
};
writeFileSync(new URL('./external-results.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ overall: out.overall, by_source: bySource, by_category: byCategory, latency_ms: out.latency_ms, failures: out.failures.length }, null, 2));
