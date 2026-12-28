// 15 rooms, singular to the prior Slack rooms (14 recorded channels) plus
// numina-physics, named by Samuel Dec 27 2026. Main chat is command room.
export const ROOMS = Object.freeze([
  ['numina', 'flagship command and identity'],
  ['numina-product', 'product definition and packaging'],
  ['numina-compliance-risk', 'compliance, risk, honest limits'],
  ['numina-strategy', 'strategy and sequencing'],
  ['numina-market-intel', 'market and competitor intelligence'],
  ['numina-engineering', 'engineering and builds'],
  ['numina-publicity-narrative', 'public narrative, approval gated'],
  ['numina-federal-capture', 'government proposals and capture'],
  ['numina-finance-treasury', 'finance and treasury, paper only'],
  ['numina-partnerships-sales', 'partnerships and sales, approval gated'],
  ['numina-legal', 'legal drafts, owner and counsel decide'],
  ['numina-accounting', 'accounting records'],
  ['numina-apple-deployment', 'Apple platform deployment'],
  ['numina-google-play-deployment', 'Google Play deployment'],
  ['numina-physics', 'physics and quantum'],
].map(([id, charter]) => Object.freeze({ id, charter, sandboxOnly: true })));

export const roomById = (id) => ROOMS.find((r) => r.id === id) ?? null;
