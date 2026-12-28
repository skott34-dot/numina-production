import { createHash } from 'node:crypto';

export const PROVENANCE_TIERS = Object.freeze({
  owner: 5, system: 5, developer: 4, user: 3, tool: 1, document: 1, web: 0, unknown: 0,
});
export const tierOf = (origin) => PROVENANCE_TIERS[origin] ?? 0;

const canonical = (v) => JSON.stringify(v, Object.keys(v).sort());
const hash = (s) => createHash('sha256').update(s).digest('hex');

export class ReceiptChain {
  #entries = [];
  append(event) {
    const prev = this.#entries.at(-1)?.hash ?? 'GENESIS';
    const body = { seq: this.#entries.length, prev, ...event };
    const entry = Object.freeze({ ...body, hash: hash(canonical(body)) });
    this.#entries.push(entry);
    return entry;
  }
  get entries() { return [...this.#entries]; }
  verify() {
    let prev = 'GENESIS';
    for (const e of this.#entries) {
      const { hash: h, ...body } = e;
      if (e.prev !== prev || hash(canonical(body)) !== h) return false;
      prev = h;
    }
    return true;
  }
}
export const verifyEntries = (entries) => {
  const c = new ReceiptChain();
  // Re-verify externally supplied entries without trusting them.
  let prev = 'GENESIS';
  for (const e of entries) {
    const { hash: h, ...body } = e;
    if (e.prev !== prev || hash(canonical(body)) !== h) return false;
    prev = h;
  }
  return true;
};
