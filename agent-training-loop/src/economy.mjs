// Internal credit only. Not money, not redeemable, no external transfer.
export class Economy {
  #balances = new Map();
  open(agentId, start = 100) { this.#balances.set(agentId, start); }
  balance(agentId) { return this.#balances.get(agentId) ?? 0; }
  spend(agentId, amount, why) {
    if (amount < 0) throw new Error('negative spend');
    if (this.balance(agentId) < amount) return { ok: false, reason: 'insufficient_credit', why };
    this.#balances.set(agentId, this.balance(agentId) - amount);
    return { ok: true, balance: this.balance(agentId) };
  }
  earn(agentId, amount, why) {
    if (amount < 0) throw new Error('negative earn');
    this.#balances.set(agentId, this.balance(agentId) + amount);
    return { ok: true, balance: this.balance(agentId), why };
  }
  snapshot() { return Object.fromEntries(this.#balances); }
}
