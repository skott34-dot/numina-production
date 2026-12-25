// compile-base-sepolia-vault.mjs — compile the Base Sepolia testnet
// vault variant and write its artifact, using the same pinned solcjs
// and settings as the other NUSD artifacts (compile.mjs).
// Build-and-test ONLY: no deployment, no network transaction, no funds.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSource} from './compile.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const sourceName='contracts/NuminaBaseSepoliaUSDCVault.sol';
const source=fs.readFileSync(path.join(root,sourceName),'utf8');
const artifact=compileSource(sourceName,source,'NuminaBaseSepoliaUSDCVault','numina.nusd.base-sepolia-vault-testnet-candidate.v1');
artifact.network={name:'Base Sepolia',chainId:84532,testnet:true,
  testUsdc:'0x036CbD53842c5426634e7929541eC2318f3dCF7e',testUsdcDecimals:6};
fs.writeFileSync(path.join(root,'artifacts','NuminaBaseSepoliaUSDCVault.json'),JSON.stringify(artifact,null,2)+'\n');
console.log('Compiled NuminaBaseSepoliaUSDCVault testnet candidate for London EVM; no network transaction, not deployed.');
