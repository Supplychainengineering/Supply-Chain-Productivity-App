# Supply Chain Productivity App — Vercel + Neon version (MVP demo)

Static pages plus one small server function that stores data in a free Neon Postgres database (relational tables, one set of data per hospital).

| File | What it is |
|---|---|
| `index.html` | Operators and supervisors |
| `admin.html` | Administrators (users, activities and steps, departments, settings, run data) |
| `shared.js`, `styles.css` | Shared code and look |
| `config.js` | Points the pages at the server function (`/api/db`). No keys needed. |
| `api/db.js` | The server function. Talks to the database; the database address never reaches the browser. |
| `package.json` | Tells Vercel to install the Neon database driver |
| `vendor/` | The scanning and QR-drawing libraries |
| `database/` | The SQL that builds the tables (run it in Neon, Vercel does not use it) |

## Deploy (about 15 minutes, all in the browser)

1. **Put the files in your GitHub repo.** Upload everything in this folder, keeping the `api` and `database` folders. Replace the old files.
2. **Add the database tables (one time).** In the Neon dashboard open *SQL Editor*, paste the whole of `database/schema_core.sql`, and click *Run*. Then, if you want the extra growth tables, do the same with `database/schema_optional.sql`. This also creates one hospital (code `MAIN`), the four departments and the four demo accounts. (Optional: run `database/start_fresh_cleanup.sql` to remove the old tables from the first version.)
3. **Create the Vercel project** (skip if you already have it). Sign in at vercel.com with GitHub, *Add New > Project*, pick your repo, leave every setting as it is, *Deploy*.
4. **Connect Neon** (skip if already done). In the Vercel project open *Storage*, choose *Neon*, pick the **free** plan and connect it to this project. Vercel adds the `DATABASE_URL` setting.
5. **Redeploy once** (*Deployments*, three dots, *Redeploy*), then open your Vercel link. Staff use the main link; administrators add `/admin.html`.

| Name | Role | PIN |
|---|---|---|
| Admin | Administrator | 9999 |
| J. Alvarez | Operator | 1111 |
| M. Chen | Operator | 2222 |
| S. Patel | Supervisor | 5678 |

## Camera scanning

Workers scan with the phone camera (html5-qrcode, kept in the `vendor` folder, so nothing is downloaded at run time). The first time, the phone asks to use the camera: tap **Allow**. The page must be https, which your Vercel link already is. If a scan will not read, there is a box to type the code and a "test scan" link.

Location QR codes: in the admin site open *Configuration > QR codes*, print the page, and stick a code at each place. The app records exactly the text under each code (for example `Storeroom · B1`). Barcodes supported: Code 128, Code 39, Code 93, EAN-13, EAN-8, UPC-A, UPC-E, ITF, Codabar, Data Matrix and QR.

## Hospitals

Every user belongs to one hospital, and the sign-in screens show a hospital choice when more than one exists. To add a hospital, run in the Neon SQL Editor:

```sql
insert into scp.facilities (code, name) values ('EAST', 'East Hospital');
```

Then create that hospital's departments and users (departments appear automatically the first time an administrator of that hospital opens the admin site; the first administrator needs one `insert into scp.users` row, copied from the demo Admin row in `schema_core.sql` with the new hospital's code).

## Where things are stored

| App screen | Table |
|---|---|
| Users | `scp.users` (with role, shift, hire date, email, UDF1-20) |
| Activities and their steps | `scp.activities`, `scp.activity_versions`, `scp.activity_steps` |
| Every completed run | `scp.runs` |
| Every step of every run (the transaction history) | `scp.transaction_history` |
| Assignments | `scp.assignments` |
| Audit log (insert-only) | `scp.audit_log` |
| Photos | `scp.attachments` |

## Read this before showing it around

- **This is demo-grade.** Anyone with the link can use the server function, and PINs are checked in the browser. Use made-up data only. Real use needs server-side sign-in and permissions in `api/db.js`.
- **Vercel's free Hobby plan is for non-commercial personal use.** A demo is probably fine, but check with your IT team before anything beyond that.
- **Camera scanning needs a real phone test.** It is tested with a simulated camera feed, not yet with real lighting, focus and printed labels.
- The first request after a quiet period can take a few seconds while the free database wakes up.
