import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UINT256_MAX,
  NUSD_BASE_UNITS_PER_WHOLE,
  NusdAmountError,
  parseNusdBaseUnits,
  serializeNusdBaseUnits,
  parseNusdDecimal,
  formatNusdDecimal,
  addNusdBaseUnits,
  subtractNusdBaseUnits,
  multiplyNusdBaseUnits,
  sumNusdBaseUnits,
  compareNusdBaseUnits,
  serializeNusdAmounts,
} from '../src/numina-nusd-amount.js';
import {quoteConversion, quoteUsdc} from '../src/numina-nusd-bridge.js';
import {quoteUsdCents, nusdBaseUnitsForUsdCents} from '../src/numina-nusd-redemption.js';
import {minimumCoverageCents} from '../src/numina-nusd-reserve.js';

const NUSD = NUSD_BASE_UNITS_PER_WHOLE;
// 500 trillion whole NUSD in base units: far beyond Number.MAX_SAFE_INTEGER.
const FIVE_HUNDRED_TRILLION = 500_000_000_000_000n * NUSD;

function throwsCode(fn, code = 'INVALID_NUSD_AMOUNT') {
  assert.throws(fn, (error) => error instanceof NusdAmountError && error.code === code);
}

test('base units parse exactly beyond Number precision and serialize canonically', () => {
  assert.equal(parseNusdBaseUnits(FIVE_HUNDRED_TRILLION), FIVE_HUNDRED_TRILLION);
  assert.equal(parseNusdBaseUnits(FIVE_HUNDRED_TRILLION.toString()), FIVE_HUNDRED_TRILLION);
  assert.equal(serializeNusdBaseUnits(FIVE_HUNDRED_TRILLION), '500000000000000000000000000000000');
  assert.equal(parseNusdBaseUnits('9007199254740993'), 9007199254740993n);
  assert.equal(parseNusdBaseUnits(0n), 0n);
  assert.equal(parseNusdBaseUnits(UINT256_MAX), UINT256_MAX);
  assert.equal(parseNusdBaseUnits(UINT256_MAX.toString()), UINT256_MAX);
});

test('Numbers are never amounts, even safe integers', () => {
  for (const value of [0, 1, 100, Number.MAX_SAFE_INTEGER, 1.5, NaN, Infinity]) {
    throwsCode(() => parseNusdBaseUnits(value));
    throwsCode(() => serializeNusdBaseUnits(value));
    throwsCode(() => parseNusdDecimal(value));
  }
});

test('non-canonical and out-of-range amounts are rejected, never rounded', () => {
  for (const value of [
    '-1', '+1', '01', '00', '1.0', '1e18', ' 1', '1 ', '', '0x10', '1_000',
    -1n, UINT256_MAX + 1n, (UINT256_MAX + 1n).toString(), '9'.repeat(79),
    null, undefined, true, {}, [],
  ]) {
    throwsCode(() => parseNusdBaseUnits(value));
  }
});

test('whole-NUSD decimal strings convert exactly at 18 decimals', () => {
  assert.equal(parseNusdDecimal('0'), 0n);
  assert.equal(parseNusdDecimal('1'), NUSD);
  assert.equal(parseNusdDecimal('1.5'), 15n * 10n ** 17n);
  assert.equal(parseNusdDecimal('0.000000000000000001'), 1n);
  assert.equal(parseNusdDecimal('500000000000000'), FIVE_HUNDRED_TRILLION);
  assert.equal(parseNusdDecimal('123456789.123456789123456789'),
    123456789n * NUSD + 123456789123456789n);
  for (const value of [
    '-1', '01', '1.', '.5', '1e3', '1.0000000000000000001', ' 1', '1 ',
    '', '1,000', '9'.repeat(101),
  ]) {
    throwsCode(() => parseNusdDecimal(value));
  }
});

test('decimal formatting is exact, minimal, and round-trips', () => {
  assert.equal(formatNusdDecimal(0n), '0');
  assert.equal(formatNusdDecimal(NUSD), '1');
  assert.equal(formatNusdDecimal(1n), '0.000000000000000001');
  assert.equal(formatNusdDecimal(15n * 10n ** 17n), '1.5');
  assert.equal(formatNusdDecimal(FIVE_HUNDRED_TRILLION), '500000000000000');
  for (const text of ['0', '1', '1.5', '0.000000000000000001', '987654321.123456789']) {
    assert.equal(formatNusdDecimal(parseNusdDecimal(text)), text);
  }
  // Trailing fractional zeros canonicalize away without changing value.
  assert.equal(formatNusdDecimal(parseNusdDecimal('1.500000000000000000')), '1.5');
});

test('arithmetic is exact and checked against overflow and underflow', () => {
  assert.equal(addNusdBaseUnits(FIVE_HUNDRED_TRILLION, 1n), FIVE_HUNDRED_TRILLION + 1n);
  assert.equal(subtractNusdBaseUnits(FIVE_HUNDRED_TRILLION, 1n), FIVE_HUNDRED_TRILLION - 1n);
  assert.equal(sumNusdBaseUnits([NUSD, 2n * NUSD, '3' + '0'.repeat(18)]), 6n * NUSD);
  assert.equal(sumNusdBaseUnits([]), 0n);
  assert.equal(multiplyNusdBaseUnits(100n, 10n ** 16n), NUSD);
  assert.equal(compareNusdBaseUnits(FIVE_HUNDRED_TRILLION, FIVE_HUNDRED_TRILLION + 1n), -1);
  assert.equal(compareNusdBaseUnits(5n, '5'), 0);
  assert.equal(compareNusdBaseUnits(6n, 5n), 1);
  throwsCode(() => addNusdBaseUnits(UINT256_MAX, 1n));
  throwsCode(() => subtractNusdBaseUnits(0n, 1n));
  throwsCode(() => multiplyNusdBaseUnits(UINT256_MAX, 2n));
  throwsCode(() => sumNusdBaseUnits([UINT256_MAX, 1n]));
});

test('records serialize to JSON-safe exact strings', () => {
  const record = {
    operationId: 'op-1',
    amountNusd: FIVE_HUNDRED_TRILLION,
    usdCents: 50_000_000_000_000_000n,
    nested: {legs: [{amount: 1n}, {amount: 2n}], note: 'exact', done: true, ref: null},
  };
  const serialized = serializeNusdAmounts(record);
  assert.deepEqual(serialized, {
    operationId: 'op-1',
    amountNusd: '500000000000000000000000000000000',
    usdCents: '50000000000000000',
    nested: {legs: [{amount: '1'}, {amount: '2'}], note: 'exact', done: true, ref: null},
  });
  // The point of the boundary: JSON.stringify no longer throws,
  // and parsing the output back is lossless.
  const roundTripped = JSON.parse(JSON.stringify(serialized));
  assert.equal(parseNusdBaseUnits(roundTripped.amountNusd), FIVE_HUNDRED_TRILLION);
  throwsCode(() => serializeNusdAmounts({when: new Date(0)}));
  throwsCode(() => serializeNusdAmounts(new Map()));
});

test('bridge, redemption, and reserve keep exact BigInt behavior through the shared parser', () => {
  assert.equal(quoteUsdc(FIVE_HUNDRED_TRILLION), 500_000_000_000_000n * 1_000_000n);
  assert.equal(quoteConversion('USDC_TO_NUSD', '12' + '0'.repeat(6)), 12n * NUSD);
  assert.equal(quoteUsdCents(FIVE_HUNDRED_TRILLION), 50_000_000_000_000_000n);
  assert.equal(nusdBaseUnitsForUsdCents('50000000000000000'), FIVE_HUNDRED_TRILLION);
  assert.equal(
    minimumCoverageCents({outstandingNusdWholeUnits: '500000000000000'}),
    50_000_000_000_000_000n,
  );
  // Number inputs that the old duplicated parsers also rejected
  // stay rejected, with each module's own error code preserved.
  assert.throws(() => quoteUsdc(100), (e) => e.code === 'INVALID_BRIDGE_AMOUNT');
  assert.throws(() => quoteUsdCents(100), (e) => e.code === 'INVALID_REDEMPTION_AMOUNT');
  assert.throws(
    () => minimumCoverageCents({outstandingNusdWholeUnits: 100}),
    (e) => e.code === 'INVALID_COVERAGE_REQUIREMENTS',
  );
  // Above-uint256 base units are now refused at parse time in
  // every module, not carried as unbounded BigInt.
  assert.throws(() => quoteUsdc(UINT256_MAX + 10n ** 12n), (e) => e.code === 'INVALID_BRIDGE_AMOUNT');
  assert.throws(
    () => nusdBaseUnitsForUsdCents(UINT256_MAX),
    (e) => e.code === 'INVALID_REDEMPTION_AMOUNT',
  );
});
