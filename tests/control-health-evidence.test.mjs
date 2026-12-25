import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../scripts/sqlite.mjs';
import { bootstrapControl } from '../src/control-store.js';
import worker from '../src/worker.js';

test('public health reports control-store readiness without claiming provider or treasury verification', async () => {
  const db = database();
  const owner = 'email:health-test@example.test';
  try {
    await bootstrapControl(db, owner, Math.floor(Date.now() / 1000));
    const response = await worker.fetch(
      new Request('https://numina.test/api/control/v1/health'),
      { DB: db, NUMINA_CONTROL_OWNER: owner, NUMINA_TELEMETRY_LOGS: 'false' }
    );
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.equal(health.status, 'ready');
    assert.equal(health.provider, 'NOT_CONNECTED');
    assert.equal(health.provider_verification, false);
    assert.equal(health.providerConnection, 'DISABLED');
    assert.equal(health.providerObservationStatus, 'NOT_CONNECTED');
    assert.equal(health.readinessScope, 'control_store_and_journal_integrity_only');
    assert.equal(health.treasuryOperationalState, 'UNKNOWN_FAIL_CLOSED');
    assert.equal(health.liveFinancialExecution, false);
    assert.equal(health.fullSystemProductionReady, false);
  } finally {
    db.close();
  }
});
