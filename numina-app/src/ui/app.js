
const $=id=>document.getElementById(id);const el=(t,s)=>{const e=document.createElement(t);e.textContent=s;return e};
async function get(p){const r=await fetch(p);return r.json()}
async function refresh(){const s=await get('/api/status');$('status').textContent=`${s.working}/${s.modules} modules working · kill switch ${s.killSwitch?'ON':'off'}`;
$('policy').textContent=JSON.stringify(await get('/api/policy'),null,2);
const q=await get('/api/queue');$('queue').replaceChildren(...q.queue.map(x=>el('p',`${x.id} · ${x.tool} · ${x.verdict} · risk ${x.risk} · ${x.summary}`)));
const m=await get('/api/modules');$('modules').replaceChildren(...m.modules.map(x=>{const d=document.createElement('div');d.className='card';const h=el('h3',x.name);const st=el('p',x.status);st.className=x.status;d.append(h,st,el('p',x.area),el('p',x.detail));return d}));
const r=await get('/api/receipts');if(r.receipts.length)$('receipts').replaceChildren(...r.receipts.map(x=>el('p',`${x.verdict} · score ${x.score} · valid ${x.valid} · ${x.hash||''}`)))}
$('scanBtn').onclick=async()=>{const r=await fetch('/api/scan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:$('scan').value})});$('scanOut').textContent=JSON.stringify(await r.json(),null,2);refresh()};
$('kill').onclick=async()=>{if(confirm('Toggle kill switch?')){await fetch('/api/kill-switch',{method:'POST'});refresh()}};
refresh();
