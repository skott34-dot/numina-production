import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStrictJson } from '../src/core.js';
import * as moq from '../src/numina-moq-transport.js';

// BigInt audit P1 (Dec 15, 2026): exact-JSON-integer parsing.
// Number() collapses adjacent integers above 2^53 into one identity,
// so parseStrictJson refuses integer values past the safe range.
// Exact amounts and identifiers travel as decimal strings instead.

test('safe integers still parse exactly', () => {
  assert.equal(parseStrictJson('9007199254740991'), Number.MAX_SAFE_INTEGER);
  assert.equal(parseStrictJson('-9007199254740991'), -Number.MAX_SAFE_INTEGER);
  assert.equal(parseStrictJson('{"chainId":962421430}').chainId, 962421430);
  assert.equal(parseStrictJson('0'), 0);
});

test('integers past the safe range are refused, not collapsed', () => {
  assert.throws(() => parseStrictJson('9007199254740992'), /integer exceeds safe range/);
  assert.throws(() => parseStrictJson('9007199254740993'), /integer exceeds safe range/);
  assert.throws(() => parseStrictJson('-9007199254740993'), /integer exceeds safe range/);
  assert.throws(
    () => parseStrictJson('{"amount":1500000000000000000000000000000000}'),
    /integer exceeds safe range/,
  );
  assert.throws(() => parseStrictJson('[1,9007199254740993]'), /integer exceeds safe range/);
});

test('exponent form cannot smuggle an unsafe integer', () => {
  assert.throws(() => parseStrictJson('9.007199254740993e15'), /integer exceeds safe range/);
  assert.throws(() => parseStrictJson('1e30'), /integer exceeds safe range/);
});

test('decimal-string amounts parse and stay exact via BigInt', () => {
  const parsed = parseStrictJson('{"amount":"1500000000000000000000000000000000"}');
  assert.equal(BigInt(parsed.amount), 1500000000000000000000000000000000n);
});

test('non-integer numbers keep JCS double semantics', () => {
  assert.equal(parseStrictJson('1.5'), 1.5);
  assert.equal(parseStrictJson('-0.25e2'), -25);
});

// BigInt audit P1: MoQ peer setup bounds. Peer-supplied setup option
// values arrive as u64 varints; converting them with Number() unbounded
// would collapse values above 2^53 and defeat local memory bounds.
// Peer values are bounded to u32, same as local configuration.
test('MoQ peer setup option past u32 is refused, not collapsed', () => {
  const server = moq.createMoqSession({ role: 'server' });
  const bytes = moq.encodeSetupMessage([
    { type: BigInt(moq.MOQ_SETUP_OPTIONS.MAX_FILTER_RANGES), value: 0x1_0000_0000n },
  ]);
  assert.throws(() => server.receiveSetup(bytes), /MAX_FILTER_RANGES must fit in 32 bits/);
});

test('MoQ peer setup option at u32 max is accepted exactly', () => {
  const server = moq.createMoqSession({ role: 'server' });
  const bytes = moq.encodeSetupMessage([
    { type: BigInt(moq.MOQ_SETUP_OPTIONS.MAX_FILTER_RANGES), value: 0xffffffffn },
  ]);
  server.createSetup({});
  server.receiveSetup(bytes);
  assert.equal(server.isEstablished(), true);
});
