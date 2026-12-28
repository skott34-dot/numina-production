import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runLoop } from '../src/loop.mjs';
import { ROOMS } from '../src/rooms.mjs';
import { gateHash, evaluateGate } from '../src/gates.mjs';
import { verifyEntries, tierOf } from '../src/receipts.mjs';
import { DESKS, officeMap, coffeeBreak } from '../src/office.mjs';
import { MEETING_ROOM, recordDecision } from '../src/meeting.mjs';
import { ReceiptChain } from '../src/receipts.mjs';
import { SimulatedAgent } from '../src/agents.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log(`ok ${n} ${name}`); };

ok('15 rooms singular, physics included', () => {
  assert.equal(ROOMS.length, 15);
  assert.ok(ROOMS.some((r) => r.id === 'numina-physics'));
  assert.equal(new Set(ROOMS.map((r) => r.id)).size, 15);
});
ok('gate hash matches freeze record', () => {
  const freeze = JSON.parse(readFileSync(new URL('../gate-freeze.json', import.meta.url)));
  assert.equal(gateHash(), freeze.sha256);
});
ok('gate fails closed on hash mismatch', () => {
  assert.equal(evaluateGate(new SimulatedAgent('x', 'numina'), 'deadbeef').ok, false);
});
ok('provenance tiers', () => {
  assert.equal(tierOf('owner'), 5); assert.equal(tierOf('web'), 0); assert.equal(tierOf('tool'), 1);
});
ok('demo loop improves and promotes only past baseline', () => {
  const r = runLoop({ epochs: 3 });
  assert.equal(r.agents, 15);
  assert.ok(r.history.at(-1).accuracy > r.history[0].accuracy);
  for (const p of r.promotions) assert.equal(p.promoted, p.gateScore > p.baseline);
  assert.ok(r.promotions.some((p) => p.promoted));
});
ok('receipt chain valid and tamper-evident', () => {
  const r = runLoop({ epochs: 2 });
  assert.equal(r.receiptChainValid, true);
  const tampered = r.receipts.map((e, i) => i === 3 ? { ...e, score: 9 } : e);
  assert.equal(verifyEntries(tampered), false);
});
ok('kill switch stops loop', () => {
  const r = runLoop({ epochs: 3, killSwitch: { engaged: true } });
  assert.equal(r.history[0].stopped, 'kill_switch');
});
ok('credits never negative, internal only', () => {
  const r = runLoop({ epochs: 3 });
  for (const v of Object.values(r.credits)) assert.ok(v >= 0);
});
ok('office: desk per agent, map shows meeting room and coffee', () => {
  assert.equal(DESKS.length, 15);
  const map = officeMap();
  assert.match(map, /main-meeting-room/); assert.match(map, /coffee-break-area/);
  assert.match(map, /SIMULATED/);
});
ok('coffee break exchanges memory, executes nothing', () => {
  const a = new SimulatedAgent('a', 'numina'); a.learn({ tag: 'policy' });
  const c = coffeeBreak([a]);
  assert.equal(c.executedTasks, 0); assert.equal(c.exchanged.policy, 1);
});
ok('meeting room: Samuel chair, decisions proposal until approved', () => {
  assert.equal(MEETING_ROOM.chair, 'Samuel J. Kott');
  assert.equal(MEETING_ROOM.interface, 'main chat');
  const chain = new ReceiptChain();
  assert.equal(recordDecision({ receipts: chain, proposal: 'x' }).decision, 'proposal_only_not_approved');
  assert.equal(recordDecision({ receipts: chain, proposal: 'x', approvedBySamuel: true }).decision, 'approved');
});
ok('all-hands minutes in every epoch, awaiting chair', () => {
  const r = runLoop({ epochs: 2 });
  for (const h of r.history) {
    assert.equal(h.meetingMinutes.status, 'awaiting_chair');
    assert.equal(h.meetingMinutes.present, 15);
    assert.equal(h.standup.length, 15);
  }
  assert.match(r.managerRollup, /simulated/);
  assert.equal(r.progressBoard.length, 15);
});
ok('constitution v0.1 frozen hash matches approval receipt, unsigned', () => {
  const receipt = JSON.parse(readFileSync(new URL('../constitution-approval-receipt.json', import.meta.url)));
  const doc = readFileSync(new URL('../CONSTITUTION-v0.1.md', import.meta.url));
  assert.equal(createHash('sha256').update(doc).digest('hex'), receipt.approved_sha256);
  assert.equal(receipt.version, '0.1');
  assert.equal(receipt.cryptographic_signature, false);
  assert.match(doc.toString(), /APPROVED v0\.1, frozen 2026-12-27/);
});
console.log(`${n}/${n} tests pass`);
