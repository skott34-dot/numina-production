import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import ganache from '../runtime/nusd/development/node_modules/ganache/dist/node/core.js';
import {BrowserProvider,ContractFactory,id,ZeroAddress} from '../runtime/nusd/development/node_modules/ethers/lib.esm/index.js';
import {compileSource} from '../runtime/nusd/development/compile.mjs';

const read=p=>fs.readFileSync(new URL('../runtime/nusd/'+p,import.meta.url),'utf8');
const vaultArtifact=JSON.parse(read('artifacts/NuminaRobinhoodTestnetVault.json'));
const tokenArtifact=JSON.parse(read('artifacts/NuminaUSDTestnet.json'));
const sent=async p=>(await p).wait();
const UNIT=10n**6n;

const mock=compileSource('MockToken.sol',`// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.37;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
contract MockToken is ERC20 {
 uint8 private immutable digits;
 constructor(uint8 d) ERC20("Mock USDC","USDC") { digits=d; }
 function decimals() public view override returns(uint8){ return digits; }
 function seed(address to,uint amount) external { _mint(to,amount); }
}`,'MockToken','test.mock-token.v1');

async function chain(t,chainId){
 const engine=ganache.provider({logging:{quiet:true},chain:{chainId,hardfork:'london'},wallet:{deterministic:true,totalAccounts:8}});
 t.after(()=>engine.disconnect());
 const provider=new BrowserProvider(engine,undefined,{cacheTimeout:-1});
 const s=await Promise.all(Array.from({length:8},(_,i)=>provider.getSigner(i)));
 const a=await Promise.all(s.map(x=>x.getAddress()));
 return {engine,provider,s,a};
}
async function deployMock(signer,decimals=6){
 const token=await new ContractFactory(mock.abi,mock.bytecode,signer).deploy(decimals);
 await token.waitForDeployment();
 return token;
}
const deploy=(artifact,signer,args)=>new ContractFactory(artifact.abi,artifact.bytecode,signer).deploy(...args);

// Roles: admin a0, minter/releaser a1, pauser a2, holder/vault recipient a3, redeemer a4.
async function setup(t,reserve=9_900n*UNIT){
 const {s,a}=await chain(t,46630);
 const mockToken=await deployMock(s[0]);
 const mockAddress=await mockToken.getAddress();
 const vault=await deploy(vaultArtifact,s[0],[a[0],a[1],a[2],a[3],mockAddress,60]);
 await vault.waitForDeployment();
 const vaultAddress=await vault.getAddress();
 await sent(mockToken.seed(vaultAddress,reserve));
 const token=await deploy(tokenArtifact,s[0],[a[0],a[1],a[2],a[4],vaultAddress,mockAddress,60]);
 await token.waitForDeployment();
 return {s,a,mockToken,mockAddress,vault,vaultAddress,token};
}

test('tNUSD artifact pinned to source, chain 46630, testnet references recorded',()=>{
 const source=read('contracts/NuminaUSDTestnet.sol');
 assert.equal(tokenArtifact.sourceSha256,createHash('sha256').update(source).digest('hex'));
 assert.equal(tokenArtifact.network.chainId,46630);
 assert.equal(tokenArtifact.network.testnet,true);
 assert.equal(tokenArtifact.network.symbol,'tNUSD');
 assert.equal(tokenArtifact.network.intendedVault,'0x85988363c78250e444b268d436dca31c6f5832c5');
 assert.match(source,/REQUIRED_CHAIN_ID = 46630/);
 assert.match(source,/IS_TESTNET = true/);
 // Vault and reserve token are constructor parameters, never hardcoded.
 assert.doesNotMatch(source,/0x[0-9a-fA-F]{40}/);
});

test('reserve-capped mint: paused first, cap exact, idempotent, mutation refused',async t=>{
 const {s,a,token,vaultAddress}=await setup(t);
 assert.equal(await token.name(),'Numina USD Testnet');
 assert.equal(await token.symbol(),'tNUSD');
 assert.equal(await token.decimals(),6n);
 assert.equal(await token.IS_TESTNET(),true);
 assert.equal(await token.vault(),vaultAddress);
 assert.equal(await token.paused(),true);
 assert.equal(await token.reserveBalance(),9_900n*UNIT);
 assert.equal(await token.mintable(),9_900n*UNIT);
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-1'),a[3],100n*UNIT));
 await sent(token.unpause());
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-big'),a[3],9_901n*UNIT));
 await assert.rejects(token.connect(s[5]).mint.staticCall(id('mint-x'),a[3],1n*UNIT));
 await sent(token.connect(s[1]).mint(id('mint-1'),a[3],9_900n*UNIT));
 assert.equal(await token.balanceOf(a[3]),9_900n*UNIT);
 assert.equal(await token.totalSupply(),9_900n*UNIT);
 assert.equal(await token.mintable(),0n);
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-2'),a[3],1n));
 const retry=await sent(token.connect(s[1]).mint(id('mint-1'),a[3],9_900n*UNIT));
 assert.equal(retry.logs.length,0);
 assert.equal(await token.totalSupply(),9_900n*UNIT);
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-1'),a[5],9_900n*UNIT));
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-1'),a[3],9_899n*UNIT));
});

test('burn-redeem 1:1 through vault release, outstanding counts against cap',async t=>{
 const {s,a,mockToken,vault,token}=await setup(t);
 await sent(token.unpause());
 await sent(token.connect(s[1]).mint(id('mint-1'),a[3],1_000n*UNIT));
 // Only the vault recipient may burn for redemption.
 await sent(token.connect(s[3]).transfer(a[5],10n*UNIT));
 await assert.rejects(token.connect(s[5]).burnForRedemption.staticCall(id('redeem-x'),10n*UNIT));
 await sent(token.connect(s[5]).transfer(a[3],10n*UNIT));
 await sent(token.connect(s[3]).burnForRedemption(id('redeem-1'),100n*UNIT));
 assert.equal(await token.balanceOf(a[3]),900n*UNIT);
 assert.equal(await token.outstandingRedemptions(),100n*UNIT);
 // Supply 900 + outstanding 100 against reserve 9900: mintable 8900, not 9000.
 assert.equal(await token.mintable(),8_900n*UNIT);
 const retry=await sent(token.connect(s[3]).burnForRedemption(id('redeem-1'),100n*UNIT));
 assert.equal(retry.logs.length,0);
 assert.equal(await token.balanceOf(a[3]),900n*UNIT);
 await assert.rejects(token.connect(s[3]).burnForRedemption.staticCall(id('redeem-1'),99n*UNIT));
 // Cannot mark paid before a completed vault release exists.
 await assert.rejects(token.connect(s[4]).markRedemptionPaid.staticCall(id('redeem-1'),id('vault-op-1')));
 await assert.rejects(token.connect(s[4]).markRedemptionPaid.staticCall(id('redeem-none'),id('vault-op-1')));
 // Vault payout: unpause vault, release exactly 100 to recipient a3.
 await sent(vault.unpause());
 await sent(vault.connect(s[1]).release(id('vault-op-1'),id('src-1'),100n*UNIT));
 assert.equal(await mockToken.balanceOf(a[3]),100n*UNIT);
 assert.equal(await token.reserveBalance(),9_800n*UNIT);
 await sent(token.connect(s[4]).markRedemptionPaid(id('redeem-1'),id('vault-op-1')));
 assert.equal(await token.outstandingRedemptions(),0n);
 assert.equal(await token.mintable(),8_900n*UNIT);
 const paidRetry=await sent(token.connect(s[4]).markRedemptionPaid(id('redeem-1'),id('vault-op-1')));
 assert.equal(paidRetry.logs.length,0);
 await assert.rejects(token.connect(s[4]).markRedemptionPaid.staticCall(id('redeem-1'),id('vault-op-2')));
 // One vault release cannot settle a second redemption.
 await sent(token.connect(s[3]).burnForRedemption(id('redeem-2'),100n*UNIT));
 await assert.rejects(token.connect(s[4]).markRedemptionPaid.staticCall(id('redeem-2'),id('vault-op-1')));
 // A vault release of the wrong amount cannot settle it either.
 await sent(vault.connect(s[1]).release(id('vault-op-3'),id('src-3'),50n*UNIT));
 await assert.rejects(token.connect(s[4]).markRedemptionPaid.staticCall(id('redeem-2'),id('vault-op-3')));
});

test('pause blocks mint, burn, and transfer; cap follows vault balance down',async t=>{
 const {s,a,vault,token}=await setup(t,1_000n*UNIT);
 await sent(token.unpause());
 await sent(token.connect(s[1]).mint(id('mint-1'),a[3],1_000n*UNIT));
 assert.equal(await token.mintable(),0n);
 // Vault release lowers reserves below supply: minting stays shut.
 await sent(vault.unpause());
 await sent(vault.connect(s[1]).release(id('vault-op-1'),id('src-1'),100n*UNIT));
 assert.equal(await token.reserveBalance(),900n*UNIT);
 assert.equal(await token.mintable(),0n);
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-2'),a[3],1n));
 await sent(token.connect(s[2]).pause());
 assert.equal(await token.paused(),true);
 await assert.rejects(token.connect(s[1]).mint.staticCall(id('mint-3'),a[3],1n));
 await assert.rejects(token.connect(s[3]).burnForRedemption.staticCall(id('redeem-1'),1n*UNIT));
 await assert.rejects(token.connect(s[3]).transfer.staticCall(a[5],1n*UNIT));
});

test('zero config, mismatched vault/token, wrong decimals refused',async t=>{
 const {s,a}=await chain(t,46630);
 const mockToken=await deployMock(s[0]);
 const mockAddress=await mockToken.getAddress();
 const otherMock=await deployMock(s[0]);
 const vault=await deploy(vaultArtifact,s[0],[a[0],a[1],a[2],a[3],mockAddress,60]);
 await vault.waitForDeployment();
 const vaultAddress=await vault.getAddress();
 for(const args of [
  [ZeroAddress,a[1],a[2],a[4],vaultAddress,mockAddress,60],
  [a[0],ZeroAddress,a[2],a[4],vaultAddress,mockAddress,60],
  [a[0],a[1],ZeroAddress,a[4],vaultAddress,mockAddress,60],
  [a[0],a[1],a[2],ZeroAddress,vaultAddress,mockAddress,60],
  [a[0],a[1],a[2],a[4],ZeroAddress,mockAddress,60],
  [a[0],a[1],a[2],a[4],vaultAddress,ZeroAddress,60],
  [a[0],a[1],a[2],a[4],a[7],mockAddress,60],
  [a[0],a[1],a[2],a[4],vaultAddress,a[7],60],
  // Reserve token does not match the vault token.
  [a[0],a[1],a[2],a[4],vaultAddress,await otherMock.getAddress(),60],
 ]) await assert.rejects(deploy(tokenArtifact,s[0],args));
 const wrongDecimals=await deployMock(s[0],18);
 const wrongVault=await deploy(vaultArtifact,s[0],[a[0],a[1],a[2],a[3],mockAddress,60]);
 await wrongVault.waitForDeployment();
 await assert.rejects(deploy(tokenArtifact,s[0],
  [a[0],a[1],a[2],a[4],vaultAddress,await wrongDecimals.getAddress(),60]));
});

test('cross-profile deployment fails on 8453, 84532, 4663',async t=>{
 for(const chainId of [8453,84532,4663]){
  const {s,a}=await chain(t,chainId);
  const mockToken=await deployMock(s[0]);
  await assert.rejects(deploy(tokenArtifact,s[0],
   [a[0],a[1],a[2],a[4],a[3],await mockToken.getAddress(),60]));
 }
});
