/* api/db.js — the app's only server code (a Vercel serverless function).
   The browser pages call POST /api/db; this function reads and writes the
   relational tables in the "scp" schema of your Neon database (see
   schema_core.sql). The database address stays in an environment variable
   (DATABASE_URL, set automatically when you connect Neon to the Vercel project).

   Every request names a hospital (its code, e.g. MAIN). Everything read or
   written is limited to that hospital.

   DEMO-GRADE SECURITY: anyone who can open the site can call this endpoint and
   the PIN is checked in the browser. Fine for an MVP demo with made-up data.
   Before real use, check the PIN here on the server, issue a session, and take
   the hospital and permissions from the signed-in user instead of the request. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLES = ['users', 'logs', 'assignments', 'audit', 'settings', 'photos', 'shifts', 'worklists', 'workitems', 'supplyrooms'];
const CLEARABLE = ['logs', 'photos'];            // the audit log can never be cleared
const MAX_ROWS = 2000;
const UDF = Array.from({ length: 20 }, (_, i) => 'udf' + (i + 1));
const ROLE_IN = { operator:'operator', supervisor:'supervisor', admin:'administrator' };
const ROLE_OUT = { operator:'operator', supervisor:'supervisor', administrator:'admin' };
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const ASSIGN_STATUS = ['assigned', 'in_progress', 'done', 'cancelled'];

class HttpError extends Error { constructor(code, msg){ super(msg); this.http = code; } }
const bad = msg => new HttpError(400, msg);
const isUuid = v => typeof v === 'string' && UUID.test(v);
const clean = v => { v = v == null ? '' : String(v).trim(); return v === '' ? null : v; };
const iso = ms => new Date(Number(ms)).toISOString();
const num = v => v == null || v === '' ? null : Number(v);

/* ---------- step helpers (activity profile) ---------- */
const HAS_REQUIRED = ['text', 'number', 'photo', 'choice'];
function splitStep(s){
  const T = ['button','scan','text','number','photo','choice','checklist'];
  if(!s || !T.includes(s.type)) throw bad('A step has an unknown type.');
  const params = {};
  Object.keys(s).forEach(k => { if(!['id','type','label','hint','required'].includes(k)) params[k] = s[k]; });
  params.cid = String(s.id || '');
  return { type:s.type, label:String(s.label || '').trim() || '(no text)', hint:clean(s.hint),
           required:HAS_REQUIRED.includes(s.type) ? s.required !== false : true, params };
}
function joinStep(r){
  const p = Object.assign({}, r.params || {}); const id = p.cid; delete p.cid;
  const o = { id, type:r.type, label:r.label, hint:r.hint || '' };
  if(HAS_REQUIRED.includes(r.type)) o.required = !!r.required;
  return Object.assign(o, p);
}
function stable(v){
  if(Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if(v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
/* Which transaction_history column a step fills (worked out from how the step is set up). */
function capturesAs(s){
  const name = ((s.saveAs || '') + ' ' + (s.label || '')).toLowerCase();
  if(s.type === 'scan'){
    if(s.kind === 'barcode'){ if(/ticket|servicenow|service now|ritm|incident/.test(name)) return null; return /\bpo\b|purchase|order/.test(name) ? 'po_number' : 'item_number'; }
    return 'location';
  }
  if(s.type === 'number') return /expir/.test(name) ? null : 'quantity';
  if(s.type === 'text'){ if(/\blot\b/.test(name)) return 'lot_number'; if(/note|comment|reason/.test(name)) return 'note'; }
  return null;
}
function guessLocationType(n){
  n = String(n).toLowerCase();
  if(/storeroom|stock|shelf|quarantine|returns area/.test(n)) return 'storeroom';
  if(/receiving|dock/.test(n)) return 'dock';
  if(/bin/.test(n)) return 'bin';
  if(/core|hallway|\bor\b/.test(n)) return 'core';
  return 'other';
}

/* `query(text, params)` must return { rows }. Injected so it can be tested. */
function createHandler(query){
  let ready = null;
  function ensure(){
    if(!ready) ready = (async () => {
      let r;
      try{ r = await query('select count(*)::int as n from scp.facilities'); await query('select 1 from scp.user_access limit 1'); await query('select 1 from scp.work_lists limit 1'); await query('select 1 from scp.supply_rooms limit 1'); }
      catch(e){
        if(e && e.code === '42P01') throw new HttpError(500, 'The database tables are not set up yet. In Neon, open the SQL Editor and run the file schema_core.sql once, then reload.');
        throw e;
      }
      if(!r.rows[0].n) throw new HttpError(500, 'The database has no hospital yet. Run schema_core.sql in the Neon SQL Editor.');
    })().catch(e => { ready = null; throw e; });
    return ready;
  }

  async function facility(code){
    let r;
    if(code){ r = await query('select facility_id, code, name from scp.facilities where active and lower(code) = lower($1)', [String(code)]); }
    else{
      r = await query('select facility_id, code, name from scp.facilities where active');
      if(r.rows.length > 1) throw bad('Choose a hospital.');
    }
    if(!r.rows[0]) throw bad('That hospital was not found.');
    return r.rows[0];
  }
  // A person belongs to one home hospital and can be given access to others (scp.user_facilities).
  const MEMBER = a => `(${a}.home_facility_id = $1 or exists (select 1 from scp.user_facilities uf where uf.user_id = ${a}.user_id and uf.facility_id = $1))`;
  async function userIdByName(f, name){
    if(!name) return null;
    const r = await query('select u.user_id from scp.users u where ' + MEMBER('u') + ' and lower(u.username) = lower($2)', [f.facility_id, String(name)]);
    return r.rows[0] ? r.rows[0].user_id : null;
  }
  // An activity can be set up differently in each department: one row per (department, code).
  // deptCode picks the department the worker was in; without it the first active row wins.
  async function activityByCode(f, code, deptCode){
    const r = await query(`select a.activity_id, a.department_id, a.current_version_id, a.name
      from scp.activities a join scp.departments d on d.department_id = a.department_id
      where d.facility_id = $1 and a.code = $2
      order by (d.code = $3) desc, a.active desc, d.sort_order limit 1`, [f.facility_id, String(code || ''), String(deptCode || '')]);
    return r.rows[0] || null;
  }
  async function locationId(f, name, deptId){
    name = clean(name); if(!name) return null;
    const r = await query('select location_id from scp.locations where facility_id = $1 and qr_code = $2', [f.facility_id, name]);
    if(r.rows[0]) return r.rows[0].location_id;
    const ins = await query(`insert into scp.locations (facility_id, department_id, qr_code, name, location_type) values ($1,$2,$3,$3,$4)
      on conflict (facility_id, qr_code) do update set name = excluded.name returning location_id`, [f.facility_id, deptId || null, name, guessLocationType(name)]);
    return ins.rows[0].location_id;
  }

  /* ================= users ================= */
  const USER_SELECT = `select u.user_id, u.employee_id, u.username, u.full_name, u.email, r.code as role_code, s.code as shift_code,
      hf.code as home_code, u.hire_date::text as hire_date, u.status, u.pin_hash, (extract(epoch from u.created_at) * 1000) as created_ms,
      ${UDF.map(k => 'u.' + k).join(', ')}
    from scp.users u join scp.roles r on r.role_id = u.role_id join scp.facilities hf on hf.facility_id = u.home_facility_id
      left join scp.shift_definitions s on s.shift_id = u.shift_id`;
  function userOut(x){
    const o = { id:x.user_id, name:x.username, fullName:x.full_name, role:ROLE_OUT[x.role_code] || x.role_code, active:x.status === 'active',
                pinHash:x.pin_hash || '', createdAt:Math.round(Number(x.created_ms)) };
    if(x.employee_id) o.employeeId = x.employee_id;
    if(x.email) o.email = x.email;
    if(x.shift_code) o.shift = x.shift_code;
    if(x.hire_date) o.hireDate = x.hire_date;
    if(x.home_code) o.homeHospital = x.home_code;
    UDF.forEach(k => { if(x[k] != null) o[k] = x[k]; });
    return o;
  }
  async function usersList(f){
    const r = await query(USER_SELECT + ' where ' + MEMBER('u') + ' order by u.created_at limit ' + MAX_ROWS, [f.facility_id]);
    const out = r.rows.map(userOut);
    if(!out.length) return out;
    // what each person may use: hospitals (home + granted), and departments and activities at THIS hospital
    const ids = JSON.stringify(out.map(x => x.id));
    const hs = (await query(`select uf.user_id, h.code from scp.user_facilities uf join scp.facilities h on h.facility_id = uf.facility_id
      where uf.user_id in (select jsonb_array_elements_text($1::jsonb)::uuid)`, [ids])).rows;
    const ac = (await query(`select user_id, kind, code from scp.user_access where facility_id = $2
      and user_id in (select jsonb_array_elements_text($1::jsonb)::uuid)`, [ids, f.facility_id])).rows;
    out.forEach(o => {
      o.access = { hospitals:[o.homeHospital].concat(hs.filter(x => x.user_id === o.id && x.code !== o.homeHospital).map(x => x.code)),
                   departments:ac.filter(x => x.user_id === o.id && x.kind === 'department').map(x => x.code),
                   activities:ac.filter(x => x.user_id === o.id && x.kind === 'activity').map(x => x.code) };
    });
    return out;
  }
  async function writeAccess(f, id, a){
    const list = v => Array.isArray(v) ? v.map(x => String(x)).filter(Boolean) : [];
    await query('delete from scp.user_access where user_id = $1 and facility_id = $2', [id, f.facility_id]);
    const rows = list(a.departments).map(c => ['department', c]).concat(list(a.activities).map(c => ['activity', c]));
    if(rows.length){
      const params = [id, f.facility_id], vals = rows.map((r, i) => { params.push(r[0], r[1]); return `($1::uuid,$2::uuid,$${i*2+3},$${i*2+4})`; });
      await query(`insert into scp.user_access (user_id, facility_id, kind, code) values ${vals.join(',')} on conflict do nothing`, params);
    }
  }
  async function writeHospitals(f, id, codes){
    const want = (Array.isArray(codes) ? codes : []).map(String);
    await query('delete from scp.user_facilities where user_id = $1', [id]);
    if(want.length) await query(`insert into scp.user_facilities (user_id, facility_id)
      select $1::uuid, h.facility_id from scp.facilities h
      where h.code = any($2::text[]) and h.facility_id <> (select home_facility_id from scp.users where user_id = $1::uuid)`,
      [id, '{' + want.map(c => '"' + c.replace(/(["\\])/g, '\\$1') + '"').join(',') + '}']);
  }
  async function usersPut(f, id, d){
    if(!isUuid(id)) throw bad('Bad user id.');
    const name = clean(d.name); if(!name) throw bad('A user needs a name.');
    const roleCode = ROLE_IN[d.role]; if(!roleCode) throw bad('Unknown role.');
    const own = await query('select home_facility_id from scp.users where user_id = $1', [id]);
    if(own.rows[0] && own.rows[0].home_facility_id !== f.facility_id){   // a visitor from another hospital: only their access here can change
      const g = await query('select 1 from scp.user_facilities where user_id = $1 and facility_id = $2', [id, f.facility_id]);
      if(!g.rows[0]) throw new HttpError(403, 'That user belongs to another hospital.');
      if(d.setAccess && d.access) await writeAccess(f, id, d.access);
      return;
    }
    const role = await query('select role_id from scp.roles where code = $1', [roleCode]);
    let shiftId = null;
    if(clean(d.shift)){
      const s = await query('select shift_id from scp.shift_definitions where code = $1', [String(d.shift)]);
      shiftId = s.rows[0] ? s.rows[0].shift_id : null;
    }
    const hire = clean(d.hireDate);
    if(hire && !/^\d{4}-\d{2}-\d{2}$/.test(hire)) throw bad('Hire date must look like 2026-01-31.');
    const cols = ['employee_id','username','full_name','email','role_id','shift_id','hire_date','status','pin_hash'];
    const vals = [clean(d.employeeId), name, clean(d.fullName) || name, clean(d.email), role.rows[0].role_id, shiftId, hire, d.active === false ? 'inactive' : 'active', clean(d.pinHash)];
    const casts = [null, null, null, null, 'uuid', 'uuid', 'date', null, null];
    UDF.forEach(k => { cols.push(k); vals.push(d[k] == null ? null : String(d[k])); casts.push(null); });
    const ph = cols.map((c, i) => '$' + (i + 3) + (casts[i] ? '::' + casts[i] : ''));
    const upd = cols.map(c => c + ' = excluded.' + c).join(', ');
    let r;
    try{
      r = await query(`insert into scp.users (user_id, home_facility_id, ${cols.join(', ')}, pin_changed_at)
        values ($1::uuid, $2::uuid, ${ph.join(', ')}, now())
        on conflict (user_id) do update set ${upd},
          pin_changed_at = case when scp.users.pin_hash is distinct from excluded.pin_hash then now() else scp.users.pin_changed_at end
        where scp.users.home_facility_id = excluded.home_facility_id
        returning user_id`, [id, f.facility_id].concat(vals));
    }catch(e){
      if(e && e.code === '23505') throw new HttpError(409, 'That name, badge number or email is already used at this hospital.');
      throw e;
    }
    if(!r.rows[0]) throw new HttpError(403, 'That user belongs to another hospital.');
    if(d.setAccess && d.access){ await writeAccess(f, id, d.access); await writeHospitals(f, id, d.access.hospitals); }
  }
  async function usersDel(f, id){
    if(!isUuid(id)) throw bad('Bad user id.');
    try{
      await query('delete from scp.users where user_id = $1 and home_facility_id = $2', [id, f.facility_id]);
    }catch(e){
      if(e && e.code === '23503'){
        await query("update scp.users set status = 'inactive' where user_id = $1 and home_facility_id = $2", [id, f.facility_id]);
        throw new HttpError(409, 'This person has recorded work, so the account was deactivated instead of deleted.');
      }
      throw e;
    }
  }

  /* ================= assignments ================= */
  async function assignmentsList(f){
    const r = await query(`select a.assignment_id, act.code as activity_code, a.assigned_to, ou.username as operator_name, a.assigned_by, bu.username as by_name,
        a.priority, a.status, a.note, (extract(epoch from a.created_at) * 1000) as created_ms,
        (extract(epoch from a.started_at) * 1000) as started_ms, (extract(epoch from a.completed_at) * 1000) as completed_ms,
        (select run_id from scp.runs where assignment_id = a.assignment_id order by started_at desc limit 1) as run_id
      from scp.assignments a
      join scp.users ou on ou.user_id = a.assigned_to
      join scp.users bu on bu.user_id = a.assigned_by
      join scp.activities act on act.activity_id = a.activity_id
      where ${MEMBER('ou')} and a.status <> 'cancelled'
      order by a.created_at desc limit ${MAX_ROWS}`, [f.facility_id]);
    return r.rows.map(x => {
      const o = { id:x.assignment_id, activityId:x.activity_code, operatorId:x.assigned_to, operatorName:x.operator_name, assignedBy:x.by_name,
                  assignedById:x.assigned_by, note:x.note || '', priority:x.priority, status:x.status, createdAt:Math.round(Number(x.created_ms)) };
      if(x.started_ms != null) o.startedAt = Math.round(Number(x.started_ms));
      if(x.completed_ms != null) o.completedAt = Math.round(Number(x.completed_ms));
      if(x.run_id) o.logId = x.run_id;
      return o;
    });
  }
  async function assignmentsPut(f, id, d){
    if(!isUuid(id)) throw bad('Bad assignment id.');
    const act = await activityByCode(f, d.activityId); if(!act) throw bad('That activity is not in the database yet. Open the admin site and save the activities once.');
    if(!isUuid(d.operatorId)) throw bad('Pick an operator.');
    const by = isUuid(d.assignedById) ? d.assignedById : await userIdByName(f, d.assignedBy);
    if(!by) throw bad('Could not tell who assigned this.');
    const ok = await query('select 1 from scp.users u where u.user_id = $2 and ' + MEMBER('u'), [f.facility_id, d.operatorId]);
    if(!ok.rows[0]) throw new HttpError(403, 'That operator belongs to another hospital.');
    const pri = PRIORITIES.includes(d.priority) ? d.priority : 'normal';
    const status = ASSIGN_STATUS.includes(d.status) ? d.status : 'assigned';
    await query(`insert into scp.assignments (assignment_id, activity_id, assigned_to, assigned_by, priority, status, note, created_at, started_at, completed_at)
      values ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7, $8::timestamptz, $9::timestamptz, $10::timestamptz)
      on conflict (assignment_id) do update set priority = excluded.priority, status = excluded.status, note = excluded.note,
        started_at = excluded.started_at, completed_at = excluded.completed_at`,
      [id, act.activity_id, d.operatorId, by, pri, status, clean(d.note), iso(d.createdAt || Date.now()),
       d.startedAt ? iso(d.startedAt) : null, d.completedAt ? iso(d.completedAt) : null]);
  }
  async function assignmentsDel(f, id){
    if(!isUuid(id)) throw bad('Bad assignment id.');
    const mine = `assignment_id = $1 and assigned_to in (select u.user_id from scp.users u where u.home_facility_id = $2 or exists (select 1 from scp.user_facilities uf where uf.user_id = u.user_id and uf.facility_id = $2))`;
    const used = await query('select 1 from scp.runs where assignment_id = $1 limit 1', [id]);
    if(used.rows[0]) await query(`update scp.assignments set status = 'cancelled' where ${mine}`, [id, f.facility_id]);
    else await query(`delete from scp.assignments where ${mine}`, [id, f.facility_id]);
  }

  /* ================= audit log (insert-only) ================= */
  async function auditList(f){
    const r = await query(`select audit_id, (extract(epoch from occurred_at) * 1000) as at_ms, actor_name, actor_role, action, detail
      from scp.audit_log where facility_id = $1 order by occurred_at desc, audit_id desc limit ${MAX_ROWS}`, [f.facility_id]);
    return r.rows.map(x => ({ id:String(x.audit_id), at:Math.round(Number(x.at_ms)), by:x.actor_name || '', role:x.actor_role || '', action:x.action, detail:x.detail || '' }));
  }
  async function auditPut(f, d){
    const uid = await userIdByName(f, d.by);
    await query(`insert into scp.audit_log (facility_id, occurred_at, actor_user_id, actor_name, actor_role, action, detail, source)
      values ($1, $2::timestamptz, $3, $4, $5, $6, $7, 'app')`,
      [f.facility_id, iso(d.at || Date.now()), uid, clean(d.by), clean(d.role), String(d.action || '').slice(0, 200) || '(none)', clean(d.detail)]);
  }

  /* ================= settings and the activity profile ================= */
  async function settingsGet(f){
    const r = await query("select value from scp.facility_settings where facility_id = $1 and setting_key = 'ui_config'", [f.facility_id]);
    return r.rows[0] ? r.rows[0].value : null;
  }
  async function settingsPut(f, d, profile){
    await query(`insert into scp.facility_settings (facility_id, setting_key, value) values ($1, 'ui_config', $2::jsonb)
      on conflict (facility_id, setting_key) do update set value = excluded.value, updated_at = now()`, [f.facility_id, JSON.stringify(d)]);
    if(profile) await syncProfile(f, profile);
  }
  /* Copies the departments, activities and steps the admin screen builds into the relational tables. */
  async function syncProfile(f, p){
    const depts = Array.isArray(p.departments) ? p.departments : [], acts = Array.isArray(p.activities) ? p.activities : [];
    // departments
    const have = (await query('select department_id, code, name, active, sort_order from scp.departments where facility_id = $1', [f.facility_id])).rows;
    const deptId = {};
    for(let i = 0; i < depts.length; i++){
      const d = depts[i], code = String(d.code), name = String(d.name || code), active = d.enabled !== false, ord = i + 1;
      const ex = have.find(x => x.code === code);
      if(!ex){
        const r = await query('insert into scp.departments (facility_id, code, name, sort_order, active) values ($1,$2,$3,$4,$5) returning department_id', [f.facility_id, code, name, ord, active]);
        deptId[code] = r.rows[0].department_id;
      }else{
        deptId[code] = ex.department_id;
        if(ex.name !== name || ex.active !== active || ex.sort_order !== ord) await query('update scp.departments set name=$2, active=$3, sort_order=$4 where department_id=$1', [ex.department_id, name, active, ord]);
      }
    }
    const keep = depts.map(d => String(d.code));
    if(keep.length) await query('update scp.departments set active = false where facility_id = $1 and active and not (code = any($2::text[]))', [f.facility_id, '{' + keep.map(c => '"' + c.replace(/(["\\])/g, '\\$1') + '"').join(',') + '}']);

    // activities
    const locs = (await query('select location_id, qr_code from scp.locations where facility_id = $1', [f.facility_id])).rows;
    const locId = {};
    locs.forEach(l => { locId[l.qr_code] = l.location_id; });
    const needLoc = async (name, dept) => { name = clean(name); if(!name) return null; if(!locId[name]) locId[name] = await locationId(f, name, deptId[dept]); return locId[name]; };
    const existing = (await query(`select a.activity_id, a.code, d.code as dept_code, a.department_id, a.name, a.description, a.icon, a.color, a.active, a.sort_order,
        a.default_from_location_id, a.default_to_location_id, a.current_version_id
      from scp.activities a join scp.departments d on d.department_id = a.department_id where d.facility_id = $1`, [f.facility_id])).rows;
    const stepRows = (await query(`select a.code, d.code as dept_code, v.version_id, s.position, s.step_type, s.label, s.hint, s.required, s.params
      from scp.activities a join scp.departments d on d.department_id = a.department_id
      join scp.activity_versions v on v.activity_id = a.activity_id and v.status = 'published'
      join scp.activity_steps s on s.version_id = v.version_id where d.facility_id = $1 order by d.code, a.code, s.position`, [f.facility_id])).rows;
    const published = {};
    stepRows.forEach(s => { const k = s.dept_code + '|' + s.code; (published[k] = published[k] || []).push(s); });

    for(let i = 0; i < acts.length; i++){
      const a = acts[i], code = String(a.code), dcode = String(a.dept);     // one entry per (activity, department)
      if(!deptId[dcode]) throw bad('Activity “' + (a.name || code) + '” is in a department that does not exist.');
      const fromId = await needLoc(a.from, dcode), toId = await needLoc(a.to, dcode);
      const f1 = { dept:deptId[dcode], name:String(a.name || code), desc:clean(a.desc), icon:clean(a.icon), color:clean(a.color), active:a.enabled !== false, ord:i + 1, from:fromId, to:toId };
      let ex = existing.find(x => x.code === code && x.dept_code === dcode), actId, curVer;
      if(!ex){
        const r = await query(`insert into scp.activities (department_id, code, name, description, icon, color, default_from_location_id, default_to_location_id, sort_order, active)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning activity_id`, [f1.dept, code, f1.name, f1.desc, f1.icon, f1.color, f1.from, f1.to, f1.ord, f1.active]);
        actId = r.rows[0].activity_id; curVer = null;
      }else{
        actId = ex.activity_id; curVer = ex.current_version_id;
        if(ex.department_id !== f1.dept || ex.name !== f1.name || (ex.description || null) !== f1.desc || (ex.icon || null) !== f1.icon || (ex.color || null) !== f1.color ||
           ex.active !== f1.active || ex.sort_order !== f1.ord || ex.default_from_location_id !== f1.from || ex.default_to_location_id !== f1.to){
          await query(`update scp.activities set department_id=$2, name=$3, description=$4, icon=$5, color=$6, active=$7, sort_order=$8,
            default_from_location_id=$9, default_to_location_id=$10 where activity_id=$1`, [actId, f1.dept, f1.name, f1.desc, f1.icon, f1.color, f1.active, f1.ord, f1.from, f1.to]);
        }
      }
      // steps: write a new published version only when they changed
      const flow = Array.isArray(a.flow) ? a.flow : [];
      const incoming = flow.map(splitStep);
      const canonIn = stable(incoming.map(s => joinStep(s)));
      const canonOld = stable((published[dcode + '|' + code] || []).map(joinStep));
      if(canonIn !== canonOld && incoming.length){
        await query("update scp.activity_versions set status = 'retired' where activity_id = $1 and status = 'published'", [actId]);
        const nv = await query('select coalesce(max(version_no), 0) + 1 as n from scp.activity_versions where activity_id = $1', [actId]);
        const v = await query(`insert into scp.activity_versions (activity_id, version_no, status, change_note, published_at)
          values ($1, $2, 'published', 'Saved from the admin screen', now()) returning version_id`, [actId, nv.rows[0].n]);
        const params = [], rows = incoming.map((s, k) => {
          const o = params.length;
          params.push(v.rows[0].version_id, k + 1, s.type, s.label, s.hint, s.required, capturesAs(Object.assign({}, s.params, { type:s.type, label:s.label })), JSON.stringify(s.params));
          return `($${o+1}::uuid,$${o+2}::int,$${o+3},$${o+4},$${o+5},$${o+6}::boolean,$${o+7},$${o+8}::jsonb)`;
        });
        await query(`insert into scp.activity_steps (version_id, position, step_type, label, hint, required, captures_as, params) values ${rows.join(',')}`, params);
        await query('update scp.activities set current_version_id = $2 where activity_id = $1', [actId, v.rows[0].version_id]);
      }
    }
    // activities that were deleted in the admin screen stay in the database (history points to them) but are switched off
    const keys = acts.map(a => String(a.dept) + '|' + String(a.code));
    for(const ex of existing){ if(!keys.includes(ex.dept_code + '|' + ex.code) && ex.active) await query('update scp.activities set active = false where activity_id = $1', [ex.activity_id]); }
  }

  /* ================= runs (the app calls them "logs") ================= */
  /* ----- clean supply rooms (unloading points) ----- */
  async function roleUserId(f, uid, roles, msg){
    const r = await query(`select u.user_id from scp.users u join scp.roles r on r.role_id = u.role_id
      where u.user_id = $2 and r.code = any($3::text[]) and u.status = 'active' and ` + MEMBER('u'), [f.facility_id, isUuid(uid) ? uid : '00000000-0000-0000-0000-000000000000', '{' + roles.join(',') + '}']);
    if(!r.rows[0]) throw new HttpError(403, msg);
    return r.rows[0].user_id;
  }
  async function supplyRoomsList(f){
    const r = await query(`select s.supply_room_id, s.name, d.code as dept_code, d.name as dept_name,
        coalesce((select json_agg(json_build_object('id', u.user_id, 'name', u.username) order by u.username) from scp.supply_room_users x join scp.users u on u.user_id = x.user_id where x.supply_room_id = s.supply_room_id), '[]'::json) as users
      from scp.supply_rooms s left join scp.departments d on d.department_id = s.department_id
      where s.facility_id = $1 and s.active order by lower(s.name)`, [f.facility_id]);
    return r.rows.map(x => ({ id:x.supply_room_id, name:x.name, department:x.dept_code || '', departmentName:x.dept_name || '', hospital:f.code, hospitalName:f.name, users:x.users || [] }));
  }
  async function addSupplyRoom(f, d){
    await roleUserId(f, d.userId, ['administrator'], 'Only an administrator can add an unloading point.');
    const name = clean(d.name); if(!name) throw bad('Type the unit name.');
    if(name.length > 120) throw bad('The unit name is too long.');
    const dep = await query('select department_id from scp.departments where facility_id = $1 and lower(code) = lower($2) and active', [f.facility_id, String(d.department || '')]);
    let depId = dep.rows[0] && dep.rows[0].department_id;
    const dcode = clean(d.department), dname = clean(d.departmentName);
    if(!depId && dcode && dname && /^[A-Za-z0-9_-]{1,40}$/.test(dcode)){      // a department set up in the app but not yet in the database
      const ins = await query('insert into scp.departments (facility_id, code, name) values ($1,$2,$3) on conflict (facility_id, code) do update set name = excluded.name returning department_id', [f.facility_id, dcode, dname.slice(0, 80)]);
      depId = ins.rows[0].department_id;
    }
    if(!depId) throw bad('Pick the department this unit belongs to.');
    const dup = await query('select 1 from scp.supply_rooms where facility_id = $1 and lower(name) = lower($2)', [f.facility_id, name]);
    if(dup.rows[0]) throw new HttpError(409, 'A supply room named “' + name + '” already exists at ' + f.name + '.');
    await query('insert into scp.supply_rooms (facility_id, department_id, name, created_by) values ($1,$2,$3,$4)', [f.facility_id, depId, name, d.userId]);
  }
  async function delSupplyRoom(f, d){
    await roleUserId(f, d.userId, ['administrator'], 'Only an administrator can remove an unloading point.');
    if(!isUuid(d.id)) throw bad('Bad id.');
    await query('delete from scp.supply_rooms where supply_room_id = $1 and facility_id = $2', [d.id, f.facility_id]);
  }
  // rows: [{ room, userName }]. For every room named in the upload, its assigned users are replaced by the users listed for it.
  async function assignSupplyRooms(f, d){
    const by = await roleUserId(f, d.by, ['supervisor', 'administrator'], SUPERVISOR_ONLY);
    const rows = Array.isArray(d.rows) ? d.rows : [];
    if(!rows.length) throw bad('The file has no rows.');
    if(rows.length > 2000) throw bad('Up to 2,000 rows at a time.');
    const rooms = (await query('select supply_room_id, lower(name) as n from scp.supply_rooms where facility_id = $1 and active', [f.facility_id])).rows;
    const ops = (await query(`select u.user_id, lower(u.username) as un, lower(u.full_name) as fn from scp.users u join scp.roles r on r.role_id = u.role_id where r.code = 'operator' and u.status = 'active' and ` + MEMBER('u'), [f.facility_id])).rows;
    const plan = new Map(), unknownRooms = new Set(), unknownUsers = new Set();
    for(const x of rows){
      const rn = clean(x.room); if(!rn) continue;
      const room = rooms.find(r => r.n === rn.toLowerCase());
      if(!room){ unknownRooms.add(rn); continue; }
      if(!plan.has(room.supply_room_id)) plan.set(room.supply_room_id, new Set());
      const un = clean(x.userName); if(!un) continue;
      const u = ops.find(o => o.un === un.toLowerCase() || o.fn === un.toLowerCase());
      if(!u){ unknownUsers.add(un); continue; }
      plan.get(room.supply_room_id).add(u.user_id);
    }
    for(const [rid, users] of plan){
      await query('delete from scp.supply_room_users where supply_room_id = $1', [rid]);
      for(const uid of users) await query('insert into scp.supply_room_users (supply_room_id, user_id, assigned_by) values ($1,$2,$3) on conflict do nothing', [rid, uid, by]);
    }
    return { rooms:plan.size, unknownRooms:[...unknownRooms], unknownUsers:[...unknownUsers] };
  }

  /* ----- work lists (recalls) ----- */
  const SUPERVISOR_ONLY = 'Only a supervisor or administrator can do that.';
  async function supervisorId(f, uid){
    const r = await query(`select u.user_id from scp.users u join scp.roles r on r.role_id = u.role_id
      where u.user_id = $2 and r.code in ('supervisor','administrator') and u.status = 'active' and ` + MEMBER('u'), [f.facility_id, String(uid || '')]);
    if(!isUuid(uid) || !r.rows[0]) throw new HttpError(403, SUPERVISOR_ONLY);
    return r.rows[0].user_id;
  }
  async function workListsList(f){
    const r = await query(`select l.list_id, l.title, l.reference, l.status, l.kind, (extract(epoch from l.created_at) * 1000) as created_ms, u.username as created_by,
        count(i.item_id)::int as total, (count(i.item_id) filter (where i.status <> 'open'))::int as done
      from scp.work_lists l left join scp.work_items i on i.list_id = l.list_id left join scp.users u on u.user_id = l.created_by
      where l.facility_id = $1 group by l.list_id, u.username order by l.created_at desc limit 200`, [f.facility_id]);
    return r.rows.map(x => ({ id:x.list_id, kind:x.kind, title:x.title, reference:x.reference || '', status:x.status, createdAt:Math.round(Number(x.created_ms)), createdBy:x.created_by || '', total:x.total, done:x.done }));
  }
  async function workItemsList(f, forUser){
    const mine = isUuid(forUser);
    const base = `from scp.work_items i join scp.work_lists l on l.list_id = i.list_id
      where l.facility_id = $1 and (l.status = 'open' or l.created_at > now() - interval '90 days')` + (mine ? ' and i.assigned_to = $2' : '');
    const args = mine ? [f.facility_id, forUser] : [f.facility_id];
    const r = await query(`select i.item_id, i.list_id, i.line_no, i.item_number, i.description, i.manufacturer, i.room, i.assigned_to, i.status, i.note, i.new_item_number, i.new_description, i.replaced_qty::float8 as replaced_qty, i.uom_code,
        (select username from scp.users where user_id = i.completed_by) as done_by, (extract(epoch from i.completed_at) * 1000) as done_ms
      ${base} order by l.created_at desc, i.line_no limit 8000`, args);
    const bins = r.rows.length ? (await query(`select b.item_id, b.bin_code, b.item_code, to_char(b.expiry_date, 'YYYY-MM-DD') as expiry, b.quantity::float8 as qty from scp.work_item_bins b
      where b.item_id in (select i.item_id ${base}) order by b.bin_id`, args)).rows : [];
    return r.rows.map(x => ({ id:x.item_id, listId:x.list_id, no:x.line_no, itemNumber:x.item_number, description:x.description || '', manufacturer:x.manufacturer || '', room:x.room,
      assignedTo:x.assigned_to || '', status:x.status, note:x.note || '', newItem:x.new_item_number || '', newDescription:x.new_description || '', qty:x.replaced_qty, uom:x.uom_code || '', doneBy:x.done_by || '', doneAt:x.done_ms ? Math.round(Number(x.done_ms)) : 0,
      bins:bins.filter(b => b.item_id === x.item_id).map(b => ({ bin:b.bin_code, qty:b.qty, item:b.item_code || '', expiry:b.expiry || '' })) }));
  }
  async function workListsPut(f, id, d){
    if(!isUuid(id)) throw bad('Bad list id.');
    const by = await supervisorId(f, d.createdBy);
    const have = await query('select list_id from scp.work_lists where list_id = $1 and facility_id = $2', [id, f.facility_id]);
    if(have.rows[0]){
      if(clean(d.title)) await query('update scp.work_lists set title = $2 where list_id = $1', [id, String(d.title).trim().slice(0, 120)]);
      if(d.status === 'closed') await query("update scp.work_lists set status = 'closed', closed_at = now() where list_id = $1", [id]);
      if(d.status === 'open') await query("update scp.work_lists set status = 'open', closed_at = null where list_id = $1", [id]);
      return;
    }
    const title = clean(d.title); if(!title) throw bad('Give the work list a title.');
    const items = Array.isArray(d.items) ? d.items : [];
    if(!items.length) throw bad('The work list has no rows.');
    if(items.length > 5000) throw bad('A work list can hold up to 5,000 rows.');
    const kind = d.kind === 'conversion' ? 'conversion' : d.kind === 'expiry' ? 'expiry' : 'recall';
    const opRows = (await query(`select u.user_id, lower(u.username) as un, lower(u.full_name) as fn from scp.users u join scp.roles r on r.role_id = u.role_id where r.code = 'operator' and u.status = 'active' and ` + MEMBER('u'), [f.facility_id])).rows;
    const opId = nm => { nm = String(nm || '').trim().toLowerCase(); if(!nm) return null; const o = opRows.find(x => x.un === nm || x.fn === nm); return o ? o.user_id : null; };
    const rows = items.map((x, i) => ({ uid:opId(x.userName), no:i + 1, item:kind === 'expiry' ? 'Expiry check' : clean(x.itemNumber), desc:clean(x.description), mfr:clean(x.manufacturer), room:clean(x.room), nitem:clean(x.newItemNumber), ndesc:clean(x.newDescription) }));
    if(kind === 'conversion'){ const k = rows.findIndex(x => !x.nitem); if(k >= 0) throw bad('Row ' + (k + 1) + ' needs the new item number.'); }
    const badRow = rows.findIndex(x => !x.item || !x.room);
    if(badRow >= 0) throw bad('Row ' + (badRow + 1) + ' needs an item number and a room.');
    await query('insert into scp.work_lists (list_id, facility_id, title, reference, created_by, kind) values ($1,$2,$3,$4,$5,$6)', [id, f.facility_id, title.slice(0, 120), clean(d.reference) ? String(d.reference).trim().slice(0, 60) : null, by, kind]);
    try{
      for(let i = 0; i < rows.length; i += 250){
        const part = rows.slice(i, i + 250), params = [id], vals = [];
        part.forEach(x => { const b = params.length; params.push(x.no, x.item.slice(0, 60), x.desc ? x.desc.slice(0, 300) : null, x.mfr ? x.mfr.slice(0, 120) : null, x.room.slice(0, 120), x.nitem ? x.nitem.slice(0, 60) : null, x.ndesc ? x.ndesc.slice(0, 300) : null, x.uid);
          vals.push(`($1::uuid,$${b+1},$${b+2},$${b+3},$${b+4},$${b+5},$${b+6},$${b+7},$${b+8}::uuid)`); });
        await query(`insert into scp.work_items (list_id, line_no, item_number, description, manufacturer, room, new_item_number, new_description, assigned_to) values ${vals.join(',')}`, params);
      }
    }catch(e){ await query('delete from scp.work_lists where list_id = $1', [id]); throw e; }
  }
  async function workItemsPut(f, id, d){
    if(!isUuid(id)) throw bad('Bad item id.');
    const it = await query(`select i.item_id, l.kind from scp.work_items i join scp.work_lists l on l.list_id = i.list_id where i.item_id = $1 and l.facility_id = $2`, [id, f.facility_id]);
    if(!it.rows[0]) throw new HttpError(404, 'That work item was not found.');
    if(d.reopen){ await supervisorId(f, d.userId); await query('delete from scp.work_item_bins where item_id = $1', [id]);
      await query("update scp.work_items set status = 'open', note = null, replaced_qty = null, uom_code = null, completed_by = null, completed_at = null where item_id = $1", [id]); return; }
    const r = d.result || {};
    const u = await query('select u.user_id from scp.users u where u.user_id = $2 and ' + MEMBER('u'), [f.facility_id, String(r.userId || '')]);
    if(!isUuid(r.userId) || !u.rows[0]) throw new HttpError(403, 'That user belongs to another hospital.');
    const status = r.status === 'not_found' ? 'not_found' : 'found';
    if(it.rows[0].kind === 'conversion'){          // swap: how many were replaced, in which unit of measure
      let qty = 0, uom = null;
      if(status === 'found'){
        qty = Number(r.qty); uom = clean(r.uom) ? String(r.uom).trim().toUpperCase() : '';
        if(!isFinite(qty) || qty <= 0) throw bad('Enter how many were replaced (more than 0), or mark the item not found.');
        if(!uom || !(await query('select 1 from scp.units_of_measure where uom_code = $1', [uom])).rows[0]) throw bad('Pick the unit of measure.');
      }
      await query('update scp.work_items set status = $2, note = $3, replaced_qty = $4, uom_code = $5, completed_by = $6, completed_at = now() where item_id = $1',
        [id, status, clean(r.note) ? String(r.note).trim().slice(0, 300) : null, status === 'found' ? qty : 0, uom || null, u.rows[0].user_id]);
      return;
    }
    if(it.rows[0].kind === 'expiry'){               // room check: either nothing expired, or the expired items that were pulled
      const ex = status === 'found' ? (Array.isArray(r.expired) ? r.expired : []).map(e => ({ item:clean(e.item), qty:Number(e.qty), expiry:clean(e.expiry) })) : [];
      if(status === 'found' && !ex.length) throw bad('Add at least one expired item, or choose “No expired items”.');
      if(ex.some(e => !e.item || !isFinite(e.qty) || e.qty <= 0)) throw bad('Each expired item needs an item number and a quantity above 0.');
      if(ex.some(e => e.expiry && !/^\d{4}-\d{2}-\d{2}$/.test(e.expiry))) throw bad('Use a valid expiry date.');
      await query('delete from scp.work_item_bins where item_id = $1', [id]);
      for(const e of ex) await query("insert into scp.work_item_bins (item_id, bin_code, item_code, quantity, expiry_date) values ($1,'(expired)',$2,$3,$4)", [id, e.item.slice(0, 60), e.qty, e.expiry || null]);
      await query('update scp.work_items set status = $2, note = $3, completed_by = $4, completed_at = now() where item_id = $1', [id, status, clean(r.note) ? String(r.note).trim().slice(0, 300) : null, u.rows[0].user_id]);
      return;
    }
    const bins = status === 'found' ? (Array.isArray(r.bins) ? r.bins : []).map(b => ({ bin:clean(b.bin), qty:Number(b.qty) })) : [];
    if(status === 'found' && !bins.length) throw bad('Scan at least one bin and enter the quantity, or mark the item not found.');
    if(bins.some(b => !b.bin || !isFinite(b.qty) || b.qty < 0)) throw bad('Each bin needs a bin number and a quantity of 0 or more.');
    await query('delete from scp.work_item_bins where item_id = $1', [id]);
    for(const b of bins) await query('insert into scp.work_item_bins (item_id, bin_code, quantity) values ($1,$2,$3)', [id, b.bin.slice(0, 60), b.qty]);
    await query('update scp.work_items set status = $2, note = $3, completed_by = $4, completed_at = now() where item_id = $1', [id, status, clean(r.note) ? String(r.note).trim().slice(0, 300) : null, u.rows[0].user_id]);
  }
  async function assignWork(f, d){
    await supervisorId(f, d.by);
    if(!isUuid(d.listId)) throw bad('Bad list id.');
    const l = await query('select 1 from scp.work_lists where list_id = $1 and facility_id = $2', [d.listId, f.facility_id]);
    if(!l.rows[0]) throw new HttpError(404, 'That work list was not found.');
    let to = null;
    if(d.userId){
      const u = await query(`select u.user_id from scp.users u join scp.roles r on r.role_id = u.role_id where u.user_id = $2 and r.code = 'operator' and u.status = 'active' and ` + MEMBER('u'), [f.facility_id, String(d.userId)]);
      if(!isUuid(d.userId) || !u.rows[0]) throw bad('Pick an active operator.');
      to = u.rows[0].user_id;
    }
    const rooms = Array.isArray(d.rooms) ? d.rooms.map(String) : null;
    const r = await query(`update scp.work_items set assigned_to = $2 where list_id = $1 and status = 'open' ${rooms ? 'and room = any($3::text[])' : ''} returning item_id`,
      rooms ? [d.listId, to, '{' + rooms.map(x => '"' + x.replace(/(["\\])/g, '\\$1') + '"').join(',') + '}'] : [d.listId, to]);
    return r.rows.length;
  }
  async function workListsDel(f, id){
    if(!isUuid(id)) throw bad('Bad list id.');
    const r = await query(`select count(*) filter (where i.status <> 'open')::int as done from scp.work_items i join scp.work_lists l on l.list_id = i.list_id where l.list_id = $1 and l.facility_id = $2`, [id, f.facility_id]);
    if(r.rows[0] && r.rows[0].done > 0) throw new HttpError(409, 'This list already has results. Close it instead of deleting it.');
    await query('delete from scp.work_lists where list_id = $1 and facility_id = $2', [id, f.facility_id]);
  }
  async function logsList(f){
    const r = await query(`select r.run_id, r.user_id, u.username, r.assignment_id, r.source,
        (extract(epoch from r.started_at) * 1000) as started_ms, (extract(epoch from r.completed_at) * 1000) as completed_ms,
        d.name as dept_name, a.code as act_code, a.name as act_name, a.color, r.reference_no, fl.name as from_name, tl.name as to_name,
        exists (select 1 from scp.run_adjustments j where j.run_id = r.run_id) as edited
      from scp.runs r
      join scp.users u on u.user_id = r.user_id
      join scp.departments d on d.department_id = r.department_id
      join scp.activities a on a.activity_id = r.activity_id
      left join scp.locations fl on fl.location_id = r.from_location_id
      left join scp.locations tl on tl.location_id = r.to_location_id
      where r.facility_id = $1 and r.status = 'completed'
      order by r.completed_at desc limit ${MAX_ROWS}`, [f.facility_id]);
    if(!r.rows.length) return [];
    const ids = r.rows.map(x => x.run_id);
    const st = await query(`select run_id, step_position, step_label, step_type, step_key, value_text, photo_id, status, duration_seconds,
        (extract(epoch from completed_at) * 1000) as at_ms, step_id
      from scp.transaction_history where run_id in (select jsonb_array_elements_text($1::jsonb)::uuid)
      order by run_id, step_position, transaction_id`, [JSON.stringify(ids)]);
    const byRun = {};
    st.rows.forEach(s => {
      const o = { type:s.step_type, label:s.step_label, value:s.value_text || '', secs:s.duration_seconds == null ? 0 : s.duration_seconds, at:Math.round(Number(s.at_ms)) };
      if(s.step_key) o.key = s.step_key;
      if(s.status === 'skipped') o.skipped = true;
      if(s.photo_id) o.photoId = s.photo_id;
      (byRun[s.run_id] = byRun[s.run_id] || []).push(o);
    });
    return r.rows.map(x => {
      const started = Math.round(Number(x.started_ms)), done = Math.round(Number(x.completed_ms));
      const o = { id:x.run_id, employee:x.username, userId:x.user_id, department:x.dept_name, activity:x.act_name, activityId:x.act_code, color:x.color || '',
                  from:x.from_name || '', to:x.to_name || '', startedAt:started, completedAt:done, durationMs:done - started, assignmentId:x.assignment_id || null };
      if(x.source === 'manual') o.manual = true;
      if(x.reference_no) o.ticket = x.reference_no;
      if(x.edited) o.edited = true;
      if(byRun[x.run_id]) o.steps = byRun[x.run_id];
      return o;
    });
  }
  async function logsPut(f, id, d){
    if(!isUuid(id)) throw bad('Bad run id.');
    if(!isUuid(d.userId)) throw bad('A run needs the user who did it.');
    const act = await activityByCode(f, d.activityId, d.departmentId);
    if(!act) throw bad('That activity is not in the database yet. Open the admin site and save the activities once.');
    const u = await query('select u.user_id, u.username, u.shift_id from scp.users u where u.user_id = $2 and ' + MEMBER('u'), [f.facility_id, d.userId]);
    if(!u.rows[0]) throw new HttpError(403, 'That user belongs to another hospital.');
    const user = u.rows[0];
    const started = Number(d.startedAt), done = Number(d.completedAt);
    if(!isFinite(started) || !isFinite(done) || done < started) throw bad('The run times are not valid.');
    const fromId = await locationId(f, d.from, act.department_id), toId = await locationId(f, d.to, act.department_id);
    const deptId = act.department_id;                    // the (activity, department) row the worker ran
    const old = await query('select run_id, user_id, activity_id, from_location_id, to_location_id, started_at, completed_at from scp.runs where run_id = $1 and facility_id = $2', [id, f.facility_id]);

    if(old.rows[0]){                                           // an edit: change the run, keep the original in run_adjustments
      const o = old.rows[0];
      const by = isUuid(d.editedBy) ? d.editedBy : user.user_id;
      await query(`insert into scp.run_adjustments (run_id, adjusted_by, reason, old_values, new_values)
        values ($1, $2, 'Edited on the admin screen', $3::jsonb, $4::jsonb)`,
        [id, by, JSON.stringify({ user_id:o.user_id, activity_id:o.activity_id, started_at:o.started_at, completed_at:o.completed_at }),
                 JSON.stringify({ user_id:user.user_id, activity_id:act.activity_id, started_at:iso(started), completed_at:iso(done) })]);
      const verChanged = o.activity_id !== act.activity_id;
      await query(`update scp.runs set user_id = $2, activity_id = $3, department_id = $4, from_location_id = $5, to_location_id = $6,
          started_at = $7::timestamptz, completed_at = $8::timestamptz
          ${verChanged ? ', activity_version_id = coalesce($9::uuid, activity_version_id)' : ''} where run_id = $1`,
        [id, user.user_id, act.activity_id, deptId, fromId, toId, iso(started), iso(done)].concat(verChanged ? [act.current_version_id] : []));
      return;
    }
    if(!act.current_version_id) throw bad('That activity has no published steps yet. Open the admin site and save the activities once.');
    const manual = !!d.manual;
    const assign = isUuid(d.assignmentId) ? (await query('select 1 from scp.assignments where assignment_id = $1', [d.assignmentId])).rows[0] : null;
    await query(`insert into scp.runs (run_id, user_id, activity_id, activity_version_id, assignment_id, facility_id, department_id, shift_id,
        from_location_id, to_location_id, status, source, started_at, completed_at, reference_no)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'completed',$11,$12::timestamptz,$13::timestamptz,$14)`,
      [id, user.user_id, act.activity_id, act.current_version_id, assign ? d.assignmentId : null, f.facility_id, deptId, user.shift_id,
       fromId, toId, manual ? 'manual' : 'app', iso(started), iso(done), clean(d.ticket)]);

    const steps = Array.isArray(d.steps) ? d.steps : [];
    if(!steps.length) return;
    try{
      const defs = (await query('select step_id, position, captures_as, params from scp.activity_steps where version_id = $1', [act.current_version_id])).rows;
      const uoms = (await query('select uom_code, description from scp.units_of_measure')).rows;
      const rows = [];
      for(let i = 0; i < steps.length; i++){
        const s = steps[i], def = defs.find(x => x.params && x.params.cid === s.sid) || null;
        const cap = def ? def.captures_as : null, val = s.value == null ? '' : String(s.value), done_ = Number(s.at) || done, secs = Math.max(0, Number(s.secs) || 0);
        const unit = def && def.params && def.params.unit ? String(def.params.unit).trim().toLowerCase() : '';
        const uom = unit ? (uoms.find(x => x.uom_code.toLowerCase() === unit || x.description.toLowerCase() === unit) || {}).uom_code || null : null;
        let qty = null;
        if(cap === 'quantity'){ qty = s.num != null ? Number(s.num) : parseFloat(val); if(!isFinite(qty)) qty = null; }
        rows.push({
          user_id:user.user_id, user_name:user.username, shift_id:user.shift_id, activity_id:act.activity_id, activity_name:d.activity || act.name,
          step_id:def ? def.step_id : null, step_position:def ? def.position : i + 1, step_label:String(s.label || '(step)'), step_type:String(s.type || 'button'),
          step_key:clean(s.key), department_id:deptId,
          location_id:cap === 'location' && !s.skipped && val ? await locationId(f, val, act.department_id) : null,
          item_number:cap === 'item_number' ? clean(val) : null, quantity:qty, uom_code:cap === 'quantity' ? uom : null,
          lot_number:cap === 'lot_number' ? clean(val) : null, po_number:cap === 'po_number' ? clean(val) : null,
          value_text:clean(val), photo_id:isUuid(s.photoId) ? s.photoId : null, status:s.skipped ? 'skipped' : 'completed',
          started_at:iso(done_ - secs * 1000), completed_at:iso(done_),
        });
      }
      const cols = [['run_id','uuid'],['user_id','uuid'],['user_name'],['shift_id','uuid'],['activity_id','uuid'],['activity_name'],['step_id','uuid'],['step_position','int'],
        ['step_label'],['step_type'],['step_key'],['facility_id','uuid'],['department_id','uuid'],['location_id','uuid'],['item_number'],['quantity','numeric'],['uom_code'],
        ['lot_number'],['po_number'],['value_text'],['photo_id','uuid'],['status'],['started_at','timestamptz'],['completed_at','timestamptz'],['transaction_at','timestamptz']];
      const params = [], vals = rows.map(r => {
        r.run_id = id; r.facility_id = f.facility_id; r.transaction_at = r.completed_at;
        return '(' + cols.map(([n, c]) => { params.push(r[n] === undefined ? null : r[n]); return '$' + params.length + (c ? '::' + c : ''); }).join(',') + ')';
      });
      await query(`insert into scp.transaction_history (${cols.map(c => c[0]).join(',')}) values ${vals.join(',')}`, params);
      await query(`update scp.attachments a set run_id = $1, transaction_id = th.transaction_id from scp.transaction_history th
        where th.run_id = $1 and th.photo_id = a.attachment_id and a.facility_id = $2`, [id, f.facility_id]);
    }catch(e){
      await query('delete from scp.transaction_history where run_id = $1', [id]).catch(() => {});
      await query('delete from scp.runs where run_id = $1', [id]).catch(() => {});
      throw e;
    }
  }
  async function deleteRuns(f, id){
    const scope = id ? 'run_id = $2 and ' : '';
    const p = id ? [f.facility_id, id] : [f.facility_id];
    const mine = `${scope}facility_id = $1`;
    await query(`delete from scp.attachments where run_id in (select run_id from scp.runs where ${mine})`, p);
    await query(`delete from scp.run_adjustments where run_id in (select run_id from scp.runs where ${mine})`, p);
    await query(`delete from scp.transaction_history where run_id in (select run_id from scp.runs where ${mine})`, p);
    await query(`delete from scp.runs where ${mine}`, p);
  }

  /* ================= photos ================= */
  async function photoPut(f, id, d){
    if(!isUuid(id)) throw bad('Bad photo id.');
    if(typeof d.data !== 'string' || !/^data:image\//.test(d.data)) throw bad('That is not a picture.');
    if(d.data.length > 1500000) throw bad('That picture is too large.');
    const run = isUuid(d.logId) ? (await query('select run_id from scp.runs where run_id = $1 and facility_id = $2', [d.logId, f.facility_id])).rows[0] : null;
    await query(`insert into scp.attachments (attachment_id, facility_id, run_id, mime_type, size_bytes, image_data) values ($1::uuid,$2,$3,'image/jpeg',$4,$5)
      on conflict (attachment_id) do update set image_data = excluded.image_data, size_bytes = excluded.size_bytes
      where scp.attachments.facility_id = excluded.facility_id`, [id, f.facility_id, run ? run.run_id : null, d.data.length, d.data]);
  }

  /* ================= request handling ================= */
  return async function handler(req, res){
    res.setHeader('Cache-Control', 'no-store');
    const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
    if(req.method !== 'POST'){ res.setHeader('Allow', 'POST'); return send(405, { error:'Use POST.' }); }
    let b = req.body;
    if(typeof b === 'string'){ try{ b = JSON.parse(b); }catch(e){ b = null; } }
    if(!b || typeof b !== 'object') return send(400, { error:'Bad request.' });
    const { op, table, id, data, hospital, profile } = b;
    try{
      await ensure();
      if(op === 'hospitals'){
        const r = await query('select code, name from scp.facilities where active order by name');
        return send(200, { rows:r.rows });
      }
      if(op === 'addHospital'){                      // an administrator adds a hospital and is given access to it
        const f0 = await facility(hospital), x = data || {};
        const code = String(x.code || '').trim().toUpperCase(), name = String(x.name || '').trim(), tz = String(x.timezone || 'America/New_York').trim();
        if(!/^[A-Z0-9-]{2,12}$/.test(code)) return send(400, { error:'The code must be 2 to 12 letters, digits or dashes, such as NORTH.' });
        if(name.length < 2 || name.length > 80) return send(400, { error:'Enter the hospital name.' });
        const who = await query(`select u.user_id from scp.users u join scp.roles r on r.role_id = u.role_id
          where u.user_id = $2 and r.code = 'administrator' and u.status = 'active' and ` + MEMBER('u'), [f0.facility_id, String(x.userId || '')]);
        if(!who.rows[0]) return send(403, { error:'Only an administrator can add a hospital.' });
        const dup = await query('select 1 from scp.facilities where code = $1 or lower(name) = lower($2)', [code, name]);
        if(dup.rows[0]) return send(409, { error:'A hospital with that code or name already exists.' });
        const ins = await query('insert into scp.facilities (code, name, timezone) values ($1,$2,$3) returning facility_id', [code, name, tz]);
        await query('insert into scp.user_facilities (user_id, facility_id) values ($1,$2) on conflict do nothing', [who.rows[0].user_id, ins.rows[0].facility_id]);
        return send(200, { ok:true, row:{ code, name } });
      }
      if(op === 'hospitalDepartments'){               // the departments of one hospital, for the Unloading point form
        const f2 = await facility(String((data || {}).hospital || hospital || ''));
        const r = await query('select code, name from scp.departments where facility_id = $1 and active order by sort_order, name', [f2.facility_id]);
        return send(200, { rows:r.rows });
      }
      if(op === 'addSupplyRoom'){ const f2 = await facility(String((data || {}).hospital || hospital || '')); await addSupplyRoom(f2, data || {}); return send(200, { ok:true }); }
      if(op === 'delSupplyRoom'){ const f2 = await facility(hospital); await delSupplyRoom(f2, data || {}); return send(200, { ok:true }); }
      if(op === 'assignSupplyRooms'){ const f2 = await facility(hospital); return send(200, Object.assign({ ok:true }, await assignSupplyRooms(f2, data || {}))); }
      if(op === 'assignWork'){ const f1 = await facility(hospital); const n = await assignWork(f1, data || {}); return send(200, { ok:true, n }); }
      if(!TABLES.includes(table)) return send(400, { error:'Unknown table.' });
      const f = await facility(hospital);

      if(op === 'list'){
        let rows;
        if(table === 'users') rows = await usersList(f);
        else if(table === 'logs') rows = await logsList(f);
        else if(table === 'assignments') rows = await assignmentsList(f);
        else if(table === 'audit') rows = await auditList(f);
        else if(table === 'worklists') rows = await workListsList(f);
        else if(table === 'supplyrooms') rows = await supplyRoomsList(f);
        else if(table === 'workitems') rows = await workItemsList(f, b.userId);
        else if(table === 'shifts'){
          const r = await query("select shift_id, code, name, to_char(start_time, 'HH24:MI') as s, to_char(end_time, 'HH24:MI') as e from scp.shift_definitions where active order by start_time");
          rows = r.rows.map(x => ({ id:x.shift_id, code:x.code, name:x.name, start:x.s, end:x.e }));
        }else rows = [];
        return send(200, { rows });
      }
      if(op === 'get'){
        if(table === 'settings') return send(200, { row:await settingsGet(f) });
        if(table === 'photos'){
          if(!isUuid(id)) return send(400, { error:'Missing id.' });
          const r = await query('select image_data from scp.attachments where attachment_id = $1 and facility_id = $2', [id, f.facility_id]);
          return send(200, { row:r.rows[0] ? { data:r.rows[0].image_data } : null });
        }
        return send(400, { error:'That table cannot be read this way.' });
      }
      if(op === 'put'){
        if(typeof id !== 'string' || !id || data == null || typeof data !== 'object') return send(400, { error:'Missing id or data.' });
        if(table === 'users') await usersPut(f, id, data);
        else if(table === 'logs') await logsPut(f, id, data);
        else if(table === 'assignments') await assignmentsPut(f, id, data);
        else if(table === 'audit') await auditPut(f, data);
        else if(table === 'worklists') await workListsPut(f, id, data);
        else if(table === 'workitems') await workItemsPut(f, id, data);
        else if(table === 'settings'){ if(id !== 'config') return send(400, { error:'Unknown setting.' }); await settingsPut(f, data, profile); }
        else if(table === 'photos') await photoPut(f, id, data);
        else return send(403, { error:'That table is read-only.' });
        return send(200, { ok:true });
      }
      if(op === 'del'){
        if(typeof id !== 'string' || !id) return send(400, { error:'Missing id.' });
        if(table === 'users') await usersDel(f, id);
        else if(table === 'logs'){ if(!isUuid(id)) return send(400, { error:'Bad run id.' }); await deleteRuns(f, id); }
        else if(table === 'assignments') await assignmentsDel(f, id);
        else if(table === 'worklists') await workListsDel(f, id);
        else if(table === 'photos'){ if(!isUuid(id)) return send(400, { error:'Bad photo id.' }); await query('delete from scp.attachments where attachment_id = $1 and facility_id = $2', [id, f.facility_id]); }
        else return send(403, { error:'That record cannot be deleted.' });
        return send(200, { ok:true });
      }
      if(op === 'clear'){
        if(!CLEARABLE.includes(table)) return send(403, { error:'That table cannot be cleared.' });
        if(table === 'logs') await deleteRuns(f, null);
        else await query('delete from scp.attachments where facility_id = $1', [f.facility_id]);
        return send(200, { ok:true });
      }
      return send(400, { error:'Unknown operation.' });
    }catch(e){
      if(e instanceof HttpError) return send(e.http, { error:e.message });
      console.error('db error', e && e.message);
      return send(500, { error:'Database error: ' + String((e && e.message) || e).slice(0, 160) });
    }
  };
}

/* Finds the database address. Vercel's Neon integration normally calls it DATABASE_URL,
   but a prefix can be added when connecting (e.g. STORAGE_DATABASE_URL), so look for any
   setting that holds a postgres address. */
function dbUrl(env){
  env = env || process.env;
  if(env.DATABASE_URL) return env.DATABASE_URL;
  if(env.POSTGRES_URL) return env.POSTGRES_URL;
  const keys = Object.keys(env).filter(k => /^postgres(ql)?:\/\//.test(env[k] || ''));
  const pick = keys.find(k => /URL$/.test(k) && !/NON_POOLING|UNPOOLED/.test(k)) || keys[0];
  return pick ? env[pick] : null;
}

let handler;
module.exports = function(req, res){
  if(!handler){
    const url = dbUrl();
    if(!url){
      const seen = Object.keys(process.env).filter(k => /DATABASE|POSTGRES|NEON|STORAGE|PG/i.test(k)).join(', ') || 'none';
      res.statusCode = 500; res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error:'No database is connected yet. In Vercel, open Storage, connect a Neon database to this project, then redeploy. Database settings this app can see: ' + seen + '.' }));
    }
    const { neon } = require('@neondatabase/serverless');
    const sql = neon(url);
    handler = createHandler((text, params) => sql.query(text, params || []).then(rows => ({ rows })));
  }
  return handler(req, res);
};
module.exports.createHandler = createHandler;
module.exports.dbUrl = dbUrl;
