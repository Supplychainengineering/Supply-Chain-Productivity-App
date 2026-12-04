-- =====================================================================
-- Supply Chain Productivity App — database setup (run once)
--
-- HOW TO RUN: Supabase dashboard -> SQL Editor -> New query -> paste this
-- whole file -> Run.
--
-- BEFORE YOU RUN: change 482915 near the bottom to the PIN you want for the
-- first administrator (digits only, at least 4). Keep the name "Admin".
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- One table per kind of record. Each row keeps the whole record as JSON.
create table if not exists public.users       (id text primary key, data jsonb not null, created_at timestamptz not null default now());
create table if not exists public.logs        (id text primary key, data jsonb not null, created_at timestamptz not null default now());
create table if not exists public.assignments (id text primary key, data jsonb not null, created_at timestamptz not null default now());
create table if not exists public.audit       (id text primary key, data jsonb not null, created_at timestamptz not null default now());
create table if not exists public.settings    (id text primary key, data jsonb not null, created_at timestamptz not null default now());
-- Photos taken during a run are kept here, apart from the run records.
create table if not exists public.photos      (id text primary key, data jsonb not null, created_at timestamptz not null default now());

-- PROTOTYPE ACCESS RULES.
-- These let anyone who has the site address read and change the data, because
-- the app signs people in with its own name + PIN screen rather than with
-- Supabase accounts. That is fine for a pilot with test data. Before real
-- employee data goes in, replace these with proper Supabase Auth and
-- row-level-security rules.
alter table public.users       enable row level security;
alter table public.logs        enable row level security;
alter table public.assignments enable row level security;
alter table public.audit       enable row level security;
alter table public.settings    enable row level security;
alter table public.photos      enable row level security;

drop policy if exists "prototype open access" on public.users;
drop policy if exists "prototype open access" on public.logs;
drop policy if exists "prototype open access" on public.assignments;
drop policy if exists "prototype open access" on public.audit;
drop policy if exists "prototype open access" on public.settings;
drop policy if exists "prototype open access" on public.photos;

create policy "prototype open access" on public.users       for all to anon using (true) with check (true);
create policy "prototype open access" on public.logs        for all to anon using (true) with check (true);
create policy "prototype open access" on public.assignments for all to anon using (true) with check (true);
create policy "prototype open access" on public.audit       for all to anon using (true) with check (true);
create policy "prototype open access" on public.settings    for all to anon using (true) with check (true);
create policy "prototype open access" on public.photos      for all to anon using (true) with check (true);

-- First administrator. Sign in at admin.html as  Admin  with the PIN below,
-- then create your real users on the Configuration > Users screen.
-- (The app stores a one-way hash of the PIN, not the PIN itself.)
insert into public.users (id, data)
values (
  'u_admin',
  jsonb_build_object(
    'id',      'u_admin',
    'name',    'Admin',
    'role',    'admin',
    'active',  true,
    'pinHash', encode(extensions.digest('scp|admin|482915', 'sha256'), 'hex')
  )
)
on conflict (id) do nothing;
