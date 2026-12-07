/* =====================================================================
   config.js — tells the pages where the shared database lives.

   VERCEL + NEON (this folder's setup): leave API as "/api/db".
   The server function api/db.js talks to the database, so no keys go here.

   DEMO MODE (no server): set API to "" and leave the Supabase fields blank.
   The app still works, but each browser keeps its own data.
   ===================================================================== */
window.SCP_CONFIG = {
  API: "/api/db",
  SUPABASE_URL: "",       // only used if API is blank
  SUPABASE_ANON_KEY: ""
};
