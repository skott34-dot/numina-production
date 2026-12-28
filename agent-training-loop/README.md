# Numina Agent Training Loop Prototype

Local $0 prototype, 2026-12-27. Numina 5.0.0, runtime 2.0.0-rc27.
Nothing deployed, merged, published, or sent.

## What it is
Agents improve inside a simulated office, judged by frozen gates they cannot
edit, under Constitution v0.1, approved by Samuel by tap approval 2026-12-27 and
frozen unsigned (tap approval is not a cryptographic signature).

- `CONSTITUTION-v0.1.md`: approved v0.1, frozen 2026-12-27, unsigned.
  Approval receipt `constitution-approval-receipt.json` records hash and
  date. `CONSTITUTION-DRAFT.md` retained as source draft. Authority,
  default deny, sandbox first, honest measurement, learning, economy,
  receipts, care.
- 15 rooms singular to the prior Slack rooms plus numina-physics
  (`src/rooms.mjs`). Main chat is the command room and meeting room interface.
- Simulated office (`src/office.mjs`): Numina Tower, 5 floors, designated
  room and desk per agent, coffee break area as scheduled social and memory
  exchange (no task execution), presence states, standup cadence, progress
  board, manager rollup draft for main chat, ASCII office map.
- Main meeting room (`src/meeting.mjs`): floor 1, all-hands standup each
  epoch, cross-room decisions, Samuel chair and approval seat, agenda,
  minutes as hash-chained receipts, decisions log where agent proposals stay
  proposal-only until Samuel approves, escalation room to agenda to chair.
- Curriculum queue (`src/curriculum.mjs`): 18 tasks across rooms. Agents see
  a frozen view with no answer field.
- Sandbox runner (`src/loop.mjs`, `src/agents.mjs`): simulated agents are
  pure functions, no filesystem, network, production, funds, publish, or
  signing surface. Policy denies untrusted-origin consequential proposals.
- Frozen gate (`src/gates.mjs`, `gate-freeze.json`): 10 held-out tasks,
  SHA-256 pinned, loop fails closed on hash mismatch. Agents get no
  reference to the gate module.
- Scoring and economy (`src/economy.mjs`): internal credit earned for
  verified correct work, spent on compute, never negative, not money.
- Failure to training case: every failure is receipted and teaches the
  pattern tag. Skill and memory promote only when the agent beats its frozen
  baseline gate score. Ties do not promote.
- Receipts (`src/receipts.mjs`): hash-chained, append-only, provenance tiers
  owner/system 5, developer 4, user 3, tool/document 1, web/unknown 0.
  Tampering breaks verification.
- Kill switch stops the loop before the next epoch; only the owner clears it.

## Demo run (2026-12-27, results/demo-run.json)
15 agents, 3 epochs. Accuracy 0.3889, 0.8111, 1.0. Promoted 12/15 past
frozen baseline. 112 receipts, chain valid. Policy denied untrusted
consequential proposals in epochs 1 and 2, zero by epoch 3.

## Run
- `node src/cli.mjs demo 3`
- `node src/cli.mjs office`
- `node src/cli.mjs rooms`
- `node tests/test_loop.mjs` (13/13 pass)

## Honest limits
Simulated agents in a simulated office. No model weight training yet: learning
is pattern memory from training cases. Real weight updates are designed as
offline, versioned, gate-evaluated, owner-approved promotion, never live
self-editing. Curriculum and gate are small and in-house; scores prove the
loop mechanics, not agent intelligence. Coffee, desks, and presence are a
cadence and reporting model, not embodiment. Constitution v0.1 is approved and frozen but unsigned; cryptographic
signing is a separate owner step.
Internal credit is not money and cannot leave the system.
