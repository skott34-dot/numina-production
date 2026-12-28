// Verifies a release against an independently supplied trust policy:
//   node scripts/release-verify.mjs --trust-policy <out-of-repo-policy.json>
// Authority + Guardian Ed25519 signatures are mandatory, distinct and independently pinned.
// Every present supplemental PQ signature and every committed public key must also verify.
// The verifier recomputes all dist/client and dist/server digests and the source-tree digest.
// --signatures-only skips build digests but still enforces both roles and external key pins.
// --digests-only is diagnostic only and is not a release-acceptance result.
import {readFileSync,readdirSync,existsSync,realpathSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,PAYLOAD_TYPE,STATEMENT_TYPE,PUBKEY_DIR,pae,sha256,collectSubjects,sourceTree,releasePaths,schemeFromKeyid,publicKeyFileName,keyidFor,verifySignature,parseArgs,GUARDIAN_KEYID,spkiSha256} from './release-lib.mjs';

export async function verifyRelease({root=ROOT,envelopePath,statementPath,pubkeyDir,trustPolicyPath=process.env.NUMINA_RELEASE_TRUST_POLICY_PATH,digestsOnly=false,signaturesOnly=false}={}){
  const report={ok:false,errors:[],digests:null,sourceTree:null,signatures:[]};
  const fail=m=>{report.errors.push(m);return report;};
  const version=JSON.parse(readFileSync(path.join(root,'package.json'),'utf8')).version,paths=releasePaths(version);
  let payload;
  if(digestsOnly){const f=path.resolve(root,statementPath||paths.statement);if(!existsSync(f))return fail('Statement missing: '+path.relative(root,f));payload=readFileSync(f);}
  else{
    const envFile=path.resolve(root,envelopePath||paths.envelope);
    if(!existsSync(envFile))return fail('DSSE envelope missing: '+path.relative(root,envFile));
    let envelope;try{envelope=JSON.parse(readFileSync(envFile,'utf8'));}catch{return fail('DSSE envelope is not valid JSON');}
    if(envelope.payloadType!==PAYLOAD_TYPE)return fail('Unexpected payloadType');
    if(!Array.isArray(envelope.signatures)||!envelope.signatures.length)return fail('Envelope has no signatures');
    if(typeof envelope.payload!=='string')return fail('Envelope payload must be base64 text');
    payload=Buffer.from(envelope.payload,'base64');
    if(payload.toString('base64')!==envelope.payload)return fail('Envelope payload base64 is not canonical');
    const committed=path.resolve(root,statementPath||paths.statement);
    if(!existsSync(committed))return fail('Committed release statement missing: '+path.relative(root,committed));
    if(!readFileSync(committed).equals(payload))report.errors.push('Committed statement differs from the signed payload');
    const message=pae(PAYLOAD_TYPE,payload),dir=path.resolve(root,pubkeyDir||PUBKEY_DIR);
    if(!trustPolicyPath||!existsSync(path.resolve(trustPolicyPath)))return fail('External release trust policy missing');
    const trustPath=realpathSync(path.resolve(trustPolicyPath)),rootPath=realpathSync(path.resolve(root));
    if(trustPath===rootPath||trustPath.startsWith(rootPath+path.sep))return fail('Release trust policy must be outside the repository tree');
    let trust,trustText;try{trustText=readFileSync(trustPath,'utf8').trim();trust=JSON.parse(trustText);}catch{return fail('External release trust policy is invalid JSON');}
    if(JSON.stringify(trust)!==trustText)return fail('External release trust policy must be compact JSON without duplicate or non-canonical members');
    const requiredRoles=['authority','guardian'];
    if(trust.version!==1||JSON.stringify(trust.requiredRoles)!==JSON.stringify(requiredRoles)||!trust.keys||Object.keys(trust.keys).length!==2)return fail('External release trust policy must pin exactly Authority and Guardian');
    const authorityPin=trust.keys[keyidFor('Ed25519')],guardianPin=trust.keys[GUARDIAN_KEYID];
    const pinOk=p=>p&&typeof p.spkiSha256==='string'&&/^[0-9a-f]{64}$/.test(p.spkiSha256);
    if(!authorityPin||authorityPin.role!=='authority'||!pinOk(authorityPin))return fail('External trust policy Authority pin missing or malformed');
    if(!guardianPin||guardianPin.role!=='guardian'||!pinOk(guardianPin))return fail('External trust policy Guardian pin missing or malformed');
    const pubFiles=existsSync(dir)?readdirSync(dir).filter(n=>n.endsWith('.pub.pem')||n.endsWith('.pub.json')):[];
    const signedKeyids=new Set(),validRoles=new Set(),validFingerprints=new Set();
    for(const sig of envelope.signatures){
      if(!sig||typeof sig!=='object'||typeof sig.keyid!=='string'||typeof sig.sig!=='string'){
        report.errors.push('Malformed DSSE signature entry');continue;
      }
      const signatureBytes=Buffer.from(sig.sig,'base64');
      if(signatureBytes.toString('base64')!==sig.sig){report.errors.push('Non-canonical signature base64 for '+sig.keyid);continue;}
      const s=schemeFromKeyid(sig.keyid),entry={keyid:sig.keyid,role:sig.role??null,scheme:s?.scheme??null,status:'fail'};report.signatures.push(entry);
      if(!s){entry.reason='Unknown keyid';report.errors.push('Unknown signature keyid '+sig.keyid);continue;}
      if(signedKeyids.has(sig.keyid)){entry.reason='Duplicate keyid';report.errors.push('Duplicate signature '+sig.keyid);continue;}
      signedKeyids.add(sig.keyid);
      const pin=trust.keys[sig.keyid],requiredRole=pin?.role;
      if(requiredRole){
        if(sig.role!==requiredRole||validRoles.has(requiredRole)){entry.reason='Role mismatch or duplicate role';report.errors.push('Invalid or duplicate role for '+sig.keyid);continue;}
      }else if(s.scheme==='Ed25519'){entry.reason='Unpinned Ed25519 signer';report.errors.push('Unpinned Ed25519 signer '+sig.keyid);continue;}
      const pub=path.join(dir,publicKeyFileName(s,sig.keyid));
      if(!existsSync(pub)){entry.reason='No committed public key';report.errors.push('Public key missing: '+path.relative(root,pub));continue;}
      try{
        const publicText=readFileSync(pub,'utf8');
        if(requiredRole){
          const fp=spkiSha256(publicText);
          if(fp!==pin.spkiSha256){entry.reason='SPKI fingerprint mismatch';report.errors.push(sig.keyid+' SPKI fingerprint mismatch');continue;}
          if(validFingerprints.has(fp)){entry.reason='Same key used for multiple roles';report.errors.push('Authority and Guardian keys are not distinct');continue;}
          validFingerprints.add(fp);
        }
        if(await verifySignature(s,publicText,message,signatureBytes)){
          entry.status='pass';
          if(requiredRole)validRoles.add(requiredRole);
        }else{entry.reason='Signature does not verify';report.errors.push(sig.keyid+' signature does not verify');}
      }catch(error){entry.reason=error.message;report.errors.push(sig.keyid+': '+error.message);}
      if(s.preStandard)entry.note='pre-standard scheme (FIPS 206 not final); optional';
    }
    for(const role of requiredRoles)if(!validRoles.has(role))report.errors.push('Required '+role+' signature is missing or invalid');
    for(const n of pubFiles){const keyid=n.slice(0,n.lastIndexOf('.pub.'));if(!signedKeyids.has(keyid))report.errors.push('Committed public key '+n+' has no signature in the envelope');}
  }
  if(signaturesOnly){report.statementSha256=sha256(payload);report.ok=report.errors.length===0;return report;}
  let statement;try{statement=JSON.parse(payload);}catch{return fail('Statement payload is not JSON');}
  if(statement._type!==STATEMENT_TYPE||!Array.isArray(statement.subject))return fail('Not an in-toto Statement v1');
  const actual=collectSubjects(root),expected=new Map(statement.subject.map(s=>[s.name,s.digest?.sha256]));
  const differ=[],missing=[],extra=[];
  for(const s of actual){if(!expected.has(s.name))extra.push(s.name);else if(expected.get(s.name)!==s.digest.sha256)differ.push(s.name);}
  const names=new Set(actual.map(s=>s.name));for(const n of expected.keys())if(!names.has(n))missing.push(n);
  report.digests={subjects:actual.length,differ,missing,extra};
  if(differ.length||missing.length||extra.length)report.errors.push('dist digests do not match the statement ('+differ.length+' differ, '+missing.length+' missing, '+extra.length+' extra)');
  try{const tree=sourceTree(root,version);report.sourceTree={expected:statement.predicate?.sourceTree?.sha256,actual:tree.sha256};if(tree.sha256!==statement.predicate?.sourceTree?.sha256)report.errors.push('Source tree digest does not match the statement');}
  catch(error){report.errors.push('Source tree digest unavailable: '+error.message);}
  report.statementSha256=sha256(payload);report.ok=report.errors.length===0;return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=parseArgs(process.argv.slice(2));
  verifyRelease({envelopePath:args.envelope?.[0],statementPath:args.statement?.[0],pubkeyDir:args.pubkeys?.[0],trustPolicyPath:args['trust-policy']?.[0],digestsOnly:!!args['digests-only'],signaturesOnly:!!args['signatures-only']}).then(r=>{
    for(const s of r.signatures)console.log((s.status==='pass'?'PASS ':s.status==='skipped'?'SKIP ':'FAIL ')+s.keyid+(s.reason?' - '+s.reason:'')+(s.note?' ('+s.note+')':''));
    console.log(JSON.stringify({ok:r.ok,statementSha256:r.statementSha256,digests:r.digests&&{subjects:r.digests.subjects,differ:r.digests.differ.slice(0,50),missing:r.digests.missing.slice(0,50),extra:r.digests.extra.slice(0,50)},sourceTree:r.sourceTree,errors:r.errors},null,2));
    process.exit(r.ok?0:1);
  }).catch(error=>{console.error('release-verify: '+error.message);process.exit(1);});
}
