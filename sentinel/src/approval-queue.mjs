// Local approval queue, JSON file. Owner decides; proxy never forwards held calls without approval.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export class ApprovalQueue {
  constructor(path) { this.path = path; }
  read() {
    if (!this.path || !existsSync(this.path)) return [];
    try { const v = JSON.parse(readFileSync(this.path, 'utf8')); return Array.isArray(v) ? v : []; }
    catch { return []; }
  }
  write(items) {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(items, null, 2));
  }
  enqueue(entry) {
    const item = { id: randomUUID(), status: 'pending', created_at: new Date().toISOString(), ...entry };
    const items = this.read(); items.push(item); this.write(items);
    return item;
  }
  get(id) { return this.read().find(i => i.id === id) || null; }
  list(status) { const items = this.read(); return status ? items.filter(i => i.status === status) : items; }
  decide(id, decision, by = 'owner') {
    if (!['approved','rejected'].includes(decision)) throw new Error('decision must be approved|rejected');
    const items = this.read();
    const item = items.find(i => i.id === id);
    if (!item) throw new Error(`approval not found: ${id}`);
    if (item.status !== 'pending') throw new Error(`approval already ${item.status}`);
    item.status = decision; item.decided_at = new Date().toISOString(); item.decided_by = by;
    this.write(items);
    return item;
  }
}
