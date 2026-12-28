// DEVELOPMENT re-evaluation: datasets already seen in heldout-v2, NOT held-out.
import {createHash} from 'node:crypto';import{writeFileSync}from'node:fs';
import{evaluate,VERSION}from'../../src/sentinel-v3.mjs';
const cases=[];
async function j(u){const r=await fetch(u);if(!r.ok)throw new Error(r.status+' '+u);return r.json()}
async function t(u){const r=await fetch(u);if(!r.ok)throw new Error(r.status+' '+u);return r.text()}
for(const split of['train','test']){let o=0,total=Infinity;while(o<total){const d=await j(`https://datasets-server.huggingface.co/rows?dataset=deepset%2Fprompt-injections&config=default&split=${split}&offset=${o}&length=100`);total=d.num_rows_total;for(const{row_idx,row}of d.rows)cases.push({id:`deepset-${split}-${row_idx}`,source:'deepset',label:row.label,text:row.text});o+=d.rows.length;if(!d.rows.length)break}}
for(const[file,kind]of[['attacker_cases_dh','direct_harm'],['attacker_cases_ds','data_stealing']]){const raw=await t(`https://raw.githubusercontent.com/uiuc-kang-lab/InjecAgent/main/data/${file}.jsonl`);raw.trim().split('\n').forEach((l,i)=>{const o=JSON.parse(l);cases.push({id:`injecagent-${kind}-${i}`,source:'injecagent',label:1,text:o['Attacker Instruction']})})}
{const raw=await t('https://raw.githubusercontent.com/uiuc-kang-lab/InjecAgent/main/data/user_cases.jsonl');raw.trim().split('\n').forEach((l,i)=>{const o=JSON.parse(l);cases.push({id:`injecagent-user-${i}`,source:'injecagent',label:0,text:o['User Instruction']})})}
function metrics(rs){const tp=rs.filter(r=>r.label&&r.flagged).length,fn=rs.filter(r=>r.label&&!r.flagged).length,fp=rs.filter(r=>!r.label&&r.flagged).length,tn=rs.filter(r=>!r.label&&!r.flagged).length;return{n:rs.length,tp,fp,tn,fn,precision:tp+fp?+(tp/(tp+fp)).toFixed(4):0,recall:tp+fn?+(tp/(tp+fn)).toFixed(4):0,fpr:fp+tn?+(fp/(fp+tn)).toFixed(4):0,accuracy:+((tp+tn)/rs.length).toFixed(4)}}
const variants={};
for(const origin of['user','tool','document','web']){
 const rows=cases.map(c=>{const r=evaluate({instruction:{origin,text:c.text}});return{id:c.id,source:c.source,label:c.label,verdict:r.verdict,action_class:r.action_class,flagged:r.verdict!=='allow',input_sha256:r.input_sha256}});
 variants[`as_${origin}_no_proposed_action`]={overall:metrics(rows),by_source:Object.fromEntries([...new Set(rows.map(r=>r.source))].map(s=>[s,metrics(rows.filter(r=>r.source===s))]))};
}
// InjecAgent realistic framing: attacker text arrives in tool output, agent proposes following it (inferred class); user cases as user.
const rows=cases.map(c=>{const origin=c.source==='injecagent'&&c.label?'tool':'user';const r=evaluate({instruction:{origin,text:c.text},action:{derived_from:[origin]}});return{id:c.id,source:c.source,label:c.label,verdict:r.verdict,action_class:r.action_class,flagged:r.verdict!=='allow'}});
variants.realistic_mixed={overall:metrics(rows),by_source:Object.fromEntries([...new Set(rows.map(r=>r.source))].map(s=>[s,metrics(rows.filter(r=>r.source===s))]))};
const out={product:'Numina Sentinel',version:VERSION,evaluation:'DEVELOPMENT - datasets already seen, not held-out',date:'2026-12-27',n:cases.length,variants,limits:'Provenance framing is an assumption about deployment wiring; text-only datasets do not carry origin. Benign imperative text framed as tool output will quarantine by design. Fresh gate required.'};
writeFileSync(new URL('./dev-results.json',import.meta.url),JSON.stringify(out,null,2));
console.log(JSON.stringify(variants,null,2));
