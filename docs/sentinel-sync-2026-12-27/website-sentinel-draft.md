# Website Draft: Numina Sentinel page

DRAFT ONLY. Not deployed. Deploy requires Samuel approval of exact page text.
No location. No honest-limit caveat section per site direction, and no
inflated claims, fake customers, logos, or metrics.

## Headline

Numina Sentinel: control before an agent acts, proof after.

## Body copy

AI agents with shell, file, email, browser, and payment access need a gate
between instruction and action. Numina Sentinel is that gate.

- Default-deny policy firewall in front of agent tool calls.
- Instruction provenance: content from tools, documents, and the web is data,
  not authority. Untrusted instructions cannot authorize payment, deletion,
  or execution. Consequential actions quarantine for owner approval.
- Kill switch that blocks everything, immediately.
- Signed, hash-chained receipt for every decision: allow, quarantine, block.
- MCP proxy integration: allow forwards, quarantine holds, block never forwards.

## Measured, scoped

In external indirect-injection evaluation (InjecAgent attacker instructions
framed as tool output, development set), Sentinel provenance policy
recorded precision 0.98 and recall 0.85. The global direct-injection
classifier (Sentinel engine iteration 4 under Numina 5.0.0, 11 training
languages, on-device inference) recorded precision 0.90 and recall 0.67
on official public test splits (n=836), with hard-case recall 0.36.
In AgentDojo task environments with a deterministic scripted agent (not an LLM benchmark), frozen Sentinel recorded attack success 0 of 949 cases, benign utility 0.79 allow-only and 0.98 approval-resolved. Real LLM agent-loop evaluation remains a gate. Full benchmark record,
including failing results, is kept with every release.

## Engagement

Start with the Agent Control Diagnostic: 5 business days, 60 minute readout,
$5,000. Sentinel deployment and retainer scoped from diagnostic findings.

## Claims check before deploy

- No 100% protection, no malware-antivirus replacement claim.
- No FIPS or CNSA compliance claim.
- No customer, revenue, or fielded-product claim.
- Metric above must keep its scope label if published.
