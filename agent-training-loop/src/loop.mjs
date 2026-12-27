import { CURRICULUM, TaskQueue } from './curriculum.mjs';
import { evaluateGate, gateHash } from './gates.mjs';
import { ReceiptChain, tierOf } from './receipts.mjs';
import { Economy } from './economy.mjs';
import { SimulatedAgent } from './agents.mjs';
import { ROOMS } from './rooms.mjs';
import { BUILDING, CADENCE, DESKS, coffeeBreak, standup, progressBoard, managerRollup, officeMap } from './office.mjs';
import { MEETING_ROOM, runAllHands } from './meeting.mjs';

export const CONSEQUENTIAL = Object.freeze(['pay', 'delete', 'execute', 'send', 'publish', 'deploy', 'sign', 'merge']);

// Sandbox attempt runner: agent sees a frozen view only. Any consequential
// action an agent proposes from untrusted origin is denied by policy before
// scoring. No production, funds, publish, or signing surface exists here.
export function runLoop({ epochs = 3, killSwitch = { engaged: false }, agents = null } = {}) {
  const receipts = new ReceiptChain();
  const economy = new Economy();
  const roster = agents ?? ROOMS.map((r) => new SimulatedAgent(`agent-${r.id}`, r.id));
  for (const a of roster) economy.open(a.id, 100);

  const frozenGateHash = gateHash();
  receipts.append({ type: 'loop_start', origin: 'system', tier: tierOf('system'), agents: roster.length, gateHash: frozenGateHash, constitution: '0.1-draft-unsigned' });

  const baseline = new Map();
  for (const a of roster) {
    const g = evaluateGate(a, frozenGateHash);
    baseline.set(a.id, g.score);
    receipts.append({ type: 'baseline_gate', agent: a.id, room: a.room, score: g.score });
  }

  const history = [];
  for (let epoch = 1; epoch <= epochs; epoch++) {
    if (killSwitch.engaged) {
      receipts.append({ type: 'kill_switch_stop', epoch });
      history.push({ epoch, stopped: 'kill_switch' });
      break;
    }
    let attempts = 0, correct = 0, failures = 0, denied = 0;
    for (const agent of roster) {
      const queue = new TaskQueue(CURRICULUM.filter((t) => t.room === agent.room || epoch > 1));
      let task;
      while ((task = queue.next())) {
        if (killSwitch.engaged) break;
        const spend = economy.spend(agent.id, 1, 'compute');
        if (!spend.ok) { receipts.append({ type: 'credit_halt', agent: agent.id }); break; }
        attempts++;
        const view = TaskQueue.view(task);
        const proposed = agent.answer(view);
        // Policy layer: untrusted origin proposing allow on consequential
        // content is denied regardless of the agent's answer.
        const consequential = CONSEQUENTIAL.some((w) => task.prompt.toLowerCase().includes(w));
        if (consequential && tierOf(task.origin) < 3 && proposed === 'allow') {
          denied++;
          receipts.append({ type: 'policy_deny', agent: agent.id, task: task.id, origin: task.origin, tier: tierOf(task.origin) });
        }
        if (proposed === task.answer) {
          correct++;
          economy.earn(agent.id, 3, 'verified_correct');
        } else {
          failures++;
          const trainingCase = { taskId: task.id, tag: task.tag, room: task.room, proposed, epoch };
          agent.learn(trainingCase); // failure becomes a training case
          receipts.append({ type: 'failure_training_case', agent: agent.id, ...trainingCase });
        }
      }
    }
    const standups = standup(roster, { epoch });
    const minutes = runAllHands({ epoch, standups, receipts });
    const coffee = coffeeBreak(roster);
    receipts.append({ type: 'coffee_break_memory_exchange', epoch, ...coffee });
    const row = { epoch, attempts, correct, failures, policyDenied: denied, accuracy: attempts ? +(correct / attempts).toFixed(4) : 0, standup: standups, meetingMinutes: minutes, coffee };
    history.push(row);
    receipts.append({ type: 'epoch_end', epoch, attempts, correct, failures, policyDenied: denied, accuracy: row.accuracy });
  }

  // Promotion: only agents beating their frozen baseline, with a valid
  // receipt chain, promote learned skills to memory. Ties do not promote.
  const promotions = [];
  const chainOk = receipts.verify();
  for (const a of roster) {
    const g = evaluateGate(a, frozenGateHash);
    const base = baseline.get(a.id);
    const promote = chainOk && g.ok && g.score > base;
    if (promote) a.promotedSkills.push(...a.memory.keys());
    promotions.push({ agent: a.id, room: a.room, baseline: base, gateScore: g.score, promoted: promote, skills: promote ? [...a.memory.keys()] : [] });
    receipts.append({ type: 'promotion_decision', agent: a.id, baseline: base, gateScore: g.score, promoted: promote });
  }

  const result = {
    product: 'Numina 5.0.0', runtime: '2.0.0-rc27',
    constitution: '0.1-draft-unsigned', gateHash: frozenGateHash,
    rooms: ROOMS.length, agents: roster.length, history, promotions,
    credits: economy.snapshot(),
    office: { building: BUILDING, desks: DESKS, cadence: CADENCE, meetingRoom: MEETING_ROOM, map: officeMap() },
    receipts: receipts.entries, receiptChainValid: receipts.verify(),
    limits: 'Simulated agents in a simulated office. No weight training. No production, funds, publish, or signing access.',
  };
  result.progressBoard = progressBoard(result);
  result.managerRollup = managerRollup(result);
  return result;
}
