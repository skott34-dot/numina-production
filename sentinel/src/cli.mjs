#!/usr/bin/env node
// CLI: scan a file or tool-call JSON. Exit 0 allow, 2 quarantine, 3 block, 1 error.
import { readFileSync } from 'node:fs';
import { scanText, scanToolCall, createReceipt } from './scanner.mjs';

const [cmd, file, ...flags] = process.argv.slice(2);
if (cmd !== 'scan' || !file) {
  console.error('Usage: node src/cli.mjs scan <file> [--toolcall] [--receipt]');
  process.exit(1);
}
let raw;
try { raw = readFileSync(file, 'utf8'); } catch (e) { console.error(`Cannot read file: ${e.message}`); process.exit(1); }
let report;
if (flags.includes('--toolcall')) {
  let parsed; try { parsed = JSON.parse(raw); } catch { console.error('Toolcall file is not valid JSON'); process.exit(1); }
  report = scanToolCall(parsed);
} else {
  report = scanText(raw, { source: file });
}
const out = flags.includes('--receipt') ? createReceipt(report) : report;
console.log(JSON.stringify(out, null, 2));
process.exit(report.verdict === 'block' ? 3 : report.verdict === 'quarantine' ? 2 : 0);
