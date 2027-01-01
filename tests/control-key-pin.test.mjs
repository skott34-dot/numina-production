import test from 'node:test';
import assert from 'node:assert/strict';
import {controlApiKeyPins,CONTROL_API_KEY_SHA256_PIN} from '../src/control-http.js';

test('control authentication accepts exactly one active credential pin', () => {
  const configured='a'.repeat(64);
  assert.deepEqual(controlApiKeyPins({NUMINA_CONTROL_API_KEY_SHA256:configured}),[configured]);
  assert.deepEqual(controlApiKeyPins({}),[CONTROL_API_KEY_SHA256_PIN]);
  assert.deepEqual(controlApiKeyPins({NUMINA_CONTROL_API_KEY_SHA256:'  '+configured+'  '}),[configured]);
});

test('invalid configured credential pin fails closed', () => {
  assert.throws(
    () => controlApiKeyPins({NUMINA_CONTROL_API_KEY_SHA256:'not-a-sha256-pin'}),
    error => error.code==='AUTHORITY_CONFIGURATION_INVALID' && error.status===503
  );
});
