import {financialEvidenceHttp} from './financial-evidence.js';
import {transferReceiptsHttp,TRANSFER_RECEIPTS_ROUTE} from './transfer-receipts.js';
import {treasuryConnectionHttp} from './treasury-connection-http.js';
import {reviewerHttp,reviewerContext} from './reviewer.js';
import {connectionsHttp} from './connections-http.js';
import {CORE_MANIFEST,CORE_CONTEXT} from './core-v18.js';
import {controlHttp,CONTROL_API_KEY_SHA256_PIN,SOURCE_OF_TRUTH_MODEL,CONTROL_WORKER_IDENTITY,AUTHORITY_IDENTITY,ENVIRONMENT_MODEL,DELIVERY_SURFACE_MODEL} from './control-http.js';
import {routeRc20} from './rc20.js';
import {routeRuntime} from './runtime-http.js';
import {appHttp} from './app-http.js';
import {nusdHttp} from './nusd-http.js';
import {frontierHttp} from './frontier-http.js';
import {MCP_PROTECTED_RESOURCE_PATHS,MCP_RESOURCE_PATH,localAuthorizationServerPath} from './mcp-resource-auth.js';
import {sitesMcpHttp} from './sites-mcp-http.js';
import {numinaWebTelemetry} from './telemetry.js';
import {telemetryHttp} from './telemetry-http.js';
import {quantumHttp} from './quantum-http.js';
import {CHECKOUT_PATH,checkoutRedirect} from './checkout-redirect.js';
const security={"X-Numina-Version":"5.0.0","X-Numina-Profile":"numina-production","X-Numina-Root":"NUMINA","X-Numina-Manifest":"NUMINA","X-Numina-Identity":"NUMINA","X-Numina-Source":"NUMINA","X-Numina-Evidence":"NUMINA","X-Numina-Provider":"NUMINA","X-Numina-Provider-Verification":"scoped-source-projection","X-Numina-Source-Of-Truth":SOURCE_OF_TRUTH_MODEL,"X-Numina-Worker-Identity":CONTROL_WORKER_IDENTITY,"X-Numina-Authority":AUTHORITY_IDENTITY,"X-Numina-Environment-Model":ENVIRONMENT_MODEL,"X-Numina-Delivery-Surface-Model":DELIVERY_SURFACE_MODEL,"X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Cross-Origin-Opener-Policy":"same-origin-allow-popups","Cross-Origin-Resource-Policy":"same-origin","X-Permitted-Cross-Domain-Policies":"none","X-DNS-Prefetch-Control":"off","Permissions-Policy":"camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), display-capture=(), browsing-topics=(), interest-cohort=()","Strict-Transport-Security":"max-age=31536000","Content-Security-Policy":"default-src 'self'; script-src 'self' 'sha256-2tAXL0MXpCFnUKMHj8NnmeDpoQYsECCkLLQ/5ws1dSQ=' 'sha256-B614+Jd2Qyoz2jrBrfvjNUorkR18LMC2w45LXD2waAE=' 'sha256-FYSuNbIYOxc2S1vlP/19PJWXJntuyIBQ9PzxUtGyTEU=' 'sha256-I/H2ZPFKVhmDF+CM87wHkphMgVT/M6hwxRlelT7Alhw=' 'sha256-RcOFH39j5uVKsEQAvdZI1zGIvAa25fcpsgllenb3lb4=' 'sha256-V8yJ6CdISENxNroOdy82yZEriLWfeMZ1hXWGtJo8XQc=' 'sha256-Z5BSm8bAtD76g/G6U2qqxQ6s7i+0+sjk8pXpl58dM3M=' 'sha256-eW+UgFbXXgT02Iws6T53oI2TrZpLDzfKKbIfvAf7eIk=' 'sha256-rTsFNRymltQmGrw583C05AZm9oKE0XJcfoKWCjGAQQU=' 'sha256-uFq9Xo1APyhQai8mlGYU8F+SEV0VxD8ecq23vhtgdt0='; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; upgrade-insecure-requests"};

// Public-host gate (Nov 2026): numinalabs.xyz and www.numinalabs.xyz serve only public-safe
// pages. MCP discovery, the Sites /mcp adapter, control, treasury, NUSD, financial, ops, app, reviewer,
// runtime/signing and download routes answer with one private-section notice (403) there.
// The connector resource /api/control/v2/mcp and its protected-resource metadata are the exception:
// they must answer on the canonical host. Authorization-server metadata stays unhosted.
// The handlers below stay in place for the local-only server (src/local/).
export const PUBLIC_SITE_HOSTS=Object.freeze(['numinalabs.xyz','www.numinalabs.xyz']);
export const PUBLIC_BLOCKED_PREFIXES=Object.freeze(['/mcp','/api/','/.well-known/','/downloads/','/v1/','/v2/','/v3/','/v4/','/v5/']);
export const PUBLIC_ALLOWED_PATHS=Object.freeze(['/readyz','/robots.txt','/favicon.ico','/favicon.svg','/.well-known/assetlinks.json','/.well-known/skott34-ed25519.pub.pem','/.well-known/skott34-fn-dsa-1024.pub.json','/.well-known/cc0-deed.en.html']);
export function isPublicSiteHost(hostname){return PUBLIC_SITE_HOSTS.includes(String(hostname||'').toLowerCase());}
// Edge-alias gate (Nov 2026): the workers.dev host and every preview URL (*.workers.dev) get the same
// private-route lockdown as the public hosts. Only the declared control backend host keeps the paths its
// declared callers use, with their existing handler authentication: config/numina-routing.json rewrites
// /api/control/v2/* and /.well-known/agent-card.json to it, and check-sites-control-origin.yml reads
// /api/control/v1/treasury from it with the owner bearer credential. Preview URLs get no exceptions.
export const CONTROL_BACKEND_HOST='numina-production.skott34.workers.dev';
export const CONTROL_BACKEND_ALLOWED_PREFIXES=Object.freeze(['/api/control/v2/']);
export const CONTROL_BACKEND_ALLOWED_PATHS=Object.freeze(['/.well-known/agent-card.json','/api/control/v1/treasury']);
export function isEdgeAliasHost(hostname){return String(hostname||'').toLowerCase().endsWith('.workers.dev');}
// Cloud Run service hosts are public edges. They do not inherit the workers.dev
// control-backend exceptions. The suffix covers *.a.run.app as well.
export function isCloudRunHost(hostname){return String(hostname||'').toLowerCase().endsWith('.run.app');}
export function controlBackendAllows(hostname,path){
 return String(hostname||'').toLowerCase()===CONTROL_BACKEND_HOST&&(CONTROL_BACKEND_ALLOWED_PATHS.includes(path)||CONTROL_BACKEND_ALLOWED_PREFIXES.some(prefix=>path.startsWith(prefix))||MCP_PROTECTED_RESOURCE_PATHS.includes(path));
}
export function connectorResourceReachable(hostname,path){
 const host=String(hostname||'').toLowerCase();
 return (isPublicSiteHost(host)||host===CONTROL_BACKEND_HOST)&&(path===MCP_RESOURCE_PATH||MCP_PROTECTED_RESOURCE_PATHS.includes(path));
}
export function publicGateBlocks(hostname,path){
 if(!(isPublicSiteHost(hostname)||isEdgeAliasHost(hostname)||isCloudRunHost(hostname))||PUBLIC_ALLOWED_PATHS.includes(path)||controlBackendAllows(hostname,path)||connectorResourceReachable(hostname,path))return false;
 return path==='/mcp'||path.startsWith('/mcp/')||path==='/downloads'||PUBLIC_BLOCKED_PREFIXES.some(prefix=>prefix!=='/mcp'&&path.startsWith(prefix));
}
export const PRIVATE_NOTICE_JSON=Object.freeze({error:'private',message:'This endpoint is private and available on request or on the local network only.',contact:'https://www.numinalabs.xyz/contact'});
export const PRIVATE_NOTICE_HTML='<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private section — Numina Labs</title><meta name="robots" content="noindex, nofollow"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/site-shell.css"><link rel="stylesheet" href="/motion.css"><link rel="stylesheet" href="/numina-5.css"></head>\n<body class="n5-page motion-site"><header class="header wrap site-header motion-header"><a class="brand motion-brand" href="/" aria-label="Numina home"><strong>NUMINA</strong><span>Intelligence in Motion</span></a></header>\n<main id="main"><section class="section"><div class="section-label">NUMINA LABS</div><div class="section-content"><h1>This section is private.</h1><p class="lead">It\u2019s available on request or on the Numina Labs local network only.</p><div class="actions"><a class="button" href="/contact">Contact Numina Labs \u2197</a><a class="button secondary" href="/">Numina Labs home</a></div></div></section></main>\n<footer class="wrap site-footer motion-footer"><p class="footer-note">\u00a9 2026 SK Consulting LLC, doing business as Numina Labs.</p></footer></body></html>\n';
export function privateSectionNotice(req){
 const html=/\btext\/html\b/i.test(req.headers.get('Accept')||'');
 const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex','Content-Type':html?'text/html; charset=utf-8':'application/json'};
 return new Response(req.method==='HEAD'?null:html?PRIVATE_NOTICE_HTML:JSON.stringify(PRIVATE_NOTICE_JSON),{status:403,headers});
}

const ALLOWED_METHODS=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
// The public checkout form posts here. Page paths are not form actions.
export const FORM_POST_PATHS=Object.freeze(new Set([CHECKOUT_PATH]));
const SENSITIVE_FILES=new Set(['/final-build.json','/final-manifest.json','/business-core.json','/security-surfaces.json','/ownership.json','/wallet-signing-review.json','/telemetry-metrics.json','/deployment-readiness-inputs.json','/current-environments.json','/publication-policy.json','/downstream-publication.json','/mobile-update-policy.json','/readyz']);
// The URL parser has already decoded ordinary escapes and removed dot segments.
// A leftover "%" is a second encoding (%2e, %2f, %00) that a later decoder could turn back into a traversal.
export function canonicalSitePath(pathname){
 if(typeof pathname!=='string'||pathname.length===0||pathname.length>2048||!pathname.startsWith('/')||/[\u0000-\u001f\u007f\\%]/.test(pathname))return null;
 const collapsed=pathname.replace(/\/{2,}/g,'/');
 if(collapsed.split('/').some((part,index)=>index>0&&(part==='.'||part==='..')))return null;
 return collapsed;
}
function sensitiveCachePath(path){
 return SENSITIVE_FILES.has(path)||path.startsWith('/api/')||path==='/mcp'||path.startsWith('/mcp/')||path==='/downloads'||path.startsWith('/downloads/')||path.startsWith('/.well-known/')||/^\/v[1-5](?:\/|$)/.test(path);
}
function requestForPath(req,pathname){
 const next=new URL(req.url);
 if(next.pathname===pathname)return req;
 next.pathname=pathname;
 try{return new Request(next,req);}catch{return null;}
}
function response(body,status=200,extra={}){return new Response(JSON.stringify(body),{status,headers:{...security,'Content-Type':'application/json','Cache-Control':'no-store',...extra}});}
export default {
 async fetch(req,env){
  const configuredControlPin=typeof env.NUMINA_CONTROL_API_KEY_SHA256==='string'?env.NUMINA_CONTROL_API_KEY_SHA256.trim():'';
  const controlPin=configuredControlPin||CONTROL_API_KEY_SHA256_PIN;
  const inheritedEnv=Object.create(env);
  Object.defineProperty(inheritedEnv,'NUMINA_CONTROL_API_KEY_SHA256',{value:controlPin,enumerable:true,configurable:true});
  env=inheritedEnv;
  const canonical=canonicalSitePath(new URL(req.url).pathname);
  let path=canonical||'/rejected';
  let url=new URL(req.url);
  const span=path==='/api/ops/v1/telemetry'?{requestId:crypto.randomUUID(),finish(){}}:numinaWebTelemetry.begin({path,method:req.method,log:env.NUMINA_TELEMETRY_LOGS!=='false'});
  const requestId=span.requestId;let status=200;
  const finish=r=>{status=r.status;const headers=new Headers(r.headers);for(const [k,v]of Object.entries(security))headers.set(k,k==='Content-Security-Policy'&&path.startsWith('/api/control/v1/treasury-documents/')?"sandbox; default-src 'none'":v);if(sensitiveCachePath(path)){const cache=headers.get('Cache-Control')||'';if(!/\bno-store\b/.test(cache))headers.set('Cache-Control','private, no-store');}else if(!headers.get('Cache-Control')?.includes('no-store')&&(path==='/app'||path==='/app.html'||path.endsWith('.js')))headers.set('Cache-Control','no-cache');if(path===TRANSFER_RECEIPTS_ROUTE||path.startsWith(TRANSFER_RECEIPTS_ROUTE+'/'))headers.set('X-Numina-Provider-Verification','scoped-observation-only');headers.set('X-Request-Id',requestId);return new Response(r.body,{status:r.status,headers});};
  try{
   if(!ALLOWED_METHODS.has(req.method))return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS'}));
   if(!canonical)return finish(response({error:'NOT_FOUND'},404));
   if(canonical!==url.pathname){const rewritten=requestForPath(req,canonical);if(!rewritten)return finish(response({error:'NOT_FOUND'},404));req=rewritten;url=new URL(req.url);}
   path=canonical;
   if(['numinalabs.xyz','www.numinalabs.xyz'].includes(url.hostname)&&url.protocol==='http:'){const target=new URL('https://'+url.hostname);target.pathname=path;target.search=url.search;if(target.origin!=='https://'+url.hostname)return finish(response({error:'NOT_FOUND'},404));return finish(new Response(null,{status:['GET','HEAD'].includes(req.method)?301:308,headers:{Location:target.href}}));}
   if(req.method==='POST'&&FORM_POST_PATHS.has(path)){
    if(req.headers.get('Origin')!==url.origin)return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD'}));
    if(path===CHECKOUT_PATH)return finish(await checkoutRedirect(req,env));
    return finish(await env.ASSETS.fetch(req));
   }
   if(publicGateBlocks(url.hostname,path))return finish(privateSectionNotice(req));
   if(localAuthorizationServerPath(path))return finish(response({error:'AUTHORIZATION_SERVER_NOT_HOSTED'},404));
   if(path==='/favicon.ico'){
    if(!['GET','HEAD'].includes(req.method))return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD'}));
    return finish(new Response(null,{status:308,headers:{Location:'/favicon.svg'}}));
   }
   if(path==='/mcp')return finish(await sitesMcpHttp(req,env,{requestId}));
   if(path.startsWith('/api/reviewer/v1/'))return finish(await reviewerHttp(req,env));
   if(path.startsWith('/api/nusd/v1/'))return finish(await nusdHttp(req));
   if(path.startsWith('/api/')){
    const review=await reviewerContext(req,env);
    if(review?.error)return finish(review.error);
    if(review){req=review.req;const reviewEnv=Object.create(review.env);Object.defineProperty(reviewEnv,'NUMINA_CONTROL_API_KEY_SHA256',{value:controlPin,enumerable:true,configurable:true});env=reviewEnv;}

   }
   if(path===TRANSFER_RECEIPTS_ROUTE||path.startsWith(TRANSFER_RECEIPTS_ROUTE+'/'))return finish(await transferReceiptsHttp(req,env));
   if(path.startsWith('/api/financial/v1/'))return finish(await financialEvidenceHttp(req,env));
   if(path.startsWith('/api/treasury/v1/'))return finish(await treasuryConnectionHttp(req,env));
   if(path==='/api/connections/v1/manifest')return finish(await connectionsHttp(req,env));
   if(path==='/api/ops/v1/telemetry')return finish(await telemetryHttp(req,env));
   if(path.startsWith('/api/ops/v1/quantum/'))return finish(await quantumHttp(req,env));
   // Retired public test surfaces stay closed even if an environment is misconfigured.
   if(path.startsWith('/api/v0.1/')||['/api/core/v1.8/eac/verify','/api/core/v1.8/stability/assess'].includes(path))return finish(response({error:'REFERENCE_RUNTIME_RETIRED',message:'Use the production workspace, internal controls or release documentation.',workspace:'/app',documentation:'/core'},410));
   if(path.startsWith('/api/control/v2/')||path==='/.well-known/agent-card.json'||MCP_PROTECTED_RESOURCE_PATHS.includes(path))return finish(await frontierHttp(req,env));
   if(['/frontier','/frontier/','/control-room','/control-room/'].includes(path)){if(!['GET','HEAD'].includes(req.method))return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD'}));return finish(await env.ASSETS.fetch(new Request(new URL('/frontier.html',req.url),req)));}
   if(path.startsWith('/api/app/v1/'))return finish(await appHttp(req,env));
   if(['/platform','/platform/','/platform.html'].includes(path))return finish(new Response(null,{status:308,headers:{Location:'/app'}}));
   if(['/pricing','/pricing/','/pricing.html'].includes(path)){
    if(!['GET','HEAD'].includes(req.method))return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD'}));
    return finish(new Response(null,{status:308,headers:{Location:'/services'+url.search+'#pricing'}}));
   }
   if(['/v2/release/manifest','/v3/release/manifest','/v4/release/manifest','/v5/release/manifest'].includes(path)){
    if(!['GET','HEAD'].includes(req.method))return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD'}));
    const artifact=await env.ASSETS.fetch(new Request(new URL('/downloads/application-release-v5.json',req.url),{method:req.method}));
    const headers=new Headers(artifact.headers);headers.set('Cache-Control','no-store');return finish(new Response(artifact.body,{status:artifact.status,headers}));
   }
   const runtime=await routeRuntime(req,fetch,12000,env);if(runtime)return finish(runtime);
   if(path.startsWith('/v1/archive/rc20/'))return finish(response({error:'RC20_RUNTIME_RETIRED',message:'Historical rc20 runtime evidence is retained in repository artifacts; no legacy upstream runtime is active.'},410,{'X-Numina-Release-Context':'historical-rc20'}));
   const rc20=await routeRc20(req,env);if(rc20)return finish(rc20);
   if(path.startsWith('/api/control/'))return finish(await controlHttp(req,env));
   if(path==='/api/core/v1.8/manifest'&&req.method==='GET')return finish(response(CORE_MANIFEST));
   if(path==='/api/core/v1.8/context'&&req.method==='GET')return finish(response(CORE_CONTEXT));
   if(path.startsWith('/api/'))return finish(response({error:'NOT_FOUND'},404));
   if(path.startsWith('/v4/')||path.startsWith('/v5/'))return finish(response({error:'NOT_FOUND'},404));
   if(req.method==='POST'&&FORM_POST_PATHS.has(path)&&req.headers.get('Origin')===url.origin)return finish(await env.ASSETS.fetch(req));
   if(!['GET','HEAD'].includes(req.method))return finish(response({error:'METHOD_NOT_ALLOWED'},405,{Allow:'GET, HEAD'}));
   return finish(await env.ASSETS.fetch(req));
  }catch(error){
   const exceptionTypes=new Set(['Error','TypeError','ReferenceError','RangeError','URIError','SyntaxError','AggregateError']);
   const publicCodes=new Set(['ROOT_CONFIGURATION_MISMATCH','AUTHORITY_CONFIGURATION_MISSING','AUTHORITY_CONFIGURATION_INVALID','UNAUTHENTICATED','AUTHORITY_DENIED','RATE_LIMITED','DEPENDENCY_UNAVAILABLE','APPLICATION_RELEASE_UNAVAILABLE','APPLICATION_RELEASE_INVALID']);
   console.error(JSON.stringify({event:'numina_request_failure',requestId,path:path==='/mcp'?'/mcp':path.startsWith('/api/')?path.split('/').slice(0,4).join('/'):'/public',method:['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method)?req.method:'OTHER',stage:'worker_dispatch',exception:exceptionTypes.has(error?.name)?error.name:'Error',code:publicCodes.has(error?.code)?error.code:'SERVICE_UNAVAILABLE'}));
   return finish(response({error:'SERVICE_UNAVAILABLE',requestId},503));
  }
  finally{span.finish(status);}
 }
};
