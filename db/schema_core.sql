-- =====================================================================
-- Supply Chain Productivity App: database design v1 (CORE)
-- PostgreSQL / Neon.  Everything lives in its own schema called "scp",
-- so it cannot collide with the tables the running demo app uses today.
--
-- MULTIPLE HOSPITALS: every user belongs to one hospital (users.home_facility_id).
-- Departments, locations and therefore activities, assignments and runs all hang
-- off a hospital, so each hospital's data stays separate. In the MVP demo the sign-in
-- screen sends the chosen hospital code and the server limits every query to it. For real
-- use the server should take the hospital from the signed-in user's record instead.
--
-- Run this whole file once in the Neon SQL Editor, then run
-- schema_optional.sql if you want the growth tables as well.
-- Safe to re-run: every statement uses IF NOT EXISTS or ON CONFLICT.
-- Includes demo accounts at the very end (Admin 9999, J. Alvarez 1111, M. Chen 2222, S. Patel 5678).
-- =====================================================================
create schema if not exists scp;
set search_path = scp, public;

-- ---------- helper functions ----------
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create or replace function block_changes() returns trigger language plpgsql as $$
begin raise exception '% is insert-only: rows cannot be changed or deleted', tg_table_name; end $$;

-- =====================================================================
-- 1. REFERENCE DATA: who, where, when
-- =====================================================================
create table if not exists shift_definitions (
  shift_id    uuid primary key default gen_random_uuid(),
  code        text not null unique,                 -- DAY, EVENING, NIGHT
  name        text not null,
  start_time  time not null,
  end_time    time not null,                        -- may be earlier than start_time (overnight shift)
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists facilities (              -- the "hospital" in your transaction history
  facility_id uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  timezone    text not null default 'America/New_York',
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists departments (
  department_id uuid primary key default gen_random_uuid(),
  facility_id   uuid not null references facilities(facility_id),
  code          text not null,
  name          text not null,
  sort_order    int  not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (facility_id, code)
);

create table if not exists locations (               -- every QR-coded place
  location_id        uuid primary key default gen_random_uuid(),
  facility_id        uuid not null references facilities(facility_id),
  department_id      uuid references departments(department_id),
  parent_location_id uuid references locations(location_id),
  qr_code            text not null,                 -- the value printed in the QR code (unique within a hospital)
  name               text not null,
  location_type      text not null default 'other'
                     check (location_type in ('storeroom','core','bin','dock','unit','other')),
  floor              text,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (facility_id, qr_code)
);

create table if not exists units_of_measure (
  uom_code    text primary key,                     -- EA, BX, CS ...
  description text not null
);

create table if not exists items (                   -- item master (mirror of SAP material master)
  item_id         uuid primary key default gen_random_uuid(),
  item_number     text not null unique,
  description     text not null,
  base_uom        text references units_of_measure(uom_code),
  lot_tracked     boolean not null default false,
  expiry_tracked  boolean not null default false,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- =====================================================================
-- 2. ROLES AND PERMISSIONS
-- =====================================================================
create table if not exists roles (                   -- the "user type": Operator, Supervisor, Administrator
  role_id     uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  description text,
  created_at  timestamptz not null default now()
);

create table if not exists permissions (
  permission_id uuid primary key default gen_random_uuid(),
  code          text not null unique,               -- e.g. assignment.create
  category      text not null,
  description   text
);

create table if not exists role_permissions (
  role_id       uuid not null references roles(role_id) on delete cascade,
  permission_id uuid not null references permissions(permission_id) on delete cascade,
  primary key (role_id, permission_id)
);

-- =====================================================================
-- 3. USERS  (table 1 of yours)
-- =====================================================================
create table if not exists users (
  user_id            uuid primary key default gen_random_uuid(),
  employee_id        text,                          -- badge / HR number (unique within a hospital)
  username           text not null,                 -- what they type to sign in (unique within a hospital)
  full_name          text not null,
  email              text,
  role_id            uuid not null references roles(role_id),   -- user type; permissions come from the role
  home_facility_id   uuid not null references facilities(facility_id),  -- the hospital this person works at
  home_department_id uuid references departments(department_id),
  shift_id           uuid references shift_definitions(shift_id), -- NEW: assigned shift
  hire_date          date,                                        -- NEW
  status             text not null default 'active' check (status in ('active','inactive','locked')),
  pin_hash           text,                          -- never store the PIN itself
  pin_changed_at     timestamptz,
  failed_pin_attempts int not null default 0,
  locked_until       timestamptz,
  last_login_at      timestamptz,
  created_at         timestamptz not null default now(),   -- date and time the user was created
  created_by         uuid references users(user_id),
  updated_at         timestamptz not null default now(),
  -- 20 user-defined fields for future use (see udf_definitions for what each one means)
  udf1 text,
  udf2 text,
  udf3 text,
  udf4 text,
  udf5 text,
  udf6 text,
  udf7 text,
  udf8 text,
  udf9 text,
  udf10 text,
  udf11 text,
  udf12 text,
  udf13 text,
  udf14 text,
  udf15 text,
  udf16 text,
  udf17 text,
  udf18 text,
  udf19 text,
  udf20 text
);
-- Two hospitals may each have a 'jsmith' or the same badge number; within one hospital they must be unique.
create unique index if not exists users_username_key on users (home_facility_id, lower(username));
create unique index if not exists users_employee_key on users (home_facility_id, employee_id) where employee_id is not null;
create unique index if not exists users_email_key    on users (lower(email)) where email is not null;
create index if not exists users_role_idx on users (role_id);

create table if not exists udf_definitions (         -- gives each UDF column a name
  udf_no      int primary key check (udf_no between 1 and 20),
  label       text not null,
  data_type   text not null default 'text' check (data_type in ('text','number','date','yes_no')),
  description text,
  active      boolean not null default false
);

-- =====================================================================
-- 4. ACTIVITY PROFILE  (table 3 of yours, split into three)
-- =====================================================================
create table if not exists activities (
  activity_id         uuid primary key default gen_random_uuid(),
  department_id       uuid not null references departments(department_id),   -- the first (main) department; all of them are in activity_departments
  code                text not null,                -- unique within a department (so within a hospital)
  name                text not null,
  description         text,
  icon                text,
  color               text,
  default_from_location_id uuid references locations(location_id),
  default_to_location_id   uuid references locations(location_id),
  sort_order          int not null default 0,
  active              boolean not null default true,
  current_version_id  uuid,                         -- set below, once activity_versions exists
  created_at          timestamptz not null default now(),
  created_by          uuid references users(user_id),
  updated_at          timestamptz not null default now(),
  unique (department_id, code)
);

create table if not exists activity_departments (   -- an activity can belong to several departments
  activity_id   uuid not null references activities(activity_id) on delete cascade,
  department_id uuid not null references departments(department_id),
  primary key (activity_id, department_id)
);
insert into activity_departments (activity_id, department_id)
select activity_id, department_id from activities on conflict do nothing;   -- fills it in for activities that already exist

create table if not exists activity_versions (       -- a frozen copy of the steps, so history never changes
  version_id   uuid primary key default gen_random_uuid(),
  activity_id  uuid not null references activities(activity_id),
  version_no   int  not null,
  status       text not null default 'draft' check (status in ('draft','published','retired')),
  change_note  text,
  published_at timestamptz,
  published_by uuid references users(user_id),
  created_at   timestamptz not null default now(),
  unique (activity_id, version_no)
);
create unique index if not exists one_published_version_per_activity
  on activity_versions (activity_id) where status = 'published';

do $$ begin
  alter table activities add constraint activities_current_version_fk
    foreign key (current_version_id) references activity_versions(version_id);
exception when duplicate_object then null; end $$;

create table if not exists activity_steps (          -- the sub-steps of each activity
  step_id     uuid primary key default gen_random_uuid(),
  version_id  uuid not null references activity_versions(version_id) on delete cascade,
  position    int  not null check (position > 0),
  step_type   text not null check (step_type in ('button','scan','text','number','photo','choice','checklist')),
  label       text not null,                        -- what the worker sees
  hint        text,
  required    boolean not null default true,
  captures_as text check (captures_as in ('location','item_number','quantity','uom','lot_number','expiry_date','po_number','note')),
                                                    -- which transaction_history column this step fills
  params      jsonb not null default '{}'::jsonb,   -- step-specific settings: options, items, min, max, unit, scan kind...
  created_at  timestamptz not null default now(),
  constraint activity_steps_order unique (version_id, position) deferrable initially deferred
);

-- =====================================================================
-- 5. WORK: assignments, runs, transaction history
-- =====================================================================
create table if not exists assignments (             -- supervisor gives work to an operator
  assignment_id uuid primary key default gen_random_uuid(),
  activity_id   uuid not null references activities(activity_id),
  assigned_to   uuid not null references users(user_id),
  assigned_by   uuid not null references users(user_id),
  priority      text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status        text not null default 'assigned' check (status in ('assigned','in_progress','done','cancelled')),
  note          text,
  due_at        timestamptz,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  completed_at  timestamptz,
  updated_at    timestamptz not null default now()
);
create index if not exists assignments_assignee_idx on assignments (assigned_to, status);

create table if not exists runs (                    -- one row per task a worker performs
  run_id              uuid primary key default gen_random_uuid(),
  user_id             uuid not null references users(user_id),
  activity_id         uuid not null references activities(activity_id),
  activity_version_id uuid not null references activity_versions(version_id),
  assignment_id       uuid references assignments(assignment_id),
  facility_id         uuid not null references facilities(facility_id),
  department_id       uuid not null references departments(department_id),
  shift_id            uuid references shift_definitions(shift_id),       -- shift the worker was on, frozen at run time
  from_location_id    uuid references locations(location_id),
  to_location_id      uuid references locations(location_id),
  status              text not null default 'in_progress' check (status in ('in_progress','completed','cancelled')),
  source              text not null default 'app' check (source in ('app','manual')),
  started_at          timestamptz not null default now(),
  completed_at        timestamptz,
  duration_seconds    int generated always as (
                        case when completed_at is not null
                             then extract(epoch from (completed_at - started_at))::int end) stored,
  device_info         text,
  notes               text,
  created_at          timestamptz not null default now()
);
create index if not exists runs_user_idx       on runs (user_id, completed_at desc);
create index if not exists runs_activity_idx   on runs (activity_id, completed_at desc);
create index if not exists runs_department_idx on runs (department_id, completed_at desc);
create index if not exists runs_assignment_idx on runs (assignment_id);

create table if not exists transaction_history (     -- table 2 of yours: one row per step a worker completes
  transaction_id   bigint generated always as identity primary key,
  run_id           uuid not null references runs(run_id),
  transaction_at   timestamptz not null default now(),          -- date and time stamp
  -- who
  user_id          uuid not null references users(user_id),
  user_name        text not null,                               -- name as it was at the time
  shift_id         uuid references shift_definitions(shift_id),
  -- what
  activity_id      uuid not null references activities(activity_id),
  activity_name    text not null,
  step_id          uuid references activity_steps(step_id),
  step_position    int  not null,
  step_label       text not null,
  step_type        text not null,
  step_key         text,                                        -- name the step saves its value under (e.g. PO number)
  -- where
  facility_id      uuid not null references facilities(facility_id),   -- the hospital
  department_id    uuid not null references departments(department_id),
  location_id      uuid references locations(location_id),             -- the scanned place
  -- which item
  item_id          uuid references items(item_id),
  item_number      text,
  item_description text,
  quantity         numeric(14,3),
  uom_code         text references units_of_measure(uom_code),
  lot_number       text,
  expiry_date      date,
  po_number        text,
  -- what was captured and how it went
  value_text       text,                                        -- raw answer (typed text, chosen option, scanned code)
  photo_id         uuid,                                        -- the photo taken at this step (see attachments)
  status           text not null default 'completed' check (status in ('completed','skipped')),
  reason           text,
  started_at       timestamptz,
  completed_at     timestamptz not null default now(),
  duration_seconds int generated always as (
                     case when started_at is not null
                          then extract(epoch from (completed_at - started_at))::int end) stored,
  created_at       timestamptz not null default now()
);
create index if not exists th_run_idx        on transaction_history (run_id);
create index if not exists th_user_time_idx  on transaction_history (user_id, transaction_at desc);
create index if not exists th_activity_idx   on transaction_history (activity_id, transaction_at desc);
create index if not exists th_item_idx       on transaction_history (item_id);
create index if not exists th_dept_time_idx  on transaction_history (facility_id, department_id, transaction_at desc);

create table if not exists run_adjustments (         -- corrections go here; the original rows stay untouched
  adjustment_id  uuid primary key default gen_random_uuid(),
  run_id         uuid not null references runs(run_id),
  transaction_id bigint references transaction_history(transaction_id),
  adjusted_by    uuid not null references users(user_id),
  reason         text not null,
  old_values     jsonb not null,
  new_values     jsonb not null,
  created_at     timestamptz not null default now()
);

-- Photos taken during a step. The MVP keeps the (small, shrunk) picture in image_data;
-- later you can move pictures to file storage and keep only storage_key.
create table if not exists attachments (
  attachment_id  uuid primary key default gen_random_uuid(),
  facility_id    uuid not null references facilities(facility_id),
  run_id         uuid references runs(run_id),
  transaction_id bigint references transaction_history(transaction_id),
  storage_key    text,
  image_data     text,
  mime_type      text,
  size_bytes     int,
  taken_by       uuid references users(user_id),
  taken_at       timestamptz not null default now()
);
create index if not exists attachments_run_idx on attachments (run_id);
create index if not exists attachments_facility_idx on attachments (facility_id);

-- Per-hospital settings, including the admin screen's saved configuration.
create table if not exists facility_settings (
  facility_id uuid not null references facilities(facility_id),
  setting_key text not null,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (facility_id, setting_key)
);

-- =====================================================================
-- 6. AUDIT LOG  (table 4 of yours, insert-only)
-- =====================================================================
create table if not exists audit_log (
  audit_id      bigint generated always as identity primary key,
  occurred_at   timestamptz not null default now(),
  facility_id   uuid references facilities(facility_id),  -- which hospital the action happened in
  actor_user_id uuid references users(user_id),     -- empty for system actions
  actor_name    text,
  actor_role    text,
  action        text not null,                      -- e.g. 'Created user', 'Edited activity'
  entity_type   text,                               -- e.g. 'users', 'activities'
  entity_id     text,
  before_values jsonb,
  after_values  jsonb,
  detail        text,
  source        text not null default 'app' check (source in ('app','admin','api','system')),
  ip_address    inet
);
create index if not exists audit_time_idx   on audit_log (occurred_at desc);
create index if not exists audit_entity_idx on audit_log (entity_type, entity_id);

drop trigger if exists audit_log_insert_only on audit_log;
create trigger audit_log_insert_only before update or delete on audit_log
  for each row execute function block_changes();

-- =====================================================================
-- 7. KEEP updated_at CURRENT on every table that has one
-- =====================================================================
do $$
declare t text;
begin
  for t in select table_name from information_schema.columns
           where table_schema = 'scp' and column_name = 'updated_at' loop
    execute format('drop trigger if exists %I on scp.%I', t || '_updated_at', t);
    execute format('create trigger %I before update on scp.%I for each row execute function scp.set_updated_at()', t || '_updated_at', t);
  end loop;
end $$;

-- =====================================================================
-- 8. STARTER DATA (edit freely)
-- =====================================================================
insert into roles (code, name, description) values
  ('operator',      'Operator',      'Does the work'),
  ('supervisor',    'Supervisor',    'Assigns work to operators and watches the dashboard'),
  ('administrator', 'Administrator', 'Edits configuration and can correct data')
on conflict (code) do nothing;

insert into permissions (code, category, description) values
  ('run.perform',        'work',   'Start and complete activities'),
  ('stats.view_own',     'work',   'See own productivity'),
  ('assignment.create',  'work',   'Assign work to operators'),
  ('dashboard.view',     'work',   'See the team dashboard'),
  ('user.manage',        'config', 'Create and edit users'),
  ('activity.manage',    'config', 'Create and edit activities and steps'),
  ('department.manage',  'config', 'Create and edit departments and locations'),
  ('settings.manage',    'config', 'Change app settings'),
  ('data.edit',          'data',   'Correct run and transaction data'),
  ('data.delete',        'data',   'Delete data'),
  ('data.export',        'data',   'Export data'),
  ('audit.view',         'data',   'Read the audit log')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.role_id, p.permission_id from roles r join permissions p on
     (r.code = 'operator'      and p.code in ('run.perform','stats.view_own'))
  or (r.code = 'supervisor'    and p.code in ('run.perform','stats.view_own','assignment.create','dashboard.view','data.export'))
  or (r.code = 'administrator')
on conflict do nothing;

-- Placeholder shift times: change them to match your hospital.
insert into shift_definitions (code, name, start_time, end_time) values
  ('DAY',     'Day',     '07:00', '15:30'),
  ('EVENING', 'Evening', '15:00', '23:30'),
  ('NIGHT',   'Night',   '23:00', '07:30')
on conflict (code) do nothing;

insert into units_of_measure (uom_code, description) values
  ('EA','Each'), ('BX','Box'), ('CS','Case'), ('PK','Pack'), ('BG','Bag'), ('RL','Roll'), ('PR','Pair'), ('ST','Set')
on conflict (uom_code) do nothing;

-- Placeholder hospital and the four departments from the app.
insert into facilities (code, name) values ('MAIN', 'Main Hospital') on conflict (code) do nothing;
insert into departments (facility_id, code, name, sort_order)
select f.facility_id, d.code, d.name, d.ord from facilities f
cross join (values ('or','OR / Procedural Area',1), ('nursing','Nursing Department',2), ('linen','Linen Department',3), ('receiving','Receiving',4)) as d(code, name, ord)
where f.code = 'MAIN'
on conflict (facility_id, code) do nothing;

insert into udf_definitions (udf_no, label)
select n, 'UDF ' || n from generate_series(1, 20) n
on conflict (udf_no) do nothing;

-- DEMO ACCOUNTS (for the MVP demo only; delete them or change the PINs before real use).
-- The PIN is never stored: pin_hash = sha256 of  scp|username(lowercase)|pin  (same recipe as the app).
insert into users (employee_id, username, full_name, role_id, home_facility_id, pin_hash, pin_changed_at)
select d.emp, d.uname, d.uname, r.role_id, f.facility_id,
       encode(sha256(convert_to('scp|' || lower(d.uname) || '|' || d.pin, 'UTF8')), 'hex'), now()
from (values ('ADMIN','Admin','administrator','9999'),
             ('E1001','J. Alvarez','operator','1111'),
             ('E1002','M. Chen','operator','2222'),
             ('E1003','S. Patel','supervisor','5678')) as d(emp, uname, rolecode, pin)
join roles r on r.code = d.rolecode
join facilities f on f.code = 'MAIN'
on conflict do nothing;
