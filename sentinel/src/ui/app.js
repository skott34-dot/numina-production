// Numina Sentinel approval UI. All entry data rendered with textContent only.
'use strict';
const $ = (id) => document.getElementById(id);
let status = 'all';
let state = null;

function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
}
async function api(path, opts) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}
function confirmAction(title, body) {
  return new Promise((resolve) => {
    $('confirm-title').textContent = title;
    $('confirm-body').textContent = body;
    $('confirm').hidden = false;
    $('confirm-yes').onclick = () => { $('confirm').hidden = true; resolve(true); };
    $('confirm-no').onclick = () => { $('confirm').hidden = true; resolve(false); };
  });
}

async function loadState() {
  state = await api('/api/state');
  $('demo-banner').hidden = !state.demo;
  const ks = state.kill_switch;
  $('kill-label').textContent = 'Kill switch: ' + (ks.on ? 'ON' : 'off') + (ks.locked_by_policy ? ' (policy)' : '');
  const btn = $('kill-btn');
  btn.textContent = ks.on ? 'Turn off' : 'Turn ON';
  btn.className = ks.on ? 'danger' : '';
  btn.onclick = async () => {
    const turningOn = !ks.on;
    if (!await confirmAction(turningOn ? 'Turn kill switch ON?' : 'Turn kill switch off?',
      turningOn ? 'All agent tool calls will be blocked by policy.' : 'Tool calls will be scanned and policy-checked again.')) return;
    try { await api('/api/kill-switch', { method: 'POST', body: JSON.stringify({ on: turningOn, confirm: true }) }); }
    catch (e) { alert(e.message); }
    await refresh();
  };
  const tabs = $('tabs'); tabs.replaceChildren();
  const counts = state.counts || {};
  for (const [key, label] of [['all','All'],['quarantined','Quarantined'],['blocked','Blocked'],['approved','Approved'],['rejected','Rejected']]) {
    const b = el('button', label + (key === 'all' ? '' : ' (' + (counts[key] || 0) + ')'), key === status ? 'active' : '');
    b.type = 'button';
    b.onclick = () => { status = key; refresh(); };
    tabs.append(b);
  }
  const r = state.receipts;
  $('chain').textContent = 'Receipt chain: ' + r.count + ' receipts, linkage ' + (r.ok ? 'valid' : 'BROKEN') + '.';
}

async function loadList() {
  const q = encodeURIComponent($('search').value.trim());
  const data = await api('/api/entries?status=' + status + '&q=' + q);
  const list = $('list'); list.replaceChildren();
  if (!data.entries.length) { list.append(el('p', 'No entries match.', 'meta')); return; }
  for (const e of data.entries) {
    const card = el('button', null, 'card'); card.type = 'button';
    const h = el('h3', e.tool + (e.demo ? '  [DEMO]' : ''));
    const meta = el('div', null, 'meta');
    meta.append(el('span', e.display_status, 'badge b-' + e.display_status));
    meta.append(el('span', 'risk ' + (e.risk_score ?? '?'), 'risk'));
    meta.append(el('div', (e.created_at || '') + '  ' + e.id));
    if (e.findings?.length) meta.append(el('div', 'Findings: ' + e.findings.join(', ')));
    if (e.policy_reasons?.length) meta.append(el('div', 'Policy: ' + e.policy_reasons.join(', ')));
    card.append(h, meta);
    card.onclick = () => showDetail(e.id);
    list.append(card);
  }
}

async function showDetail(id) {
  const data = await api('/api/entries/' + encodeURIComponent(id));
  const e = data.entry;
  const d = $('detail'); d.replaceChildren(); d.hidden = false;
  d.append(el('h2', e.tool + (e.demo ? '  [DEMO]' : '')));
  const meta = el('div', null, 'meta');
  meta.append(el('span', e.display_status, 'badge b-' + e.display_status));
  meta.append(el('div', 'Risk score: ' + (e.scanner_risk_score ?? e.risk_score ?? '?') +
    '  Scanner verdict: ' + (e.scanner_verdict || '?')));
  meta.append(el('div', 'ID: ' + e.id));
  if (e.created_at) meta.append(el('div', 'Created: ' + e.created_at));
  if (e.decided_at) meta.append(el('div', 'Decided: ' + e.decided_at + ' by ' + (e.decided_by || '')));
  d.append(meta);
  d.append(el('h3', 'Arguments (redacted)'));
  d.append(el('pre', JSON.stringify(e.arguments, null, 2)));
  d.append(el('h3', 'Rules fired'));
  if (e.findings_detail?.length) {
    for (const f of e.findings_detail)
      d.append(el('div', f.id + ' [' + f.category + ' +' + f.severity + '] ' + f.message + ' — ' + f.evidence, 'meta'));
  } else d.append(el('p', 'None from scanner rescan.', 'meta'));
  d.append(el('h3', 'Policy'));
  d.append(el('pre', JSON.stringify({ reasons: e.policy_reasons, policy: state?.policy }, null, 2)));
  d.append(el('h3', 'Receipt chain'));
  d.append(el('pre', JSON.stringify(data.receipts, null, 2)));
  if (e.display_status === 'blocked')
    d.append(el('p', 'Blocked by Sentinel. This cannot be approved here.', 'meta'));
  if (e.status === 'pending') {
    const row = el('div', null, 'row');
    const approve = el('button', 'Approve', 'ok'); approve.type = 'button';
    const reject = el('button', 'Reject', 'danger'); reject.type = 'button';
    approve.disabled = !e.approvable;
    if (!e.approvable) d.append(el('p', 'Scanner verdict is block on rescan. Approval is disabled and the server will refuse it.', 'meta'));
    approve.onclick = async () => {
      if (!await confirmAction('Approve ' + e.tool + '?',
        'This marks the queue approved. The MCP proxy forwards on poll or approveAndForward. The UI does not execute the call.')) return;
      try { await api('/api/entries/' + encodeURIComponent(id) + '/approve',
        { method: 'POST', body: JSON.stringify({ confirm: true }) }); }
      catch (err) { alert(err.message); }
      await refresh(); showDetail(id);
    };
    reject.onclick = async () => {
      if (!await confirmAction('Reject ' + e.tool + '?', 'The held call will not be forwarded.')) return;
      try { await api('/api/entries/' + encodeURIComponent(id) + '/reject',
        { method: 'POST', body: JSON.stringify({ confirm: true }) }); }
      catch (err) { alert(err.message); }
      await refresh(); showDetail(id);
    };
    row.append(approve, reject); d.append(row);
  }
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function refresh() { await loadState(); await loadList(); }
$('refresh').onclick = refresh;
let timer = null;
$('search').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(loadList, 200); });
refresh().catch(e => { $('list').replaceChildren(el('p', 'Error: ' + e.message, 'meta')); });
