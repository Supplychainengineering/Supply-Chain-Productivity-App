-- OPTIONAL. Removes the six tables the first version of the demo used (they sit in the "public" schema).
-- The new app does not use them. Run this once in the Neon SQL Editor if you want a clean database.
-- Your new tables (schema "scp") are not touched.
drop table if exists public.users, public.logs, public.assignments, public.audit, public.settings, public.photos;
