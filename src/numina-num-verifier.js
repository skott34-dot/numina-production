// numina-num-verifier.js — OFFLINE VERIFIER for NUM token ledgers.
//
// Build-and-test ONLY: no network, no wiring into any live path,
// no real money, no value claims.
//
// Anyone holding a bundle (definition record + signed records +
// claimed totals) can verify offline, with only this clone's
// pinned dependencies, that the definition is content-bound, every
// record is signed by the right key (issuer pin for issuance and
// slash; registered account key for debits), sequences refuse
// replay, fees match the definition, bonds are never released
// early or past their remainder, one proof slashes at most once,
// supply never exceeds the cap, and conservation holds:
//   issued == held + staked + burned + slashed
// The replay here is deliberately independent of numina-num.js:
// it re-derives the rules so a defect or tamper in either place
// shows up as a mismatch.
//
// Checks (each reported by name, PASS / FAIL / SKIP):
//   bundle-shape      required parts present, schema label ok
//   token-definition  closed-shape definition validates
//   canonical-bytes   SHA-256 of RFC 8785 canonical definition
//                     bytes recomputes
//   token-id          content-bound numId matches; every record
//                     names this token
//   issuer-pin        issuance/slash records carry the pinned
//                     issuer id + key
//   record-shapes     every record closed-shape valid, recordId
//                     recomputes from content
//   signatures        strict Ed25519 per record (zip215 false,
//                     small-order rejected)
//   sequence-order    global sequences 1..n in order; per-account
//                     debit sequences strictly +1 (no replay/gap)
//   supply-cap        cumulative issuance never exceeds the cap
//   fee-math          utility payments equal the definition fee
//                     and burn/provider split recomputes
//   bond-integrity    bonds >= minimum, release at/after unlock,
//                     slash/release never past remaining, proof
//                     digest recomputes, one proof one slash
//   authority-status  every record 'not_conferred'
//   conservation      independent replay: issued == held +
//                     staked + burned + slashed; claimed totals
//                     (if supplied) match the replay exactly
//
// Honest limits: PASS proves the records are internally true —
// signed, content-bound, math exact. It does NOT prove the
// record list is complete (a withheld record is invisible), a
// service was performed, a misbehavior proof is true, or units
// are held anywhere. Accounting, not custody; no reserves,
// redemption, backing, or value is verified or claimed.

import {
  canonicalBytes,
  verifySignature,
} from './numina-protocol-verify.js';
import {
  computeProofDigest,
  feeForService,
  isPlainObject,
  sha256Hex,
  splitFee,
  validateNumDefinition,
  validateNumDefinitionRecord,
  validateNumRecordShape,
} from './numina-num-schema.js';

export const NUM_BUNDLE_SCHEMA = 'numina.num-token.verification-bundle.v1';

const DEBIT_KINDS = new Set(['transfer', 'utility-payment', 'bond', 'release']);

function debitAccountId(record) {
  if (record.kind === 'transfer') return record.fromId;
  if (record.kind === 'utility-payment') return record.payerId;
  return record.bonderId; // bond, release
}

function debitPublicKey(record) {
  if (record.kind === 'transfer') return record.fromPublicKey;
  if (record.kind === 'utility-payment') return record.payerPublicKey;
  return record.bonderPublicKey;
}

// verifyNumBundle(bundle) -> frozen { ok, numId, checks }
// Never throws on a defective bundle.
export function verifyNumBundle(bundle) {
  const checks = [];
  const record = (name, status, detail) => {
    checks.push(Object.freeze({ name, status, detail }));
    return status === 'pass';
  };
  const finish = (numId) =>
    Object.freeze({
      ok: checks.every((c) => c.status !== 'fail'),
      numId: numId ?? null,
      checks: Object.freeze(checks),
    });
  const ALL = [
    'token-definition', 'canonical-bytes', 'token-id', 'issuer-pin',
    'record-shapes', 'signatures', 'sequence-order', 'supply-cap',
    'fee-math', 'bond-integrity', 'authority-status', 'conservation',
  ];

  if (!isPlainObject(bundle)) {
    record('bundle-shape', 'fail', 'bundle must be a JSON object');
    return finish(null);
  }
  if (bundle.schema !== undefined && bundle.schema !== NUM_BUNDLE_SCHEMA) {
    record('bundle-shape', 'fail', `bundle schema must be ${NUM_BUNDLE_SCHEMA}`);
    return finish(null);
  }
  if (!isPlainObject(bundle.definition) || !Array.isArray(bundle.records)) {
    record('bundle-shape', 'fail', 'bundle needs a definition object and a records array');
    return finish(null);
  }
  record('bundle-shape', 'pass', `definition + ${bundle.records.length} record(s) present`);
  const records = bundle.records;

  // --- definition ---------------------------------------------------
  let def = null;
  try {
    def = validateNumDefinitionRecord(bundle.definition);
    record(
      'token-definition', 'pass',
      `${def.symbol} ${def.role}, cap ${def.supplyCapUnits}, feeBurnBps ${def.feeBurnBps}, minBond ${def.minBondUnits}, unbonding ${def.unbondingSeconds}s`,
    );
  } catch (error) {
    record('token-definition', 'fail', error.message);
    for (const name of ALL.slice(1)) record(name, 'skip', 'definition did not validate');
    return finish(null);
  }

  const { numId, numDigest, ...bareDef } = bundle.definition;
  const canonicalDigest = sha256Hex(canonicalBytes(validateNumDefinition(bareDef)));
  record(
    'canonical-bytes',
    canonicalDigest === def.numDigest ? 'pass' : 'fail',
    `SHA-256 of RFC 8785 canonical definition bytes = ${canonicalDigest}`,
  );
  const tokenIdOk =
    canonicalDigest === def.numId &&
    records.every((r) => isPlainObject(r) && r.numId === def.numId);
  record(
    'token-id',
    tokenIdOk ? 'pass' : 'fail',
    tokenIdOk
      ? `content-bound token id ${def.numId}; every record names it`
      : 'token id mismatch or a record names a different token',
  );

  // --- issuer pin -----------------------------------------------------
  const issuerRecords = records.filter(
    (r) => isPlainObject(r) && (r.kind === 'issuance' || r.kind === 'slash'),
  );
  const issuerOk = issuerRecords.every(
    (r) => r.issuerId === def.issuerId && r.issuerPublicKey === def.issuerPublicKey,
  );
  record(
    'issuer-pin',
    issuerOk ? 'pass' : 'fail',
    issuerOk
      ? `${issuerRecords.length} issuance/slash record(s) carry pinned issuer ${def.issuerId}`
      : 'an issuance/slash record does not carry the pinned issuer',
  );

  // --- shapes ---------------------------------------------------------
  const shapeProblems = [];
  records.forEach((r, i) => {
    try {
      validateNumRecordShape(r);
    } catch (error) {
      shapeProblems.push(`record[${i}] (${r?.kind}): ${error.message}`);
    }
  });
  record(
    'record-shapes',
    shapeProblems.length === 0 ? 'pass' : 'fail',
    shapeProblems.length === 0
      ? `${records.length} record(s): closed shapes valid, recordIds recompute`
      : shapeProblems.join('; '),
  );
  const shapesOk = shapeProblems.length === 0;

  // --- signatures -------------------------------------------------------
  // Registered account keys come from issuance records; a debit
  // signed by any other key fails here even if the signature is
  // internally valid.
  const registeredKeys = new Map();
  for (const r of records) {
    if (isPlainObject(r) && r.kind === 'issuance' && !registeredKeys.has(r.recipientId)) {
      registeredKeys.set(r.recipientId, r.recipientPublicKey);
    }
  }
  const sigProblems = [];
  if (!shapesOk) {
    record('signatures', 'skip', 'record shapes did not verify');
  } else {
    records.forEach((r, i) => {
      const expectedKey =
        r.kind === 'issuance' || r.kind === 'slash'
          ? def.issuerPublicKey
          : registeredKeys.get(debitAccountId(r));
      if (expectedKey === undefined) {
        sigProblems.push(`record[${i}] (${r.kind}): debit account '${debitAccountId(r)}' was never issued to (no registered key)`);
        return;
      }
      if (DEBIT_KINDS.has(r.kind) && debitPublicKey(r) !== expectedKey) {
        sigProblems.push(`record[${i}] (${r.kind}): signer key != registered key for '${debitAccountId(r)}'`);
        return;
      }
      const { signature, ...unsigned } = r;
      let ok = false;
      try {
        ok = verifySignature({ publicKey: expectedKey, signature, payload: unsigned });
      } catch {
        ok = false;
      }
      if (!ok) sigProblems.push(`record[${i}] (${r.kind}): strict Ed25519 signature does not verify`);
    });
    record(
      'signatures',
      sigProblems.length === 0 ? 'pass' : 'fail',
      sigProblems.length === 0
        ? `${records.length} signature(s) verify under issuer pin / registered account keys`
        : sigProblems.join('; '),
    );
  }

  // --- sequence order ---------------------------------------------------
  const seqProblems = [];
  records.forEach((r, i) => {
    if (!isPlainObject(r) || r.sequence !== i + 1) {
      seqProblems.push(`record[${i}] sequence ${r?.sequence} != ${i + 1}`);
    }
  });
  const accountSeq = new Map();
  for (const r of records) {
    if (!isPlainObject(r) || !DEBIT_KINDS.has(r.kind)) continue;
    const id = debitAccountId(r);
    const expected = (accountSeq.get(id) ?? 0) + 1;
    if (r.accountSequence !== expected) {
      seqProblems.push(
        `account '${id}' debit sequence ${r.accountSequence} != expected ${expected} (replay or gap)`,
      );
    } else {
      accountSeq.set(id, expected);
    }
  }
  record(
    'sequence-order',
    seqProblems.length === 0 ? 'pass' : 'fail',
    seqProblems.length === 0
      ? 'global sequences 1..n; per-account debit sequences strictly +1, no replay'
      : seqProblems.join('; '),
  );

  // --- independent replay (supply cap, fees, bonds, conservation) -----
  const capProblems = [];
  const feeProblems = [];
  const bondProblems = [];
  const replayProblems = [];
  const held = new Map();
  const bonds = new Map();
  const usedProofs = new Set();
  let issued = 0n;
  let burned = 0n;
  let slashed = 0n;
  const credit = (id, amount) => held.set(id, (held.get(id) ?? 0n) + amount);
  const debitReplay = (id, amount, what, i) => {
    const balance = held.get(id) ?? 0n;
    if (balance < amount) {
      replayProblems.push(`record[${i}] (${what}): debit ${amount} exceeds held ${balance} for '${id}'`);
      return false;
    }
    held.set(id, balance - amount);
    return true;
  };

  if (shapesOk) {
    records.forEach((r, i) => {
      const amount = BigInt(r.amountUnits);
      switch (r.kind) {
        case 'issuance': {
          issued += amount;
          if (issued > BigInt(def.supplyCapUnits)) {
            capProblems.push(`record[${i}]: cumulative issuance ${issued} exceeds cap ${def.supplyCapUnits}`);
          }
          const known = registeredKeys.get(r.recipientId);
          if (known !== undefined && known !== r.recipientPublicKey) {
            replayProblems.push(`record[${i}]: issuance re-registers '${r.recipientId}' to a different key`);
          }
          credit(r.recipientId, amount);
          break;
        }
        case 'transfer': {
          if (debitReplay(r.fromId, amount, 'transfer', i)) credit(r.toId, amount);
          break;
        }
        case 'utility-payment': {
          let expectedFee = null;
          try {
            expectedFee = feeForService(def, r.service);
          } catch {
            feeProblems.push(`record[${i}]: no fee defined for service '${r.service}'`);
          }
          if (expectedFee !== null && r.amountUnits !== expectedFee) {
            feeProblems.push(`record[${i}]: fee ${r.amountUnits} != definition fee ${expectedFee} for '${r.service}'`);
          }
          const split = splitFee(def, r.amountUnits);
          if (r.burnUnits !== split.burnUnits || r.providerUnits !== split.providerUnits) {
            feeProblems.push(
              `record[${i}]: burn/provider ${r.burnUnits}/${r.providerUnits} != recomputed ${split.burnUnits}/${split.providerUnits}`,
            );
          }
          if (BigInt(r.burnUnits) + BigInt(r.providerUnits) !== amount) {
            feeProblems.push(`record[${i}]: burn + provider != fee amount`);
          }
          if (debitReplay(r.payerId, amount, 'utility-payment', i)) {
            credit(r.providerId, BigInt(r.providerUnits));
            burned += BigInt(r.burnUnits);
          }
          break;
        }
        case 'bond': {
          if (amount < BigInt(def.minBondUnits)) {
            bondProblems.push(`record[${i}]: bond ${amount} below minimum ${def.minBondUnits}`);
          }
          const expectedUnlock = new Date(
            Date.parse(r.bondedAt) + def.unbondingSeconds * 1000,
          ).toISOString();
          if (r.unlockAt !== expectedUnlock) {
            bondProblems.push(`record[${i}]: unlockAt ${r.unlockAt} != bondedAt + unbonding ${expectedUnlock}`);
          }
          if (bonds.has(r.bondId)) {
            bondProblems.push(`record[${i}]: duplicate bond id ${r.bondId}`);
          }
          if (debitReplay(r.bonderId, amount, 'bond', i)) {
            bonds.set(r.bondId, {
              bonderId: r.bonderId, remaining: amount, unlockAt: r.unlockAt,
            });
          }
          break;
        }
        case 'release': {
          const bond = bonds.get(r.bondId);
          if (bond === undefined) {
            bondProblems.push(`record[${i}]: release of unknown bond ${r.bondId}`);
            break;
          }
          if (bond.bonderId !== r.bonderId) {
            bondProblems.push(`record[${i}]: release bonder != bond owner`);
          }
          if (Date.parse(r.releasedAt) < Date.parse(bond.unlockAt)) {
            bondProblems.push(`record[${i}]: release at ${r.releasedAt} before unlock ${bond.unlockAt}`);
          }
          if (amount > bond.remaining) {
            bondProblems.push(`record[${i}]: release ${amount} exceeds remaining bond ${bond.remaining}`);
            break;
          }
          bond.remaining -= amount;
          credit(r.bonderId, amount);
          break;
        }
        case 'slash': {
          const bond = bonds.get(r.bondId);
          if (bond === undefined) {
            bondProblems.push(`record[${i}]: slash of unknown bond ${r.bondId}`);
            break;
          }
          let digest = null;
          try {
            digest = computeProofDigest(r.misbehaviorProof);
          } catch {
            bondProblems.push(`record[${i}]: misbehaviorProof is not a non-empty object`);
          }
          if (digest !== null && digest !== r.proofDigest) {
            bondProblems.push(`record[${i}]: proofDigest does not recompute from misbehaviorProof`);
          }
          if (usedProofs.has(r.proofDigest)) {
            bondProblems.push(`record[${i}]: proof ${r.proofDigest} slashes twice`);
          }
          usedProofs.add(r.proofDigest);
          if (amount > bond.remaining) {
            bondProblems.push(`record[${i}]: slash ${amount} exceeds remaining bond ${bond.remaining}`);
            break;
          }
          bond.remaining -= amount;
          slashed += amount;
          break;
        }
        default:
          replayProblems.push(`record[${i}]: unknown kind '${r.kind}'`);
      }
    });
  }

  record(
    'supply-cap',
    !shapesOk ? 'skip' : capProblems.length === 0 ? 'pass' : 'fail',
    !shapesOk
      ? 'record shapes did not verify'
      : capProblems.length === 0
        ? `cumulative issuance ${issued} within cap ${def.supplyCapUnits}`
        : capProblems.join('; '),
  );
  record(
    'fee-math',
    !shapesOk ? 'skip' : feeProblems.length === 0 ? 'pass' : 'fail',
    !shapesOk
      ? 'record shapes did not verify'
      : feeProblems.length === 0
        ? 'every utility fee equals the definition fee; burn/provider splits recompute'
        : feeProblems.join('; '),
  );
  record(
    'bond-integrity',
    !shapesOk ? 'skip' : bondProblems.length === 0 ? 'pass' : 'fail',
    !shapesOk
      ? 'record shapes did not verify'
      : bondProblems.length === 0
        ? 'bonds meet minimum, releases honor unlock, slash/release never past remaining, one proof one slash'
        : bondProblems.join('; '),
  );

  const authorityOk = records.every(
    (r) => isPlainObject(r) && r.authorityStatus === 'not_conferred',
  );
  record(
    'authority-status',
    authorityOk ? 'pass' : 'fail',
    authorityOk
      ? "every record carries authorityStatus 'not_conferred' (records prove, never permit)"
      : "a record does not carry authorityStatus 'not_conferred'",
  );

  // --- conservation -------------------------------------------------------
  if (!shapesOk) {
    record('conservation', 'skip', 'record shapes did not verify');
  } else {
    let heldTotal = 0n;
    for (const balance of held.values()) heldTotal += balance;
    let stakedTotal = 0n;
    for (const bond of bonds.values()) stakedTotal += bond.remaining;
    const problems = [...replayProblems];
    if (issued !== heldTotal + stakedTotal + burned + slashed) {
      problems.push(
        `issued ${issued} != held ${heldTotal} + staked ${stakedTotal} + burned ${burned} + slashed ${slashed}`,
      );
    }
    const claimed = bundle.claimedTotals;
    if (isPlainObject(claimed)) {
      const replayed = {
        issuedUnits: issued.toString(),
        heldUnits: heldTotal.toString(),
        stakedUnits: stakedTotal.toString(),
        burnedUnits: burned.toString(),
        slashedUnits: slashed.toString(),
      };
      for (const [field, value] of Object.entries(replayed)) {
        if (claimed[field] !== value) {
          problems.push(`claimed ${field} ${claimed[field]} != replayed ${value}`);
        }
      }
    }
    record(
      'conservation',
      problems.length === 0 ? 'pass' : 'fail',
      problems.length === 0
        ? `issued ${issued} == held ${heldTotal} + staked ${stakedTotal} + burned ${burned} + slashed ${slashed}` +
            (isPlainObject(claimed) ? '; claimed totals match replay' : '')
        : problems.join('; '),
    );
  }

  return finish(def.numId);
}

// formatNumReport(result) — plain-text PASS/FAIL/SKIP lines.
export function formatNumReport(result) {
  const lines = result.checks.map(
    (check) => `${check.status.toUpperCase().padEnd(4)} ${check.name} — ${check.detail}`,
  );
  const failed = result.checks.filter((c) => c.status === 'fail');
  lines.push(
    result.ok
      ? `RESULT: PASS — NUM token ${result.numId}: every supplied record verifies offline. (Proves the records are what they claim; not record-list completeness, service performance, proof truth, or custody.)`
      : `RESULT: FAIL — ${failed.length} check(s) failed: ${failed.map((c) => c.name).join(', ')}`,
  );
  return lines.join('\n');
}
