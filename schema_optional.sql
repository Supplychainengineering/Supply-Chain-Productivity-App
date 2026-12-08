-- =====================================================================
-- Supply Chain Productivity App: database design v1 (OPTIONAL, growth tables)
-- Run schema_core.sql first. Add these when the matching feature is built.
-- Safe to re-run.
-- =====================================================================
set search_path = scp, public;

-- Fixed list of reasons for skips, corrections, recalls, returns.
create table if not exists reason_codes (
  reason_code_id uuid primary key default gen_random_uuid(),
  code           text not null unique,
  category       text not null check (category in ('skip','adjustment','recall','return','other')),
  description    text not null,
  active         boolean not null default true
);

do $$ begin
  alter table transaction_history add column reason_code_id uuid references reason_codes(reason_code_id);
exception when duplicate_column then null; end $$;

-- Conversion factors for the Item Conversion activity (e.g. 1 case = 12 each).
create table if not exists item_uom_conversions (
  item_id   uuid not null references items(item_id) on delete cascade,
  from_uom  text not null references units_of_measure(uom_code),
  to_uom    text not null references units_of_measure(uom_code),
  factor    numeric(14,4) not null check (factor > 0),
  primary key (item_id, from_uom, to_uom)
);

-- (The attachments table for photos is in schema_core.sql.)

-- Par levels for bins, and the empty-bin scans that create replenishment work.
create table if not exists bins (
  bin_id       uuid primary key default gen_random_uuid(),
  location_id  uuid not null references locations(location_id),
  item_id      uuid not null references items(item_id),
  par_min      numeric(14,3),
  par_max      numeric(14,3),
  uom_code     text references units_of_measure(uom_code),
  active       boolean not null default true,
  unique (location_id, item_id)
);

create table if not exists bin_scan_events (
  event_id     bigint generated always as identity primary key,
  bin_id       uuid not null references bins(bin_id),
  scanned_by   uuid not null references users(user_id),
  scanned_at   timestamptz not null default now(),
  qty_needed   numeric(14,3),
  status       text not null default 'open' check (status in ('open','picked','closed','cancelled')),
  run_id       uuid references runs(run_id)            -- the replenishment run that filled it
);
create index if not exists bin_scan_open_idx on bin_scan_events (status, scanned_at);

-- Purchase orders for Order Putaway (or store only the PO number if SAP stays the source).
create table if not exists purchase_orders (
  po_id        uuid primary key default gen_random_uuid(),
  po_number    text not null unique,
  facility_id  uuid not null references facilities(facility_id),
  vendor       text,
  status       text not null default 'open' check (status in ('open','received','closed','cancelled')),
  ordered_at   timestamptz,
  expected_at  timestamptz,
  created_at   timestamptz not null default now()
);

create table if not exists po_lines (
  po_id          uuid not null references purchase_orders(po_id) on delete cascade,
  line_no        int  not null,
  item_id        uuid not null references items(item_id),
  qty_ordered    numeric(14,3) not null,
  qty_received   numeric(14,3) not null default 0,
  qty_put_away   numeric(14,3) not null default 0,
  uom_code       text references units_of_measure(uom_code),
  primary key (po_id, line_no)
);

-- Clock in and out, to measure productive versus idle time.
create table if not exists time_entries (
  entry_id   uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(user_id),
  shift_id   uuid references shift_definitions(shift_id),
  clock_in   timestamptz not null,
  clock_out  timestamptz,
  source     text not null default 'app' check (source in ('app','import','manual')),
  check (clock_out is null or clock_out > clock_in)
);
create index if not exists time_entries_user_idx on time_entries (user_id, clock_in desc);

-- Every sign-in attempt, successful or not (kept apart from the audit log).
create table if not exists login_events (
  login_id           bigint generated always as identity primary key,
  occurred_at        timestamptz not null default now(),
  user_id            uuid references users(user_id),
  username_attempted text,
  success            boolean not null,
  failure_reason     text,
  ip_address         inet,
  user_agent         text
);
create index if not exists login_events_time_idx on login_events (occurred_at desc);

-- Settings that today live in one JSON blob.
create table if not exists app_settings (
  setting_key  text primary key,
  value        jsonb not null,
  description  text,
  updated_by   uuid references users(user_id),
  updated_at   timestamptz not null default now()
);

-- Records of imports from, or exports to, other systems such as SAP.
create table if not exists integration_sync_log (
  sync_id      bigint generated always as identity primary key,
  system_name  text not null,
  direction    text not null check (direction in ('import','export')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status       text not null default 'running' check (status in ('running','success','failed')),
  rows_read    int,
  rows_written int,
  error_text   text
);

insert into app_settings (setting_key, value, description) values
  ('app_name',         '"Supply Chain Productivity App"', 'Name shown in the app'),
  ('allow_self_start', 'true',                           'Operators may start any activity without an assignment'),
  ('min_pin_length',   '4',                              'Shortest allowed PIN')
on conflict (setting_key) do nothing;

insert into reason_codes (code, category, description) values
  ('SKIP_NA',      'skip',       'Step not applicable'),
  ('SKIP_NO_STOCK','skip',       'No stock available'),
  ('ADJ_ENTRY',    'adjustment', 'Data entry mistake'),
  ('ADJ_TIME',     'adjustment', 'Forgot to scan; time corrected'),
  ('RECALL',       'recall',     'Recalled item removed'),
  ('RETURN',       'return',     'Item returned to storeroom')
on conflict (code) do nothing;
