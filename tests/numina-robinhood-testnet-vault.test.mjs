import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import ganache from '../runtime/nusd/development/node_modules/ganache/dist/node/core.js';
import {BrowserProvider,Contract,ContractFactory,id,ZeroAddress} from '../runtime/nusd/development/node_modules/ethers/lib.esm/index.js';
import {compileSource} from '../runtime/nusd/development/compile.mjs';

const read=p=>fs.readFileSync(new URL('../runtime/nusd/'+p,import.meta.url),'utf8');
const baseVault=JSON.parse(read('artifacts/NuminaBaseUSDCVault.json'));
const rhVault=JSON.parse(read('artifacts/NuminaRobinhoodTestnetVault.json'));
const sent=async p=>(await p).wait();
const UNIT=10n**6n;
const BASE_USDC='0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const RECIPIENT='0x736BD8F274DCE00a8bB374EDd85DF0d2e631018e';

const mock=compileSource('MockToken.sol',`// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.37;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
contract MockToken is ERC20 {
 uint8 private immutable digits;
 constructor(uint8 d) ERC20("TEST","T") { digits=d; }
 function decimals() public view override returns(uint8){ return digits; }
 function seed(address to,uint amount) external { _mint(to,amount); }
}`,'MockToken','test.mock-token.v1');

async function chain(t,chainId){
 const engine=ganache.provider({logging:{quiet:true},chain:{chainId,hardfork:'london'},wallet:{deterministic:true,totalAccounts:6}});
 t.after(()=>engine.disconnect());
 const provider=new BrowserProvider(engine,undefined,{cacheTimeout:-1});
 const s=await Promise.all(Array.from({length:6},(_,i)=>provider.getSigner(i)));
 const a=await Promise.all(s.map(x=>x.getAddress()));
 return {engine,provider,s,a};
}
async function deployToken(signer,decimals=6){
 const token=await new ContractFactory(mock.abi,mock.bytecode,signer).deploy(decimals);
 await token.waitForDeployment();
 return token;
}
const deployVault=(artifact,signer,args)=>new ContractFactory(artifact.abi,artifact.bytecode,signer).deploy(...args);

test('Robinhood artifact pinned to source, chain 46630, testnet, no canonical token hardcoded',()=>{
 const source=read('contracts/NuminaRobinhoodTestnetVault.sol');
 assert.equal(rhVault.sourceSha256,createHash('sha256').update(source).digest('hex'));
 assert.equal(rhVault.network.chainId,46630);
 assert.equal(rhVault.network.testnet,true);
 assert.equal(rhVault.network.testToken,null);
 assert.match(source,/REQUIRED_CHAIN_ID = 46630/);
 assert.match(source,/IS_TESTNET = true/);
 // No hardcoded token address presented as canonical.
 assert.doesNotMatch(source,/0x[0-9a-fA-F]{40}/);
 const baseSource=read('contracts/NuminaBaseUSDCVault.sol');
 assert.match(baseSource,/REQUIRED_CHAIN_ID = 8453;/);
 assert.match(baseSource,new RegExp(BASE_USDC));
 assert.doesNotMatch(baseSource,/46630/);
});

test('deploys on 46630, starts paused, releases idempotently, mutation and pause fail',async t=>{
 const {s,a}=await chain(t,46630);
 const token=await deployToken(s[0]);
 const tokenAddress=await token.getAddress();
 await sent(token.seed(a[0],2_000_000n*UNIT));
 for(const args of [
  [ZeroAddress,a[1],a[2],RECIPIENT,tokenAddress,0],
  [a[0],ZeroAddress,a[2],RECIPIENT,tokenAddress,0],
  [a[0],a[1],ZeroAddress,RECIPIENT,tokenAddress,0],
  [a[0],a[1],a[2],ZeroAddress,tokenAddress,0],
  [a[0],a[1],a[2],RECIPIENT,ZeroAddress,0],
  [a[0],a[1],a[2],RECIPIENT,a[5],0],
 ]) await assert.rejects(deployVault(rhVault,s[0],args));
 const wrongDecimals=await deployToken(s[0],18);
 await assert.rejects(deployVault(rhVault,s[0],
  [a[0],a[1],a[2],RECIPIENT,await wrongDecimals.getAddress(),0]));
 const v=await deployVault(rhVault,s[0],[a[0],a[1],a[2],RECIPIENT,tokenAddress,0]);
 await v.waitForDeployment();
 assert.equal(await v.IS_TESTNET(),true);
 assert.equal(await v.PROFILE(),'robinhood-chain-testnet');
 assert.equal(await v.REQUIRED_CHAIN_ID(),46630n);
 assert.equal(await v.token(),tokenAddress);
 assert.equal(await v.recipient(),RECIPIENT);
 assert.equal(await v.paused(),true);
 await sent(token.transfer(await v.getAddress(),1_500_000n*UNIT));
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-1'),id('src-1'),1_000_000n*UNIT));
 await sent(v.unpause());
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-big'),id('src-big'),2_000_000n*UNIT));
 await sent(v.connect(s[1]).release(id('op-1'),id('src-1'),1_000_000n*UNIT));
 assert.equal(await token.balanceOf(RECIPIENT),1_000_000n*UNIT);
 const retry=await sent(v.connect(s[1]).release(id('op-1'),id('src-1'),1_000_000n*UNIT));
 assert.equal(retry.logs.length,0);
 assert.equal(await token.balanceOf(RECIPIENT),1_000_000n*UNIT);
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-1'),id('changed'),1_000_000n*UNIT));
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-1'),id('src-1'),999_999n*UNIT));
 await sent(v.connect(s[2]).pause());
 assert.equal(await v.paused(),true);
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-2'),id('src-2'),1n*UNIT));
});

test('cross-profile deployment fails on 8453, 84532, 4663 and Base vault fails on 46630',async t=>{
 for(const chainId of [8453,84532,4663]){
  const c=await chain(t,chainId);
  const token=await deployToken(c.s[0]);
  await assert.rejects(deployVault(rhVault,c.s[0],
   [c.a[0],c.a[1],c.a[2],RECIPIENT,await token.getAddress(),0]));
 }
 const rh=await chain(t,46630);
 await assert.rejects(deployVault(baseVault,rh.s[0],
  [rh.a[0],rh.a[1],rh.a[2],RECIPIENT,0]));
});
