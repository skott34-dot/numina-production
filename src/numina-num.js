// numina-num.js — NUM TOKEN LEDGER (utility + honesty-stake).
//
// Build-and-test ONLY: new file, no wiring into the Worker, any
// live request path, or any contract. No commit/push/deploy/sign/
// fund. No real money, no custody, no value or price claims.
//
// Owner decision (Dec 12, 2026): NUM = utility + honesty-stake,
// governance later. This module implements the mechanism in
// abstract units:
//   * Issuance up to the definition's fixed supply cap, signed by
//     the issuer key pinned in the definition.
//   * Transfer between accounts, signed by the sender's key.
//   * Utility payment: pay the definition's exact fee for a
//     verified service (signed receipts, fairness verification);
//     the fee splits burn/provider per feeBurnBps, bound to the
//     digest of the service receipt being paid for.
//   * Honesty bond: resolvers/issuers/market-creators lock NUM
//     for at least the unbonding period.
//   * Slash: the issuer slashes a bond only with a recorded
//     misbehavior proof (digest-bound); the same proof can never
//     slash twice, and a bond can never be slashed past its
//     remaining amount.
//   * Release: bonded units return after unlock; releasing past
//     the remaining amount (double-release) is refused.
// Every state change is a signed record (strict Ed25519 over RFC
// 8785 canonical bytes) committed to a module-1 action-receipt
// chain BEFORE it is answered (commit-then-answer), with a
// receipt-effect field recording what actually changed.
// Per-account sequences refuse replay/double-spend: a debit must
// carry exactly the account's next sequence.
//
// Conservation, asserted after every commit:
//   issued == held + staked + burned + slashed
// where held = sum of free balances, staked = sum of remaining
// bonds, burned = fee-burn total, slashed = forfeited total held
// in the slash pool (not spendable by anyone in v1).
//
// Honest limits: in-memory accounting ledger, not custody; units
// are abstract, with no reserves, redemption, backing, or value
// claimed. Records prove what was recorded — not that a service
// was performed, a proof is true, or the issuer is honest. The
// issuer key is runtime-supplied; no key is stored here.

import { ed25519 } from '@noble/curves/ed25519.js';
import {
  canonicalBytes,
  decodeStrictEd25519Point,
  hex,
  verifySignature,
} from './numina-protocol-verify.js';
import { signPayload, derivePublicKey } from './numina-protocol-sign.js';
import {
  createActionReceiptChain,
  recordAndAnswer,
} from './numina-action-receipts.js';
import {
  NUM_BOND_ROLES,
  NUM_RECORD_SCHEMAS,
  NUM_TOKEN_VERSION,
  NumTokenError,
  checkAmountUnits,
  checkHex64,
  checkNonEmptyString,
  checkPublicKey,
  computeProofDigest,
  computeRecordId,
  feeForService,
  numFail,
  normalizeTimestamp,
  sha256Hex,
  splitFee,
  validateNumDefinitionRecord,
  validateNumRecordShape,
} from './numina-num-schema.js';

export { NumTokenError };

// Chain sign/verify callbacks (same strict path as the market
// store): raw canonical bytes, zip215 false, small-order rejected.
function makeChainCallbacks(privateKey) {
  let secret;
  if (privateKey instanceof Uint8Array && privateKey.length === 32) {
    secret = new Uint8Array(privateKey);
  } else if (typeof privateKey === 'string' && /^[0-9a-fA-F]{64}$/.test(privateKey.trim())) {
    secret = new Uint8Array(Buffer.from(privateKey.trim(), 'hex'));
  } else {
    numFail('NUM_KEY_MISMATCH', 'issuer private key must be 32 bytes or 64 hex characters');
  }
  const publicKeyBytes = ed25519.getPublicKey(secret);
  return {
    publicKeyHex: hex(publicKeyBytes),
    sign: ({ messageBytes }) =>
      Buffer.from(ed25519.sign(messageBytes, secret)).toString('base64url'),
    verify: ({ signature, messageBytes }) => {
      try {
        if (typeof signature !== 'string' || !/^[A-Za-z0-9_-]+$/.test(signature)) return false;
        const bytes = Buffer.from(signature, 'base64url');
        if (bytes.toString('base64url') !== signature || bytes.length !== 64) return false;
        decodeStrictEd25519Point(publicKeyBytes);
        return ed25519.verify(new Uint8Array(bytes), messageBytes, publicKeyBytes, { zip215: false });
      } catch {
        return false;
      }
    },
  };
}

// createNumLedger({ definition, issuerPrivateKey }) — definition is
// a definition record from createNumDefinition(); the issuer key
// must derive to the definition's pinned issuerPublicKey.
export function createNumLedger({ definition, issuerPrivateKey } = {}) {
  const def = validateNumDefinitionRecord(definition);
  const { publicKeyHex, sign, verify } = makeChainCallbacks(issuerPrivateKey);
  if (publicKeyHex !== def.issuerPublicKey) {
    numFail('NUM_KEY_MISMATCH', 'issuer private key does not match the definition pinned issuer key');
  }
  const chain = createActionReceiptChain({ agentId: def.issuerId, sign, verify });

  const accounts = new Map(); // id -> { publicKey, held: BigInt, sequence }
  const bonds = new Map(); // bondId -> { bonderId, bondRole, remaining, bondedAt, unlockAt }
  const records = [];
  const usedProofDigests = new Set();
  let issued = 0n;
  let burned = 0n;
  let slashed = 0n;
  let nextSequence = 1;

  function totals() {
    let held = 0n;
    for (const account of accounts.values()) held += account.held;
    let staked = 0n;
    for (const bond of bonds.values()) staked += bond.remaining;
    return Object.freeze({
      issuedUnits: issued.toString(),
      heldUnits: held.toString(),
      stakedUnits: staked.toString(),
      burnedUnits: burned.toString(),
      slashedUnits: slashed.toString(),
      supplyCapUnits: def.supplyCapUnits,
    });
  }

  function assertConservation() {
    const t = totals();
    const sum =
      BigInt(t.heldUnits) + BigInt(t.stakedUnits) +
      BigInt(t.burnedUnits) + BigInt(t.slashedUnits);
    if (sum !== issued) {
      numFail(
        'NUM_CONSERVATION_VIOLATED',
        `conservation violated: issued ${issued} != held+staked+burned+slashed ${sum}`,
      );
    }
    return t;
  }

  // Build, sign, verify, commit (chain first), then apply+answer.
  // apply() runs inside recordAndAnswer's answer step, so a record
  // that cannot commit never changes state.
  function commit(kind, content, signerPrivateKey, signerPublicKey, actionTime, apply) {
    const unsigned = {
      schema: NUM_RECORD_SCHEMAS[kind],
      version: NUM_TOKEN_VERSION,
      kind,
      numId: def.numId,
      sequence: nextSequence,
      ...content,
    };
    unsigned.recordId = computeRecordId(unsigned);
    const signed = signPayload({
      privateKey: signerPrivateKey,
      payload: unsigned,
      expectedPublicKey: signerPublicKey,
    });
    const record = Object.freeze({ ...unsigned, signature: signed.signatureHex });
    validateNumRecordShape(record);
    const { signature, ...checkUnsigned } = record;
    if (!verifySignature({ publicKey: signerPublicKey, signature, payload: checkUnsigned })) {
      numFail('NUM_SIGNATURE_INVALID', `fresh ${kind} record failed verification — refusing to commit`);
    }
    const bodyFields = {
      version: '1',
      action: `num-token.${kind}`,
      actionTime,
      policyDecision: {
        decision: 'allow',
        policyId: def.schema,
        policyVersion: String(def.version),
      },
      outcome: 'succeeded',
      callDigest: sha256Hex(canonicalBytes(record)),
    };
    return recordAndAnswer(chain, bodyFields, (chainReceipt) => {
      apply();
      nextSequence += 1;
      records.push(record);
      assertConservation();
      return Object.freeze({ record, chainReceipt, totals: totals() });
    });
  }

  function accountOrFail(id, field = 'accountId') {
    checkNonEmptyString(id, field);
    const account = accounts.get(id);
    if (account === undefined) {
      numFail('NUM_ACCOUNT_NOT_FOUND', `no account '${id}' in this ledger`);
    }
    return account;
  }

  // A debit must be signed by the account's registered key and
  // carry exactly the next account sequence (replay/double-spend
  // refusal). Returns the account.
  function authorizeDebit(id, privateKey, accountSequence) {
    const account = accountOrFail(id);
    let derived;
    try {
      derived = derivePublicKey(privateKey);
    } catch {
      numFail('NUM_KEY_MISMATCH', `private key for account '${id}' is not a valid Ed25519 key`);
    }
    if (derived !== account.publicKey) {
      numFail('NUM_KEY_MISMATCH', `signing key does not match registered key for account '${id}'`);
    }
    if (accountSequence !== account.sequence + 1) {
      numFail(
        'NUM_SEQUENCE_MISMATCH',
        `account '${id}' next sequence is ${account.sequence + 1}, got ${accountSequence}: replay or gap refused`,
      );
    }
    return account;
  }

  function debit(account, amount, what) {
    if (account.held < amount) {
      numFail(
        'NUM_INSUFFICIENT_BALANCE',
        `${what} of ${amount} exceeds held balance ${account.held}`,
      );
    }
  }

  const ledger = {
    definition: def,

    totals,
    assertConservation,

    balanceOf(id) {
      const account = accounts.get(id);
      return account === undefined ? null : account.held.toString();
    },

    accountSequence(id) {
      const account = accounts.get(id);
      return account === undefined ? null : account.sequence;
    },

    bondOf(bondId) {
      const bond = bonds.get(bondId);
      if (bond === undefined) return null;
      return Object.freeze({
        bondId,
        bonderId: bond.bonderId,
        bondRole: bond.bondRole,
        remainingUnits: bond.remaining.toString(),
        bondedAt: bond.bondedAt,
        unlockAt: bond.unlockAt,
      });
    },

    recordCount() {
      return records.length;
    },

    chainLength() {
      return chain.length();
    },

    chainHeadDigest() {
      return chain.headDigest();
    },

    verifyChain(headAssertion) {
      return chain.verify(headAssertion);
    },

    headAssertion(issuedAt) {
      return chain.headAssertion(issuedAt);
    },

    // exportBundle() — everything the offline verifier needs:
    // definition record + every signed record + claimed totals.
    exportBundle() {
      return Object.freeze({
        schema: 'numina.num-token.verification-bundle.v1',
        definition: def,
        records: Object.freeze([...records]),
        claimedTotals: totals(),
      });
    },

    // issue({ recipientId, recipientPublicKey, amountUnits, issuedAt })
    // Issuer-signed. Registers the recipient account on first
    // issuance; a later issuance naming a different key for the
    // same id is refused (no key substitution).
    issue({ recipientId, recipientPublicKey, amountUnits, issuedAt } = {}) {
      checkNonEmptyString(recipientId, 'recipientId');
      const pub = checkPublicKey(recipientPublicKey, 'recipientPublicKey');
      checkAmountUnits(amountUnits);
      const at = normalizeTimestamp(issuedAt, 'issuedAt');
      const amount = BigInt(amountUnits);
      if (issued + amount > BigInt(def.supplyCapUnits)) {
        numFail(
          'NUM_SUPPLY_CAP_EXCEEDED',
          `issuance of ${amount} would exceed supply cap ${def.supplyCapUnits} (issued ${issued})`,
        );
      }
      const existing = accounts.get(recipientId);
      if (existing !== undefined && existing.publicKey !== pub) {
        numFail('NUM_ACCOUNT_KEY_CONFLICT', `account '${recipientId}' is registered to a different key`);
      }
      const content = {
        recipientId,
        recipientPublicKey: pub,
        amountUnits,
        issuedAt: at,
        issuerId: def.issuerId,
        issuerPublicKey: def.issuerPublicKey,
        effect: Object.freeze({
          kind: 'issuance', recipientId, amountUnits,
          issuedAfterUnits: (issued + amount).toString(),
        }),
        authorityStatus: 'not_conferred',
      };
      return commit('issuance', content, issuerPrivateKey, def.issuerPublicKey, at, () => {
        if (existing === undefined) {
          accounts.set(recipientId, { publicKey: pub, held: 0n, sequence: 0 });
        }
        accounts.get(recipientId).held += amount;
        issued += amount;
      });
    },

    // transfer({ fromId, privateKey, toId, amountUnits,
    //   accountSequence, transferredAt }) — sender-signed.
    transfer({ fromId, privateKey, toId, amountUnits, accountSequence, transferredAt } = {}) {
      checkAmountUnits(amountUnits);
      const at = normalizeTimestamp(transferredAt, 'transferredAt');
      if (fromId === toId) numFail('NUM_RECORD_INVALID', 'transfer to self is refused');
      const from = authorizeDebit(fromId, privateKey, accountSequence);
      const to = accountOrFail(toId, 'toId');
      const amount = BigInt(amountUnits);
      debit(from, amount, 'transfer');
      const content = {
        fromId,
        fromPublicKey: from.publicKey,
        toId,
        amountUnits,
        accountSequence,
        transferredAt: at,
        effect: Object.freeze({ kind: 'transfer', fromId, toId, amountUnits }),
        authorityStatus: 'not_conferred',
      };
      return commit('transfer', content, privateKey, from.publicKey, at, () => {
        from.held -= amount;
        from.sequence = accountSequence;
        to.held += amount;
      });
    },

    // payForService({ payerId, privateKey, providerId, service,
    //   serviceRefDigest, accountSequence, paidAt }) — pays the
    // definition's exact fee for the service; burn/provider split
    // per feeBurnBps. serviceRefDigest binds the payment to the
    // signed service receipt it pays for.
    payForService({ payerId, privateKey, providerId, service, serviceRefDigest, accountSequence, paidAt } = {}) {
      const at = normalizeTimestamp(paidAt, 'paidAt');
      checkHex64(serviceRefDigest, 'serviceRefDigest');
      const feeUnits = feeForService(def, service);
      const { burnUnits, providerUnits } = splitFee(def, feeUnits);
      if (payerId === providerId) numFail('NUM_RECORD_INVALID', 'payer and provider must differ');
      const payer = authorizeDebit(payerId, privateKey, accountSequence);
      const provider = accountOrFail(providerId, 'providerId');
      const fee = BigInt(feeUnits);
      debit(payer, fee, 'utility payment');
      const content = {
        payerId,
        payerPublicKey: payer.publicKey,
        providerId,
        service,
        serviceRefDigest,
        amountUnits: feeUnits,
        burnUnits,
        providerUnits,
        accountSequence,
        paidAt: at,
        effect: Object.freeze({
          kind: 'utility-payment', payerId, providerId, service,
          serviceRefDigest, amountUnits: feeUnits, burnUnits, providerUnits,
        }),
        authorityStatus: 'not_conferred',
      };
      return commit('utility-payment', content, privateKey, payer.publicKey, at, () => {
        payer.held -= fee;
        payer.sequence = accountSequence;
        provider.held += BigInt(providerUnits);
        burned += BigInt(burnUnits);
      });
    },

    // postBond({ bonderId, privateKey, bondRole, amountUnits,
    //   accountSequence, bondedAt }) — locks units until
    // bondedAt + unbondingSeconds. bondId is content-bound.
    postBond({ bonderId, privateKey, bondRole, amountUnits, accountSequence, bondedAt } = {}) {
      checkAmountUnits(amountUnits);
      const at = normalizeTimestamp(bondedAt, 'bondedAt');
      if (!NUM_BOND_ROLES.includes(bondRole)) {
        numFail('NUM_RECORD_INVALID', `bondRole must be one of ${NUM_BOND_ROLES.join(', ')}`);
      }
      const amount = BigInt(amountUnits);
      if (amount < BigInt(def.minBondUnits)) {
        numFail('NUM_BOND_TOO_SMALL', `bond ${amount} is below minimum bond ${def.minBondUnits}`);
      }
      const bonder = authorizeDebit(bonderId, privateKey, accountSequence);
      debit(bonder, amount, 'bond');
      const unlockAt = new Date(Date.parse(at) + def.unbondingSeconds * 1000).toISOString();
      const bondId = sha256Hex(canonicalBytes({
        numId: def.numId, bonderId, bondRole, amountUnits,
        accountSequence, bondedAt: at,
      }));
      if (bonds.has(bondId)) {
        numFail('NUM_REPLAY_REFUSED', `bond ${bondId} already exists`);
      }
      const content = {
        bondId,
        bonderId,
        bonderPublicKey: bonder.publicKey,
        bondRole,
        amountUnits,
        accountSequence,
        bondedAt: at,
        unlockAt,
        effect: Object.freeze({
          kind: 'bond', bondId, bonderId, bondRole, amountUnits, unlockAt,
        }),
        authorityStatus: 'not_conferred',
      };
      return commit('bond', content, privateKey, bonder.publicKey, at, () => {
        bonder.held -= amount;
        bonder.sequence = accountSequence;
        bonds.set(bondId, {
          bonderId, bondRole, remaining: amount, bondedAt: at, unlockAt,
        });
      });
    },

    // releaseBond({ bondId, privateKey, amountUnits,
    //   accountSequence, releasedAt }) — bonder-signed; only at or
    // after unlockAt; partial release allowed; releasing more
    // than remains (including a second full release) is refused.
    releaseBond({ bondId, privateKey, amountUnits, accountSequence, releasedAt } = {}) {
      checkAmountUnits(amountUnits);
      const at = normalizeTimestamp(releasedAt, 'releasedAt');
      const bond = bonds.get(bondId);
      if (bond === undefined) numFail('NUM_BOND_NOT_FOUND', `no bond ${JSON.stringify(bondId)}`);
      const bonder = authorizeDebit(bond.bonderId, privateKey, accountSequence);
      if (Date.parse(at) < Date.parse(bond.unlockAt)) {
        numFail('NUM_BOND_LOCKED', `bond ${bondId} is locked until ${bond.unlockAt}`);
      }
      const amount = BigInt(amountUnits);
      if (amount > bond.remaining) {
        numFail(
          bond.remaining === 0n ? 'NUM_DOUBLE_RELEASE_REFUSED' : 'NUM_BOND_EXHAUSTED',
          `release of ${amount} exceeds remaining bond ${bond.remaining}`,
        );
      }
      const content = {
        bondId,
        bonderId: bond.bonderId,
        bonderPublicKey: bonder.publicKey,
        amountUnits,
        accountSequence,
        releasedAt: at,
        effect: Object.freeze({
          kind: 'release', bondId, bonderId: bond.bonderId, amountUnits,
          remainingAfterUnits: (bond.remaining - amount).toString(),
        }),
        authorityStatus: 'not_conferred',
      };
      return commit('release', content, privateKey, bonder.publicKey, at, () => {
        bond.remaining -= amount;
        bonder.held += amount;
        bonder.sequence = accountSequence;
      });
    },

    // slashBond({ bondId, amountUnits, misbehaviorProof, slashedAt })
    // — issuer-signed. The proof object is digest-bound into the
    // record; the same proof digest can never slash twice; a bond
    // can never be slashed past its remaining amount. Slashed
    // units move to the slash pool (not spendable in v1).
    slashBond({ bondId, amountUnits, misbehaviorProof, slashedAt } = {}) {
      checkAmountUnits(amountUnits);
      const at = normalizeTimestamp(slashedAt, 'slashedAt');
      const bond = bonds.get(bondId);
      if (bond === undefined) numFail('NUM_BOND_NOT_FOUND', `no bond ${JSON.stringify(bondId)}`);
      const proofDigest = computeProofDigest(misbehaviorProof);
      if (usedProofDigests.has(proofDigest)) {
        numFail('NUM_DOUBLE_SLASH_REFUSED', `proof ${proofDigest} has already slashed: one proof, one slash`);
      }
      const amount = BigInt(amountUnits);
      if (amount > bond.remaining) {
        numFail(
          bond.remaining === 0n ? 'NUM_DOUBLE_SLASH_REFUSED' : 'NUM_BOND_EXHAUSTED',
          `slash of ${amount} exceeds remaining bond ${bond.remaining}`,
        );
      }
      const content = {
        bondId,
        bonderId: bond.bonderId,
        amountUnits,
        misbehaviorProof,
        proofDigest,
        slashedAt: at,
        issuerId: def.issuerId,
        issuerPublicKey: def.issuerPublicKey,
        effect: Object.freeze({
          kind: 'slash', bondId, bonderId: bond.bonderId, amountUnits,
          proofDigest,
          remainingAfterUnits: (bond.remaining - amount).toString(),
        }),
        authorityStatus: 'not_conferred',
      };
      return commit('slash', content, issuerPrivateKey, def.issuerPublicKey, at, () => {
        bond.remaining -= amount;
        slashed += amount;
        usedProofDigests.add(proofDigest);
      });
    },
  };

  return Object.freeze(ledger);
}
