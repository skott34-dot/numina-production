// compile-robinhood-testnet-vault.mjs — compile the Robinhood Chain
// testnet vault variant and write its artifact, using the same pinned
// solcjs and settings as the other NUSD artifacts (compile.mjs).
// Build-and-test ONLY: no deployment, no network transaction, no funds.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSource} from './compile.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const sourceName='contracts/NuminaRobinhoodTestnetVault.sol';
const source=fs.readFileSync(path.join(root,sourceName),'utf8');
const artifact=compileSource(sourceName,source,'NuminaRobinhoodTestnetVault','numina.nusd.robinhood-chain-testnet-vault-candidate.v1');
artifact.network={name:'Robinhood Chain Testnet',chainId:46630,testnet:true,
  rpc:'https://rpc.testnet.chain.robinhood.com',
  faucet:'https://faucet.testnet.chain.robinhood.com',
  testToken:null,testTokenDecimals:6,
  testTokenNote:'No Circle-issued USDC on Robinhood Chain; token is an immutable constructor parameter chosen at deployment, never hardcoded as canonical.'};
fs.writeFileSync(path.join(root,'artifacts','NuminaRobinhoodTestnetVault.json'),JSON.stringify(artifact,null,2)+'\n');
console.log('Compiled NuminaRobinhoodTestnetVault testnet candidate for London EVM; no network transaction, not deployed.');
