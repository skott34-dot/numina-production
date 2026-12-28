# Architecture: how agents train without drifting

Loop: constitution -> curriculum -> sandbox attempt -> policy layer ->
frozen gate -> receipts -> failure training cases -> promotion past baseline
-> progress board -> meeting room -> Samuel chair.

1. World: 15 rooms in a simulated 5-floor office, one desk per agent, tasks,
   internal credit budget, a score. Coffee break exchanges memory only.
2. Attempt in sandbox: frozen task view, no answers, no fs or network, no
   production, funds, publish, or signing surface exists to abuse.
3. Judge: frozen gate, hash-pinned, agents cannot edit or read it. Self
   scores never count. Hash mismatch fails closed.
4. Learn: failures become training cases teaching pattern tags; wins earn
   credit. Weight training, when built, is offline and versioned.
5. Promote: only past the frozen baseline, chain valid, ties stay training.
   Production promotion remains PR plus exact Samuel approval, with rollback.
6. Govern: standups roll into main meeting room all-hands; agenda, minutes
   as receipts, decisions log, escalation to Samuel chair. Main chat is the
   interface. Silence is not approval.
7. Stop: kill switch halts before the next epoch; credit exhaustion halts an
   agent; policy denies untrusted consequential proposals regardless of the
   agent answer.

Next real steps: Samuel signs or edits the constitution; larger independently
authored curriculum and gate; real LLM agents behind the same sandbox and
gate; offline fine-tune pipeline with versioned checkpoints; Sentinel as the
policy layer in place of the prototype deny rule.
