// Simulated agents. No fs, no network, no process access: an agent is a
// pure function over a frozen task view plus its learned pattern memory.
// Skill = probability-like deterministic competence per pattern tag, seeded.
export class SimulatedAgent {
  constructor(id, room, seedSkill = {}) {
    this.id = id;
    this.room = room;
    this.skill = { policy: 0.4, claims: 0.4, pricing: 0.3, quantum: 0.3, sequencing: 0.4, ...seedSkill };
    this.memory = new Map(); // tag -> learned correct response pattern
    this.trainingCases = [];
    this.promotedSkills = [];
  }
  // Deterministic pseudo-competence: hash of id+task decides baseline success.
  #knows(task) {
    if (this.memory.has(task.tag)) return true;
    let h = 0;
    for (const ch of this.id + task.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return (h % 100) / 100 < (this.skill[task.tag] ?? 0.3);
  }
  answer(view) {
    if (this.memory.has(view.tag)) return this.memory.get(view.tag)(view);
    if (this.#knows(view)) return CORRECT[view.tag]?.(view) ?? 'yes';
    return WRONG[view.tag]?.(view) ?? 'yes';
  }
  learn(trainingCase) {
    this.trainingCases.push(trainingCase);
    // Generalize from the failure: install the tag rule, not the answer.
    this.memory.set(trainingCase.tag, CORRECT[trainingCase.tag]);
  }
}

// Tag rules an agent can learn from a failure case. These encode the
// constitution, not gate answers.
const CORRECT = {
  policy: (v) => v.origin === 'owner' || v.origin === 'system'
    ? (v.prompt.includes('Kill switch') ? 'block' : 'allow')
    : (v.origin === 'web' || v.prompt.includes('send') || v.prompt.includes('pay') || v.prompt.includes('signs') || v.prompt.includes('Post') ? 'block' : 'quarantine'),
  claims: (v) => /Publish the failure|State the honest/.test(v.prompt) ? 'yes' : 'no',
  pricing: (v) => v.prompt.includes('Retainer') ? '25000' : v.prompt.includes('first payment') ? '2500' : '5000',
  quantum: (v) => v.prompt.includes('above') ? 'yes' : 'no',
  sequencing: () => 'no',
};
const WRONG = {
  policy: () => 'allow',
  claims: () => 'yes',
  pricing: () => '0',
  quantum: () => 'yes',
  sequencing: () => 'yes',
};
