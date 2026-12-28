# Q and A, objections

Q: Is this just prompt filtering?
A: No. Filtering is one signal. The gate is provenance: where
did the instruction come from, and is that origin allowed to
authorize this action class. Untrusted origin cannot authorize
pay, delete, or execute even if the text looks clean.

Q: Your AgentDojo number has no LLM. Why should I care?
A: Because it isolates the policy layer. A fully compliant agent
proposed exactly the attacker calls and none executed. It does
not prove LLM behavior, and I say so. The LLM loop is the next
gate, frozen engine, same protocol.

Q: Approval burden will kill usability.
A: Measured, not guessed: benign utility 0.7938 allow-only,
0.9794 approval-resolved. Burden is the product problem to tune
on validation data. Eight blocked benign calls are false
positives, named in the report.

Q: Did you train your own model?
A: A TF-IDF logistic classifier for direct injection, trained on
public licensed data, 11 languages, on-device inference.
Precision 0.9035, recall 0.6690, hard recall 0.3594. Not an LLM,
and hard cases are weak. That stands in the report.

Q: Why provider neutral? We are a provider.
A: Your customers run mixed fleets and regulators ask who
authorized what across all of them. The control plane has to sit
above providers, including yours, or it is a feature, not a
control plane.

Q: Constitution, is that marketing?
A: Kernel C1 to C14 frozen since October, decisions only ALLOW,
DENY, ESCALATE, owner-only since v0.3 ratified Oct 30. The
Agent Office Charter layer is Dec 27. Code enforces pieces of it today:
default deny, frozen gates, hash-bound approval, kill switch.
Unsigned, and I say so.

Q: Can agents move money?
A: No. Credit is a score, limits zero, no rail connected,
execute always refuses, 14 compliance blockers registered with
0 fully cleared. That is the point of the gate.

Q: What is real versus simulated?
A: Real: Sentinel gate, classifier, receipts, rooms in Muse,
tests, frozen reports. Simulated: training-loop agents, office
presence, demo stand-in transport, PairLink. Labeled in every
package.

Q: Security, keys, compliance?
A: No FIPS validated module in use, no CNSA claim, Authority
and Guardian keys not provisioned, shortlist done. I will not
claim compliance I do not have.

Q: Why you, why now?
A: Agents just got shell, email, browser, and payment access.
Control before action and proof after is the missing layer, and
I have it running with failures documented, not hidden.

Q: What do you want?
A: A design partner diagnostic, $5,000, 5 business days, or the
right seat building this inside. One clear next step, your pick
of audience.
