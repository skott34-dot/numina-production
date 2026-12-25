// compile-num.mjs — compile the NuminaNUM (utility + honesty-stake)
// contract candidate and write its artifact, using the same pinned
// solcjs + settings as the NUSD artifacts (compile.mjs).
// Build-and-test ONLY: no deployment, no network transaction.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSource} from './compile.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const sourceName='contracts/NuminaNUM.sol';
const source=fs.readFileSync(path.join(root,sourceName),'utf8');
const artifact=compileSource(sourceName,source,'NuminaNUM','numina.num-token.contract-candidate.v1');
fs.writeFileSync(path.join(root,'artifacts','NuminaNUM.json'),JSON.stringify(artifact,null,2)+'\n');
console.log('Compiled NuminaNUM candidate for London EVM; no network transaction, not deployed.');
