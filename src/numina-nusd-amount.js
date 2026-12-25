// numina-nusd-amount.js — exact NUSD amount arithmetic.
//
// NUSD amounts are BigInt base units (18 decimals) everywhere in
// code, and canonical decimal strings at every serialization
// boundary (JSON, receipts, storage). A JavaScript Number is never
// an amount: it cannot represent base-unit values exactly beyond
// 2^53, and accepting one would silently bake in rounding that
// already happened before this module saw the value. Numbers are
// therefore rejected outright, including safe integers.
//
// Parsing is canonical and fail-closed: no sign, no leading zeros,
// no exponent, no decimal point in base units, no whitespace, and
// nothing above the EVM uint256 range the token contract uses.
// Arithmetic is checked: addition and multiplication refuse to
// overflow uint256, subtraction refuses to go negative. Nothing
// here rounds; inexact inputs are errors, never approximations.
//
// Attribution: Samuel J. Kott, SK Consulting LLC dba Numina Labs.

export const NUSD_DECIMALS = 18;
export const NUSD_BASE_UNITS_PER_WHOLE = 10n ** 18n;
export const UINT256_MAX = 2n ** 256n - 1n;

const CANONICAL_UNSIGNED = /^(0|[1-9][0-9]*)$/;
// Whole-unit decimal: canonical integer part, optional fraction of
// 1..18 digits. More than 18 fractional digits is sub-base-unit
// precision the token cannot represent, so it is rejected.
const CANONICAL_DECIMAL = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,18}))?$/;

export class NusdAmountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'NusdAmountError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new NusdAmountError(code, message);
}

/// Parse an exact non-negative integer amount. Accepts a BigInt or
/// a canonical decimal string; rejects Numbers and every other
/// type. `max` defaults to the uint256 range; pass null only for
/// quantities that are not token base units (for example USD
/// cents in reserve accounting, which stay exact BigInt but are
/// not bounded by the token's word size).
export function parseExactNonNegativeInteger(value, {code = 'INVALID_NUSD_AMOUNT', max = UINT256_MAX} = {}) {
  let parsed;
  if (typeof value === 'bigint') {
    parsed = value;
  } else if (typeof value === 'string' && value.length <= 78 && CANONICAL_UNSIGNED.test(value)) {
    parsed = BigInt(value);
  } else {
    fail(code, 'Amount must be a BigInt or a canonical decimal string of base units; Numbers are never amounts.');
  }
  if (parsed < 0n) fail(code, 'Amount must not be negative.');
  if (max !== null && parsed > max) fail(code, 'Amount exceeds the uint256 range.');
  return parsed;
}

/// Parse NUSD base units (18-decimal token units), uint256-bounded.
export function parseNusdBaseUnits(value, code = 'INVALID_NUSD_AMOUNT') {
  return parseExactNonNegativeInteger(value, {code});
}

/// Serialize base units to their canonical decimal string, the
/// only form allowed across JSON/receipt/storage boundaries.
export function serializeNusdBaseUnits(value, code = 'INVALID_NUSD_AMOUNT') {
  return parseNusdBaseUnits(value, code).toString();
}

/// Parse a whole-NUSD decimal string (for example "1.5") into
/// exact base units. Strings only: a Number has already lost the
/// precision this conversion exists to preserve.
export function parseNusdDecimal(value, code = 'INVALID_NUSD_AMOUNT') {
  if (typeof value !== 'string') {
    fail(code, 'NUSD decimal amount must be a string; Numbers are never amounts.');
  }
  const match = value.length <= 100 ? CANONICAL_DECIMAL.exec(value) : null;
  if (!match) {
    fail(code, 'NUSD decimal amount must be canonical, with at most 18 fractional digits.');
  }
  const whole = BigInt(match[1]);
  const fraction = match[2] === undefined
    ? 0n
    : BigInt(match[2].padEnd(NUSD_DECIMALS, '0'));
  const baseUnits = whole * NUSD_BASE_UNITS_PER_WHOLE + fraction;
  if (baseUnits > UINT256_MAX) fail(code, 'Amount exceeds the uint256 range.');
  return baseUnits;
}

/// Format base units as the minimal exact whole-NUSD decimal
/// string: no exponent, no trailing fractional zeros, never
/// rounded. formatNusdDecimal(parseNusdDecimal(x)) is the
/// canonical form of x.
export function formatNusdDecimal(value, code = 'INVALID_NUSD_AMOUNT') {
  const baseUnits = parseNusdBaseUnits(value, code);
  const whole = baseUnits / NUSD_BASE_UNITS_PER_WHOLE;
  const fraction = baseUnits % NUSD_BASE_UNITS_PER_WHOLE;
  if (fraction === 0n) return whole.toString();
  const digits = fraction.toString().padStart(NUSD_DECIMALS, '0').replace(/0+$/, '');
  return `${whole}.${digits}`;
}

export function addNusdBaseUnits(a, b, code = 'INVALID_NUSD_AMOUNT') {
  const sum = parseNusdBaseUnits(a, code) + parseNusdBaseUnits(b, code);
  if (sum > UINT256_MAX) fail(code, 'NUSD amount addition overflows uint256.');
  return sum;
}

export function subtractNusdBaseUnits(a, b, code = 'INVALID_NUSD_AMOUNT') {
  const difference = parseNusdBaseUnits(a, code) - parseNusdBaseUnits(b, code);
  if (difference < 0n) fail(code, 'NUSD amount subtraction would go negative.');
  return difference;
}

/// Checked multiplication by an exact integer factor (for example
/// USD cents to NUSD base units). Both operands are parsed as
/// exact integers; the product must stay within uint256.
export function multiplyNusdBaseUnits(amount, factor, code = 'INVALID_NUSD_AMOUNT') {
  const product = parseExactNonNegativeInteger(amount, {code, max: null}) *
    parseExactNonNegativeInteger(factor, {code, max: null});
  if (product > UINT256_MAX) fail(code, 'NUSD amount multiplication overflows uint256.');
  return product;
}

export function sumNusdBaseUnits(values, code = 'INVALID_NUSD_AMOUNT') {
  let total = 0n;
  for (const value of values) total = addNusdBaseUnits(total, value, code);
  return total;
}

/// Returns -1, 0, or 1. Exact at any magnitude; no Number
/// conversion is involved at any point.
export function compareNusdBaseUnits(a, b, code = 'INVALID_NUSD_AMOUNT') {
  const left = parseNusdBaseUnits(a, code);
  const right = parseNusdBaseUnits(b, code);
  return left < right ? -1 : left > right ? 1 : 0;
}

/// Deep-convert a record for JSON/receipt serialization: every
/// BigInt becomes its canonical decimal string, arrays and plain
/// objects are rebuilt, other primitives pass through. This is
/// the boundary that keeps JSON.stringify from throwing on
/// BigInt record fields, and keeps amounts exact in the output.
/// Non-plain objects (Map, Set, Date, class instances) are
/// rejected rather than silently mangled.
export function serializeNusdAmounts(value, code = 'INVALID_NUSD_AMOUNT') {
  if (typeof value === 'bigint') return serializeNusdBaseUnits(value, code);
  if (Array.isArray(value)) return value.map((item) => serializeNusdAmounts(item, code));
  if (value !== null && typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) {
      fail(code, 'Only plain objects, arrays, primitives, and BigInt amounts serialize.');
    }
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = serializeNusdAmounts(item, code);
    }
    return out;
  }
  return value;
}
