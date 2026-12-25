export const VERSION = '0.2.0';
export const PROFILE = Object.freeze({id:'numina-demo-rp-0.1',version:'0.1',environment:'test',issuer:'numina-demo',audience:'numina-demo-gateway',action:'simulate.commit',maxLifetimeSeconds:600,keyPurpose:'eac-test-authorization',canonicalization:'numina-ascii-json-v0.1',rules:'Frozen v0.2 source preserved; full hosted enforcement not claimed'});
export const encoder = new TextEncoder();
export function canonical(value) {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value,-0)) return String(value);
  if (typeof value === 'string' && /^[\x20-\x7e]*$/.test(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (value && Object.getPrototypeOf(value) === Object.prototype) return '{'+Object.keys(value).sort().map(k=>canonical(k)+':'+canonical(value[k])).join(',')+'}';
  throw new Error('NON_CANONICAL_VALUE');
}
export const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
export function unb64(s) { if (typeof s!=='string'||!s.length||!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('BASE64'); const b=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)); if(b64(b)!==s)throw new Error('BASE64'); return b; }
export async function digest(x) { return b64(await crypto.subtle.digest('SHA-256',encoder.encode(typeof x==='string'?x:canonical(x)))); }
export function exact(o,keys) { return o && !Array.isArray(o) && typeof o==='object' && Object.keys(o).sort().join(',')===keys.split(',').sort().join(','); }
export const token = s => typeof s==='string' && /^[A-Za-z0-9:_-]{1,100}$/.test(s);
export function schema(e) {
  if(!exact(e,'credential,signature')||!exact(e.signature,'alg,kid,purpose,value'))return false;
  const c=e.credential,s=e.signature;
  if(!exact(c,'version,environment,issuer,subject,audience,profile,action,resource,eventId,nonce,issuedAt,notBefore,expiresAt')) return false;
  if(!['version','environment','issuer','subject','audience','profile','action','resource','eventId','nonce'].every(k=>typeof c[k]==='string'&&c[k].length<=100))return false;
  if(!['subject','eventId','nonce'].every(k=>token(c[k]))||c.nonce.length<22)return false;
  if(!['issuedAt','notBefore','expiresAt'].every(k=>Number.isSafeInteger(c[k])&&c[k]>=0))return false;
  return s.alg==='Ed25519'&&token(s.kid)&&token(s.purpose)&&typeof s.value==='string'&&/^[A-Za-z0-9_-]{86}$/.test(s.value);
}
export const decision=(outcome,reason)=>({outcome,reason,profile:PROFILE.id,version:VERSION,scope:'test-only'});
export async function verifyCredential(e,keys,now=Math.floor(Date.now()/1000)) {
  if(!schema(e))return decision('INVALID','SCHEMA_INVALID');
  const c=e.credential,s=e.signature;
  const k=keys.find(k=>k.kid===s.kid);
  if(!k)return decision('INVALID','UNTRUSTED_KEY');
  if(s.purpose!==PROFILE.keyPurpose||k.purpose!==s.purpose||k.issuer!==c.issuer)return decision('INVALID','KEY_PURPOSE_OR_ISSUER');
  if(k.revoked)return decision('INVALID','KEY_REVOKED');
  try { const pk=await crypto.subtle.importKey('jwk',k.jwk,{name:'Ed25519'},false,['verify']); if(!await crypto.subtle.verify('Ed25519',pk,unb64(s.value),encoder.encode(canonical({credential:c,protected:{alg:s.alg,kid:s.kid,purpose:s.purpose}}))))return decision('INVALID','SIGNATURE_INVALID'); } catch {return decision('INVALID','SIGNATURE_INVALID');}
  if(c.version!=='0.1'||c.environment!=='test'||c.issuer!==PROFILE.issuer||c.audience!==PROFILE.audience||c.action!==PROFILE.action||c.resource!=='demo:ledger')return decision('INVALID','SCOPE_DENIED');
  if(c.profile!==PROFILE.id)return decision('REVALIDATION_REQUIRED','PROFILE_CHANGED');
  if(c.issuedAt>c.notBefore||c.notBefore>=c.expiresAt||c.expiresAt-c.issuedAt>PROFILE.maxLifetimeSeconds)return decision('INVALID','TIME_RANGE_INVALID');
  if(c.issuedAt>now||c.notBefore>now)return decision('REVALIDATION_REQUIRED','NOT_YET_VALID');
  if(c.expiresAt<=now)return decision('REVALIDATION_REQUIRED','EXPIRED');
  return decision('VALID_FOR_COMMIT','TEST_AUTHORITY_VALID');
}
export async function signCredential(c,jwk,kid='numina-demo-eac-1') {
  const protectedHeader={alg:'Ed25519',kid,purpose:PROFILE.keyPurpose};
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'Ed25519'},false,['sign']);
  const value=b64(await crypto.subtle.sign('Ed25519',key,encoder.encode(canonical({credential:c,protected:protectedHeader}))));
  return {credential:c,signature:{...protectedHeader,value}};
}
export function freshCredential(now=Math.floor(Date.now()/1000)) {return {version:'0.1',environment:'test',issuer:PROFILE.issuer,subject:'demo-user',audience:PROFILE.audience,profile:PROFILE.id,action:PROFILE.action,resource:'demo:ledger',eventId:crypto.randomUUID(),nonce:crypto.randomUUID(),issuedAt:now,notBefore:now,expiresAt:now+300};}

// Strict Ed25519 helpers imported from canonical local core a5dd1af4 (2026-12-24).
export const ED25519_GROUP_ORDER_L =
  2n ** 252n + 27742317777372353535851937790883648493n;
/** Ed25519 field prime p = 2^255 - 19. */
export const ED25519_FIELD_PRIME_P = 2n ** 255n - 19n;

/** Private JWK members (RFC 7517/7518): any of these in a trust bundle rejects it. */
export const PRIVATE_JWK_MEMBERS = Object.freeze(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth']);

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Strict unpadded base64url (RFC 4648 §5, AgentTrust §4/§6.2): rejects
 * padding ('='), '+', '/', whitespace, any other non-alphabet character,
 * a length congruent to 1 mod 4, and non-zero trailing pad bits. Returns
 * the decoded bytes. Throws on any violation. (atob is deliberately NOT
 * trusted here: it silently accepts padding and ignores whitespace.)
 * Mirror of decodeStrictBase64url in src/numina-protocol-verify.js.
 */
export function decodeStrictBase64url(text) {
  if (typeof text !== 'string') throw new Error('base64url input must be a string');
  if (text.length % 4 === 1) {
    throw new Error('base64url input has an impossible length (1 mod 4)');
  }
  for (let i = 0; i < text.length; i++) {
    if (BASE64URL_ALPHABET.indexOf(text[i]) === -1) {
      throw new Error(`base64url input contains a non-alphabet character at offset ${i}`);
    }
  }
  // Trailing pad bits must be zero: a 2-char tail carries 4 pad bits, a
  // 3-char tail carries 2 pad bits, a full group carries none.
  const rem = text.length % 4;
  if (rem === 2 && (BASE64URL_ALPHABET.indexOf(text[text.length - 1]) & 0x0f) !== 0) {
    throw new Error('base64url input has non-zero trailing pad bits');
  }
  if (rem === 3 && (BASE64URL_ALPHABET.indexOf(text[text.length - 1]) & 0x03) !== 0) {
    throw new Error('base64url input has non-zero trailing pad bits');
  }
  const standard = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), c => c.charCodeAt(0));
  // Round-trip: the decoded bytes must re-encode to exactly the input, so
  // no non-canonical spelling of the same bytes is ever accepted.
  if (b64(bytes) !== text) {
    throw new Error('base64url input is not in canonical unpadded form');
  }
  return bytes;
}

// Ed25519 field arithmetic over p = 2^255 - 19, in BigInt. Mirror of the
// strict point check in src/numina-protocol-verify.js (there done by
// @noble/curves with zip215: false plus an explicit small-order check);
// here it is done directly so this file stays dependency-free.
const ED25519_D = (() => {
  const p = ED25519_FIELD_PRIME_P;
  const mod = (n) => ((n % p) + p) % p;
  const modPow = (base, exp) => {
    let result = 1n;
    let b = mod(base);
    let e = exp;
    while (e > 0n) {
      if (e & 1n) result = mod(result * b);
      b = mod(b * b);
      e >>= 1n;
    }
    return result;
  };
  // d = -121665 / 121666 mod p.
  return mod(-121665n * modPow(121666n, p - 2n));
})();
function ed25519Mod(n) {
  const p = ED25519_FIELD_PRIME_P;
  return ((n % p) + p) % p;
}
function ed25519ModPow(base, exp) {
  const p = ED25519_FIELD_PRIME_P;
  let result = 1n;
  let b = ed25519Mod(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % p;
    b = (b * b) % p;
    e >>= 1n;
  }
  return result;
}
function ed25519ModSqrt(u, v) {
  // RFC 8032 §5.1.3 recovery: x = (u * v^3) * (u * v^7)^((p-5)/8).
  // Returns null when no square root exists.
  const p = ED25519_FIELD_PRIME_P;
  const v3 = ed25519ModPow(v, 3n);
  const v7 = ed25519ModPow(v, 7n);
  const x = ed25519Mod(u * v3 * ed25519ModPow(ed25519Mod(u * v7), (p - 5n) / 8n));
  const i = ed25519ModPow(2n, (p - 1n) / 4n); // sqrt(-1) mod p.
  const vx2 = ed25519Mod(v * x * x);
  if (vx2 === ed25519Mod(u)) return x;
  if (vx2 === ed25519Mod(-u)) return ed25519Mod(x * i);
  return null;
}
// Extended coordinates (X:Y:T:Z) with a = -1; identity is (0, 1, 0, 1).
function ed25519PointDouble(point) {
  const p = ED25519_FIELD_PRIME_P;
  const [x1, y1, t1, z1] = point;
  const a = ed25519Mod(x1 * x1);
  const b = ed25519Mod(y1 * y1);
  const c = ed25519Mod(2n * z1 * z1);
  const d = ed25519Mod(-a);
  const e = ed25519Mod(ed25519Mod(x1 + y1) * ed25519Mod(x1 + y1) - a - b);
  const g = ed25519Mod(d + b);
  const f = ed25519Mod(g - c);
  const h = ed25519Mod(d - b);
  return [ed25519Mod(e * f), ed25519Mod(g * h), ed25519Mod(e * h), ed25519Mod(f * g)];
}
function ed25519IsIdentity(point) {
  const [x, y, , z] = point;
  return x === 0n && y === z;
}
// Extended-coordinate point addition (Hisil et al. add-2008-hwcd,
// a = -1): A = X1*X2, B = Y1*Y2, C = T1*d*T2, D = Z1*Z2,
// E = (X1+Y1)*(X2+Y2)-A-B, F = D-C, G = D+C, H = B-A (a = -1),
// X3 = E*F, Y3 = G*H, T3 = E*H, Z3 = F*G. All values mod p.
function ed25519PointAdd(pointA, pointB) {
  const [x1, y1, t1, z1] = pointA;
  const [x2, y2, t2, z2] = pointB;
  const a = ed25519Mod(x1 * x2);
  const b = ed25519Mod(y1 * y2);
  const c = ed25519Mod(t1 * ED25519_D * t2);
  const d = ed25519Mod(z1 * z2);
  const e = ed25519Mod(ed25519Mod(x1 + y1) * ed25519Mod(x2 + y2) - a - b);
  const f = ed25519Mod(d - c);
  const g = ed25519Mod(d + c);
  const h = ed25519Mod(b + a);
  return [ed25519Mod(e * f), ed25519Mod(g * h), ed25519Mod(e * h), ed25519Mod(f * g)];
}
// Scalar multiplication by double-and-add, most-significant bit first.
// Identity is (0, 1, 0, 1). Only used with scalar L (torsion-free check).
function ed25519ScalarMultiply(point, scalar) {
  let result = [0n, 1n, 0n, 1n];
  const bits = scalar.toString(2);
  for (let i = 0; i < bits.length; i++) {
    result = ed25519PointDouble(result);
    if (bits[i] === '1') result = ed25519PointAdd(result, point);
  }
  return result;
}

/**
 * Strict Ed25519 point decoding (RFC 8032 strict form, AgentTrust §4):
 * the 32-byte encoding must decode with y < p, must re-encode to exactly
 * the input bytes, must NOT be a small-order point ([8]P is the
 * identity — the Forge GHSA-6889-vf6x-f3g5 forgery class, including the
 * identity 01 00…00 and the other 7 torsion points and their
 * non-canonical encodings), and must be TORSION-FREE ([L]P is the
 * identity — a dirty point, a prime-order point plus torsion, passes
 * the [8]P check but fails this one). Returns the 32 input bytes.
 * Throws on any violation. Canonical home of decodeStrictEd25519Point:
 * src/numina-protocol-verify.js delegates to this implementation.
 */
export function decodeStrictEd25519Point(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) {
    throw new Error('Ed25519 point must be 32 bytes');
  }
  const p = ED25519_FIELD_PRIME_P;
  const sign = (bytes[31] >> 7) & 1;
  const yBytes = new Uint8Array(bytes); // always a copy: bytes.slice() on a
  // Buffer shares memory, so clearing the sign bit below would corrupt the
  // caller's buffer and break the re-encode check for sign-1 inputs.
  yBytes[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(yBytes[i]);
  if (y >= p) throw new Error('Ed25519 point is non-canonical (y >= p)');
  const y2 = ed25519Mod(y * y);
  const u = ed25519Mod(y2 - 1n);
  const v = ed25519Mod(ED25519_D * y2 + 1n);
  const x = ed25519ModSqrt(u, v);
  if (x === null) throw new Error('Ed25519 point is not on the curve');
  if (x === 0n && sign === 1) throw new Error('Ed25519 point is non-canonical (x = 0 with sign bit set)');
  const xAdjusted = (x & 1n) === BigInt(sign) ? x : p - x;
  // Re-encode must equal the input bytes exactly.
  const reencoded = new Uint8Array(32);
  let yOut = y;
  for (let i = 0; i < 32; i++) {
    reencoded[i] = Number(yOut & 0xffn);
    yOut >>= 8n;
  }
  if (sign === 1) reencoded[31] |= 0x80;
  for (let i = 0; i < 32; i++) {
    if (reencoded[i] !== bytes[i]) throw new Error('Ed25519 point encoding is non-canonical');
  }
  // Small order: [8]P must not be the identity.
  const original = [xAdjusted, y, ed25519Mod(xAdjusted * y), 1n];
  let point = original;
  point = ed25519PointDouble(point);
  point = ed25519PointDouble(point);
  point = ed25519PointDouble(point);
  if (ed25519IsIdentity(point)) throw new Error('Ed25519 point is of small order');
  // Torsion-free: [L]P must be the identity. A dirty point (a prime-order
  // point plus torsion) passes the [8]P check above but fails this one,
  // and a signature over a dirty R verifies under the library's cofactored
  // equation — the same rule src/numina-protocol-verify.js enforces with
  // noble's isTorsionFree(). Order matters: this check alone would ACCEPT
  // the identity ([L]0 = 0), so the small-order check stays first.
  // Error string matches verify.js exactly: both paths throw the same.
  if (!ed25519IsIdentity(ed25519ScalarMultiply(original, ED25519_GROUP_ORDER_L))) {
    throw new Error('Ed25519 point is not torsion-free');
  }
  return bytes;
}

function bytesToBigIntLE(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

/**
 * Strict Ed25519 signature validation (AgentTrust §4/§6.2): the 64-byte
 * signature's R must be a canonical, torsion-free point (see
 * decodeStrictEd25519Point) and its S must be canonical, S < L.
 * Returns { r, s } with s as a BigInt. Throws on any violation.
 * Mirror of validateEd25519SignatureBytes in src/numina-protocol-verify.js.
 */
export function validateEd25519SignatureBytes(signature) {
  if (!(signature instanceof Uint8Array) || signature.length !== 64) {
    throw new Error('Ed25519 signature must be 64 bytes');
  }
  const r = signature.subarray(0, 32);
  decodeStrictEd25519Point(r);
  const s = bytesToBigIntLE(signature.subarray(32, 64));
  if (s >= ED25519_GROUP_ORDER_L) {
    throw new Error('Ed25519 signature scalar S is non-canonical (S >= L)');
  }
  return { r, s };
}

function findPrivateJwkMember(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return null;
  if (seen.has(value)) return null;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (PRIVATE_JWK_MEMBERS.includes(key)) return key;
    const nested = findPrivateJwkMember(value[key], seen);
    if (nested !== null) return nested;
  }
  return null;
}

/**
 * Decode one public JWK to its 32 raw Ed25519 bytes, strictly: the JWK
 * must be an OKP / Ed25519 key, its 'x' must be strict unpadded base64url
 * for exactly 32 bytes, the point must be canonical and torsion-free,
 * and the JWK must contain NO private member ('d', 'p', 'q', 'dp', 'dq',
 * 'qi', 'oth') anywhere in it. Throws on any violation.
 * Mirror of decodeJwkPublicKey in src/numina-protocol-verify.js.
 */
export function decodeJwkPublicKey(jwk) {
  if (jwk === null || typeof jwk !== 'object' || Array.isArray(jwk)) {
    throw new Error('JWK must be an object');
  }
  const privateMember = findPrivateJwkMember(jwk);
  if (privateMember !== null) {
    throw new Error(`trust bundle JWK contains private JWK member '${privateMember}'`);
  }
  if (jwk.kty !== 'OKP') throw new Error("JWK kty must be 'OKP'");
  if (jwk.crv !== 'Ed25519') throw new Error("JWK crv must be 'Ed25519'");
  const raw = decodeStrictBase64url(jwk.x);
  if (raw.length !== 32) throw new Error('JWK x must decode to 32 bytes');
  decodeStrictEd25519Point(raw);
  return raw;
}

// Strict JSON parsing for the JCS pre-image (AgentTrust §3): JSON.parse
// silently keeps the LAST duplicate member and accepts 1e999 as
// Infinity, so signed payloads arriving as raw text must go through
// this parser, never JSON.parse. Rejects duplicate object members at
// any depth, lone UTF-16 surrogates (raw or \u-escaped), non-finite
// numbers, trailing data, and nesting past the depth bound. Integer
// values past Number.MAX_SAFE_INTEGER are refused outright: Number()
// would collapse adjacent integers above 2^53 into one identity, so
// exact amounts and identifiers must arrive as decimal strings and be
// parsed with BigInt by the consumer (BigInt audit P1, Dec 15 2026).
// Mirror of parseStrictJson in src/numina-protocol-verify.js.
const STRICT_JSON_MAX_DEPTH = 200;

export function parseStrictJson(text) {
  if (typeof text !== 'string') throw new Error('strict JSON input must be a string');
  let i = 0;
  const n = text.length;
  const fail = (message) => {
    throw new Error(`strict JSON: ${message} at offset ${i}`);
  };
  const skipWhitespace = () => {
    while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  };
  const parseLiteral = (word, value) => {
    if (text.startsWith(word, i)) {
      i += word.length;
      return value;
    }
    fail(`invalid literal, expected '${word}'`);
    return undefined;
  };
  const isDigit = (c) => c >= '0' && c <= '9';
  const parseNumber = () => {
    const start = i;
    if (text[i] === '-') i++;
    if (text[i] === '0') {
      i++;
    } else if (text[i] >= '1' && text[i] <= '9') {
      while (i < n && isDigit(text[i])) i++;
    } else {
      fail('invalid number');
    }
    if (text[i] === '.') {
      i++;
      if (!isDigit(text[i])) fail('invalid number: digit expected after decimal point');
      while (i < n && isDigit(text[i])) i++;
    }
    if (text[i] === 'e' || text[i] === 'E') {
      i++;
      if (text[i] === '+' || text[i] === '-') i++;
      if (!isDigit(text[i])) fail('invalid number: digit expected in exponent');
      while (i < n && isDigit(text[i])) i++;
    }
    const token = text.slice(start, i);
    const value = Number(token);
    if (!Number.isFinite(value)) fail('number is not finite');
    if (!/[.eE]/.test(token)) {
      const exact = BigInt(token);
      if (exact > BigInt(Number.MAX_SAFE_INTEGER) || exact < -BigInt(Number.MAX_SAFE_INTEGER)) {
        fail('integer exceeds safe range; use a decimal string');
      }
    } else if (Number.isInteger(value) && Math.abs(value) > Number.MAX_SAFE_INTEGER) {
      fail('integer exceeds safe range; use a decimal string');
    }
    return value;
  };
  const parseHex4 = () => {
    if (i + 4 > n || !/^[0-9a-fA-F]{4}$/.test(text.slice(i, i + 4))) {
      fail('invalid \\u escape');
    }
    const code = Number.parseInt(text.slice(i, i + 4), 16);
    i += 4;
    return code;
  };
  const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;
  const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;
  const parseString = () => {
    // text[i] === '"'.
    i++;
    let out = '';
    while (i < n) {
      const code = text.charCodeAt(i);
      if (code === 0x22) {
        i++;
        return out;
      }
      if (code === 0x5c) {
        i++;
        const esc = text[i];
        if (esc === undefined) fail('unterminated escape');
        i++;
        if (esc === '"') out += '"';
        else if (esc === '\\') out += '\\';
        else if (esc === '/') out += '/';
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u') {
          const first = parseHex4();
          if (isHighSurrogate(first)) {
            if (text[i] !== '\\' || text[i + 1] !== 'u') {
              fail('lone surrogate in string');
            }
            i += 2;
            const second = parseHex4();
            if (!isLowSurrogate(second)) fail('lone surrogate in string');
            out += String.fromCharCode(first, second);
          } else if (isLowSurrogate(first)) {
            fail('lone surrogate in string');
          } else {
            out += String.fromCharCode(first);
          }
        } else {
          fail(`invalid escape '\\${esc}'`);
        }
        continue;
      }
      if (code < 0x20) fail('unescaped control character in string');
      if (isHighSurrogate(code)) {
        const next = i + 1 < n ? text.charCodeAt(i + 1) : -1;
        if (!isLowSurrogate(next)) fail('lone surrogate in string');
        out += text[i] + text[i + 1];
        i += 2;
        continue;
      }
      if (isLowSurrogate(code)) fail('lone surrogate in string');
      out += text[i];
      i++;
    }
    fail('unterminated string');
    return '';
  };
  const parseObject = (depth) => {
    // text[i] === '{'.
    i++;
    const obj = {};
    const seen = new Set();
    skipWhitespace();
    if (text[i] === '}') {
      i++;
      return obj;
    }
    while (true) {
      skipWhitespace();
      if (text[i] !== '"') fail('object member name must be a string');
      const key = parseString();
      if (seen.has(key)) fail(`duplicate object member '${key}'`);
      seen.add(key);
      skipWhitespace();
      if (text[i] !== ':') fail("expected ':' after object member name");
      i++;
      obj[key] = parseValue(depth + 1);
      skipWhitespace();
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (text[i] === '}') {
        i++;
        return obj;
      }
      fail("expected ',' or '}' in object");
    }
  };
  const parseArray = (depth) => {
    // text[i] === '['.
    i++;
    const arr = [];
    skipWhitespace();
    if (text[i] === ']') {
      i++;
      return arr;
    }
    while (true) {
      arr.push(parseValue(depth + 1));
      skipWhitespace();
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (text[i] === ']') {
        i++;
        return arr;
      }
      fail("expected ',' or ']' in array");
    }
  };
  const parseValue = (depth) => {
    if (depth > STRICT_JSON_MAX_DEPTH) fail('nesting too deep');
    skipWhitespace();
    if (i >= n) fail('unexpected end of input');
    const c = text[i];
    if (c === '{') return parseObject(depth);
    if (c === '[') return parseArray(depth);
    if (c === '"') return parseString();
    if (c === 't') return parseLiteral('true', true);
    if (c === 'f') return parseLiteral('false', false);
    if (c === 'n') return parseLiteral('null', null);
    if (c === '-' || isDigit(c)) return parseNumber();
    fail(`unexpected character ${JSON.stringify(c)}`);
    return undefined;
  };
  const value = parseValue(0);
  skipWhitespace();
  if (i !== n) fail('trailing data after top-level value');
  return value;
}

function hasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= str.length || str.charCodeAt(i + 1) < 0xdc00 || str.charCodeAt(i + 1) > 0xdfff) {
        return true;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

// Fail-closed walk of a live JS value before canonicalization: rejects
// lone surrogates (in strings and member names), non-finite numbers,
// undefined / function / symbol / bigint values, symbol-keyed properties
// and cyclic values — the same live-value rules canonicalBytes enforces in
// src/numina-protocol-verify.js (there as assertJsonValue). A payload
// carrying one of these would otherwise canonicalize as if the member were
// absent, or sign bytes no strict verifier will accept.
export function assertStrictJsonValue(value, seen = new Set()) {
  if (value === null) return;
  const t = typeof value;
  if (t === 'string') {
    if (hasLoneSurrogate(value)) throw new Error('payload string contains a lone surrogate');
    return;
  }
  if (t === 'number') {
    if (!Number.isFinite(value)) throw new Error('payload number is not finite');
    return;
  }
  if (t === 'boolean') return;
  if (t === 'object') {
    if (seen.has(value)) throw new Error('payload has a cyclic reference');
    seen.add(value);
    try {
      if (Object.getOwnPropertySymbols(value).length > 0) {
        throw new Error('payload has symbol-keyed properties');
      }
      if (Array.isArray(value)) {
        for (const element of value) assertStrictJsonValue(element, seen);
      } else {
        for (const key of Object.keys(value)) {
          if (hasLoneSurrogate(key)) throw new Error('payload member name contains a lone surrogate');
          assertStrictJsonValue(value[key], seen);
        }
      }
    } finally {
      seen.delete(value);
    }
    return;
  }
  throw new Error(`payload is not JSON-canonicalizable (found ${t})`);
}
