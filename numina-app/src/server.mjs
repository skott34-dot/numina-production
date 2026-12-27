
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {scanText,scanToolCall,createReceipt,verifyReceipt} from '../../sentinel/src/scanner.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));const root=path.join(dir,'..');
export const MODULES=[
{name:'Sentinel Scanner',area:'numina-ai-antivirus/src/scanner.mjs',status:'working',detail:'24 rules, live in this app'},
{name:'MCP Proxy',area:'Sentinel src/mcp-proxy.mjs',status:'working',detail:'stdio proxy, block never forwards'},
{name:'Approval Queue',area:'Sentinel approval UI',status:'demo',detail:'demo seed shown here'},
{name:'Verification Plane',area:'repo src/ (173 files)',status:'demo',detail:'policy firewall concept, local tests on file'},
{name:'Gateway Gates',area:'numina-gateway-2026-12-20',status:'working',detail:'secret scan, allowlist, static, tests 18/18'},
{name:'Iceberg Defenses',area:'numina-iceberg-defenses',status:'working',detail:'tests 29, eval 12/12'},
{name:'Trading Paper Gate',area:'trading readiness + attache',status:'working',detail:'paper only, live default-deny, kill switch'},
{name:'PairLink',area:'pairlink advance + bench',status:'demo',detail:'simulation only, TRL 2-3, no RF'},
{name:'Quantum Receipts',area:'Rigetti 13 jobs',status:'working',detail:'Bell F 0.885, GHZ done, balance 0'},
{name:'Post-Quantum',area:'ML-DSA/ML-KEM binding',status:'blocked',detail:'test keys only, ceremony waits Mac'},
{name:'NUSD Vault',area:'Base Option C',status:'blocked',detail:'page live, no Base ETH gas, not deployed'},
{name:'Lean Evidence',area:'277 theorems',status:'working',detail:'build-verified, no sorry'},
{name:'Website / Worker',area:'numinalabs.xyz v339',status:'working',detail:'live, phone check final'},
{name:'Mobile',area:'repo mobile/ 56 files',status:'planned',detail:'source 5.0.0, fresh signed builds pending'},
{name:'FIPS/CNSA',area:'CNSA profile',status:'blocked',detail:'algorithm-aligned, no validated module'}];
const demoQueue=[{id:'DEMO-1',tool:'shell.exec',verdict:'quarantine',risk:55,summary:'DEMO restart service request'},{id:'DEMO-2',tool:'email.send',verdict:'blocked',risk:95,summary:'DEMO secret exfiltration attempt'},{id:'DEMO-3',tool:'file.read',verdict:'approved',risk:10,summary:'DEMO read project README'}];
let receipts=[],lastHash='GENESIS';
export function createApp({token=crypto.randomBytes(24).toString('hex')}={}){
 const killFile=path.join(root,'data','kill-switch');
 const auth=req=>{const c=req.headers.cookie||'';return c.includes('numina_token='+token)||req.headers['x-numina-token']===token};
 const send=(res,code,type,body)=>{res.writeHead(code,{'Content-Type':type,'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'",'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});res.end(body)};
 const json=(res,code,obj)=>send(res,code,'application/json',JSON.stringify(obj));
 const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname==='/'&&u.searchParams.get('token')===token){res.writeHead(302,{Location:'/','Set-Cookie':`numina_token=${token}; HttpOnly; SameSite=Strict; Path=/`});return res.end()}
  if(!auth(req))return json(res,401,{error:'unauthorized'});
  if(u.pathname==='/')return send(res,200,'text/html',fs.readFileSync(path.join(dir,'ui/index.html')));
  if(u.pathname==='/app.js')return send(res,200,'text/javascript',fs.readFileSync(path.join(dir,'ui/app.js')));
  if(u.pathname==='/styles.css')return send(res,200,'text/css',fs.readFileSync(path.join(dir,'ui/styles.css')));
  if(u.pathname==='/api/status')return json(res,200,{app:'Numina',version:'5.0.0',runtime:'2.0.0-rc27',killSwitch:fs.existsSync(killFile),modules:MODULES.length,working:MODULES.filter(m=>m.status==='working').length});
  if(u.pathname==='/api/modules')return json(res,200,{modules:MODULES});
  if(u.pathname==='/api/queue')return json(res,200,{demo:true,queue:demoQueue});
  if(u.pathname==='/api/receipts')return json(res,200,{receipts:receipts.map(r=>({hash:r.hash||r.receiptHash||null,verdict:r.report?.verdict,score:r.report?.score,valid:verifyReceipt(r)}))});
  if(u.pathname==='/api/policy')return json(res,200,{default:'deny',killSwitch:fs.existsSync(killFile),approvalRequired:['shell','email.send','payment','file.delete'],limits:{singleAmount:'owner-set',liveTrading:'denied'}});
  if(u.pathname==='/api/kill-switch'&&req.method==='POST'){fs.existsSync(killFile)?fs.unlinkSync(killFile):fs.writeFileSync(killFile,'on');return json(res,200,{killSwitch:fs.existsSync(killFile)})}
  if(u.pathname==='/api/scan'&&req.method==='POST'){let b='';req.on('data',c=>{b+=c;if(b.length>200000)req.destroy()});req.on('end',()=>{try{const {text,toolcall}=JSON.parse(b||'{}');const report=toolcall?scanToolCall(toolcall):scanText(String(text||''));const receipt=createReceipt(report,lastHash);lastHash=receipt.hash||receipt.receiptHash||lastHash;receipts.push(receipt);json(res,200,{report,receiptValid:verifyReceipt(receipt)})}catch(e){json(res,400,{error:String(e.message||e)})}});return}
  json(res,404,{error:'not found'})});
 return {server,token};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const {server,token}=createApp();server.listen(0,'127.0.0.1',()=>console.log(`Numina app: http://127.0.0.1:${server.address().port}/?token=${token}\nOpen once, do not share.`))}
