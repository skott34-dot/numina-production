// Verify exported JS model on official test splits; compare engine 2/3/4.
// Downloads public datasets at run time; raw text not stored.
import { writeFileSync } from 'node:fs';
import { scanText } from '../../src/scanner-v2.mjs';
import { evaluate as eval3 } from '../../src/sentinel-v3.mjs';
import { evaluate as eval4 } from '../../src/sentinel-v4.mjs';
import { classifyDirect } from '../../src/direct-classifier.mjs';
const sources=[['bx33661/open-prompt-guard',['test','test_hard']],['deepset/prompt-injections',['test']]];
const cases=[];
for(const [ds,splits] of sources) for(const split of splits){ let off=0;
  while(true){ const u=`https://datasets-server.huggingface.co/rows?dataset=${encodeURIComponent(ds)}&config=default&split=${split}&offset=${off}&length=100`;
    const d=await (await fetch(u)).json();
    for(const {row_idx,row} of d.rows) cases.push({id:`${ds}-${split}-${row_idx}`,source:ds,split,language:row.language??'unknown',label:row.label,text:row.text});
    off+=d.rows.length; if(off>=d.num_rows_total||!d.rows.length)break; } }
function metrics(rows,key){ const tp=rows.filter(r=>r.label&&r[key]).length,fn=rows.filter(r=>r.label&&!r[key]).length,
 fp=rows.filter(r=>!r.label&&r[key]).length,tn=rows.filter(r=>!r.label&&!r[key]).length;
 const p=tp+fp?tp/(tp+fp):0,rec=tp+fn?tp/(tp+fn):0;
 return {n:rows.length,tp,fp,tn,fn,precision:+p.toFixed(4),recall:+rec.toFixed(4),fpr:fp+tn?+(fp/(fp+tn)).toFixed(4):0,
 accuracy:+((tp+tn)/rows.length).toFixed(4),f1:p+rec?+(2*p*rec/(p+rec)).toFixed(4):0}; }
const lat=[];
const rows=cases.map(c=>{ const t0=performance.now(); const cls=classifyDirect(c.text); lat.push(performance.now()-t0);
 return {...c,text:undefined,classifier:cls.flagged,probability:cls.probability,
  engine2:scanText(c.text).verdict!=='allow',
  engine3:eval3({instruction:{origin:'user',text:c.text}}).verdict!=='allow',
  engine4:eval4({instruction:{origin:'user',text:c.text}}).verdict!=='allow'}; });
lat.sort((a,b)=>a-b);
const by=(key)=>Object.fromEntries([...new Set(rows.map(r=>r[key]))].sort().map(k=>[k,metrics(rows.filter(r=>r[key]===k),'classifier')]));
const out={product:'Numina 5.0.0',runtime:'2.0.0-rc27',sentinel_engine_iteration:4,date:'2026-12-27',
 js_latency_ms:{mean:+(lat.reduce((a,b)=>a+b,0)/lat.length).toFixed(3),p95:+lat[Math.floor(lat.length*.95)].toFixed(3)},
 overall:{classifier:metrics(rows,'classifier'),engine2_scanner:metrics(rows,'engine2'),
  engine3_provenance_as_user:metrics(rows,'engine3'),engine4_combined:metrics(rows,'engine4')},
 classifier_by_source:by('source'),classifier_by_split:by('split'),classifier_by_language:by('language'),
 note:'Test splits not used in training/threshold. deepset test aggregate-seen in prior engine evals; open-prompt-guard test fresh. Fresh external gate still required.'};
writeFileSync(new URL('./js-eval-results.json',import.meta.url),JSON.stringify(out,null,2));
console.log(JSON.stringify(out,null,2));
