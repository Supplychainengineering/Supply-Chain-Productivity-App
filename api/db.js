/* api/db.js — the app's only server code (a Vercel serverless function).
   The browser pages call POST /api/db; this function talks to Neon Postgres.
   The database address stays in an environment variable (DATABASE_URL, set
   automatically when you connect Neon to the Vercel project).

   DEMO-GRADE SECURITY: anyone who can open the site can call this endpoint.
   Fine for an MVP demo with made-up data. Before real use, check the PIN
   on the server and add per-role permissions here.                        */
const crypto = require('crypto');

const TABLES = ['users', 'logs', 'assignments', 'audit', 'settings', 'photos'];
const CLEARABLE = ['logs', 'assignments', 'audit', 'photos'];
const MAX_ROWS = 2000;

/* First-run data: an Admin plus three demo people. Change ADMIN_PIN in Vercel
   (Settings > Environment Variables) before sharing the link widely.        */
function seedUsers(){
  const adminPin = process.env.ADMIN_PIN || '9999';
  const people = [
    { id:'u_admin', name:'Admin',      role:'admin',      pin:adminPin },
    { id:'u1',      name:'J. Alvarez', role:'operator',   pin:'1111' },
    { id:'u2',      name:'M. Chen',    role:'operator',   pin:'2222' },
    { id:'u3',      name:'S. Patel',   role:'supervisor', pin:'5678' },
  ];
  if(process.env.SEED_DEMO_USERS === '0') people.splice(1);
  return people.map(p => ({
    id:p.id, name:p.name, role:p.role, active:true,
    pinHash:crypto.createHash('sha256').update('scp|' + p.name.trim().toLowerCase() + '|' + p.pin).digest('hex'),
  }));
}

/* `query(text, params)` must return { rows }. Injected so it can be tested. */
function createHandler(query){
  let ready = null;
  function ensure(){
    if(!ready) ready = (async () => {
      for(const t of TABLES) await query(`create table if not exists ${t} (id text primary key, data jsonb not null, created_at timestamptz not null default now())`);
      const n = await query('select count(*)::int as n from users');
      if(!n.rows[0].n){
        for(const u of seedUsers()) await query('insert into users (id, data) values ($1, $2) on conflict (id) do nothing', [u.id, JSON.stringify(u)]);
      }
    })().catch(e => { ready = null; throw e; });
    return ready;
  }
  return async function handler(req, res){
    res.setHeader('Cache-Control', 'no-store');
    if(req.method !== 'POST'){ res.statusCode = 405; res.setHeader('Allow', 'POST'); return res.end(JSON.stringify({ error:'Use POST.' })); }
    let b = req.body;
    if(typeof b === 'string'){ try{ b = JSON.parse(b); }catch(e){ b = null; } }
    const send = (code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
    if(!b || typeof b !== 'object') return send(400, { error:'Bad request.' });
    const { op, table, id, data } = b;
    if(!TABLES.includes(table)) return send(400, { error:'Unknown table.' });
    try{
      await ensure();
      if(op === 'list'){
        const r = await query(`select data from ${table} order by created_at desc limit ${MAX_ROWS}`);
        return send(200, { rows:r.rows.map(x => x.data) });
      }
      if(op === 'get'){
        if(typeof id !== 'string') return send(400, { error:'Missing id.' });
        const r = await query(`select data from ${table} where id = $1`, [id]);
        return send(200, { row:r.rows[0] ? r.rows[0].data : null });
      }
      if(op === 'put'){
        if(typeof id !== 'string' || !id || data == null || typeof data !== 'object') return send(400, { error:'Missing id or data.' });
        await query(`insert into ${table} (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data`, [id, JSON.stringify(data)]);
        return send(200, { ok:true });
      }
      if(op === 'del'){
        if(typeof id !== 'string' || !id) return send(400, { error:'Missing id.' });
        await query(`delete from ${table} where id = $1`, [id]);
        return send(200, { ok:true });
      }
      if(op === 'clear'){
        if(!CLEARABLE.includes(table)) return send(403, { error:'That table cannot be cleared.' });
        await query(`delete from ${table}`);
        return send(200, { ok:true });
      }
      return send(400, { error:'Unknown operation.' });
    }catch(e){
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
