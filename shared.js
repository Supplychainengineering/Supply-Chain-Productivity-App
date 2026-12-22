/* =====================================================================
   shared.js — used by index.html (operators / supervisors) and admin.html
   Data layer: Supabase (shared database) when config.js has keys,
   otherwise browser localStorage ("demo mode", one device only).
   ===================================================================== */

const CFG = window.SCP_CONFIG || {};
const API = CFG.API ? (CFG.API === true ? '/api/db' : String(CFG.API)) : '';   // Vercel + Neon mode
const SUPA = !API && !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);                // Supabase mode
const REMOTE = !!(API || SUPA);                                                    // otherwise: demo mode (this browser only)
const LSP = 'scp:';
function lsGet(k, d){ try{ const r = localStorage.getItem(LSP + k); return r ? JSON.parse(r) : d; }catch(e){ return d; } }
function lsSet(k, v){ try{ localStorage.setItem(LSP + k, JSON.stringify(v)); }catch(e){ console.error('local save failed', e); } }
function newId(p){   // a standard unique id (UUID); the database stores these as uuid
  if(window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
}
let HOSP = lsGet('hospital', '');   // hospital code chosen on the sign-in screen (Vercel + Neon mode)
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const el = id => document.getElementById(id);

/* ---------- built-in activities and departments ---------- */
const ACTIVITIES_BASE = [
  { id:'casecart', name:'Case Cart Up', icon:'🛒', color:'var(--casecart)', desc:'Storeroom → Core',
    from:'Storeroom · B1', to:'Core · OR Hallway', ticket:true, verb:'Deliver case cart', checklist:['Cart matches case pick list','Cart sealed / wrapped'] },
  { id:'instruments', name:'Instruments Up', icon:'🧰', color:'var(--instruments)', desc:'SPD → Core',
    from:'SPD · Sterile Processing', to:'Core · OR Hallway', ticket:true, verb:'Deliver instrument sets', checklist:['Sets match case requirements','Sterility indicators verified'] },
  { id:'calldown', name:'Call-Down Supplies', icon:'📋', color:'var(--calldown)', desc:'Core → Storeroom',
    from:'Core · OR Hallway', to:'Storeroom · B1', ticket:true, verb:'Pick call-down items', checklist:['All requested items pulled','Quantities match request'] },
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
ACTIVITIES_BASE.forEach(a => { a.dept = 'nursing'; a.depts = ['nursing']; });   // an activity can belong to several departments (depts); dept is the first one
function deptsOf(a){ return Array.isArray(a.depts) && a.depts.length ? a.depts : [a.dept]; }
function inDept(a, id){ return deptsOf(a).includes(id); }
function flowFor(a, deptId){ const f = a.deptFlows && a.deptFlows[deptId]; return f && f.length ? f : a.flow; }   // steps for this department, else the activity's standard steps

const DEPARTMENTS_BASE = [
  { id:'or',        name:'OR / Procedural Area', icon:'🏥', color:'var(--instruments)', desc:'Operating rooms & procedural areas' },
  { id:'nursing',   name:'Nursing Department',   icon:'🩺', color:'var(--calldown)',    desc:'Core runs, bins, recalls & returns' },
  { id:'linen',     name:'Linen Department',     icon:'🧺', color:'var(--replenish)',   desc:'Linen delivery & pickup' },
  { id:'receiving', name:'Receiving',            icon:'🚚', color:'var(--casecart)',    desc:'Dock receiving & order handling' },
];
const COLORS = { Amber:'var(--casecart)', Blue:'var(--instruments)', Green:'var(--calldown)', Orange:'var(--expiry)', Purple:'var(--replenish)', Teal:'var(--putaway)', Red:'var(--recalls)', Rose:'var(--returns)' };
const ROLE_LABEL = { operator:'Operator', supervisor:'Supervisor', admin:'Administrator' };
const DEFAULT_SETTINGS = { appName:'DomeView', allowSelfStart:true, minPin:4 };
const DEMO_ACCOUNTS = [
  { id:'u1', name:'J. Alvarez', role:'operator',   pin:'1111' },
  { id:'u2', name:'M. Chen',    role:'operator',   pin:'2222' },
  { id:'u3', name:'S. Patel',   role:'supervisor', pin:'5678' },
  { id:'u4', name:'Admin',      role:'admin',      pin:'9999' },
];

/* ---------- shared data cache ---------- */
const S = { users:[], logs:[], assignments:[], audit:[], shifts:[], worklists:[], workitems:[], supplyrooms:[], hospitals:[], config:normalizeConfig(null) };
const sync = { error:'' };
let ME = null;      // signed-in user (set by each page)
let FLASH = null;
function normalizeConfig(c){
  c = c || {};
  return { over:c.over || {}, custom:c.custom || [], depts:c.depts || {}, customDepts:c.customDepts || [], qrExtra:c.qrExtra || [],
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

/* ---------- hospital choice (sign-in screens) ---------- */
function hospitalPick(){
  if(!API || !S.hospitals.length) return '';
  if(S.hospitals.length === 1) return `<div class="mini" style="margin-bottom:10px;">Hospital: <b>${esc(S.hospitals[0].name)}</b></div>`;
  return `<select id="hospPick" style="margin-bottom:10px;">${S.hospitals.map(h => `<option value="${esc(h.code)}" ${h.code === HOSP ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select>`;
}
async function setHospital(code){ HOSP = code; lsSet('hospital', code); lastSig = ''; ME = null; await boot(); rerender(); }
document.addEventListener('change', e => { if(e.target && e.target.id === 'hospPick') setHospital(e.target.value); });

/* What the admin screen has built, in the shape the server stores in the activity tables. */
function buildProfile(){
  return {
    departments:getDepartments().map(d => ({ code:d.id, name:d.name, enabled:d.enabled })),
    activities:getActivities().flatMap(a => deptsOf(a).map(dc => {          // the same activity can have different steps in each department
      const fl = flowFor(a, dc), pl = flowPlaces(fl, a.from, a.to);
      return { code:a.id, dept:dc, name:a.name, desc:a.desc || '', icon:a.icon || '', color:a.color || '', from:pl.from || '', to:pl.to || '', enabled:a.enabled, flow:fl };
    })),
  };
}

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
async function apiCall(body){
  const r = await fetch(API, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(Object.assign({ hospital:HOSP }, body)) });
  if(!r.ok){ let t = ''; try{ const j = await r.json(); t = j.error || ''; }catch(e){} throw new Error(t || ('Error ' + r.status)); }
  return r.json();
}
async function dbLoad(t){
  if(API) return (await apiCall({ op:'list', table:t })).rows;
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
  if(API){ await apiCall({ op:'put', table:t, id:obj.id, data:obj }); return; }
  await rest('POST', t + '?on_conflict=id', [{ id:obj.id, data:obj }], { Prefer:'resolution=merge-duplicates,return=minimal' });
}
async function dbDel(t, id){
  if(!REMOTE){ lsSet(t, lsGet(t, []).filter(x => x.id !== id)); return; }
  if(API){ await apiCall({ op:'del', table:t, id }); return; }
  await rest('DELETE', t + '?id=eq.' + encodeURIComponent(id), null, { Prefer:'return=minimal' });
}
async function dbClear(t){
  if(!REMOTE){ lsSet(t, []); return; }
  if(API){ await apiCall({ op:'clear', table:t }); return; }
  await rest('DELETE', t + '?id=neq.__none__', null, { Prefer:'return=minimal' });
}
async function dbLoadConfig(){
  if(!REMOTE) return lsGet('config', null);
  if(API) return (await apiCall({ op:'get', table:'settings', id:'config' })).row;
  const rows = await rest('GET', 'settings?id=eq.config&select=data');
  return rows && rows[0] ? rows[0].data : null;
}
async function dbSaveConfig(cfg){
  if(!REMOTE){ lsSet('config', cfg); return; }
  if(API){ await apiCall({ op:'put', table:'settings', id:'config', data:cfg, profile:buildProfile() }); return; }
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
  const [users, logs, assignments, auditL, cfg, shifts, worklists, workitems, supplyrooms] = await Promise.all([dbLoad('users'), dbLoad('logs'), dbLoad('assignments'), dbLoad('audit'), dbLoadConfig(), API ? dbLoad('shifts') : [],
    API ? dbLoad('worklists').catch(() => []) : [], API ? dbLoad('workitems').catch(() => []) : [], API ? dbLoad('supplyrooms').catch(() => []) : []]);
  return { users, logs, assignments, audit:auditL, shifts, worklists, workitems, supplyrooms, fresh:!cfg, config:normalizeConfig(cfg) };
}
function applySnap(s){
  S.users = s.users; S.shifts = s.shifts || []; S.worklists = s.worklists || []; S.workitems = s.workitems || []; S.supplyrooms = s.supplyrooms || [];
  S.logs = s.logs.slice().sort((a,b) => b.completedAt - a.completedAt);
  S.assignments = s.assignments.slice().sort((a,b) => b.createdAt - a.createdAt);
  S.audit = s.audit.slice().sort((a,b) => b.at - a.at);
  S.config = s.config;
}
let lastSig = '';
async function boot(){
  try{
    if(API){
      S.hospitals = (await apiCall({ op:'hospitals' })).rows;
      if(!S.hospitals.some(h => h.code === HOSP)) HOSP = S.hospitals[0] ? S.hospitals[0].code : '';
    }
    const snap = await fetchAll();
    if(API && snap.fresh){   // first visit to this hospital: store the starting activities and steps in the database
      try{ await dbSaveConfig(snap.config); snap.fresh = false; }catch(e){ sync.error = 'Could not set up the starting activities (' + (e.message || e) + ').'; }
    }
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
function placesDesc(f, t){ return f && t ? short(f) + ' → ' + short(t) : (f || t ? short(f || t) : 'Custom activity'); }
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
    m.depts = Array.isArray(o.depts) && o.depts.length ? o.depts : (o.dept ? [o.dept] : a.depts); m.dept = m.depts[0];
    m.enabled = o.enabled !== false; m.base = true;
    if(o.from || o.to) m.desc = placesDesc(m.from, m.to);
    m.flow = (o.flow && o.flow.length) ? o.flow : defaultFlow(m);
    m.deptFlows = o.deptFlows || {};
    return m;
  });
  const custom = S.config.custom.map(c => {
    const m = Object.assign({ scanType:null, base:false, enabled:true, verb:'Complete this task' }, c, { desc:placesDesc(c.from, c.to) });
    m.depts = Array.isArray(c.depts) && c.depts.length ? c.depts : [c.dept]; m.dept = m.depts[0];
    m.flow = (c.flow && c.flow.length) ? c.flow : defaultFlow(m);
    m.deptFlows = c.deptFlows || {};
    return m;
  });
  return base.concat(custom);
}
function actById(id){ return getActivities().find(a => a.id === id); }
function userById(id){ return S.users.find(u => u.id === id); }
/* What a person may use. Operators see only the departments and activities an administrator has ticked for them; nothing is ticked at first. */
function userAccess(u){ const a = (u && u.access) || {}; return { hospitals:a.hospitals || [], departments:a.departments || [], activities:a.activities || [] }; }
function canDept(id){ return !ME || ME.role !== 'operator' || userAccess(ME).departments.includes(id); }
function canAct(id){ return !ME || ME.role !== 'operator' || userAccess(ME).activities.includes(id); }
function operators(){ return S.users.filter(u => u.role === 'operator' && u.active); }
function myOpenAssignments(){
  return S.assignments
    .filter(x => x.operatorId === ME.id && (x.status === 'assigned' || x.status === 'in_progress'))
    .sort((a,b) => (b.priority === 'urgent') - (a.priority === 'urgent') || a.createdAt - b.createdAt);
}

/* ---------- step pool and flow engine ----------
   An activity is an ordered list of steps ("flow"). Each step is one of the
   types below. Administrators build flows on admin.html; operators run them
   on index.html. The same code draws and runs a step in both places.        */
const STEP_TYPES = {
  button: { icon:'👆', name:'Press a button', desc:'Worker taps a button to confirm something is done.',
    defaults:{ label:'Confirm the work is done', hint:'', btn:'Done' },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'], ['btn','Button text','text'] ] },
  scan: { icon:'▦', name:'Scan QR / barcode', desc:'Worker scans a location QR code or an item or PO barcode.',
    defaults:{ label:'Scan the code', hint:'', kind:'qr', loc:'', rule:'', saveAs:'' },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'],
      ['kind','Type of code','select',[['qr','Location QR code'],['barcode','Item or PO barcode']]],
      ['loc','Location this scan marks (for a location QR code, e.g. Linen Room · B1)','text'],
      ['rule','Which place must be scanned (location QR codes)','select',[['','Any location'],['named','The place named above'],['differ','A different place than the first location scan'],['same','The same place as the first location scan']]],
      ['saveAs','Save the scanned value as (optional, e.g. PO number)','text'] ] },
  text: { icon:'⌨️', name:'Type text', desc:'Worker types a short note, name, lot number or comment.',
    defaults:{ label:'Enter the details', hint:'', placeholder:'', long:false, required:true },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'], ['placeholder','Placeholder inside the box (optional)','text'],
      ['long','Allow several lines','bool'], ['required','Worker must fill this in','bool'] ] },
  number: { icon:'🔢', name:'Type a number', desc:'Worker enters a count or quantity.',
    defaults:{ label:'Enter the quantity', hint:'', unit:'', min:'', max:'', required:true },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'], ['unit','Unit shown next to the number (optional)','text'],
      ['min','Lowest allowed number (optional)','num'], ['max','Highest allowed number (optional)','num'], ['required','Worker must fill this in','bool'] ] },
  photo: { icon:'📷', name:'Take a photo', desc:'Worker takes a picture with the phone camera.',
    defaults:{ label:'Take a photo', hint:'', required:true },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'], ['required','Worker must take a photo','bool'] ] },
  choice: { icon:'🔘', name:'Choose an option', desc:'Worker taps one answer from a list you write.',
    defaults:{ label:'Choose one', hint:'', options:['Yes','No'], required:true },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'], ['options','Options (one per line)','list'], ['required','Worker must answer','bool'] ] },
  checklist: { icon:'☑️', name:'Checklist', desc:'Worker ticks off every item before moving on.',
    defaults:{ label:'Check each item', hint:'', items:['First item'] },
    fields:[ ['label','What the worker sees','text'], ['hint','Extra help (optional)','textarea'], ['items','Items (one per line)','list'] ] },
};
function newStep(type){ return Object.assign({ id:newId('s'), type }, JSON.parse(JSON.stringify(STEP_TYPES[type].defaults))); }
function fieldKind(type, k){ const f = STEP_TYPES[type].fields.find(x => x[0] === k); return f ? f[2] : 'text'; }
function stepSummary(s){
  const bits = [];
  if(s.type === 'scan'){ bits.push(s.kind === 'barcode' ? 'barcode' : (s.loc ? 'QR · ' + s.loc : 'location QR')); if(s.kind !== 'barcode' && s.rule) bits.push({ named:'must match the named place', differ:'must differ from the start', same:'must match the start' }[s.rule]); if(s.saveAs) bits.push('saved as ' + s.saveAs); }
  if(s.type === 'checklist') bits.push((s.items || []).filter(x => String(x).trim()).length + ' items');
  if(s.type === 'choice') bits.push((s.options || []).filter(x => String(x).trim()).length + ' options');
  if(s.type === 'number' && s.unit) bits.push(s.unit);
  if(['text','number','photo','choice'].includes(s.type) && !s.required) bits.push('optional');
  return bits.length ? ' · ' + bits.join(' · ') : '';
}

/* The standard flow every activity starts with: scan start, do the work, scan drop-off. */
function isTicketStep(s){ return !!s && s.type === 'scan' && s.kind === 'barcode' && /ticket|servicenow|service now|ritm|incident/i.test((s.saveAs || '') + ' ' + (s.label || '')); }
function defaultFlow(a){
  if(a.ticket){       // work that starts from a ServiceNow ticket: ticket, start, delivery, then back to the start
    return [
      { type:'scan', label:'Scan the ServiceNow ticket', hint:'Scan the barcode on the ticket you are working.', kind:'barcode', saveAs:'Ticket number' },
      { type:'scan', label:a.from ? '{from}' : 'Scan the start location', hint:'Scan the location QR code where you pick up, to begin the timer.', kind:'qr', loc:a.from || '', rule:a.from ? 'named' : '', saveAs:'' },
      { type:'scan', label:'Scan the delivery location', hint:'Scan the QR code at the room or core where you are delivering.', kind:'qr', loc:'', rule:'differ', saveAs:'' },
      { type:'scan', label:'Scan the start location again', hint:'Scan the same QR code where you started to close out this run.', kind:'qr', loc:'', rule:'same', saveAs:'' },
    ].map((s, i) => Object.assign({ id:(a.id || 'x') + '_s' + (i + 1) }, s));
  }
  const po = !!a.poItems;
  let start;
  if(po) start = { type:'scan', label:'Scan PO Barcode', hint:'Scan the barcode on the purchase order to pull up its item list.', kind:'barcode', saveAs:'PO number' };
  else if(a.id === 'recalls') start = { type:'scan', label:'Scan Recalled Item', hint:'Scan the barcode on the recalled item to confirm the lot.', kind:'barcode', saveAs:'Item barcode' };
  else if(a.id === 'conversion') start = { type:'scan', label:'Scan Item Barcode', hint:'Scan the barcode of the item you are converting.', kind:'barcode', saveAs:'Item barcode' };
  else if(a.scanType === 'barcode') start = { type:'scan', label:'Scan Barcode', hint:'Scan the item barcode to begin.', kind:'barcode', saveAs:'' };
  else start = { type:'scan', label:a.from ? '{from}' : 'Scan the start location', hint:'Scan the location QR code at your starting point to begin the timer.', kind:'qr', loc:a.from || '', saveAs:'' };
  const items = po ? a.poItems.map(i => i.name + ' · Qty ' + i.qty) : (a.checklist || []).filter(Boolean);
  const mid = items.length
    ? { type:'checklist', label:a.verb || 'Do the work', hint:po ? 'Put each item away to its shelf, then tick it off.' : '', items }
    : { type:'button', label:a.verb || 'Do the work', hint:'Press the button when the work is finished.', btn:'Done' };
  const end = { type:'scan', label:a.to ? '{to}' : 'Scan the drop-off location', hint:'Scan the location QR at your drop-off point to close out this run.', kind:'qr', loc:a.to || '', saveAs:'' };
  return [start, mid, end].map((s, i) => Object.assign({ id:(a.id || 'x') + '_s' + (i + 1) }, s));
}
function standardFlow(id){
  const b = ACTIVITIES_BASE.find(x => x.id === id); if(!b) return null;
  const o = Object.assign({}, S.config.over[id] || {}); delete o.flow;
  return defaultFlow(Object.assign({}, b, o));
}
/* The start and drop-off places come from the location QR scan steps: first one = start, last one = drop-off. */
function flowPlaces(flow, oldFrom, oldTo){
  const q = (flow || []).filter(s => s.type === 'scan' && s.kind !== 'barcode' && String(s.loc || '').trim()).map(s => String(s.loc).trim());
  if(!q.length) return { from:oldFrom || '', to:oldTo || '' };      // older steps without a place keep their saved places
  return { from:q[0], to:q.length > 1 ? q[q.length - 1] : '' };
}
/* Checks and tidies a flow before it is saved. Returns { flow } or { err }. */
function cleanFlow(flow){
  if(!flow.length) return { err:'Add at least one step to this activity.' };
  const out = [];
  for(let i = 0; i < flow.length; i++){
    const s = Object.assign({}, flow[i]), T = STEP_TYPES[s.type], n = 'Step ' + (i + 1) + ' (' + T.name + ')';
    s.label = String(s.label || '').trim(); s.hint = String(s.hint || '').trim();
    if(!s.label) return { err:n + ' needs text for the worker to read.' };
    if(s.type === 'choice'){ s.options = (s.options || []).map(x => String(x).trim()).filter(Boolean); if(s.options.length < 2) return { err:n + ' needs at least two options.' }; }
    if(s.type === 'checklist'){ s.items = (s.items || []).map(x => String(x).trim()).filter(Boolean); if(!s.items.length) return { err:n + ' needs at least one item.' }; }
    if(s.type === 'number'){
      ['min','max'].forEach(k => { const v = String(s[k] == null ? '' : s[k]).trim(); s[k] = v === '' ? '' : Number(v); });
      if((s.min !== '' && isNaN(s.min)) || (s.max !== '' && isNaN(s.max))) return { err:n + ': lowest and highest must be numbers.' };
      if(s.min !== '' && s.max !== '' && s.min > s.max) return { err:n + ': the lowest number is higher than the highest.' };
    }
    out.push(s);
  }
  return { flow:out };
}

/* ----- running a flow ----- */
function flowStart(act){
  return { act, flow:act.flow, i:0, vals:[], startTime:Date.now(), stepStart:Date.now(), scanning:false, tmp:{}, err:'', done:false, cancelled:false, entry:null };
}
function flowText(run, str){
  return String(str == null ? '' : str).replace(/\{([^}]+)\}/g, (m, k) => {
    const key = k.trim().toLowerCase();
    if(key === 'from') return run.act.from; if(key === 'to') return run.act.to;
    const v = run.vals.find(x => x.key && x.key.toLowerCase() === key);
    return v ? v.value : m;
  });
}
function flowAdvance(run, ctx, entry){
  if(run.cancelled || run.done) return;
  const s = run.flow[run.i], now = Date.now();
  const key = s.type === 'scan' ? (s.saveAs || '') : (s.type === 'button' || s.type === 'checklist') ? '' : flowText(run, s.label);
  run.vals.push(Object.assign({ id:s.id, type:s.type, kind:s.kind || '', label:flowText(run, s.label), key, ticket:isTicketStep(s), at:now, secs:Math.round((now - run.stepStart) / 1000) }, entry));
  run.tmp = {}; run.err = ''; run.stepStart = now; run.i++;
  if(run.i >= run.flow.length){ run.done = true; ctx.complete(run); }
  ctx.render();
}
function simScan(run, s){
  const n = Math.floor(10000 + Math.random() * 89999);
  if(s.kind !== 'barcode' && s.rule === 'same'){ const f0 = run.vals.find(x => x.type === 'scan' && x.kind === 'qr' && !x.skipped); if(f0) return f0.value; }
  if(s.kind === 'barcode') return (/po/i.test((s.saveAs || '') + ' ' + s.label) ? 'PO-' : 'BC-') + n;
  if(s.loc) return s.loc;
  if(/\{from\}/i.test(s.label)) return run.act.from;
  if(/\{to\}/i.test(s.label)) return run.act.to;
  return 'QR-' + n;
}
function shrinkImage(file, max, q){
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onerror = () => rej(new Error('Could not read the photo.'));
    r.onload = () => {
      const im = new Image();
      im.onerror = () => rej(new Error('That file is not a picture.'));
      im.onload = () => {
        const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', q));
      };
      im.src = r.result;
    };
    r.readAsDataURL(file);
  });
}
/* ---------- camera scanning (html5-qrcode, loaded from vendor/html5-qrcode.min.js) ----------
   Opens a full-screen camera view on top of the page. It lives outside the page's own
   markup so the app redrawing itself never interrupts the camera. */
function scanFormats(kind){
  const F = window.Html5QrcodeSupportedFormats; if(!F) return undefined;
  return kind === 'barcode'
    ? [F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.DATA_MATRIX, F.QR_CODE]
    : [F.QR_CODE];
}
function openScanner(o){
  const old = document.getElementById('scanOverlay'); if(old) old.remove();
  const ov = document.createElement('div'); ov.id = 'scanOverlay'; ov.className = 'scan-overlay';
  ov.innerHTML = `<div class="scan-sheet">
    <div class="scan-title">${esc(o.title || 'Scan')}</div>
    <div class="scan-sub">${o.kind === 'barcode' ? 'Hold the barcode inside the box.' : 'Point the camera at the QR code.'}</div>
    <div id="scanReader" class="scan-reader"></div>
    <div id="scanMsg" class="scan-msg"></div>
    <div class="scan-manual"><input id="scanManual" type="text" placeholder="Or type the code" autocomplete="off"><button id="scanManualGo" class="btn sm">Use</button></div>
    <div class="scan-links"><a id="scanTest">No camera? Use a test scan</a><a id="scanCancel">Cancel</a></div>
  </div>`;
  document.body.appendChild(ov);
  let q = null, done = false;
  const $ = id => ov.querySelector('#' + id);
  const msg = (t, bad) => { const m = $('scanMsg'); m.textContent = t || ''; m.className = 'scan-msg' + (bad ? ' bad' : ''); };
  async function close(){
    if(q){ try{ if(q.isScanning) await q.stop(); }catch(e){} try{ q.clear(); }catch(e){} q = null; }
    ov.remove();
  }
  async function finish(value){
    if(done) return; value = String(value == null ? '' : value).trim(); if(!value) return; done = true;
    try{ if(navigator.vibrate) navigator.vibrate(60); }catch(e){}
    await close(); o.onValue(value);
  }
  async function cancel(){ if(done) return; done = true; await close(); if(o.onCancel) o.onCancel(); }
  $('scanCancel').onclick = cancel;
  $('scanTest').onclick = () => finish(o.test ? o.test() : 'TEST-' + Date.now());
  $('scanManualGo').onclick = () => { const v = $('scanManual').value.trim(); if(!v){ msg('Type the code first.', true); return; } finish(v); };
  $('scanManual').addEventListener('keydown', e => { if(e.key === 'Enter') $('scanManualGo').click(); });
  (async () => {
    if(!window.Html5Qrcode){ msg('The scanner could not load. Type the code instead.', true); return; }
    if(!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){ msg('The camera needs a secure (https) page. Type the code instead.', true); return; }
    try{
      q = new Html5Qrcode('scanReader', { formatsToSupport:scanFormats(o.kind), verbose:false, useBarCodeDetectorIfSupported:true });
      const wide = o.kind === 'barcode';
      await q.start({ facingMode:'environment' },
        { fps:10, videoConstraints:{ facingMode:'environment', width:{ ideal:1280 }, height:{ ideal:720 } }, qrbox:(vw, vh) => wide ? { width:Math.floor(vw * 0.92), height:Math.floor(vh * 0.55) } : (m => ({ width:m, height:m }))(Math.floor(Math.min(vw, vh) * 0.92)) },
        text => finish(text), () => {});
      msg('Looking for a code…');
    }catch(e){
      q = null;
      const n = String((e && (e.name || e.message)) || e);
      msg(/NotAllowed|Permission|denied/i.test(n) ? 'Camera access is blocked. Allow the camera for this site in your browser settings, or type the code below.'
        : /NotFound|Devices|OverconstrainedError/i.test(n) ? 'No camera was found. Type the code below.'
        : 'The camera could not start (' + n.slice(0, 60) + '). Type the code below.', true);
    }
  })();
}

/* Checks a scan against the step's rule. Returns a message to show the worker, or '' when the scan is fine. */
function scanCheck(run, s, v){
  const norm = x => String(x == null ? '' : x).trim().toLowerCase();
  if(run.act.id === 'preview') return '';
  if(s.kind !== 'barcode' && s.rule){
    const first = run.vals.find(x => x.type === 'scan' && x.kind === 'qr' && !x.skipped);
    if(s.rule === 'named' && s.loc && norm(v) !== norm(s.loc)) return 'That is not ' + s.loc + '. Scan the QR code for ' + s.loc + '.';
    if(s.rule === 'differ' && first && norm(first.value) === norm(v)) return 'That is the place you started from. Scan the delivery location instead.';
    if(s.rule === 'same' && first && norm(first.value) !== norm(v)) return 'Scan the same place you started from: ' + first.value + '.';
  }
  if(isTicketStep(s)){      // warn once if this ticket was already completed; scanning it again accepts it
    const prev = S.logs.find(l => l.ticket && norm(l.ticket) === norm(v));
    if(prev && run.dupOk !== norm(v)){
      run.dupOk = norm(v);
      return 'Ticket ' + v + ' was already completed by ' + prev.employee + ' on ' + new Date(prev.completedAt).toLocaleString([], { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) + '. Scan it again only if this is a new trip.';
    }
  }
  return '';
}

const FlowActions = {
  flScan(run, d, ctx){
    if(run.scanning) return;
    const s = run.flow[run.i];
    if(run.act.id === 'preview'){                      // the admin screen's preview never opens the camera
      run.scanning = true; ctx.render();
      setTimeout(() => { run.scanning = false; flowAdvance(run, ctx, { value:simScan(run, s) }); }, 1100);
      return;
    }
    run.scanning = true; ctx.render();
    openScanner({ kind:s.kind, title:flowText(run, s.label), test:() => simScan(run, s),
      onValue:v => { run.scanning = false; const bad = scanCheck(run, s, v); if(bad){ run.err = bad; ctx.render(); return; } flowAdvance(run, ctx, { value:v }); },
      onCancel:() => { run.scanning = false; ctx.render(); } });
  },
  flPress(run, d, ctx){ flowAdvance(run, ctx, { value:'' }); },
  flPick(run, d, ctx){ const s = run.flow[run.i]; flowAdvance(run, ctx, { value:s.options[+d.id] }); },
  flCheck(run, d, ctx){ const s = run.flow[run.i]; run.tmp.checks = run.tmp.checks || s.items.map(() => false); run.tmp.checks[+d.id] = !run.tmp.checks[+d.id]; ctx.render(); },
  flChecked(run, d, ctx){
    const s = run.flow[run.i], c = run.tmp.checks || [];
    if(s.items.every((_, i) => c[i])) flowAdvance(run, ctx, { value:s.items.length + ' of ' + s.items.length + ' items checked' });
  },
  flSkip(run, d, ctx){ flowAdvance(run, ctx, { value:'(skipped)', skipped:true }); },
  flBack(run, d, ctx){ if(run.i > 0){ run.vals.pop(); run.i--; run.tmp = {}; run.err = ''; run.stepStart = Date.now(); ctx.render(); } },
  flPhotoPick(run){ const f = document.getElementById('fl_photo'); if(f) f.click(); },
  flSubmit(run, d, ctx){
    const s = run.flow[run.i], inp = document.getElementById('fl_in');
    if(s.type === 'text'){
      const v = (inp ? inp.value : '').trim(); run.tmp.text = v;
      if(!v && s.required){ run.err = 'Please type something to continue.'; ctx.render(); return; }
      flowAdvance(run, ctx, { value:v });
    } else if(s.type === 'number'){
      const raw = (inp ? inp.value : '').trim(); run.tmp.text = raw;
      if(raw === ''){ if(s.required){ run.err = 'Please enter a number to continue.'; ctx.render(); return; } flowAdvance(run, ctx, { value:'' }); return; }
      const n = Number(raw);
      if(isNaN(n)){ run.err = 'That is not a number.'; ctx.render(); return; }
      if(s.min !== '' && s.min != null && n < s.min){ run.err = 'The number must be at least ' + s.min + '.'; ctx.render(); return; }
      if(s.max !== '' && s.max != null && n > s.max){ run.err = 'The number must be at most ' + s.max + '.'; ctx.render(); return; }
      flowAdvance(run, ctx, { value:String(n) + (s.unit ? ' ' + s.unit : ''), num:n });
    } else if(s.type === 'photo'){
      if(!run.tmp.photo){ run.err = 'Take a photo to continue.'; ctx.render(); return; }
      flowAdvance(run, ctx, { value:'Photo taken', photo:run.tmp.photo });
    }
  },
};
function flowDispatch(name, run, d, ctx){ const f = FlowActions[name]; if(f && run && !run.done && !run.cancelled) f(run, d || {}, ctx); }
async function flowOnFile(run, input, ctx){
  const f = input.files && input.files[0]; if(!f || !run || run.cancelled) return;
  try{ run.tmp.photo = await shrinkImage(f, 800, 0.6); run.err = ''; }
  catch(e){ run.err = e.message || 'Could not use that photo.'; }
  input.value = ''; ctx.render();
}
function flowView(run){
  const a = run.act, n = run.flow.length, s = run.flow[run.i], T = STEP_TYPES[s.type];
  const dots = run.flow.map((x, i) => {
    let cls = 'step-dot'; if(i < run.i) cls += ' done'; else if(i === run.i) cls += ' active';
    return `<div class="${cls}" style="${i < run.i ? 'background:' + a.color : ''}"></div>`;
  }).join('');
  const corners = '<div class="corner tl"></div><div class="corner tr"></div><div class="corner bl"></div><div class="corner br"></div>';
  const head = `<div class="step-label">Step ${run.i + 1} of ${n} · ${T.name}</div>
    <div class="step-location">${esc(flowText(run, s.label))}</div>
    <div class="step-hint">${esc(flowText(run, s.hint)).replace(/\n/g, '<br>')}</div>`;
  const err = run.err ? `<div class="err" style="margin:0 0 12px;">${esc(run.err)}</div>` : '';
  const back = run.i > 0 ? '<div style="margin-top:14px;"><a data-do="flBack" style="color:var(--text-dim); font-size:12px; text-decoration:underline; cursor:pointer;">← Previous step</a></div>' : '';
  const skip = (!s.required && s.type !== 'scan' && s.type !== 'button' && s.type !== 'checklist') ? '<div style="margin-top:10px;"><a data-do="flSkip" style="color:var(--text-dim); font-size:12.5px; text-decoration:underline; cursor:pointer;">Skip this step</a></div>' : '';
  let body = '', left = false;
  if(s.type === 'scan'){
    body = `<div class="scan-frame">${corners}${run.scanning ? '<div class="scan-line"></div>' : `<span style="font-size:32px; opacity:.4;">${s.kind === 'barcode' ? '▤' : '▦'}</span>`}</div>
      <button class="scan-btn" data-do="flScan" ${run.scanning ? 'disabled' : ''}>${run.scanning ? 'Scanning…' : (run.act.id === 'preview' ? 'Simulate scan' : '📷 Scan with camera')}</button>
      <div class="ghost-note">${run.act.id === 'preview' ? 'In the preview a scan is simulated. Workers use their phone camera.' : 'The first time, your phone asks to use the camera. Tap Allow.'}</div>`;
  } else if(s.type === 'button'){
    body = `<button class="scan-btn" data-do="flPress">${esc(flowText(run, s.btn) || 'Done')}</button>`;
  } else if(s.type === 'text'){
    body = (s.long ? `<textarea id="fl_in" placeholder="${esc(s.placeholder || '')}">${esc(run.tmp.text || '')}</textarea>`
      : `<input type="text" id="fl_in" placeholder="${esc(s.placeholder || '')}" value="${esc(run.tmp.text || '')}" autocomplete="off">`)
      + `<button class="scan-btn" style="margin-top:14px;" data-do="flSubmit">Continue</button>`;
  } else if(s.type === 'number'){
    body = `<div style="display:flex; align-items:center; gap:10px;"><input type="number" id="fl_in" inputmode="decimal" placeholder="0" value="${esc(run.tmp.text || '')}" style="font-size:20px; text-align:center;">${s.unit ? `<span style="color:var(--text-dim);">${esc(s.unit)}</span>` : ''}</div>`
      + ((s.min !== '' && s.min != null) || (s.max !== '' && s.max != null) ? `<div class="mini" style="margin-top:6px;">Allowed: ${s.min !== '' && s.min != null ? s.min : 'any'} to ${s.max !== '' && s.max != null ? s.max : 'any'}</div>` : '')
      + `<button class="scan-btn" style="margin-top:14px;" data-do="flSubmit">Continue</button>`;
  } else if(s.type === 'photo'){
    body = `<input type="file" id="fl_photo" accept="image/*" capture="environment" style="display:none">`
      + (run.tmp.photo ? `<img src="${run.tmp.photo}" alt="Your photo" style="width:100%; max-height:300px; object-fit:contain; border-radius:10px; background:#0A1826; margin-bottom:14px;">
          <button class="scan-btn" data-do="flSubmit">Use this photo</button>
          <div style="margin-top:10px;"><a data-do="flPhotoPick" style="color:var(--text-dim); font-size:12.5px; text-decoration:underline; cursor:pointer;">Retake</a></div>`
        : `<div class="scan-frame">${corners}<span style="font-size:36px; opacity:.4;">📷</span></div><button class="scan-btn" data-do="flPhotoPick">📷 Take photo</button>`);
  } else if(s.type === 'choice'){
    body = s.options.map((o, i) => `<button class="btn block" style="margin-top:${i ? 8 : 0}px; font-size:15px;" data-do="flPick" data-id="${i}">${esc(o)}</button>`).join('');
  } else if(s.type === 'checklist'){
    const c = run.tmp.checks || [], ok = s.items.every((_, i) => c[i]); left = true;
    body = `<div class="checklist">${s.items.map((it, i) => `<div class="check-item ${c[i] ? 'checked' : ''}" data-do="flCheck" data-id="${i}">
        <div class="box">${c[i] ? '✓' : ''}</div><div><div class="lbl">${esc(it)}</div></div></div>`).join('')}</div>
      <button class="scan-btn" data-do="flChecked" ${ok ? '' : 'disabled'} style="margin-top:6px; opacity:${ok ? 1 : 0.4}">Confirm & continue</button>`;
  }
  return `<div class="step-track">${dots}</div><div class="step-card" ${left ? 'style="text-align:left;"' : ''}>${head}${err}${body}${skip}${back}</div>`;
}
function stepsDetail(steps){
  return (steps || []).map(v => `<div class="audit-item"><b>${esc(v.label)}</b>${v.value ? ': ' + esc(v.value) : ''}<span class="mini"> · ${v.secs}s</span></div>`).join('');
}

/* ----- photos are kept apart from run records so those stay small ----- */
async function dbGetPhoto(id){
  if(!REMOTE){ const p = lsGet('photos', []).find(x => x.id === id); return p ? p.data : null; }
  if(API){ const r = await apiCall({ op:'get', table:'photos', id }); return r.row ? r.row.data : null; }
  const r = await rest('GET', 'photos?id=eq.' + encodeURIComponent(id) + '&select=data');
  return r && r[0] && r[0].data ? r[0].data.data : null;
}
function savePhoto(id, logId, dataUrl){ return track(dbPut('photos', { id, logId, data:dataUrl })); }
function deletePhotos(ids){ return Promise.all((ids || []).map(id => track(dbDel('photos', id)))); }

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
/* ---------- work lists (recalls): spreadsheet reading and result export ---------- */
function csvParse(text){
  const rows = []; let row = [], cur = '', q = false; text = String(text || '').replace(/^﻿/, '');
  for(let i = 0; i < text.length; i++){
    const c = text[i];
    if(q){ if(c === '"'){ if(text[i + 1] === '"'){ cur += '"'; i++; } else q = false; } else cur += c; }
    else if(c === '"') q = true;
    else if(c === ',' || c === ';' || c === '\t'){ row.push(cur); cur = ''; }
    else if(c === '\n' || c === '\r'){ if(c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if(cur !== '' || row.length){ row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
function csvCell(v){ v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function csvText(rows){ return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; }
function downloadText(name, text){
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type:'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
/* rows → [{itemNumber, description, manufacturer, room}] plus problems. Columns are found by their names: Item #, Description, Manufacturer, Room Name. */
const UOMS = [['EA','Each'],['BX','Box'],['CS','Case'],['PK','Pack'],['BG','Bag'],['RL','Roll'],['PR','Pair'],['ST','Set']];
function normHead(s){ return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
/* A spreadsheet row can name the operator who should do it (User Name). Unknown names are flagged and left unassigned. */
function matchUser(name){
  const n = String(name || '').trim().toLowerCase(); if(!n) return null;
  return operators().find(o => String(o.name).trim().toLowerCase() === n) || null;
}
function parseWorkGrid(grid, kind){
  const out = { items:[], problems:[] }, conv = kind === 'conversion', expiry = kind === 'expiry';
  if(!grid.length){ out.problems.push('The file is empty.'); return out; }
  const head = grid[0].map(normHead), find = names => head.findIndex(h => names.includes(h));
  const ci = expiry ? { item:-1 } : conv
    ? { item:find(['olditem', 'olditemnumber', 'olditemno', 'currentitem', 'currentitemnumber']), nw:find(['newitem', 'newitemnumber', 'newitemno']),
        desc:find(['olddescription', 'currentdescription']), nwDesc:find(['newdescription']) }
    : { item:find(['item', 'itemnumber', 'itemno', 'sku', 'material']), desc:find(['description', 'itemdescription', 'desc']), mfr:find(['manufacturer', 'manufacturername', 'mfr']) };
  ci.room = find(['roomname', 'room', 'location']); ci.user = find(['username', 'user', 'assignedto', 'operator', 'employee']);
  const need = expiry ? [['room', 'Room Name']] : conv ? [['item', 'Old Item #'], ['nw', 'New Item #'], ['room', 'Room Name']] : [['item', 'Item'], ['room', 'Room Name']];
  need.filter(x => ci[x[0]] < 0).forEach(x => out.problems.push('No “' + x[1] + '” column found in the first row.'));
  if(out.problems.length) return out;
  const seen = new Set(), unknown = new Set();
  grid.slice(1).forEach((r, i) => {
    const g = k => ci[k] >= 0 ? String(r[ci[k]] == null ? '' : r[ci[k]]).trim() : '';
    const x = { itemNumber:expiry ? 'Expiry check' : g('item'), description:g('desc'), manufacturer:g('mfr'), newItemNumber:g('nw'), newDescription:g('nwDesc'), room:g('room'), userName:g('user') };
    if(!x.room && (expiry || (!x.itemNumber && !x.newItemNumber))) return;
    const miss = !x.itemNumber ? (conv ? 'Old Item #' : 'Item') : (conv && !x.newItemNumber) ? 'New Item #' : !x.room ? 'Room Name' : '';
    if(miss){ out.problems.push('Row ' + (i + 2) + ' is missing the ' + miss + '.'); return; }
    if(x.userName && !matchUser(x.userName)){ unknown.add(x.userName); x.userName = ''; }
    const key = x.itemNumber + '|' + x.room.toLowerCase();
    if(seen.has(key)){ out.problems.push('Row ' + (i + 2) + ': ' + (expiry ? x.room + ' is listed twice' : x.itemNumber + ' is listed twice for ' + x.room) + ' (kept once).'); return; }
    seen.add(key); out.items.push(x);
  });
  unknown.forEach(n => out.problems.push('“' + n + '” is not an active operator at this hospital, so that work is left unassigned.'));
  if(!out.items.length) out.problems.push('No usable rows were found.');
  if(out.items.length > 5000) out.problems.push('A list can hold up to 5,000 rows. This one has ' + out.items.length + '.');
  return out;
}
function readWorkRows(grid){ return parseWorkGrid(grid, 'recall'); }
function readConversionRows(grid){ return parseWorkGrid(grid, 'conversion'); }
function expiryTemplateCsv(){ return csvText([['Room Name', 'User Name'], ['OR 1', 'J. Alvarez'], ['OR 2', 'M. Chen'], ['Core · OR Hallway', 'J. Alvarez']]); }
function workTemplateCsv(){ return csvText([['Item', 'Room Name', 'User Name'], ['100234', 'OR 1', 'J. Alvarez'], ['100234', 'OR 2', 'M. Chen'], ['100877', 'Core · OR Hallway', 'J. Alvarez']]); }
function conversionTemplateCsv(){ return csvText([['Old Item #', 'New Item #', 'Room Name', 'User Name'], ['100234', '100235', 'OR 1', 'J. Alvarez'], ['100234', '100235', 'OR 2', 'M. Chen']]); }
/* One line per bin (or one line for an item with no bin), with who did it and when. */
function workResultsCsv(list){
  if(list.kind === 'conversion') return conversionResultsCsv(list);
  if(list.kind === 'expiry') return expiryResultsCsv(list);
  const rows = [['Recall', 'Reference', 'Item #', 'Description', 'Manufacturer', 'Room', 'Status', 'Bin #', 'Quantity', 'Completed by', 'Date', 'Time', 'Note']];
  S.workitems.filter(i => i.listId === list.id).forEach(i => {
    const d = i.doneAt ? new Date(i.doneAt) : null, date = d ? d.toLocaleDateString() : '', time = d ? d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '';
    const st = i.status === 'found' ? 'Found' : i.status === 'not_found' ? 'Not found' : 'Open';
    const base = [list.title, list.reference, i.itemNumber, i.description, i.manufacturer, i.room, st];
    if(i.bins.length) i.bins.forEach(b => rows.push(base.concat([b.bin, b.qty, i.doneBy, date, time, i.note])));
    else rows.push(base.concat(['', i.status === 'not_found' ? 0 : '', i.doneBy, date, time, i.note]));
  });
  return csvText(rows);
}
function expiryResultsCsv(list){     // one line per expired item pulled, or one line saying nothing was expired
  const rows = [['Expiry check', 'Reference', 'Room', 'Result', 'Expired item #', 'Quantity', 'Expiry date', 'Completed by', 'Date', 'Time']];
  S.workitems.filter(i => i.listId === list.id).forEach(i => {
    const d = i.doneAt ? new Date(i.doneAt) : null, date = d ? d.toLocaleDateString() : '', time = d ? d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '';
    const base = [list.title, list.reference, i.room];
    if(i.status === 'open') rows.push(base.concat(['Open', '', '', '', '', '', '']));
    else if(i.status === 'not_found') rows.push(base.concat(['No expired items', '', 0, '', i.doneBy, date, time]));
    else i.bins.forEach(b => rows.push(base.concat(['Expired items removed', b.item, b.qty, b.expiry, i.doneBy, date, time])));
  });
  return csvText(rows);
}
function conversionResultsCsv(list){
  const rows = [['Conversion', 'Reference', 'Old Item #', 'Old Description', 'New Item #', 'New Description', 'Room', 'Status', 'Quantity replaced', 'Unit of measure', 'Completed by', 'Date', 'Time', 'Note']];
  S.workitems.filter(i => i.listId === list.id).forEach(i => {
    const d = i.doneAt ? new Date(i.doneAt) : null;
    rows.push([list.title, list.reference, i.itemNumber, i.description, i.newItem, i.newDescription, i.room, i.status === 'found' ? 'Replaced' : i.status === 'not_found' ? 'None found' : 'Open',
      i.status === 'open' ? '' : (i.qty == null ? 0 : i.qty), i.uom, i.doneBy, d ? d.toLocaleDateString() : '', d ? d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : '', i.note]);
  });
  return csvText(rows);
}
function sameRoom(a, b){ return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }
/* ---------- supervisor / administrator: upload and manage recall and conversion lists (used by index.html and admin.html) ---------- */
function listById(id){ return S.worklists.find(l => l.id === id); }
const WL = { up:null, listId:null, openRoom:null, busy:false, type:'recall' };
/* clean supply rooms: a supervisor uploads who covers each one */
const SA = { file:'', rows:[], problems:[], busy:false };
function supplyTemplateCsv(){
  const names = S.supplyrooms.slice(0, 3).map(r => r.name), ops = operators().map(o => o.name);
  const ex = names.length ? names : ['4 West Clean Supply', '5 East Clean Supply'];
  return csvText([['Supply Room', 'User Name']].concat(ex.map((n, i) => [n, ops[i % Math.max(1, ops.length)] || 'J. Alvarez'])));
}
function parseSupplyGrid(grid){
  const out = { rows:[], problems:[] };
  if(!grid.length){ out.problems.push('The file is empty.'); return out; }
  const head = grid[0].map(normHead), find = names => head.findIndex(h => names.includes(h));
  const ci = { room:find(['supplyroom', 'supplyroomname', 'unit', 'unitname', 'room', 'roomname', 'unloadingpoint']), user:find(['username', 'user', 'assignedto', 'operator', 'employee']) };
  if(ci.room < 0) out.problems.push('No “Supply Room” column found in the first row.');
  if(ci.user < 0) out.problems.push('No “User Name” column found in the first row.');
  if(out.problems.length) return out;
  const unkR = new Set(), unkU = new Set();
  grid.slice(1).forEach(r => {
    const room = String(r[ci.room] == null ? '' : r[ci.room]).trim(), userName = String(r[ci.user] == null ? '' : r[ci.user]).trim();
    if(!room && !userName) return;
    if(!room){ out.problems.push('A row has a user but no supply room (' + userName + ').'); return; }
    if(!S.supplyrooms.some(x => sameRoom(x.name, room))){ unkR.add(room); return; }
    if(userName && !matchUser(userName)){ unkU.add(userName); return; }
    out.rows.push({ room, userName });
  });
  unkR.forEach(n => out.problems.push('“' + n + '” is not a supply room at this hospital. Add it under Configuration > Unloading points first (skipped).'));
  unkU.forEach(n => out.problems.push('“' + n + '” is not an active operator here (skipped).'));
  if(!out.rows.length && !out.problems.length) out.problems.push('No usable rows were found.');
  return out;
}
function supplyAssignPanel(){
  if(!API) return '';
  const rooms = S.supplyrooms, assigned = rooms.filter(r => r.users.length).length;
  return `<div class="panel">
    <div style="font-weight:600; margin-bottom:2px;">Clean supply room assignments</div>
    <div class="mini">${rooms.length ? rooms.length + ' supply room' + (rooms.length === 1 ? '' : 's') + ' at this hospital, ' + assigned + ' with a user assigned.' : 'No supply rooms yet. An administrator adds them under Configuration > Unloading points.'}</div>
    ${rooms.length ? `<div style="margin-top:10px; padding:10px 12px; border:1px dashed var(--line); border-radius:10px;">
      <div class="mini"><b>Step 1.</b> Download the sample file (columns <b>Supply Room, User Name</b>) and put the user next to each supply room. A room can have more than one line if several people cover it.</div>
      <button class="btn sm" style="margin-top:8px;" data-do="dlSupplyTemplate">⬇ Download sample CSV</button></div>
    <div class="mini" style="margin-top:10px;"><b>Step 2.</b> Upload the finished file (.csv or .xlsx). Each supply room in the file gets exactly the users listed for it.</div>
    <input type="file" id="sa_file" accept=".csv,.xlsx,.xls,text/csv" style="margin-top:6px;">
    ${SA.file ? `<div class="mini" style="margin-top:8px;"><b>${esc(SA.file)}</b>: ${SA.rows.length} line${SA.rows.length === 1 ? '' : 's'} ready</div>` : ''}
    ${SA.problems.length ? `<div class="err" style="margin-top:8px;">${SA.problems.slice(0, 6).map(esc).join('<br>')}${SA.problems.length > 6 ? '<br>and ' + (SA.problems.length - 6) + ' more.' : ''}</div>` : ''}
    <button class="primary-btn" style="margin-top:12px;" data-do="applySupply" ${SA.busy || !SA.rows.length ? 'disabled' : ''}>${SA.busy ? 'Saving…' : 'Save supply room assignments'}</button>
    <div class="sec-title">Who covers what</div>
    ${rooms.map(r => `<div class="mini" style="padding:4px 0; border-top:1px solid var(--line);"><b>${esc(r.name)}</b>${r.departmentName ? ' · ' + esc(r.departmentName) : ''}<br>${r.users.length ? r.users.map(u => esc(u.name)).join(', ') : '<i>no one assigned</i>'}</div>`).join('')}` : ''}
  </div>`;
}
async function readSupplyUpload(file){
  SA.file = file.name; SA.rows = []; SA.problems = [];
  try{
    let grid;
    if(/\.xlsx?$/i.test(file.name)){
      if(!window.XLSX) throw new Error('The Excel reader could not load. Save the sheet as CSV and try again.');
      const wb = XLSX.read(await file.arrayBuffer(), { type:'array' });
      grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header:1, raw:false, defval:'' });
    } else grid = csvParse(await file.text());
    const r = parseSupplyGrid(grid); SA.rows = r.rows; SA.problems = r.problems;
  }catch(e){ SA.problems = ['Could not read that file: ' + (e.message || e)]; }
  render();
}
/* supervisor side */
const WORK_TYPES = [['recall', 'Recall'], ['conversion', 'Item conversion'], ['expiry', 'Expiry check']];
function listsView(){
  if(!API) return '<div class="screen"><div class="panel"><b>Recall lists need the shared database.</b><div class="mini" style="margin-top:4px;">They are available once the app is connected to Neon.</div></div></div>';
  if(WL.listId && listById(WL.listId)) return listDetailView(listById(WL.listId));
  const type = WL.type, up = WL.up && WL.up.kind === type ? WL.up : null, conv = type === 'conversion', exp = type === 'expiry';
  const upload = `<div class="panel">
      <div style="font-weight:600; margin-bottom:2px;">New work list</div>
      <div style="margin-top:10px;">
        <button class="btn sm" style="" data-do="dlTemplate">⬇ Download sample CSV</button>
      </div>
      <label class="f">Title</label><input type="text" id="up_title" value="${esc(up ? up.title : '')}" placeholder="${exp ? 'e.g. December expiry check' : conv ? 'e.g. Bone screw box of 20 conversion' : 'e.g. Bone screw recall'}">
      <label class="f">Spreadsheet</label><input type="file" id="up_file" accept=".csv,.xlsx,.xls,text/csv">
      ${up && up.file ? `<div class="mini" style="margin-top:8px;"><b>${esc(up.file)}</b>: ${up.items.length} line${up.items.length === 1 ? '' : 's'} in ${new Set(up.items.map(i => i.room.toLowerCase())).size} room(s), ${up.items.filter(i => i.userName).length} already assigned to a user</div>` : ''}
      ${up && up.problems.length ? `<div class="err" style="margin-top:8px;">${up.problems.slice(0, 6).map(esc).join('<br>')}${up.problems.length > 6 ? '<br>and ' + (up.problems.length - 6) + ' more.' : ''}</div>` : ''}
      <button class="primary-btn" style="margin-top:12px;" data-do="createList" ${WL.busy || !up || !up.items.length ? 'disabled' : ''}>${WL.busy ? 'Uploading…' : 'Create work list'}</button>
    </div>`;
  const lists = S.worklists.filter(l => (l.kind || 'recall') === type);
  const picker = `<div class="panel"><label class="f" style="margin-top:0;">Work being done</label>
      <select id="wa_type">${WORK_TYPES.map(w => `<option value="${w[0]}" ${w[0] === type ? 'selected' : ''}>${w[1]}</option>`).join('')}</select></div>`;
  if(type === 'supply') return `<div class="screen"><div class="section-title" style="margin-bottom:12px;">Work Assignment${roleTag(ME)}</div>${flashHtml()}${picker}${supplyAssignPanel()}</div>`;
  return `<div class="screen"><div class="section-title" style="margin-bottom:12px;">Work Assignment${roleTag(ME)}</div>${flashHtml()}${picker}${upload}
    <div class="sec-title">${WORK_TYPES.find(w => w[0] === type)[1].split(' (')[0]} lists <span class="chip">${lists.length}</span></div>
    ${lists.length ? lists.map(l => `<div class="panel" style="padding:12px 14px;" data-do="openList" data-id="${l.id}">
      <div class="row"><div class="grow"><div style="font-weight:600;">${l.kind === 'expiry' ? '⏳ ' : l.kind === 'conversion' ? '🔄 ' : '🚨 '}${esc(l.title)}</div><div class="mini">${l.kind === 'expiry' ? 'Expiry check · ' : l.kind === 'conversion' ? 'Item conversion · ' : 'Recall · '}${l.reference ? esc(l.reference) + ' · ' : ''}${fmtDateTime(l.createdAt)}</div></div>
      ${l.status === 'closed' ? '<span class="chip">Closed</span>' : l.done === l.total ? '<span class="chip ok">Complete</span>' : '<span class="chip prog">Open</span>'}<span class="chev">›</span></div>
      <div style="height:6px; background:var(--line); border-radius:4px; margin-top:8px; overflow:hidden;"><div style="height:100%; width:${l.total ? Math.round(l.done * 100 / l.total) : 0}%; background:var(--good);"></div></div>
      <div class="mini" style="margin-top:4px;">${l.done} of ${l.total} items checked</div></div>`).join('') : '<div class="empty-log" style="padding:14px 0;">No lists yet. Upload your first one above.</div>'}</div>`;
}
function listDetailView(l){
  const items = S.workitems.filter(i => i.listId === l.id), rooms = new Map();
  items.forEach(i => { const k = i.room; if(!rooms.has(k)) rooms.set(k, { room:k, items:[], who:new Set() }); const r = rooms.get(k); r.items.push(i); r.who.add(i.assignedTo || ''); });
  const ops = operators(), closed = l.status === 'closed';
  const opts = sel => `<option value="" ${sel === '' ? 'selected' : ''}>Unassigned</option>` + ops.map(o => `<option value="${o.id}" ${sel === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('');
  const done = items.filter(i => i.status !== 'open').length;
  const roomRow = r => {
    const d = r.items.filter(i => i.status !== 'open').length, mixed = r.who.size > 1, one = mixed ? null : [...r.who][0];
    const open = WL.openRoom === r.room;
    return `<div class="panel" style="padding:12px 14px;">
      <div class="row"><div class="grow" data-do="toggleRoom" data-room="${esc(r.room)}"><div style="font-weight:600;">🚪 ${esc(r.room)} <span class="mini">${open ? '▾' : '▸'}</span></div>
        <div class="mini">${d} of ${r.items.length} checked</div></div>
        ${d === r.items.length ? '<span class="chip ok">Done</span>' : ''}</div>
      <select data-wl="room" data-room="${esc(r.room)}" ${closed || d === r.items.length ? 'disabled' : ''} style="margin-top:8px;">${mixed ? '<option value="__mixed" selected>Several people</option>' : ''}${opts(one)}</select>
      ${open ? r.items.map(i => `<div style="border-top:1px solid var(--line); margin-top:8px; padding-top:8px;" class="mini">${l.kind === 'expiry' ? '' : `<b>${esc(i.itemNumber)}</b> ${esc(i.description)}<br>`}
        ${l.kind === 'expiry' ? (i.status === 'open' ? 'Not checked yet' : i.status === 'not_found' ? 'No expired items' : i.bins.map(b => 'Expired ' + esc(b.item) + ' × ' + esc(b.qty) + (b.expiry ? ' (exp ' + esc(b.expiry) + ')' : '')).join(' · ')) : ''}
        ${l.kind === 'expiry' ? '' : (l.kind === 'conversion' ? '→ <b>' + esc(i.newItem) + '</b> · ' : '') + (i.status === 'open' ? 'Not checked yet' : i.status === 'not_found' ? (l.kind === 'conversion' ? 'None found' : 'Not found') : l.kind === 'conversion' ? 'Replaced ' + esc(i.qty) + ' ' + esc(i.uom) : i.bins.map(b => 'Bin ' + esc(b.bin) + ' × ' + esc(b.qty)).join(' · '))}${i.doneBy ? ' · ' + esc(i.doneBy) + ' · ' + fmtDateTime(i.doneAt) : ''}
        ${i.status !== 'open' && !closed ? ` <a data-do="reopenItem" data-id="${i.id}">Re-open</a>` : ''}</div>`).join('') : ''}
    </div>`;
  };
  return `<div class="screen">
    <div class="task-header"><button class="back-btn" data-do="closeListView">←</button><div><div class="task-title">${esc(l.title)}</div><div class="task-sub">${l.reference ? esc(l.reference) + ' · ' : ''}${done} of ${items.length} items checked</div></div></div>
    ${flashHtml()}
    <div class="btn-row" style="margin-bottom:12px;"><button class="btn sm" data-do="exportList">⬇ Results (CSV)</button>
      <button class="btn sm" data-do="toggleListStatus">${closed ? 'Re-open list' : 'Close list'}</button>
      ${done === 0 ? '<button class="btn sm danger" data-do="deleteList">Delete</button>' : ''}</div>
    ${closed ? '' : `<div class="panel"><label class="f" style="margin-top:0;">Give every unfinished room to</label><select data-wl="all">${opts('')}</select></div>`}
    <div class="sec-title">Rooms <span class="chip">${rooms.size}</span></div>
    ${[...rooms.values()].map(roomRow).join('')}
  </div>`;
}
async function listAssign(listId, rooms, userId){
  try{
    await apiCall({ op:'assignWork', data:{ by:ME.id, listId, rooms, userId:userId || null } });
    S.workitems.forEach(i => { if(i.listId === listId && i.status === 'open' && (!rooms || rooms.includes(i.room))) i.assignedTo = userId || ''; });
    const u = userById(userId); flash(userId ? 'Assigned to ' + (u ? u.name : 'operator') + '.' : 'Unassigned.');
  }catch(e){ flash(e.message || String(e), true); }
  render();
}
async function readUpload(file){
  const up = WL.up = { kind:WL.type, title:(el('up_title') || {}).value || '', ref:(el('up_ref') || {}).value || '', file:file.name, items:[], problems:[] };
  try{
    let grid;
    if(/\.xlsx?$/i.test(file.name)){
      if(!window.XLSX) throw new Error('The Excel reader could not load. Save the sheet as CSV and try again.');
      const wb = XLSX.read(await file.arrayBuffer(), { type:'array' });
      grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header:1, raw:false, defval:'' });
    } else grid = csvParse(await file.text());
    const r = parseWorkGrid(grid, up.kind); up.items = r.items; up.problems = r.problems;
    if(!up.title) up.title = file.name.replace(/\.[^.]+$/, '');
  }catch(e){ up.problems = ['Could not read that file: ' + (e.message || e)]; }
  render();
}


const WLA = {
  dlSupplyTemplate(){ downloadText('Supply room assignments sample.csv', supplyTemplateCsv()); },
  async applySupply(){
    if(SA.busy || !SA.rows.length) return; SA.busy = true; render();
    try{
      const r = await apiCall({ op:'assignSupplyRooms', data:{ by:ME.id, rows:SA.rows } });
      applySnap(await fetchAll());
      SA.file = ''; SA.rows = []; SA.problems = [];
      flash('Saved. ' + r.rooms + ' supply room' + (r.rooms === 1 ? '' : 's') + ' updated.');
    }catch(e){ SA.problems = ['Could not save: ' + (e.message || e)]; }
    SA.busy = false; render();
  },
  dlTemplate(){ const k = WL.type; downloadText(k === 'expiry' ? 'Expiry check sample.csv' : k === 'conversion' ? 'Item conversion sample.csv' : 'Recall list sample.csv', k === 'expiry' ? expiryTemplateCsv() : k === 'conversion' ? conversionTemplateCsv() : workTemplateCsv()); },
  async createList(){
    const up = WL.up; if(!up || !up.items.length || WL.busy) return;
    if(!up.title.trim()){ up.problems = ['Give the list a title first.']; render(); return; }
    WL.busy = true; render();
    try{
      const id = newId('wl');
      await apiCall({ op:'put', table:'worklists', id, data:{ title:up.title.trim(), reference:up.ref.trim(), kind:WL.type, createdBy:ME.id, items:up.items } });
      applySnap(await fetchAll()); WL.up = null; WL.listId = id; WL.openRoom = null;
      flash('List created with ' + up.items.length + ' lines. Now assign the rooms.');
    }catch(e){ up.problems = ['Could not create the list: ' + (e.message || e)]; }
    WL.busy = false; render();
  },
  pieSel(d){ PIE.sel = PIE.sel === d.id ? null : d.id; render(); },
  openList(d){ WL.listId = d.id; WL.openRoom = null; render(); },
  closeListView(){ WL.listId = null; render(); },
  toggleRoom(d){ WL.openRoom = WL.openRoom === d.room ? null : d.room; render(); },
  exportList(){ const l = listById(WL.listId); if(l) downloadText((l.title.replace(/[^A-Za-z0-9 _-]/g, '') || 'Recall') + ' results.csv', workResultsCsv(l)); },
  async toggleListStatus(){
    const l = listById(WL.listId); if(!l) return; const next = l.status === 'closed' ? 'open' : 'closed';
    try{ await apiCall({ op:'put', table:'worklists', id:l.id, data:{ createdBy:ME.id, status:next } }); l.status = next; flash(next === 'closed' ? 'List closed.' : 'List re-opened.'); }catch(e){ flash(e.message || String(e), true); }
    render();
  },
  async deleteList(){
    const l = listById(WL.listId); if(!l || !confirm('Delete “' + l.title + '”?')) return;
    try{ await apiCall({ op:'del', table:'worklists', id:l.id }); S.worklists = S.worklists.filter(x => x.id !== l.id); S.workitems = S.workitems.filter(x => x.listId !== l.id); WL.listId = null; flash('List deleted.'); }catch(e){ flash(e.message || String(e), true); }
    render();
  },
  async reopenItem(d){
    try{ await apiCall({ op:'put', table:'workitems', id:d.id, data:{ reopen:true, userId:ME.id } });
      const i = S.workitems.find(x => x.id === d.id); if(i){ i.status = 'open'; i.bins = []; i.doneBy = ''; i.doneAt = 0; i.note = ''; } }catch(e){ flash(e.message || String(e), true); }
    render();
  }
};
function wlChange(e){     // returns true when the event belonged to the work-list screens
  const t = e.target;
  if(t.id === 'f_hosp'){ setOverviewHospital(t.value); return true; }
  if(t.id === 'f_dept'){ FILT.dept = t.value; render(); return true; }
  if(t.id === 'f_date'){ FILT.range = t.value; render(); return true; }
  if(t.id === 'wa_type'){ WL.type = t.value; WL.up = null; WL.listId = null; render(); return true; }
  if(t.id === 'up_kind'){ WL.up = WL.up || { title:'', ref:'', file:'', items:[], problems:[] }; WL.up.kind = t.value; WL.up.items = []; WL.up.file = ''; WL.up.problems = []; render(); return true; }
  if(t.id === 'sa_file'){ if(t.files && t.files[0]) readSupplyUpload(t.files[0]); return true; }
  if(t.id === 'up_file'){ if(t.files && t.files[0]) readUpload(t.files[0]); return true; }
  if(t.dataset && t.dataset.wl === 'room'){ if(t.value !== '__mixed') listAssign(WL.listId, [t.dataset.room], t.value); return true; }
  if(t.dataset && t.dataset.wl === 'all'){ listAssign(WL.listId, null, t.value); return true; }
  return false;
}
function wlInput(e){
  const id = e.target.id;
  if(id === 'up_kind' && WL.up) WL.up.kind = e.target.value;
  else if(id === 'up_title' && WL.up) WL.up.title = e.target.value;
  else if(id === 'up_ref' && WL.up) WL.up.ref = e.target.value;
  else return false;
  return true;
}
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
    const g = acts.filter(a => inDept(a, d.id));
    if(!g.length) return '';
    return `<optgroup label="${esc(d.name)}">${g.map(a => `<option value="${a.id}" ${a.id === selectedId ? 'selected' : ''}>${a.icon} ${esc(a.name)}</option>`).join('')}</optgroup>`;
  }).join('');
}
function deptOptions(sel){ return getDepartments().map(d => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join(''); }


const PIE = { sel:null };
const PIE_COLORS = { recall:'#002D72', conversion:'#002D72', expiry:'#002D72' };
const FILT = { hosp:'', dept:'', range:'all', alt:null, busy:false };
async function setOverviewHospital(code){
  FILT.hosp = code === HOSP ? '' : code; FILT.alt = null; FILT.dept = '';
  if(!FILT.hosp){ render(); return; }
  FILT.busy = true; render();
  try{
    const ld = t => apiCall({ op:'list', table:t, hospital:code }).then(r => r.rows).catch(() => []);
    const [lists, items, users] = await Promise.all([ld('worklists'), ld('workitems'), ld('users')]);
    FILT.alt = { lists, items, users };
  }catch(e){ FILT.alt = { lists:[], items:[], users:[] }; }
  FILT.busy = false; render();
}
function rangeStart(r){
  const d = new Date(); d.setHours(0,0,0,0);
  if(r === 'today') return d.getTime();
  if(r === '7') return d.getTime() - 6 * 864e5;
  if(r === '30') return d.getTime() - 29 * 864e5;
  return 0;
}
function openWorkStats(){
  const src = FILT.hosp && FILT.alt ? FILT.alt : { lists:S.worklists, items:S.workitems, users:S.users };
  const from = rangeStart(FILT.range), out = {};
  const deptOf = id => { const u = src.users.find(x => x.id === id); return u ? ((u.access && u.access.departments) || []) : null; };
  [['recall','Recalls'],['conversion','Item conversion'],['expiry','Expiry check']].forEach(([k,label]) => { out[k] = { kind:k, label, open:0, done:0, lists:[] }; });
  src.lists.forEach(l => {
    const g = out[l.kind]; if(!g || (l.createdAt || 0) < from) return;
    const rooms = new Map();
    src.items.filter(i => i.listId === l.id).forEach(i => {
      if(FILT.dept){   // a room counts for a department when its user is set up for that department (no ticks = every department)
        const ds = i.assignedTo ? deptOf(i.assignedTo) : null;
        if(!ds || (ds.length && !ds.includes(FILT.dept))) return;
      }
      const r = rooms.get(i.room) || { open:false }; if(i.status === 'open') r.open = true; rooms.set(i.room, r);
    });
    if(!rooms.size) return;
    const total = rooms.size, open = [...rooms.values()].filter(r => r.open).length;
    g.open += open; g.done += total - open;
    g.lists.push({ id:l.id, title:l.title || l.reference || 'Work list', total, done:total - open, open });
  });
  return out;
}
function overviewFilters(){
  const hs = S.hospitals || [], cur = FILT.hosp || HOSP;
  const hosp = hs.length > 1 ? `<label class="flt"><span>Hospital</span><select id="f_hosp">${hs.map(h => `<option value="${esc(h.code)}" ${h.code === cur ? 'selected' : ''}>${esc(h.name)}</option>`).join('')}</select></label>`
    : `<label class="flt"><span>Hospital</span><select id="f_hosp" disabled><option>${esc((hs[0] || {}).name || 'This hospital')}</option></select></label>`;
  const dept = `<label class="flt"><span>Department</span><select id="f_dept"><option value="">All</option>${getDepartments().filter(d => d.enabled !== false).map(d => `<option value="${esc(d.id)}" ${d.id === FILT.dept ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>`;
  const date = `<label class="flt"><span>Date</span><select id="f_date">${[['all','All time'],['today','Today'],['7','Last 7 days'],['30','Last 30 days']].map(([v,t]) => `<option value="${v}" ${v === FILT.range ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  return `<div class="flt-row">${hosp}${dept}${date}</div>${FILT.busy ? '<div class="mini" style="margin-bottom:8px;">Loading…</div>' : ''}`;
}
function pieSvg(k){
  const tot = k.open + k.done, col = PIE_COLORS[k.kind], r = 42, C = 2 * Math.PI * r, pct = tot ? Math.round(k.done / tot * 100) : 0;
  const arc = tot && k.done ? `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${col}" stroke-width="13" stroke-linecap="round" stroke-dasharray="${Math.max(C * k.done / tot - 1, 0.1).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 60 60)"/>` : '';
  return `<svg viewBox="0 0 120 120" style="width:100%;max-width:112px;height:auto" role="img" aria-label="${k.label}: ${pct}% completed"><circle cx="60" cy="60" r="${r}" fill="none" stroke="#E6ECF0" stroke-width="13"/>${arc}<text x="60" y="${tot ? 62 : 66}" text-anchor="middle" font-family="Figtree,sans-serif" font-size="${tot ? 24 : 20}" font-weight="700" fill="#0F1E29">${tot ? pct + '%' : '–'}</text>${tot ? '<text x="60" y="78" text-anchor="middle" font-family="Figtree,sans-serif" font-size="10.5" fill="#5B7080">done</text>' : ''}</svg>`;
}
function openWorkPie(){
  const st = openWorkStats(), kinds = Object.values(st);
  const cards = kinds.map(k => {
    const sel = PIE.sel === k.kind;
    return `<div class="pie-card${sel ? ' sel' : ''}" data-do="pieSel" data-id="${k.kind}"><div class="pie-title">${k.label}</div>${pieSvg(k)}
      <div class="pie-leg2"><span class="sw" style="background:#CBD6DD"></span>Open <b>${k.open}</b></div>
      <div class="pie-leg2"><span class="sw" style="background:${PIE_COLORS[k.kind]}"></span>Completed <b>${k.done}</b></div></div>`;
  }).join('');
  const picked = PIE.sel && st[PIE.sel];
  const detail = picked ? `<div class="pie-detail"><div class="sec-title" style="margin:12px 0 8px;">${esc(picked.label)}</div>${picked.lists.length ? picked.lists.map(l => {
    const pct = l.total ? Math.round(l.done / l.total * 100) : 0;
    return `<div class="pie-work"><div class="pie-work-top"><span>${esc(l.title)}</span><span class="mini">${l.done} of ${l.total} rooms · ${pct}%</span></div><div class="pbar"><div class="pbar-fill" style="width:${pct}%;background:${PIE_COLORS[picked.kind]}"></div></div></div>`;
  }).join('') : '<div class="mini">No work uploaded yet.</div>'}</div>` : '<div class="mini" style="text-align:center; margin-top:4px;">Tap a chart to see the work and its progress.</div>';
  return `${overviewFilters()}<div class="sec-title">Work by activity (rooms)</div><div class="panel"><div class="pie-grid">${cards}</div>${detail}</div>`;
}
function dashboardView(mine){
  if(!mine) return `<div class="screen">${openWorkPie()}</div>`;
  const myLogs = S.logs.filter(l => l.employee === ME.name);
  const openNow = (API ? myRooms().filter(r => r.open > 0).length : 0) + myOpenAssignments().length;
  return `<div class="screen">
    <div class="dash-header"><div class="section-title" style="margin:0;">My stats${roleTag(ME)}</div></div>
    <div class="mini" style="margin:-8px 0 14px;">Today, ${new Date().toLocaleDateString([], { weekday:'long', month:'long', day:'numeric' })}</div>
    <div class="metric-grid">
      <div class="metric-card" style="cursor:pointer;" data-do="openMyWork" role="button"><div class="num">${openNow}</div><div class="lbl">Open work ›</div></div>
      <div class="metric-card"><div class="num">${todayCount(myLogs)}</div><div class="lbl">Completed today</div></div>
    </div>
  </div>`;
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
  const recentBlock = `<div class="sec-title">Recent activity</div>
    ${recent.length ? recent.map(l => `
      <div class="log-item">
        <div class="log-dot" style="background:${l.color}"></div>
        <div><div class="who">${esc(l.employee)}</div>
          <div class="what">${l.department ? esc(l.department) + ' · ' : ''}${esc(l.activity)} · ${esc(l.from)} → ${esc(l.to)}</div></div>
        <div class="when">${fmtDuration(l.durationMs)}<br>${fmtTime(l.completedAt)}</div>
      </div>`).join('') : '<div class="empty-log">No runs logged yet.</div>'}`;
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
    ${mine ? recentBlock : openWorkPie()}
  </div>`;
}
