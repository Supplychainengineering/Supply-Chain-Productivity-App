# Supply Chain Productivity App — Vercel + Neon version (MVP demo)

Static pages plus one small server function that stores data in a free Neon Postgres database.

| File | What it is |
|---|---|
| `index.html` | Operators and supervisors |
| `admin.html` | Administrators (users, activities and steps, departments, settings, run data) |
| `shared.js`, `styles.css` | Shared code and look |
| `config.js` | Points the pages at the server function (`/api/db`). No keys needed. |
| `api/db.js` | The server function. Talks to the database; the database address never reaches the browser. |
| `package.json` | Tells Vercel to install the Neon database driver |

## Deploy (about 10 minutes, all in the browser)

1. **Put the files in your GitHub repo.** Upload everything in this folder, keeping the `api` folder (drag the whole folder in, or use *Add file > Create new file*, type `api/db.js` as the name and paste the contents). Replace the old files.
2. **Create the Vercel project.** Go to vercel.com, sign in with GitHub, click *Add New > Project*, pick your repo, leave every setting as it is, and click *Deploy*. The pages load, but the app can't save anything yet.
3. **Add the database.** In the Vercel project, open the *Storage* tab, choose *Neon* (or *Create Database > Neon*), pick the **free** plan, and connect it to this project. Vercel adds the `DATABASE_URL` setting for you.
4. **Redeploy once.** *Deployments*, click the three dots on the latest one, then *Redeploy*. This lets the app see the new database setting.
5. **Open your Vercel link.** Staff use the main link. Administrators open the same link followed by `/admin.html`.

On the first request the function creates the tables and adds four demo accounts. The login screen's *Show demo accounts* link lists them.

| Name | Role | PIN |
|---|---|---|
| Admin | Administrator | 9999 |
| J. Alvarez | Operator | 1111 |
| M. Chen | Operator | 2222 |
| S. Patel | Supervisor | 5678 |

## Optional settings (Vercel > Settings > Environment Variables, then redeploy)

- `ADMIN_PIN`: the first Admin's PIN instead of 9999. Only applies when the database is first created.
- `SEED_DEMO_USERS`: set to `0` to create only the Admin and no demo people.

## Starting over

In the Neon dashboard, open the SQL editor and run `drop table users, logs, assignments, audit, settings, photos;`. The next request recreates everything with fresh demo data.

## Read this before showing it around

- **This is demo-grade.** Anyone with the link can use the server function, and PINs are checked in the browser. Use made-up data only. Real use needs server-side sign-in and permissions in `api/db.js`.
- **Vercel's free Hobby plan is for non-commercial personal use.** A demo is probably fine, but check with your IT team before anything beyond that.
- **Scanning is simulated.** The scan button records a scan; there is no camera scanning yet.
- The first request after a quiet period can take a few seconds while the free database wakes up.
