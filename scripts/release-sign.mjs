// Signs the exact release statement into a DSSE envelope. Authority and Guardian Ed25519
// signatures are both mandatory; supplemental PQ keys may be supplied through --key-dir.
// Run on the authorized key holders' machines. Private keys are read only from supplied paths,
// never printed, copied, or written. Only public keys are printed/written.
//   node scripts/release-sign.mjs --key <authority.pem> --keyid SKOTT34-Ed25519 --role authority
//     --key <guardian.pem> --keyid numina-guardian-ed25519 --role guardian
//     --key-dir <PQ-only-key-dir> --write-pubkeys
// Optional: --statement <path> --out <path>; NUMINA_SIGNING_KEY_PASSPHRASE for encrypted PEM.
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,PAYLOAD_TYPE,PUBKEY_DIR,pae,sha256,loadPrivateKey,keyidFor,schemeFromKeyid,publicKeyFileName,releasePaths,parseArgs,GUARDIAN_KEYID} from './release-lib.mjs';

export async function signRelease({root=ROOT,keys=[],keyDir,statementPath,outPath,writePubkeys=false,log=console.log}){
  const version=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8')).version,paths=releasePaths(version);
  const statementFile=path.resolve(root,statementPath||paths.statement),payload=readFileSync(statementFile);
  JSON.parse(payload);
  const entries=[...keys];
  if(keyDir)for(const n of readdirSync(keyDir).sort())if(/^SKOTT34-.+\.key\.(pem|json)$/.test(n))entries.push({file:path.join(keyDir,n)});
  const message=pae(PAYLOAD_TYPE,payload),signatures=[],publicKeys=[],seen=new Set();
  for(const {file,keyid,role} of entries){
    const loaded=await loadPrivateKey(file),resolved=keyid||keyidFor(loaded.scheme.scheme),expected=schemeFromKeyid(resolved);
    if(!expected||expected.scheme!==loaded.scheme.scheme)throw Error('Key id '+resolved+' does not match the key type in '+path.basename(file));
    const requiredRole=resolved===GUARDIAN_KEYID?'guardian':resolved===keyidFor('Ed25519')?'authority':null;
    if(requiredRole&&role!==requiredRole)throw Error('Key '+resolved+' must be explicitly assigned role '+requiredRole);
    if(seen.has(resolved))throw Error('Duplicate signer key id '+resolved);
    seen.add(resolved);
    signatures.push({keyid:resolved,...(requiredRole?{role:requiredRole}:{}),sig:loaded.signer(message).toString('base64')});
    publicKeys.push({keyid:resolved,file:publicKeyFileName(loaded.scheme,resolved),text:loaded.publicKey});
  }
  if(!seen.has(keyidFor('Ed25519')))throw Error('Authority Ed25519 key (SKOTT34-Ed25519) is required');
  if(!seen.has(GUARDIAN_KEYID))throw Error('Guardian Ed25519 key (numina-guardian-ed25519) is required for 2-of-2 release approval');
  const envelope={payloadType:PAYLOAD_TYPE,payload:payload.toString('base64'),signatures};
  const out=path.resolve(root,outPath||paths.envelope);mkdirSync(path.dirname(out),{recursive:true});
  writeFileSync(out,JSON.stringify(envelope,null,2)+'\n');
  for(const key of publicKeys){
    log('# Public key '+key.keyid+' -> save as '+PUBKEY_DIR+'/'+key.file);log(key.text.trimEnd());
    if(writePubkeys){mkdirSync(path.join(root,PUBKEY_DIR),{recursive:true});writeFileSync(path.join(root,PUBKEY_DIR,key.file),key.text);}
  }
  return {envelope:out,statementSha256:sha256(payload),keyids:signatures.map(s=>s.keyid)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const argv=process.argv.slice(2),keys=[];
  for(let i=0;i<argv.length;i++){
    if(argv[i]==='--key')keys.push({file:argv[++i]});
    else if(argv[i]==='--keyid'){if(!keys.length)throw Error('--keyid must follow --key');keys[keys.length-1].keyid=argv[++i];}
    else if(argv[i]==='--role'){if(!keys.length)throw Error('--role must follow --key');keys[keys.length-1].role=argv[++i];}
  }
  const args=parseArgs(argv.filter((a,i)=>!['--key','--keyid','--role'].includes(a)&&!['--key','--keyid','--role'].includes(argv[i-1])));
  signRelease({keys,keyDir:args['key-dir']?.[0],statementPath:args.statement?.[0],outPath:args.out?.[0],writePubkeys:!!args['write-pubkeys']})
    .then(r=>console.log(JSON.stringify({envelope:path.relative(ROOT,r.envelope),statementSha256:r.statementSha256,signatures:r.keyids},null,2)))
    .catch(error=>{console.error('release-sign: '+error.message);process.exit(1);});
}
