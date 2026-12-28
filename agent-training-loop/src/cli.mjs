#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { runLoop } from './loop.mjs';
import { ROOMS } from './rooms.mjs';
import { gateHash } from './gates.mjs';
import { officeMap, CADENCE } from './office.mjs';

const cmd = process.argv[2] ?? 'demo';
if (cmd === 'rooms') {
  for (const r of ROOMS) console.log(`${r.id}\t${r.charter}`);
} else if (cmd === 'office') {
  console.log(officeMap());
  console.log(JSON.stringify(CADENCE, null, 2));
} else if (cmd === 'gate-hash') {
  console.log(gateHash());
} else if (cmd === 'demo') {
  const epochs = Number(process.argv[3] ?? 3);
  const result = runLoop({ epochs });
  const { receipts, ...summary } = result;
  console.log(JSON.stringify({ ...summary, receiptCount: receipts.length }, null, 2));
  writeFileSync(new URL('../results/demo-run.json', import.meta.url), JSON.stringify(result, null, 2));
  console.error(result.office.map);
  console.error(result.managerRollup);
  console.error(`receipts=${receipts.length} chainValid=${result.receiptChainValid}`);
} else {
  console.error('usage: cli.mjs [demo [epochs]|rooms|gate-hash]');
  process.exit(2);
}
