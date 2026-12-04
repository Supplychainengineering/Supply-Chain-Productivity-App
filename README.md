# Supply Chain Productivity App

Two web pages that share one database:

| File | Who uses it | What it does |
|---|---|---|
| `index.html` | Operators and supervisors | Do and assign work, see stats |
| `admin.html` | Administrators | Create users, set up activities and departments, change app settings, correct run data |
| `shared.js`, `styles.css` | (both pages) | Shared code and look |
| `config.js` | You edit this once | Connects both pages to your database |
| `supabase-setup.sql` | You run this once | Creates the database tables and the first Admin |

Changes an administrator makes on `admin.html` reach everyone using `index.html` within about five seconds, with no reload.

## Building activities from steps

On `admin.html`, open *Configuration*, then *Activities*, then *Edit* on any activity (or *Add activity*). Under **Steps**, pick from the step pool and use the arrows to set the order. Available steps: press a button, scan QR / barcode, type text, type a number, take a photo, choose an option, checklist. Use *Preview as a worker* to try the flow before saving. Run records keep every step's answer and how long it took; photos are stored in their own table and open from *Run data & audit*.

## One-time setup

1. **Create the database.** Sign up at supabase.com (free), choose *New project*, and wait for it to finish starting.
2. **Run the setup script.** In the project, open *SQL Editor*, then *New query*. Open `supabase-setup.sql` (safe to run again later; it now also creates a `photos` table), change `482915` to the PIN you want for the first administrator, paste the whole file into the editor, and click *Run*.
3. **Copy your connection details.** Go to *Project Settings*, then *API*. Copy the *Project URL* and the *anon public* key.
4. **Paste them into `config.js`** (between the quotation marks) and save the file.
5. **Upload every file** in this folder to your GitHub repository (*Add file*, *Upload files*, *Commit changes*). The repository root must contain `index.html`, `admin.html`, `shared.js`, `styles.css` and `config.js`.
6. **Open `admin.html`** on your site, for example `https://YOUR-NAME.github.io/Supply-Chain-Productivity-App/admin.html`. Sign in as `Admin` with the PIN you chose, open *Configuration*, then *Users*, and create your people.
7. Staff open `index.html` (the main link) and sign in with the name and PIN you gave them.

If `config.js` is left blank, the app runs in **demo mode**: it works, but each browser keeps its own data and nothing syncs between devices.

## Read this before using real employee data

- The access rules in `supabase-setup.sql` are for a **pilot**. Anyone who has the site address and technical knowledge could read or change the data, because people sign in with this app's own name and PIN screen rather than with Supabase accounts.
- PINs are stored as one-way hashes, not as readable PINs. Four-digit PINs can still be guessed, so use six or more (Configuration, then App settings, then Minimum PIN length).
- Before real staff data goes in, add proper authentication and row-level security, and ask your IT and compliance team to review it.
- Do not store patient information in this app.
