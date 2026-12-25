import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import ganache from '../runtime/nusd/development/node_modules/ganache/dist/node/core.js';
import {BrowserProvider,Contract,ContractFactory,id,ZeroAddress} from '../runtime/nusd/development/node_modules/ethers/lib.esm/index.js';
import {compileSource} from '../runtime/nusd/development/compile.mjs';

const read=p=>fs.readFileSync(new URL('../runtime/nusd/'+p,import.meta.url),'utf8');
const mainnetVault=JSON.parse(read('artifacts/NuminaBaseUSDCVault.json'));
const sepoliaVault=JSON.parse(read('artifacts/NuminaBaseSepoliaUSDCVault.json'));
const sent=async p=>(await p).wait();
const USDC=10n**6n;
const BASE_USDC='0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const TEST_USDC='0x036CbD53842c5426634e7929541eC2318f3dCF7e';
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

async function chain(t,chainId,tokenAddress,decimals=6){
 const engine=ganache.provider({logging:{quiet:true},chain:{chainId,hardfork:'london'},wallet:{deterministic:true,totalAccounts:6}});
 t.after(()=>engine.disconnect());
 const provider=new BrowserProvider(engine,undefined,{cacheTimeout:-1});
 const s=await Promise.all(Array.from({length:6},(_,i)=>provider.getSigner(i)));
 const a=await Promise.all(s.map(x=>x.getAddress()));
 if(tokenAddress){
  const temp=await new ContractFactory(mock.abi,mock.bytecode,s[0]).deploy(decimals);
  await temp.waitForDeployment();
  const runtime=await provider.getCode(await temp.getAddress());
  const ok=await engine.request({method:'evm_setAccountCode',params:[tokenAddress,runtime]});
  assert.notEqual(ok,false);
 }
 const token=tokenAddress?new Contract(tokenAddress,mock.abi,s[0]):null;
 return {engine,provider,s,a,token};
}
const deployVault=(artifact,signer,args)=>new ContractFactory(artifact.abi,artifact.bytecode,signer).deploy(...args);

test('Sepolia artifact is pinned to source, chain 84532, Circle test USDC, testnet labelled',()=>{
 const source=read('contracts/NuminaBaseSepoliaUSDCVault.sol');
 assert.equal(sepoliaVault.sourceSha256,createHash('sha256').update(source).digest('hex'));
 assert.equal(sepoliaVault.network.chainId,84532);
 assert.equal(sepoliaVault.network.testnet,true);
 assert.equal(sepoliaVault.network.testUsdc,TEST_USDC);
 assert.match(source,/REQUIRED_CHAIN_ID = 84532/);
 assert.match(source,/IS_TESTNET = true/);
 assert.doesNotMatch(source,/REQUIRED_CHAIN_ID = 8453;|833589fCD6eDb6E08f4c7C32D4f71b54bdA02913/);
 const mainnetSource=read('contracts/NuminaBaseUSDCVault.sol');
 assert.match(mainnetSource,/REQUIRED_CHAIN_ID = 8453;/);
 assert.match(mainnetSource,new RegExp(BASE_USDC));
 assert.doesNotMatch(mainnetSource,/84532|036CbD53842c5426634e7929541eC2318f3dCF7e/);
});

test('Sepolia vault deploys on 84532, starts paused, releases test USDC idempotently, mutation and pause fail',async t=>{
 const {s,a,token}=await chain(t,84532,TEST_USDC);
 await sent(token.seed(a[0],2_000_000n*USDC));
 for(const args of [
  [ZeroAddress,a[1],a[2],RECIPIENT,0],
  [a[0],ZeroAddress,a[2],RECIPIENT,0],
  [a[0],a[1],ZeroAddress,RECIPIENT,0],
  [a[0],a[1],a[2],ZeroAddress,0],
 ]) await assert.rejects(deployVault(sepoliaVault,s[0],args));
 const v=await deployVault(sepoliaVault,s[0],[a[0],a[1],a[2],RECIPIENT,0]);
 await v.waitForDeployment();
 assert.equal(await v.IS_TESTNET(),true);
 assert.equal(await v.PROFILE(),'base-sepolia-testnet');
 assert.equal(await v.REQUIRED_CHAIN_ID(),84532n);
 assert.equal(await v.TEST_USDC(),TEST_USDC);
 assert.equal(await v.usdc(),TEST_USDC);
 assert.equal(await v.recipient(),RECIPIENT);
 assert.equal(await v.paused(),true);
 await sent(token.transfer(await v.getAddress(),1_500_000n*USDC));
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-1'),id('src-1'),1_000_000n*USDC));
 await sent(v.unpause());
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-big'),id('src-big'),2_000_000n*USDC));
 await sent(v.connect(s[1]).release(id('op-1'),id('src-1'),1_000_000n*USDC));
 assert.equal(await token.balanceOf(RECIPIENT),1_000_000n*USDC);
 const retry=await sent(v.connect(s[1]).release(id('op-1'),id('src-1'),1_000_000n*USDC));
 assert.equal(retry.logs.length,0);
 assert.equal(await token.balanceOf(RECIPIENT),1_000_000n*USDC);
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-1'),id('changed'),1_000_000n*USDC));
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-1'),id('src-1'),999_999n*USDC));
 await sent(v.connect(s[2]).pause());
 assert.equal(await v.paused(),true);
 await assert.rejects(v.connect(s[1]).release.staticCall(id('op-2'),id('src-2'),1n*USDC));
});

test('cross-profile deployment fails both ways and wrong decimals fail',async t=>{
 const sepolia=await chain(t,84532,TEST_USDC);
 await assert.rejects(deployVault(mainnetVault,sepolia.s[0],
  [sepolia.a[0],sepolia.a[1],sepolia.a[2],RECIPIENT,0]));
 const mainnet=await chain(t,8453,BASE_USDC);
 await assert.rejects(deployVault(sepoliaVault,mainnet.s[0],
  [mainnet.a[0],mainnet.a[1],mainnet.a[2],RECIPIENT,0]));
 const wrongDecimals=await chain(t,84532,TEST_USDC,18);
 await assert.rejects(deployVault(sepoliaVault,wrongDecimals.s[0],
  [wrongDecimals.a[0],wrongDecimals.a[1],wrongDecimals.a[2],RECIPIENT,0]));
 const noToken=await chain(t,84532,null);
 await assert.rejects(deployVault(sepoliaVault,noToken.s[0],
  [noToken.a[0],noToken.a[1],noToken.a[2],RECIPIENT,0]));
});
