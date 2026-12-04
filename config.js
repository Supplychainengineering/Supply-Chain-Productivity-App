/* =====================================================================
   config.js — connects the app to your shared database (Supabase).

   1. Create a free project at supabase.com
   2. Run supabase-setup.sql in the project's SQL Editor
   3. Paste your Project URL and anon public key below
      (Supabase dashboard → Project Settings → API)

   Leave both blank to run in DEMO MODE: the app still works, but data is
   stored only in each browser, so changes do NOT sync between devices.
   ===================================================================== */
window.SCP_CONFIG = {
  SUPABASE_URL: "",       // e.g. "https://abcdxyzcompany.supabase.co"
  SUPABASE_ANON_KEY: ""   // the long "anon public" key
};
