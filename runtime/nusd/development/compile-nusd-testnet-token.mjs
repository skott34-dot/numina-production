// compile-nusd-testnet-token.mjs — compile the tNUSD testnet token
// and write its artifact, using the same pinned solcjs and settings
// as the other NUSD artifacts (compile.mjs).
// Build-and-test ONLY: no deployment, no network transaction, no funds.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSource} from './compile.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const sourceName='contracts/NuminaUSDTestnet.sol';
const source=fs.readFileSync(path.join(root,sourceName),'utf8');
const artifact=compileSource(sourceName,source,'NuminaUSDTestnet','numina.nusd.robinhood-chain-testnet-token-candidate.v1');
artifact.network={name:'Robinhood Chain Testnet',chainId:46630,testnet:true,
  rpc:'https://rpc.testnet.chain.robinhood.com',
  symbol:'tNUSD',decimals:6,
  intendedVault:'0x85988363c78250e444b268d436dca31c6f5832c5',
  intendedReserveToken:'0x5B6C7cAF7F99f99154fD8375ec935Fcf03F326f5',
  note:'Vault and reserve token are immutable constructor parameters, recorded here as the intended deployment references only and verified on-chain by the constructor. Mock USDC is rehearsal only, not Circle USDC; tNUSD is not NUSD and carries no reserve or redemption claim. Not deployed.'};
fs.writeFileSync(path.join(root,'artifacts','NuminaUSDTestnet.json'),JSON.stringify(artifact,null,2)+'\n');
console.log('Compiled NuminaUSDTestnet (tNUSD) testnet candidate for London EVM; no network transaction, not deployed.');
