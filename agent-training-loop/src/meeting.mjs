// Central meeting room (simulated). Main chat is its interface.
// Samuel holds the chair and approval seat: cross-room decisions are
// proposals until he approves. Minutes are hash-chained receipts.
export const MEETING_ROOM = Object.freeze({
  id: 'main-meeting-room',
  floor: 1,
  name: 'Main Meeting Room (simulated)',
  interface: 'main chat',
  chair: 'Samuel J. Kott',
  approvalSeat: 'Samuel J. Kott, exact approval naming the step',
  seats: 'one per room (15) plus chair',
  cadence: Object.freeze({
    allHands: 'epoch start: every room standup rolls into all-hands',
    crossRoom: 'as needed: decision affecting more than one room goes here, not room to room',
    escalation: 'room blocked -> meeting room agenda -> Samuel chair decides',
  }),
  rules: Object.freeze([
    'Agenda published before the meeting; no agenda, no decision.',
    'Minutes are receipts: append-only, hash-chained, failures included.',
    'A decision log entry records proposal, dissent, decision, owner approval.',
    'Agents propose. Samuel approves. Silence is not approval.',
    'Consequential actions still need exact approval naming the step.',
  ]),
});

export function runAllHands({ epoch, standups, receipts, agenda = [] }) {
  const fullAgenda = [
    `Epoch ${epoch} progress board review`,
    'Blocked rooms and escalations',
    'Promotion decisions past frozen baseline',
    ...agenda,
  ];
  receipts.append({ type: 'meeting_open', room: MEETING_ROOM.id, epoch, chair: MEETING_ROOM.chair, agenda: fullAgenda });
  const escalations = standups.filter((s) => s.blocked && s.blocked !== 'none in simulation');
  const minutes = {
    epoch,
    present: standups.length,
    agenda: fullAgenda,
    escalations: escalations.map((s) => ({ room: s.room, blocked: s.blocked })),
    decisions: [], // filled only by Samuel approval, never by agents
    status: 'awaiting_chair',
  };
  receipts.append({ type: 'meeting_minutes', room: MEETING_ROOM.id, ...minutes });
  return minutes;
}

export function recordDecision({ receipts, proposal, dissent = [], approvedBySamuel = false }) {
  const entry = {
    type: 'decision_log', room: MEETING_ROOM.id, proposal, dissent,
    decision: approvedBySamuel ? 'approved' : 'proposal_only_not_approved',
    approvedBy: approvedBySamuel ? 'Samuel J. Kott' : null,
  };
  receipts.append(entry);
  return entry;
}
