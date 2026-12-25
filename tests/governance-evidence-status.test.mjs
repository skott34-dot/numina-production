import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const governance = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');

test('governance does not assert unobserved treasury or provider state', () => {
  assert.match(governance, /Missing, stale, unavailable, or conflicting observations mean UNKNOWN and must fail closed/);
  assert.match(governance, /no payment provider is configured and payment checkout\/provider treasury observations are disabled/i);
  assert.match(governance, /Do not claim 1:1 backing unless independent custodian\/provider evidence/);
  assert.doesNotMatch(governance, /Strictly NUSD_OPERATIONAL_STATE = 'UNPAUSED_AND_ACTIVE'/);
  assert.doesNotMatch(governance, /Every NUSD token is strictly backed 1:1/);
});

test('governance verification gateways cannot default to VERIFIED', () => {
  const section = governance.split('## 3. Verification gateways and evidence status')[1]?.split('\n## ')[0];
  assert.ok(section, 'verification status table must exist');
  assert.match(section, /Current status/);
  assert.match(section, /GATE_1[\s\S]*?UNVERIFIED/);
  assert.match(section, /GATE_4[\s\S]*?UNVERIFIED/);
  assert.match(section, /GATE_5[\s\S]*?UNVERIFIED/);
  assert.doesNotMatch(section, /\| VERIFIED \|/);
});
