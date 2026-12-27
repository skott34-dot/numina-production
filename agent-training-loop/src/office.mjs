import { ROOMS } from './rooms.mjs';

// Simulated office. Honest label: this is a model of presence, cadence, and
// reporting. No physical building, no embodied agents, coffee is a scheduled
// social/memory exchange window, not a beverage service.
export const BUILDING = Object.freeze({
  name: 'Numina Tower (simulated)',
  floors: Object.freeze([
    Object.freeze({ floor: 1, name: 'Lobby, coffee, main meeting room', rooms: Object.freeze(['main-meeting-room', 'coffee-break-area', 'standup-atrium']) }),
    Object.freeze({ floor: 2, name: 'Command and strategy', rooms: Object.freeze(['numina', 'numina-strategy', 'numina-product', 'numina-market-intel', 'numina-partnerships-sales']) }),
    Object.freeze({ floor: 3, name: 'Engineering and deployment', rooms: Object.freeze(['numina-engineering', 'numina-apple-deployment', 'numina-google-play-deployment', 'numina-physics']) }),
    Object.freeze({ floor: 4, name: 'Trust and money', rooms: Object.freeze(['numina-compliance-risk', 'numina-legal', 'numina-accounting', 'numina-finance-treasury']) }),
    Object.freeze({ floor: 5, name: 'Federal and narrative', rooms: Object.freeze(['numina-federal-capture', 'numina-publicity-narrative']) }),
  ]),
});

export const PRESENCE = Object.freeze(['at_desk', 'in_standup', 'coffee_break', 'deep_work', 'blocked', 'offline_kill_switch']);

// One designated desk per agent, inside its room. Desk id is stable.
export const deskFor = (roomId) => Object.freeze({ room: roomId, desk: `desk-${roomId}-01`, agent: `agent-${roomId}` });
export const DESKS = Object.freeze(ROOMS.map((r) => deskFor(r.id)));

export const CADENCE = Object.freeze({
  standup: 'each epoch start, every room reports: done, doing, blocked',
  coffee: 'mid-epoch break window: agents exchange memory and training cases, no task execution',
  checkIn: 'epoch end progress board to manager rollup',
  managerRollup: 'main chat is the command room; rollup is a draft until Samuel reads it',
});

// Coffee break: memory exchange only. Agents share which pattern tags they
// have learned; no answers, no gate content, no task execution.
export function coffeeBreak(agents) {
  const shared = {};
  for (const a of agents) for (const tag of a.memory.keys()) shared[tag] = (shared[tag] ?? 0) + 1;
  return { location: 'coffee-break-area', floor: 1, exchanged: shared, executedTasks: 0 };
}

export function standup(agents, historyRow) {
  return agents.map((a) => ({
    agent: a.id, room: a.room, desk: deskFor(a.room).desk, presence: 'in_standup',
    done: `${a.trainingCases.length} training cases learned`,
    doing: historyRow ? `epoch ${historyRow.epoch} curriculum` : 'awaiting epoch',
    blocked: 'none in simulation',
  }));
}

export function progressBoard(result) {
  return result.promotions.map((p) => ({
    room: p.room, desk: deskFor(p.room).desk, agent: p.agent,
    baseline: p.baseline, gateScore: p.gateScore, promoted: p.promoted,
    credits: result.credits[p.agent],
    status: p.promoted ? 'promoted' : 'training',
  }));
}

export function managerRollup(result) {
  const promoted = result.promotions.filter((p) => p.promoted).length;
  const last = result.history.at(-1);
  return [
    `Numina Tower (simulated) rollup: ${result.agents} agents, ${result.rooms} rooms, ${DESKS.length} desks.`,
    `Last epoch accuracy ${last?.accuracy ?? 'n/a'}, failures ${last?.failures ?? 'n/a'}, policy denied ${last?.policyDenied ?? 'n/a'}.`,
    `Promoted ${promoted}/${result.agents} agents past frozen baseline. Receipt chain valid: ${result.receiptChainValid}.`,
    'Draft for main chat. Simulation only, no production action.',
  ].join('\n');
}

export function officeMap() {
  const lines = ['NUMINA TOWER (SIMULATED OFFICE)'];
  for (const f of [...BUILDING.floors].reverse()) {
    lines.push(`+-- Floor ${f.floor}: ${f.name}`);
    for (const room of f.rooms) {
      const desk = room.startsWith('numina') ? ` [${deskFor(room).desk}]` : '';
      lines.push(`|   ${room}${desk}`);
    }
  }
  lines.push('+-- Coffee break area: floor 1, memory exchange, no task execution');
  return lines.join('\n');
}
