// numina-action-receipts.test.mjs — SIGNED, HASH-CHAINED ACTION RECEIPTS.
//
// Source: draft-sahu-agent-action-receipts-01 (N. Sahu, 2026-11-29),
// as summarized in weekly-review edition 2026-12-03, item 18, plus
// the edition's Worth-evaluating rules 1–3 (exact-call binding with
// proof-of-possession coverage of the body; every link covered by a
// signature, unsigned link = defect; commit-then-answer, completeness
// checked independently of integrity per arXiv:2611.40782).
//
// What these tests prove (evidence class (b) — reproducible
// implementation result; the profile itself is class (c), individual
// draft, no machine-checked proof; NOTHING here is class (a)):
//   - Happy path: three receipts append in order, digests recomputed
//     independently here, chain verifies ok with integrity 'valid'
//     and completeness 'complete' against a signed head assertion.
//   - Canonical bytes: receiptDigest and callDigest recomputed
//     independently (createHash + canonicalize) match the module.
//   - Proof of possession covers the body: the signature verifies
//     over body bytes including callDigest; verifying with a
//     different call fails CALL_DIGEST_MISMATCH.
//   - Tamper cases, each with a named reason: modified record field
//     (digest mismatch), deleted middle receipt (broken link),
//     inserted receipt (broken link), reordered receipts (broken
//     link), bad signature, wrong-agent record, forked branch.
//   - Unsigned-link defect: a receipt carrying an extra
//     `settlementAnchor` member fails as UNSIGNED_LINK; an extra
//     unknown member fails as RECORD_INVALID; a signed body link
//     to a receipt not in the chain fails as LINK_UNRESOLVED.
//   - Completeness: a chain that lost its tail still verifies for
//     integrity but reports completeness 'outstanding' and ok:false
//     (missing tail, not verified); without a head assertion
//     completeness is 'unknown' and ok:false.
//   - Head assertion: a tampered assertion head fails HEAD_MISMATCH;
//     a bad assertion signature fails HEAD_ASSERTION_INVALID.
//   - Fail-closed policy/outcome rules: 'outstanding' or 'deny'
//     with anything but 'denied' is refused at append; 'succeeded'
//     requires 'allow' / 'allow_with_conditions'.
//   - Commit-then-answer: recordAndAnswer answers only after the
//     append succeeds; a failing append never calls the answer fn.
//   - A verified receipt never authorizes: receiptAuthorization
//     Status reports 'not_conferred'.
//   - Fork detection names the fork; chain verification reports FORK.
//
// No network call is made. Ed25519 keys are generated fresh per test
// file with @noble/curves and never leave the test process. The
// module under test never holds a key: signing is done by the test
// and verification is a caller-supplied callback in every test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  ActionReceiptError,
  ACTION_RECEIPT_DRAFT,
  ACTION_RECEIPT_VERSION,
  ACTION_RECEIPT_GENESIS_PREV,
  POLICY_DECISIONS,
  ACTION_OUTCOMES,
  computeCallDigest,
  canonicalActionReceiptBytes,
  computeReceiptDigest,
  buildActionReceipt,
  verifyActionReceipt,
  receiptAuthorizationStatus,
  buildHeadAssertion,
  verifyHeadAssertion,
  detectActionReceiptForks,
  verifyActionReceiptChain,
  createActionReceiptChain,
  recordAndAnswer,
} from '../src/numina-action-receipts.js';

// --- Test fixtures: one ephemeral Ed25519 keypair for the file. ---
const privateKey = ed25519.utils.randomSecretKey();
const publicKey = ed25519.getPublicKey(privateKey);

function sign({ messageBytes }) {
  return Buffer.from(ed25519.sign(messageBytes, privateKey)).toString('base64url');
}

function verify({ signature, messageBytes }) {
  try {
    return ed25519.verify(Buffer.from(signature, 'base64url'), messageBytes, publicKey, { zip215: false });
  } catch {
    return false;
  }
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

const CALL = Object.freeze({
  tool: 'read_file',
  arguments: { path: '/etc/hostname' },
  nonce: 'call-001',
});

function makeBody(overrides = {}) {
  return {
    version: ACTION_RECEIPT_VERSION,
    agentId: 'agent-1',
    action: 'read_file',
    actionTime: '2026-12-03T10:00:00Z',
    policyDecision: { decision: 'allow', policyId: 'policy-read-only', policyVersion: '1' },
    outcome: 'succeeded',
    callDigest: computeCallDigest(CALL),
    prevReceiptDigest: ACTION_RECEIPT_GENESIS_PREV,
    ...overrides,
  };
}

function makeChain(count = 3) {
  const chain = createActionReceiptChain({ agentId: 'agent-1', sign, verify });
  for (let i = 0; i < count; i += 1) {
    chain.append(makeBody({
      actionTime: `2026-12-03T10:0${i}:00Z`,
      callDigest: computeCallDigest({ ...CALL, nonce: `call-00${i + 1}` }),
    }));
  }
  return chain;
}

test('draft constant and field sets are pinned', () => {
  assert.equal(ACTION_RECEIPT_DRAFT, 'draft-sahu-agent-action-receipts-01');
  assert.equal(ACTION_RECEIPT_VERSION, '1');
  assert.equal(ACTION_RECEIPT_GENESIS_PREV, '0'.repeat(64));
  assert.deepEqual([...POLICY_DECISIONS], ['allow', 'deny', 'allow_with_conditions', 'outstanding']);
  assert.deepEqual([...ACTION_OUTCOMES], ['attempted', 'succeeded', 'failed', 'denied']);
});

test('happy path: three receipts append, verify ok, integrity valid, completeness complete', () => {
  const chain = makeChain(3);
  assert.equal(chain.length(), 3);
  const entries = chain.entries();
  assert.equal(entries[0].prevReceiptDigest, ACTION_RECEIPT_GENESIS_PREV);
  assert.equal(entries[1].prevReceiptDigest, entries[0].receiptDigest);
  assert.equal(entries[2].prevReceiptDigest, entries[1].receiptDigest);
  const assertion = chain.headAssertion('2026-12-03T10:05:00Z');
  assert.equal(assertion.headReceiptDigest, entries[2].receiptDigest);
  assert.equal(assertion.length, 3);
  const result = chain.verify(assertion);
  assert.equal(result.ok, true);
  assert.equal(result.integrity, 'valid');
  assert.equal(result.completeness, 'complete');
  assert.equal(result.reason, null);
  assert.equal(result.records, 3);
  assert.equal(result.headDigest, entries[2].receiptDigest);
});

test('receiptDigest and callDigest recompute independently', () => {
  const body = makeBody();
  const expectedCallDigest = sha256Hex(new TextEncoder().encode(canonicalize(CALL)));
  assert.equal(computeCallDigest(CALL), expectedCallDigest);
  assert.equal(body.callDigest, expectedCallDigest);
  const expectedReceiptDigest = sha256Hex(canonicalActionReceiptBytes(body));
  assert.equal(computeReceiptDigest(body), expectedReceiptDigest);
  const receipt = buildActionReceipt(body, sign);
  assert.equal(receipt.receiptDigest, expectedReceiptDigest);
  // Canonical bytes are deterministic: same body, same bytes.
  assert.deepEqual(
    Buffer.from(canonicalActionReceiptBytes(body)),
    Buffer.from(canonicalActionReceiptBytes({ ...body })),
  );
});

test('proof of possession covers the body: verify with the exact call passes, another call fails', () => {
  const chain = makeChain(1);
  const [receipt] = chain.entries();
  assert.equal(verifyActionReceipt(receipt, { verify, call: { ...CALL, nonce: 'call-001' } }).ok, true);
  const otherCall = verifyActionReceipt(receipt, { verify, call: { ...CALL, nonce: 'call-999' } });
  assert.equal(otherCall.ok, false);
  assert.equal(otherCall.reason, 'ACTION_RECEIPT_CALL_DIGEST_MISMATCH');
  // The signature is over body bytes that include the call digest:
  // a receipt whose callDigest was swapped (and re-signed by the
  // same key) verifies only against the swapped call, never the
  // original one — an observed proof cannot authorize a different call.
  const swapped = buildActionReceipt(
    makeBody({ callDigest: computeCallDigest({ tool: 'write_file', arguments: { path: '/etc/passwd' } }) }),
    sign,
  );
  assert.equal(verifyActionReceipt(swapped, { verify, call: CALL }).ok, false);
  assert.equal(
    verifyActionReceipt(swapped, { verify, call: { tool: 'write_file', arguments: { path: '/etc/passwd' } } }).ok,
    true,
  );
});

test('tamper: modified record field fails as digest mismatch', () => {
  const chain = makeChain(3);
  const entries = chain.entries();
  const tampered = { ...entries[1], outcome: 'failed' };
  const result = verifyActionReceiptChain([entries[0], tampered, entries[2]], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.integrity, 'invalid');
  assert.equal(result.reason, 'ACTION_RECEIPT_DIGEST_MISMATCH');
  assert.equal(result.index, 1);
});

test('tamper: deleted middle receipt breaks the link', () => {
  const chain = makeChain(3);
  const entries = chain.entries();
  const result = verifyActionReceiptChain([entries[0], entries[2]], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_BROKEN');
  assert.equal(result.index, 1);
});

test('tamper: inserted receipt breaks the link', () => {
  const chain = makeChain(2);
  const entries = chain.entries();
  // A properly signed receipt spliced between the two real receipts
  // whose prev points at no receipt in the chain: the link breaks
  // at the inserted record. (An insertion that reuses a real
  // parent's digest is a fork instead — covered by the fork test.)
  const inserted = buildActionReceipt(
    makeBody({
      actionTime: '2026-12-03T10:01:30Z',
      prevReceiptDigest: 'e'.repeat(64),
      callDigest: computeCallDigest({ ...CALL, nonce: 'call-inserted' }),
    }),
    sign,
  );
  const result = verifyActionReceiptChain([entries[0], inserted, entries[1]], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_BROKEN');
  assert.equal(result.index, 1);
});

test('tamper: reordered receipts break the link', () => {
  const chain = makeChain(3);
  const entries = chain.entries();
  const result = verifyActionReceiptChain([entries[0], entries[2], entries[1]], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_BROKEN');
  assert.equal(result.index, 1);
});

test('tamper: bad signature fails as signature invalid', () => {
  const chain = makeChain(2);
  const entries = chain.entries();
  const otherKey = ed25519.utils.randomSecretKey();
  const badSig = Buffer.from(ed25519.sign(canonicalActionReceiptBytes({
    version: entries[1].version,
    agentId: entries[1].agentId,
    action: entries[1].action,
    actionTime: entries[1].actionTime,
    policyDecision: entries[1].policyDecision,
    outcome: entries[1].outcome,
    callDigest: entries[1].callDigest,
    prevReceiptDigest: entries[1].prevReceiptDigest,
  }), otherKey)).toString('base64url');
  const result = verifyActionReceiptChain([entries[0], { ...entries[1], signature: badSig }], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_SIGNATURE_INVALID');
  assert.equal(result.index, 1);
});

test('tamper: wrong-agent record fails as agent mismatch', () => {
  const chain = makeChain(2);
  const entries = chain.entries();
  const foreign = buildActionReceipt(
    makeBody({
      agentId: 'agent-2',
      prevReceiptDigest: entries[0].receiptDigest,
      callDigest: computeCallDigest({ ...CALL, nonce: 'call-foreign' }),
    }),
    sign,
  );
  const result = verifyActionReceiptChain([entries[0], foreign], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_AGENT_MISMATCH');
  assert.equal(result.index, 1);
});

test('tamper: first receipt not anchored to the zero head fails as genesis mismatch', () => {
  const chain = makeChain(1);
  const [receipt] = chain.entries();
  const reheaded = buildActionReceipt(
    makeBody({ prevReceiptDigest: 'a'.repeat(64) }),
    sign,
  );
  void receipt;
  const result = verifyActionReceiptChain([reheaded], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_GENESIS_MISMATCH');
  assert.equal(result.index, 0);
});

test('unsigned link: extra settlementAnchor member is a defect, verification FAILS', () => {
  const chain = makeChain(1);
  const [receipt] = chain.entries();
  // The settlement-anchor lesson: a link nothing signed covers.
  // Here the anchor is carried outside the signed body, so even a
  // well-signed receipt fails — as a defect, not a warning.
  const anchored = { ...receipt, settlementAnchor: 'b'.repeat(64) };
  const single = verifyActionReceipt(anchored, { verify });
  assert.equal(single.ok, false);
  assert.equal(single.reason, 'ACTION_RECEIPT_UNSIGNED_LINK');
  const chained = verifyActionReceiptChain([anchored], { verify });
  assert.equal(chained.ok, false);
  assert.equal(chained.reason, 'ACTION_RECEIPT_UNSIGNED_LINK');
});

test('unsigned link: extra unknown member fails as record invalid (not an unsigned link)', () => {
  const chain = makeChain(1);
  const [receipt] = chain.entries();
  const single = verifyActionReceipt({ ...receipt, note: 'hello' }, { verify });
  assert.equal(single.ok, false);
  assert.equal(single.reason, 'ACTION_RECEIPT_RECORD_INVALID');
});

test('signed body link to a receipt not in the chain fails as link unresolved', () => {
  const chain = createActionReceiptChain({ agentId: 'agent-1', sign, verify });
  chain.append(makeBody({
    links: [{ kind: 'authorizes', digest: 'c'.repeat(64) }],
  }));
  const result = chain.verify();
  assert.equal(result.ok, false);
  assert.equal(result.integrity, 'invalid');
  assert.equal(result.reason, 'ACTION_RECEIPT_LINK_UNRESOLVED');
  assert.equal(result.index, 0);
});

test('signed body link that resolves inside the chain verifies', () => {
  const chain = makeChain(2);
  const entries = chain.entries();
  const linked = chain.append(makeBody({
    actionTime: '2026-12-03T10:02:00Z',
    callDigest: computeCallDigest({ ...CALL, nonce: 'call-003' }),
    links: [{ kind: 'follows', digest: entries[0].receiptDigest }],
  }));
  assert.equal(linked.links[0].digest, entries[0].receiptDigest);
  const result = chain.verify(chain.headAssertion('2026-12-03T10:05:00Z'));
  assert.equal(result.ok, true);
  assert.equal(result.completeness, 'complete');
});

test('completeness: chain that lost its tail still verifies for integrity but reports outstanding, not verified', () => {
  const chain = makeChain(3);
  const assertion = chain.headAssertion('2026-12-03T10:05:00Z');
  const entries = chain.entries();
  const truncated = verifyActionReceiptChain([entries[0], entries[1]], { verify, headAssertion: assertion });
  assert.equal(truncated.integrity, 'valid');
  assert.equal(truncated.completeness, 'outstanding');
  assert.equal(truncated.ok, false);
  assert.equal(truncated.reason, 'ACTION_RECEIPT_TAIL_MISSING');
  assert.equal(truncated.expectedHeadDigest, entries[2].receiptDigest);
  assert.equal(truncated.headDigest, entries[1].receiptDigest);
});

test('completeness: no head assertion means completeness unknown and ok false', () => {
  const chain = makeChain(3);
  const result = chain.verify();
  assert.equal(result.integrity, 'valid');
  assert.equal(result.completeness, 'unknown');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_COMPLETENESS_UNKNOWN');
});

test('head assertion: tampered head fails as head mismatch; bad signature fails as assertion invalid', () => {
  const chain = makeChain(2);
  const assertion = chain.headAssertion('2026-12-03T10:05:00Z');
  const wrongHead = verifyHeadAssertion(
    { ...assertion, headReceiptDigest: 'd'.repeat(64) },
    { verify, expectedHeadDigest: assertion.headReceiptDigest },
  );
  assert.equal(wrongHead.ok, false);
  assert.equal(wrongHead.reason, 'ACTION_RECEIPT_HEAD_MISMATCH');
  const otherKey = ed25519.utils.randomSecretKey();
  const badAssertion = buildHeadAssertion(
    {
      agentId: 'agent-1',
      headReceiptDigest: assertion.headReceiptDigest,
      length: assertion.length,
      issuedAt: '2026-12-03T10:05:00Z',
    },
    ({ messageBytes }) => Buffer.from(ed25519.sign(messageBytes, otherKey)).toString('base64url'),
  );
  assert.equal(verifyHeadAssertion(badAssertion, { verify }).ok, false);
  assert.equal(verifyHeadAssertion(badAssertion, { verify }).reason, 'ACTION_RECEIPT_HEAD_ASSERTION_INVALID');
  assert.equal(verifyHeadAssertion(assertion, { verify }).ok, true);
});

test('fail-closed policy/outcome: outstanding or deny with a non-denied outcome is refused at append', () => {
  const chain = createActionReceiptChain({ agentId: 'agent-1', sign, verify });
  for (const decision of ['outstanding', 'deny']) {
    assert.throws(
      () => chain.append(makeBody({
        policyDecision: { decision, policyId: 'p', policyVersion: '1' },
        outcome: 'succeeded',
      })),
      (error) => error instanceof ActionReceiptError && error.code === 'ACTION_RECEIPT_POLICY_OUTCOME_VIOLATION',
    );
  }
  assert.throws(
    () => chain.append(makeBody({
      policyDecision: { decision: 'deny', policyId: 'p', policyVersion: '1' },
      outcome: 'succeeded',
    })),
    (error) => error instanceof ActionReceiptError && error.code === 'ACTION_RECEIPT_POLICY_OUTCOME_VIOLATION',
  );
  assert.equal(chain.length(), 0);
  // The same decisions with outcome 'denied' append fine.
  const denied = chain.append(makeBody({
    policyDecision: { decision: 'outstanding', policyId: 'p', policyVersion: '1' },
    outcome: 'denied',
  }));
  assert.equal(denied.outcome, 'denied');
  assert.equal(chain.length(), 1);
});

test('commit-then-answer: the answer runs only after the append succeeds', () => {
  const chain = createActionReceiptChain({ agentId: 'agent-1', sign, verify });
  let answered = null;
  const answer = recordAndAnswer(chain, makeBody(), (stored) => {
    answered = stored.receiptDigest;
    return `answered ${stored.receiptDigest.slice(0, 8)}`;
  });
  assert.equal(chain.length(), 1);
  assert.equal(answered, chain.entries()[0].receiptDigest);
  assert.match(answer, /^answered [0-9a-f]{8}$/);
  // A failing append never calls the answer function.
  let called = false;
  assert.throws(
    () => recordAndAnswer(chain, makeBody({
      policyDecision: { decision: 'outstanding', policyId: 'p', policyVersion: '1' },
      outcome: 'succeeded',
    }), () => { called = true; }),
    (error) => error instanceof ActionReceiptError,
  );
  assert.equal(called, false);
  assert.equal(chain.length(), 1);
});

test('fork: two receipts claiming the same parent are detected, never linearized', () => {
  const chain = makeChain(1);
  const [first] = chain.entries();
  const branchA = buildActionReceipt(makeBody({
    actionTime: '2026-12-03T10:01:00Z',
    prevReceiptDigest: first.receiptDigest,
    callDigest: computeCallDigest({ ...CALL, nonce: 'call-branch-a' }),
  }), sign);
  const branchB = buildActionReceipt(makeBody({
    actionTime: '2026-12-03T10:01:00Z',
    prevReceiptDigest: first.receiptDigest,
    callDigest: computeCallDigest({ ...CALL, nonce: 'call-branch-b' }),
  }), sign);
  const forks = detectActionReceiptForks([first, branchA, branchB]);
  assert.equal(forks.length, 1);
  assert.equal(forks[0].kind, 'same-parent');
  assert.equal(forks[0].prevReceiptDigest, first.receiptDigest);
  const result = verifyActionReceiptChain([first, branchA, branchB], { verify });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ACTION_RECEIPT_FORK');
  assert.notEqual(result.fork, null);
});

test('a verified receipt never authorizes: authorization is not conferred', () => {
  const chain = makeChain(1);
  const [receipt] = chain.entries();
  assert.equal(verifyActionReceipt(receipt, { verify }).ok, true);
  const status = receiptAuthorizationStatus(receipt);
  assert.equal(status.authorization, 'not_conferred');
  assert.equal(status.reason, 'ACTION_RECEIPT_NEVER_AUTHORIZES');
});

test('append refuses a receipt for another agent and an async verify', () => {
  const chain = createActionReceiptChain({ agentId: 'agent-1', sign, verify });
  assert.throws(
    () => chain.append(makeBody({ agentId: 'agent-2' })),
    (error) => error instanceof ActionReceiptError && error.code === 'ACTION_RECEIPT_AGENT_MISMATCH',
  );
  chain.append(makeBody());
  const [receipt] = chain.entries();
  assert.throws(
    () => verifyActionReceipt(receipt, { verify: async () => true }),
    (error) => error instanceof ActionReceiptError && error.code === 'ACTION_RECEIPT_VERIFY_ASYNC_UNSUPPORTED',
  );
});
