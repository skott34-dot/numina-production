# Numina constitution reconciliation, 2026-12-27

Status: reconciliation record; Constitution v0.4 RATIFIED by Samuel
voice approval 2026-12-27 19:05 CST, unsigned (cryptographic_signature: false). Nothing merged, deployed, or
signed by this document. It does not alter any frozen file or hash.
Samuel J. Kott is the owner and final authority.

## The short answer

Today's v0.1 is not the first constitution and does not replace
anything. It is renamed in reference as the **Agent Office Charter
v0.1**, an amendment layer for agents and the office, sitting under
the prior constitutions. The frozen file keeps its original name
and hash so the approval receipt stays verifiable.

One line: "The kernel is from October. Dec 27 we gave the agents an
office under it."

## Hierarchy, highest first

1. **Constitutional kernel, Authority Physics v0.2**
   `~/workspace/numina-production/docs/Frozen-Constitution-v0.2.md`
   SHA-256 `38be7b9764e717a4898463f5ce2063252ce8b1e2bc7cb234361ef8b4c8fabe1d`
   Decision values only `ALLOW`, `DENY`, `ESCALATE`. Invariants
   C1 Authority Non-Creation, C2 Attenuation, C3 Exclusive Occupancy,
   C4 Commit Uniqueness, C5 Reality Preservation, C6 No Optimistic
   Release, C7 Finality Non-Bootstrapping, C8 Dependency Closure,
   C9 Historical Immutability, C10 Administrative Non-Sovereignty,
   C11 Atomic Transition, C12 Projection Equivalence,
   C13 Deterministic Projection, C14 Recovery Reachability.
   Plus distributed law, failure law, credential law.

2. **Constitution v0.3, ratified 2026-10-30**
   `~/workspace/your_files/numina-constitution-v0.3-ratified-2026-10-30.md`
   SHA-256 `13c1f97efde5010e84eeaeddbfbb40d423fcb632f968bfb928e2cb4aed23f5d0`
   Reproduces the v0.2 kernel unchanged and adds Part 1A:
   `ALLOW`, `DENY`, `ESCALATE` are reserved to Samuel J. Kott alone.
   No agent, assistant, or system may issue, co-issue, substitute,
   or override. A recommendation is not a decision. No silent
   default: a missing decision is not an approval, and a past
   decision does not carry to a different operation.

3. **Global Enterprise Constitution, ratified 2026-10-29**
   `~/workspace/numina-production/GLOBAL_ENTERPRISE_CONSTITUTION.yaml`
   SHA-256 `6507fe9e1558f4784a074c89f63754592cc29ac1f61ba6dc1b9ec596e22f016b`
   Schema `numina.global-enterprise.v1`, ratified_at
   `2026-10-29T04:07:00Z`, target release `1.9.0-rc27`.
   Authority hierarchy, edge tier, compute tiers, financial ledger,
   enterprise invariants: zero pruning, fail-closed security,
   single root of truth, linear verification complexity.
   This is the enterprise and topology layer. Its topology entries
   are a design record, not proof every tier is live today.

4. **Agent Office Charter v0.1, approved 2026-12-27**
   Frozen file, original name retained:
   `~/workspace/your_files/numina-agent-training-loop-2026-12-27/CONSTITUTION-v0.1.md`
   SHA-256 `5fb5a55637440f79e957f5266efbbc32a70d96c762caccdddc4bcc0411273caf`
   Approval receipt:
   `constitution-approval-receipt.json` in the same package.
   Tap approval 2026-12-27 14:32:51 CST, America/Chicago,
   `cryptographic_signature: false`. Unsigned. Signing is a
   separate owner step.
   Scope: agents, rooms, desks, standups, training gates, internal
   credit, receipts, care. Numina 5.0.0, runtime 2.0.0-rc27.

Note on order: v0.3 (Oct 30) sits above the Global Enterprise
Constitution (Oct 29) for decision authority because Part 1A is an
owner reservation on the kernel itself. The Global file governs
enterprise topology and invariants where it does not conflict.

## Conflict rule

Stricter wins. Default deny wins.

- If any layer denies or escalates, the action does not proceed on
  a lower layer's permission.
- A lower layer may narrow authority, never widen it. This is C2
  Attenuation and the credential law: endpoint recognition can
  only narrow issued authority.
- No layer creates authority another layer withheld: C1 Authority
  Non-Creation, C10 Administrative Non-Sovereignty.
- Uncertainty never increases reachable authority: kernel failure
  law. Unknown external effect stays occupied until proof narrows
  it.
- Only Samuel issues `ALLOW`, `DENY`, `ESCALATE` for consequential
  transitions (v0.3 Part 1A). Agent verdicts, scores, quarantines,
  and recommendations are evidence and gating, not owner decisions.
- Exact approval for one operation never carries to another.

## Mapping, Agent Office Charter clauses to prior law

| Charter v0.1 | Prior source | Reading |
|---|---|---|
| Art. 1 Authority, Samuel final, provenance tiers, tool content is data | v0.3 Part 1A owner-only decisions; C1, C10; credential law | Charter applies owner reservation to agents. Provenance tiers are an agent-layer narrowing, not a new authority source. |
| Art. 2 Default deny, exact approval, untrusted origin never authorizes, kill switch owner-cleared | Kernel failure law; C6 No Optimistic Release; Global Invariant 2 fail-closed; v0.3 no silent default | Same rule, agent surface. Kill switch is a deny mechanism, never an allow mechanism. |
| Art. 3 Sandbox first, no production/fund/publish/signing access, promotion by review and gates, rollback | C3 Exclusive Occupancy; C8 Dependency Closure; C14 Recovery Reachability; distributed law partition before use | Sandbox is partitioned authority. Promotion is a new owner decision, not a carry-over. |
| Art. 4 Honest measurement, frozen gates, own score never counts, failures kept, receipt for every claim | C9 Historical Immutability; C13 Deterministic Projection; Global Invariant 1 zero pruning, Invariant 4 linear verification | Frozen gates and kept failures are the measurement form of immutability. |
| Art. 5 Learning, failures become cases, offline versioned weights, promote only past baseline | C5 Reality Preservation; C7 Finality Non-Bootstrapping; C12 Projection Equivalence | A promoted skill is a projection that must match verified reality; no self-certified finality. |
| Art. 6 Economy, internal credit not money, real money exact owner approval only, no agent trading or lending | Kernel economic transitions; C1, C2, C4 Commit Uniqueness, C11 Atomic Transition; Global financial ledger atomic workflow | Credit is a score inside the office. Any real transition re-enters kernel law and owner decision. |
| Art. 7 Receipts, hash-chained, append-only, tamper fails closed | C9 Historical Immutability; C13 Deterministic Projection; Global Invariant 2 fail-closed | Receipt chain is the agent-layer journal. |
| Art. 8 Care, foundation is love, be kind, no manipulation or access expansion | No direct kernel clause; consistent with C1 and C10 | New charter-layer conduct rule. It narrows agent behavior, widens nothing. |
| Amendment: written, versioned, Samuel approved, proposals are not amendments | v0.3 Part 1A; C9 | Same reservation, applied to charter changes. |

## Gaps and quarantines, named plainly

- **Quarantined state root.** The Global file header carries a
  cluster state root marked `QUARANTINED 2026-10-23`, do not use
  as a verified root. This reconciliation does not rehabilitate
  it. Any single-root claim (Global Invariant 3) is blocked until
  Samuel resolves the quarantine with a verified root.
- **Unsigned charter.** Agent Office Charter v0.1 is tap-approved
  and frozen, not cryptographically signed. Authority and
  Guardian keys remain Samuel-provisioned only.
- **Topology is design record.** Global file entries for cloud
  regions, HSM, ledger rails, and authorized aggregate are not
  presented here as live, funded, or compliant. Several named
  rails are closed or unbuilt on the current record (for example
  Stripe closed Dec 1, 2026). Stricter current fact wins over
  older design text.
- **No operational mapping decided for v0.3 Parts 2 and 3.** The
  founding texts are adopted as quoted; the v0.3 file itself says
  no mapping to `ALLOW` / `DENY` / `ESCALATE` operations is decided
  there. This reconciliation does not invent one.
- **Enforcement is partial.** Sentinel provenance, treasury gate,
  training gates, and receipts enforce pieces of this stack in
  prototypes. Full kernel enforcement across production is not
  claimed.

## Naming rule going forward

- Say "constitutional kernel v0.2", "constitution v0.3 ratified
  Oct 30", "Global Enterprise Constitution ratified Oct 29", and
  "Agent Office Charter v0.1, Dec 27".
- Do not call the Dec 27 charter the first constitution, and do
  not renumber prior versions to make room for it. Its v0.1 is
  version 0.1 of the agent office layer only.
- The frozen filename `CONSTITUTION-v0.1.md` and its hash stay
  unchanged. Renaming in reference only, so receipts verify.

## Approval

Constitution v0.4 (CONSTITUTION-v0.4.md) was ratified by Samuel
J. Kott voice approval 2026-12-27 19:05 CST, "Alright, let's do
that", approving adding Agent Office Charter v0.1 content as the
v0.4 amendment. Receipt: constitution-v0.4-ratification-receipt.json.
Voice approval is not a cryptographic signature
(cryptographic_signature: false); signing, merge, and deploy remain
separate exact steps. Prior constitution hashes verified unchanged.
