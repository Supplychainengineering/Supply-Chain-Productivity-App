/* =====================================================================
   shared.js — used by index.html (operators / supervisors) and admin.html
   Data layer: Supabase (shared database) when config.js has keys,
   otherwise browser localStorage ("demo mode", one device only).
   ===================================================================== */

const CFG = window.SCP_CONFIG || {};
const REMOTE = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
const LSP = 'scp:';
function lsGet(k, d){ try{ const r = localStorage.getItem(LSP + k); return r ? JSON.parse(r) : d; }catch(e){ return d; } }
function lsSet(k, v){ try{ localStorage.setItem(LSP + k, JSON.stringify(v)); }catch(e){ console.error('local save failed', e); } }
function newId(p){ return p + Date.now().toString(36) + Math.random().toString(36).slice(2,6); }
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const el = id => document.getElementById(id);

/* ---------- built-in activities and departments ---------- */
const ACTIVITIES_BASE = [
  { id:'casecart', name:'Case Cart Up', icon:'🛒', color:'var(--casecart)', desc:'Storeroom → Core',
    from:'Storeroom · B1', to:'Core · OR Hallway', verb:'Deliver case cart', checklist:['Cart matches case pick list','Cart sealed / wrapped'] },
  { id:'instruments', name:'Instruments Up', icon:'🧰', color:'var(--instruments)', desc:'SPD → Core',
    from:'SPD · Sterile Processing', to:'Core · OR Hallway', verb:'Deliver instrument sets', checklist:['Sets match case requirements','Sterility indicators verified'] },
  { id:'calldown', name:'Call-Down Supplies', icon:'📋', color:'var(--calldown)', desc:'Core → Storeroom',
    from:'Core · OR Hallway', to:'Storeroom · B1', verb:'Pick call-down items', checklist:['All requested items pulled','Quantities match request'] },
  { id:'expiry', name:'Expiry Check', icon:'⏳', color:'var(--expiry)', desc:'Bin inspection',
    from:'Core · Bin Row', to:'Core · Bin Row', verb:'Inspect bin expirations', checklist:['Checked all items in bin','Pulled expired / near-date items','Logged items for restock'] },
  { id:'replenish', name:'Replenishment', icon:'📦', color:'var(--replenish)', desc:'Storeroom → Bin',
    from:'Storeroom · B1', to:'Core · Bin Row', verb:'Refill bin from pick list', checklist:['Items pulled from storeroom','Bin refilled to par level'] },
  { id:'putaway', name:'Order Putaway', icon:'📥', color:'var(--putaway)', desc:'Receiving → Storeroom',
    from:'Receiving Dock · B1', to:'Storeroom · Shelf Location', verb:'Put away order items',
    scanType:'barcode',
    poItems:[
      { name:'IV Catheter 18G', qty:20 },
      { name:'Suture Kit — Nylon 3-0', qty:15 },
      { name:'Sterile Gauze 4x4', qty:30 },
      { name:'Surgical Gloves — Size 7', qty:25 },
    ] },
  { id:'recalls', name:'Recalls', icon:'🚨', color:'var(--recalls)', desc:'Core → Quarantine',
    from:'Core · Bin Row', to:'Storeroom · Quarantine Area', verb:'Pull recalled items',
    scanType:'barcode',
    checklist:['Recalled lot/item confirmed','Item removed from bin','Tagged & moved to quarantine'] },
  { id:'cyclecount', name:'Cycle Counting', icon:'🔢', color:'var(--cyclecount)', desc:'Bin count verification',
    from:'Core · Bin Row', to:'Core · Bin Row', verb:'Count & verify bin quantities',
    checklist:['Physical count matches system count','Discrepancies logged'] },
  { id:'conversion', name:'Item Conversion', icon:'🔄', color:'var(--conversion)', desc:'UOM / pack size change',
    from:'Storeroom · B1', to:'Storeroom · B1', verb:'Convert item unit of measure',
    scanType:'barcode',
    checklist:['Item barcode scanned','Converted to correct UOM/pack size','Relabeled correctly'] },
  { id:'returns', name:'Returns', icon:'↩️', color:'var(--returns)', desc:'Core → Storeroom',
    from:'Core · OR Hallway', to:'Storeroom · Returns Area', verb:'Process unused item returns',
    checklist:['Unused items identified','Inspected for reuse eligibility','Returned to storeroom stock'] },
];
ACTIVITIES_BASE.forEach(a => a.dept = 'nursing');

const DEPARTMENTS_BASE = [
  { id:'or',        name:'OR / Procedural Area', icon:'🏥', color:'var(--instruments)', desc:'Operating rooms & procedural areas' },
  { id:'nursing',   name:'Nursing Department',   icon:'🩺', color:'var(--calldown)',    desc:'Core runs, bins, recalls & returns' },
  { id:'linen',     name:'Linen Department',     icon:'🧺', color:'var(--replenish)',   desc:'Linen delivery & pickup' },
  { id:'receiving', name:'Receiving',            icon:'🚚', color:'var(--casecart)',    desc:'Dock receiving & order handling' },
];
const COLORS = { Amber:'var(--casecart)', Blue:'var(--instruments)', Green:'var(--calldown)', Orange:'var(--expiry)', Purple:'var(--replenish)', Teal:'var(--putaway)', Red:'var(--recalls)', Rose:'var(--returns)' };
const ROLE_LABEL = { operator:'Operator', supervisor:'Supervisor', admin:'Administrator' };
const DEFAULT_SETTINGS = { appName:'Supply Chain Productivity App', allowSelfStart:true, minPin:4 };
const DEMO_ACCOUNTS = [
  { id:'u1', name:'J. Alvarez', role:'operator',   pin:'1111' },
  { id:'u2', name:'M. Chen',    role:'operator',   pin:'2222' },
  { id:'u3', name:'S. Patel',   role:'supervisor', pin:'5678' },
  { id:'u4', name:'Admin',      role:'admin',      pin:'9999' },
];

/* ---------- shared data cache ---------- */
const S = { users:[], logs:[], assignments:[], audit:[], config:normalizeConfig(null) };
const sync = { error:'' };
let ME = null;      // signed-in user (set by each page)
let FLASH = null;
function normalizeConfig(c){
  c = c || {};
  return { over:c.over || {}, custom:c.custom || [], depts:c.depts || {}, customDepts:c.customDepts || [],
           settings:Object.assign({}, DEFAULT_SETTINGS, c.settings || {}) };
}

/* ---------- PIN hashing (SHA-256 of "scp|name|pin") ---------- */
async function hashPin(name, pin){
  const data = new TextEncoder().encode('scp|' + String(name).trim().toLowerCase() + '|' + pin);
  if(window.crypto && crypto.subtle){
    const b = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2,'0')).join('');
  }
  let h = 5381; data.forEach(c => { h = ((h << 5) + h + c) >>> 0; });
  return 'x' + h.toString(16);
}
function pinOk(p){ return new RegExp('^\\d{' + S.config.settings.minPin + ',8}$').test(p); }
function pinMsg(){ return 'PIN must be ' + S.config.settings.minPin + ' to 8 digits.'; }

/* ---------- database layer ---------- */
async function rest(method, path, body, headers){
  const key = CFG.SUPABASE_ANON_KEY;
  const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/' + path, {
    method, headers:Object.assign({ apikey:key, Authorization:'Bearer ' + key, 'Content-Type':'application/json' }, headers || {}),
    body:body ? JSON.stringify(body) : undefined,
  });
  if(!r.ok){ let t = ''; try{ t = (await r.text()).slice(0,160); }catch(e){} throw new Error(r.status + ' ' + t); }
  return r.status === 204 ? null : r.json();
}
async function dbLoad(t){
  if(!REMOTE) return lsGet(t, []);
  const rows = await rest('GET', t + '?select=data&order=created_at.desc&limit=2000');
  return rows.map(r => r.data);
}
async function dbPut(t, obj){
  if(!REMOTE){
    const a = lsGet(t, []); const i = a.findIndex(x => x.id === obj.id);
    if(i >= 0) a[i] = obj; else a.unshift(obj);
    lsSet(t, a); return;
  }
  await rest('POST', t + '?on_conflict=id', [{ id:obj.id, data:obj }], { Prefer:'resolution=merge-duplicates,return=minimal' });
}
async function dbDel(t, id){
  if(!REMOTE){ lsSet(t, lsGet(t, []).filter(x => x.id !== id)); return; }
  await rest('DELETE', t + '?id=eq.' + encodeURIComponent(id), null, { Prefer:'return=minimal' });
}
async function dbClear(t){
  if(!REMOTE){ lsSet(t, []); return; }
  await rest('DELETE', t + '?id=neq.__none__', null, { Prefer:'return=minimal' });
}
async function dbLoadConfig(){
  if(!REMOTE) return lsGet('config', null);
  const rows = await rest('GET', 'settings?id=eq.config&select=data');
  return rows && rows[0] ? rows[0].data : null;
}
async function dbSaveConfig(cfg){
  if(!REMOTE){ lsSet('config', cfg); return; }
  await rest('POST', 'settings?on_conflict=id', [{ id:'config', data:cfg }], { Prefer:'resolution=merge-duplicates,return=minimal' });
}

/* ---------- write helpers (update cache at once, save in background) ---------- */
let inflight = 0, lastWrite = 0;
function track(p){
  inflight++;
  return p.then(() => { if(sync.error){ sync.error = ''; rerender(); } })
    .catch(e => { sync.error = 'Could not save to the shared database (' + (e.message || e) + '). Your last change may be lost.'; rerender(); })
    .finally(() => { inflight--; lastWrite = Date.now(); });
}
function rerender(){ if(typeof render === 'function') render(); }
function upsertLocal(arr, obj){ const i = arr.findIndex(x => x.id === obj.id); if(i >= 0) arr[i] = obj; else arr.unshift(obj); }
function put(t, obj){ upsertLocal(S[t], obj); return track(dbPut(t, obj)); }
function del(t, id){ S[t] = S[t].filter(x => x.id !== id); return track(dbDel(t, id)); }
function clearTable(t){ S[t] = []; return track(dbClear(t)); }
function saveConfig(){ return track(dbSaveConfig(S.config)); }
function audit(action, detail){
  put('audit', { id:newId('au'), at:Date.now(), by:ME ? ME.name : '?', role:ME ? ME.role : '', action, detail:detail || '' });
}

/* ---------- loading, seeding, polling ---------- */
async function fetchAll(){
  const [users, logs, assignments, auditL, cfg] = await Promise.all([dbLoad('users'), dbLoad('logs'), dbLoad('assignments'), dbLoad('audit'), dbLoadConfig()]);
  return { users, logs, assignments, audit:auditL, config:normalizeConfig(cfg) };
}
function applySnap(s){
  S.users = s.users;
  S.logs = s.logs.slice().sort((a,b) => b.completedAt - a.completedAt);
  S.assignments = s.assignments.slice().sort((a,b) => b.createdAt - a.createdAt);
  S.audit = s.audit.slice().sort((a,b) => b.at - a.at);
  S.config = s.config;
}
let lastSig = '';
async function boot(){
  try{
    const snap = await fetchAll();
    // Older local data kept plain PINs; convert them.
    for(const u of snap.users){ if(u.pin && !u.pinHash){ u.pinHash = await hashPin(u.name, u.pin); delete u.pin; await dbPut('users', u); } }
    if(!REMOTE && !snap.users.length){
      for(const d of DEMO_ACCOUNTS){
        const u = { id:d.id, name:d.name, role:d.role, active:true, pinHash:await hashPin(d.name, d.pin) };
        snap.users.push(u); await dbPut('users', u);
      }
    }
    lastSig = JSON.stringify(snap);
    applySnap(snap);
  }catch(e){
    sync.error = 'Could not reach the shared database (' + (e.message || e) + ').';
  }
}
function startPolling(canRender){
  setInterval(async () => {
    if(inflight > 0 || Date.now() - lastWrite < 3000) return;
    try{
      const snap = await fetchAll();
      if(sync.error && /reach/.test(sync.error)){ sync.error = ''; }
      const sig = JSON.stringify(snap);
      if(sig === lastSig) return;
      lastSig = sig; applySnap(snap);
      if(ME){
        const fresh = S.users.find(u => u.id === ME.id);
        if(!fresh || !fresh.active || (typeof sessionRoleOk === 'function' && !sessionRoleOk(fresh))){ if(typeof forceSignOut === 'function') forceSignOut(); return; }
        ME = fresh;
      }
      if(canRender()) rerender();
    }catch(e){ /* offline: keep the last data */ }
  }, 5000);
}

/* ---------- sessions and sign-in ---------- */
function sessionGet(key){ try{ return sessionStorage.getItem(LSP + key); }catch(e){ return null; } }
function sessionSet(key, v){ try{ if(v) sessionStorage.setItem(LSP + key, v); else sessionStorage.removeItem(LSP + key); }catch(e){} }
async function checkLogin(name, pin, allowedRoles, wrongRoleMsg){
  const u = S.users.find(x => x.name.toLowerCase() === String(name).trim().toLowerCase());
  if(!u || !u.active) return { err:'Name or PIN not recognized.' };
  const h = await hashPin(u.name, String(pin).trim());
  if(h !== u.pinHash) return { err:'Name or PIN not recognized.' };
  if(!allowedRoles.includes(u.role)) return { err:wrongRoleMsg };
  return { user:u };
}

/* ---------- lookups (configuration-aware) ---------- */
function appName(){ return S.config.settings.appName || DEFAULT_SETTINGS.appName; }
function short(s){ return String(s).split(' · ')[0]; }
function getDepartments(){
  const base = DEPARTMENTS_BASE.map(d => { const o = S.config.depts[d.id] || {}; return Object.assign({}, d, o, { base:true, enabled:o.enabled !== false }); });
  const custom = S.config.customDepts.map(d => Object.assign({ enabled:true, base:false }, d));
  return base.concat(custom);
}
function deptById(id){ return getDepartments().find(d => d.id === id); }
function getActivities(){
  const base = ACTIVITIES_BASE.map(a => {
    const o = S.config.over[a.id] || {};
    const m = Object.assign({}, a, o);
    m.enabled = o.enabled !== false; m.base = true;
    if(o.from || o.to) m.desc = short(m.from) + ' → ' + short(m.to);
    return m;
  });
  const custom = S.config.custom.map(c => Object.assign({ scanType:null, base:false, enabled:true, verb:'Complete this task' }, c, { desc:short(c.from) + ' → ' + short(c.to) }));
  return base.concat(custom);
}
function actById(id){ return getActivities().find(a => a.id === id); }
function userById(id){ return S.users.find(u => u.id === id); }
function operators(){ return S.users.filter(u => u.role === 'operator' && u.active); }
function myOpenAssignments(){
  return S.assignments
    .filter(x => x.operatorId === ME.id && (x.status === 'assigned' || x.status === 'in_progress'))
    .sort((a,b) => (b.priority === 'urgent') - (a.priority === 'urgent') || a.createdAt - b.createdAt);
}

/* ---------- formatting ---------- */
function fmtDuration(ms){
  const s = Math.round(ms/1000);
  if(s < 60) return s + 's';
  return Math.floor(s/60) + 'm ' + (s % 60) + 's';
}
function fmtTime(ts){ return new Date(ts).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}); }
function fmtDateTime(ts){ const d = new Date(ts); return d.toLocaleDateString([], {month:'short', day:'numeric'}) + ' ' + fmtTime(ts); }
function toLocalInput(ts){ const d = new Date(ts - new Date().getTimezoneOffset()*60000); return d.toISOString().slice(0,16); }
function todayCount(list){ const t = new Date().toDateString(); return list.filter(l => new Date(l.completedAt).toDateString() === t).length; }
function avgDuration(list){ if(!list.length) return '—'; return fmtDuration(list.reduce((a,l) => a + l.durationMs, 0) / list.length); }
function flash(msg, err){ FLASH = { msg, err:!!err }; }
function flashHtml(){ const f = FLASH; FLASH = null; return f ? `<div class="flash ${f.err ? 'err' : ''}">${esc(f.msg)}</div>` : ''; }
function roleTag(u){ return `<span class="role-tag role-${u.role}">${ROLE_LABEL[u.role]}</span>`; }
function syncBanner(){
  if(sync.error) return `<div class="syncbar err">⚠ ${esc(sync.error)}</div>`;
  if(!REMOTE) return '<div class="syncbar">Demo mode · data stays on this device only</div>';
  return '';
}

/* ---------- shared views ---------- */
function actOptions(selectedId, enabledOnly){
  const acts = getActivities().filter(a => !enabledOnly || a.enabled);
  return getDepartments().map(d => {
    const g = acts.filter(a => a.dept === d.id);
    if(!g.length) return '';
    return `<optgroup label="${esc(d.name)}">${g.map(a => `<option value="${a.id}" ${a.id === selectedId ? 'selected' : ''}>${a.icon} ${esc(a.name)}</option>`).join('')}</optgroup>`;
  }).join('');
}
function deptOptions(sel){ return getDepartments().map(d => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join(''); }

function dashboardView(mine){
  const logs = mine ? S.logs.filter(l => l.employee === ME.name) : S.logs;
  const recent = logs.slice(0, 20);
  let byOp = '';
  if(!mine){
    const g = {};
    logs.forEach(l => { (g[l.employee] = g[l.employee] || []).push(l); });
    const rows = Object.entries(g).sort((a,b) => b[1].length - a[1].length);
    byOp = `<div class="sec-title">By operator</div><div class="panel">${rows.length ? rows.map(([n,ls]) =>
      `<div class="op-row"><span>${esc(n)}</span><span class="mini">${ls.length} ${ls.length === 1 ? 'run' : 'runs'} · avg ${avgDuration(ls)}</span></div>`).join('')
      : '<div class="mini">No runs logged yet.</div>'}</div>`;
  }
  const open = mine ? myOpenAssignments().length : S.assignments.filter(x => x.status === 'assigned' || x.status === 'in_progress').length;
  return `<div class="screen">
    <div class="dash-header"><div class="section-title" style="margin:0;">${mine ? 'My stats' : 'Dashboard'}${roleTag(ME)}</div></div>
    <div class="metric-grid">
      <div class="metric-card"><div class="num">${logs.length}</div><div class="lbl">TOTAL RUNS LOGGED</div></div>
      <div class="metric-card"><div class="num">${todayCount(logs)}</div><div class="lbl">RUNS TODAY</div></div>
      <div class="metric-card"><div class="num">${avgDuration(logs)}</div><div class="lbl">AVG RUN DURATION</div></div>
      <div class="metric-card"><div class="num">${open}</div><div class="lbl">OPEN ASSIGNMENTS</div></div>
    </div>
    ${byOp}
    <div class="sec-title">Recent activity</div>
    ${recent.length ? recent.map(l => `
      <div class="log-item">
        <div class="log-dot" style="background:${l.color}"></div>
        <div><div class="who">${esc(l.employee)}</div>
          <div class="what">${l.department ? esc(l.department) + ' · ' : ''}${esc(l.activity)} · ${esc(l.from)} → ${esc(l.to)}</div></div>
        <div class="when">${fmtDuration(l.durationMs)}<br>${fmtTime(l.completedAt)}</div>
      </div>`).join('') : '<div class="empty-log">No runs logged yet.</div>'}
  </div>`;
}
