// Local treasury MCP config: two separately configured profiles (sandbox, live). Holds env var
// NAMES and file paths only, never secret values. Provider-neutral and disabled by default: no
// payment provider is configured, profiles have no server URL and every tool is disabled until a
// provider is explicitly configured. Live approval is always "required".
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {REGISTRY} from './registry.mjs';
import {assertApprovalConfig,APPROVAL_REQUIRED} from './approval-guard.mjs';
import {isSecretKeyName,redactString} from './redact.mjs';

export const CONFIG_SCHEMA='numina.local-treasury-mcp.config.v1';
export const PROFILES=['sandbox','live'];
export const DEFAULT_STATE_DIR=path.join(os.homedir(),'.numina','treasury-mcp');
export class ConfigError extends Error{constructor(m){super(m);this.name='ConfigError';this.code='INVALID_CONFIG';}}

const profileDefaults=(mode,stateDir)=>({
  mode,
  serverUrl:REGISTRY.server,
  auth:{
    method:'oauth',
    tokenFile:path.join(stateDir,`${mode}.oauth-session.enc`),
    tokenKeyEnv:`NUMINA_TREASURY_${mode.toUpperCase()}_TOKEN_KEY`,
    oauthClientName:`Numina local admin (${mode})`
  },
  tools:Object.fromEntries(REGISTRY.tools.map(t=>[t.name,{enabled:false}]))
});
export function defaultConfig(stateDir=DEFAULT_STATE_DIR){
  return {
    schema:CONFIG_SCHEMA,
    defaultProfile:'sandbox',
    provider:null,
    liveApproval:APPROVAL_REQUIRED,
    profiles:{sandbox:profileDefaults('sandbox',stateDir),live:profileDefaults('live',stateDir)},
    audit:{path:path.join(stateDir,'audit.jsonl'),signingKeyEnv:'NUMINA_TREASURY_AUDIT_SIGNING_KEY'},
    compliance:{mode:'informational'}
  };
}
const ENV_NAME=/^[A-Z][A-Z0-9_]{2,63}$/;
const isLoopbackUrl=u=>['127.0.0.1','localhost','[::1]'].includes(u.hostname);

export function validateConfig(cfg,{repo}={}){
  if(!cfg||typeof cfg!=='object')throw new ConfigError('config must be an object');
  assertApprovalConfig(cfg);
  for(const k of Object.keys(cfg))if(!['schema','defaultProfile','provider','liveApproval','profiles','audit','compliance'].includes(k))throw new ConfigError(`config.${k} is not a recognized setting`);
  if(cfg.provider!==null&&cfg.provider!==undefined&&(typeof cfg.provider!=='string'||!cfg.provider))throw new ConfigError('provider must be null (none configured) or a provider name');
  if(cfg.liveApproval!==APPROVAL_REQUIRED)throw new ConfigError('liveApproval must be "required"');
  if(cfg.schema!==CONFIG_SCHEMA)throw new ConfigError(`schema must be ${CONFIG_SCHEMA}`);
  if(!PROFILES.includes(cfg.defaultProfile))throw new ConfigError('defaultProfile must be sandbox or live');
  noSecretValues(cfg,'config');
  const keys=Object.keys(cfg.profiles||{});
  if(keys.sort().join()!==[...PROFILES].sort().join())throw new ConfigError('profiles must be exactly sandbox and live');
  const seen={env:new Set(),file:new Set()};
  for(const name of PROFILES){
    const p=cfg.profiles[name];
    if(p.mode!==name)throw new ConfigError(`profiles.${name}.mode must be "${name}"`);
    for(const k of Object.keys(p))if(!['mode','serverUrl','auth','tools'].includes(k))throw new ConfigError(`profiles.${name}.${k} is not a recognized setting`);
    if(p.serverUrl!==null&&p.serverUrl!==undefined){
      let u;try{u=new URL(p.serverUrl);}catch{throw new ConfigError(`profiles.${name}.serverUrl is not a URL`);}
      if(u.protocol!=='https:'&&!(u.protocol==='http:'&&isLoopbackUrl(u)))throw new ConfigError(`profiles.${name}.serverUrl must be https (plain http only for a loopback mock)`);
      // The removed provider's hosts can never be reconfigured as a treasury server.
      if(u.hostname==='stripe.com'||u.hostname.endsWith('.stripe.com'))throw new ConfigError(`profiles.${name}.serverUrl points at the removed provider; treasury tooling is provider-neutral and disabled until a new provider is configured`);
    }
    const a=p.auth||{};
    for(const k of Object.keys(a))if(!['method','tokenFile','tokenKeyEnv','oauthClientName'].includes(k))throw new ConfigError(`profiles.${name}.auth.${k} is not a recognized setting`);
    if(a.method!=='oauth')throw new ConfigError(`profiles.${name}.auth.method must be "oauth" (OAuth 2.1 is required; agent API keys are not supported)`);
    if('apiKeyEnv' in a)throw new ConfigError(`profiles.${name}.auth.apiKeyEnv is not supported; OAuth 2.1 only`);
    if(!ENV_NAME.test(a.tokenKeyEnv||''))throw new ConfigError(`profiles.${name}.auth.tokenKeyEnv must be an environment variable NAME`);
    if(seen.env.has(a.tokenKeyEnv))throw new ConfigError(`profiles.${name}.auth.tokenKeyEnv: sandbox and live must use different environment variables`);
    seen.env.add(a.tokenKeyEnv);
    if(!a.tokenFile||!path.isAbsolute(a.tokenFile))throw new ConfigError(`profiles.${name}.auth.tokenFile must be an absolute path`);
    if(repo&&!path.relative(path.resolve(repo),path.resolve(a.tokenFile)).startsWith('..'))throw new ConfigError(`profiles.${name}.auth.tokenFile must be outside the repository`);
    if(seen.file.has(a.tokenFile))throw new ConfigError('sandbox and live must use different token files');
    seen.file.add(a.tokenFile);
    for(const [tool,t] of Object.entries(p.tools||{})){
      if(!REGISTRY.tools.some(r=>r.name===tool))throw new ConfigError(`profiles.${name}.tools.${tool} is not in the registry`);
      const extra=Object.keys(t).filter(k=>k!=='enabled');
      if(typeof t.enabled!=='boolean'||extra.length)throw new ConfigError(`profiles.${name}.tools.${tool} must be {"enabled":true|false}`);
    }
  }
  if(!cfg.audit?.path||!path.isAbsolute(cfg.audit.path))throw new ConfigError('audit.path must be absolute');
  if(repo&&!path.relative(path.resolve(repo),path.resolve(cfg.audit.path)).startsWith('..'))throw new ConfigError('audit.path must be outside the repository');
  if(!ENV_NAME.test(cfg.audit.signingKeyEnv||''))throw new ConfigError('audit.signingKeyEnv must be an environment variable NAME');
  if(cfg.compliance?.mode!=='informational')throw new ConfigError('compliance.mode is "informational": screening is recorded in the audit log and does not block calls');
  return cfg;
}
function noSecretValues(obj,p){
  for(const [k,v] of Object.entries(obj||{})){
    const here=`${p}.${k}`;
    if(isSecretKeyName(k)&&!/Env$|File$/.test(k))throw new ConfigError(`${here}: secret values are never stored in config (name an environment variable instead)`);
    if(typeof v==='string'&&redactString(v)!==v)throw new ConfigError(`${here}: looks like a secret value`);
    if(v&&typeof v==='object')noSecretValues(v,here);
  }
}
export function mergeDefaults(cfg,stateDir){
  // A stored config that tries to weaken approval is rejected, never silently repaired.
  if(cfg)assertApprovalConfig(cfg);
  const d=defaultConfig(stateDir);
  const out={...d,profiles:{}};
  if(cfg?.schema!==undefined)out.schema=cfg.schema;
  if(cfg?.defaultProfile!==undefined)out.defaultProfile=cfg.defaultProfile;
  if(cfg?.provider!==undefined)out.provider=cfg.provider;
  if(cfg?.liveApproval!==undefined)out.liveApproval=cfg.liveApproval;
  if(cfg?.compliance!==undefined)out.compliance=cfg.compliance;
  for(const n of PROFILES){
    const p=cfg?.profiles?.[n]||{};
    const tools={...d.profiles[n].tools};
    for(const [tool,t] of Object.entries(p.tools||{}))if(tool in tools)tools[tool]=t;
    let serverUrl=p.serverUrl!==undefined?p.serverUrl:d.profiles[n].serverUrl;
    // Migration: a stored config pointing at the removed provider is disabled, not carried over.
    try{const u=serverUrl&&new URL(serverUrl);if(u&&(u.hostname==='stripe.com'||u.hostname.endsWith('.stripe.com'))){serverUrl=null;for(const t of Object.values(tools))t.enabled=false;}}catch{}
    out.profiles[n]={mode:p.mode!==undefined?p.mode:d.profiles[n].mode,serverUrl,
      auth:{...d.profiles[n].auth,...Object.fromEntries(Object.entries(p.auth||{}).filter(([k])=>['method','tokenFile','tokenKeyEnv','oauthClientName'].includes(k)))},
      tools};
  }
  out.audit={...d.audit,...cfg?.audit};
  return out;
}
export function loadConfig({file,stateDir=DEFAULT_STATE_DIR,repo}={}){
  const raw=file&&existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
  return validateConfig(mergeDefaults(raw,stateDir),{repo});
}
export function saveConfig(file,cfg,{repo}={}){
  validateConfig(cfg,{repo});
  mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+'.tmp';writeFileSync(tmp,JSON.stringify(cfg,null,2)+'\n',{mode:0o600});renameSync(tmp,file);
  return cfg;
}
