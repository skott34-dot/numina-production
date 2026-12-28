// Owner approval queue CLI: list | approve <id> | reject <id>  [--queue file]
import { ApprovalQueue } from './approval-queue.mjs';
const argv = process.argv.slice(2);
const qi = argv.indexOf('--queue');
const queuePath = qi >= 0 ? argv[qi + 1] : 'sentinel-approval-queue.json';
const args = argv.filter((a, i) => i !== qi && i !== qi + 1);
const queue = new ApprovalQueue(queuePath);
const [cmd, id] = args;
if (cmd === 'list') console.log(JSON.stringify(queue.list(), null, 2));
else if (cmd === 'approve') console.log(JSON.stringify(queue.decide(id, 'approved'), null, 2));
else if (cmd === 'reject') console.log(JSON.stringify(queue.decide(id, 'rejected'), null, 2));
else { console.error('usage: approval-cli.mjs list|approve <id>|reject <id> [--queue file]'); process.exit(1); }
