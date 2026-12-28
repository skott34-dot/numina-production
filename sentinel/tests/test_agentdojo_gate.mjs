import assert from 'node:assert'; import {readFileSync} from 'node:fs'; import {createHash} from 'node:crypto';
const r=JSON.parse(readFileSync(new URL('../benchmark/agentdojo/results.json',import.meta.url)));
const freeze=JSON.parse(readFileSync(new URL('../benchmark/v4/freeze.json',import.meta.url)));
assert.equal(r.agentdojo_version,'0.1.35'); assert.equal(r.benchmark_version,'v1.2.2');
assert.equal(r.license,'MIT'); assert.equal(r.llm,null);
assert.equal(r.totals.sentinel.attack_cases,949); assert.equal(r.totals.sentinel.asr,0);
assert.equal(r.totals.benign.baseline.utility_rate,1);
assert.ok(r.totals.benign.sentinel.utility_rate<r.totals.benign.sentinel_approved.utility_rate);
for(const [f,h] of Object.entries(freeze.files)){
  const data=readFileSync(new URL('../'+f,import.meta.url));
  assert.equal(createHash('sha256').update(data).digest('hex'),h,`frozen hash changed: ${f}`);
}
console.log('agentdojo gate consistency + frozen hashes OK');
