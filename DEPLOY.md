# Deploying BakeryOps

BakeryOps ships as two deployables from one monorepo:

- **`apps/api`** → **Railway** (Node/Express + Postgres + Redis)
- **`apps/web`** → **Vercel** (Vite/React static SPA + PWA)

Claude Code cannot perform the deploy for you — it requires signing into Railway
and Vercel and clicking through their dashboards. This guide is the exact
click-path. All config files (`railway.json`, `nixpacks.toml`, `Procfile`,
`vercel.json`) and the production-hardened server are already committed.

Deploy the **API first** (the web app needs its URL), then the web, then wire
the two origins together.

> **Environment variables:** every variable is documented in **ENVIRONMENT.md**.
> This guide only names which ones each platform needs.

---

## 0. Prerequisites

- The repo is pushed to GitHub: `https://github.com/melawlah/main-bakeryops`.
- A [Railway](https://railway.app) account (for the API + Postgres + Redis).
- A [Vercel](https://vercel.com) account (for the web app).
- A long random `JWT_SECRET` — generate one: `openssl rand -hex 32`.

---

## 1. Deploy the API to Railway

### 1a. Create the project + backing services
1. Railway → **New Project** → **Deploy from GitHub repo** → select
   `melawlah/main-bakeryops`.
2. In the project, **+ New** → **Database** → **Add PostgreSQL**.
3. **+ New** → **Database** → **Add Redis**.

### 1b. Configure the API service
1. Open the service created from the repo → **Settings**.
2. **Root Directory:** leave it **EMPTY (the repo root)** — do **not** set it to
   `apps/api`. This is essential: with Root Directory = `apps/api`, Railway
   isolates the build context to that subfolder, so the root `workspaces` config
   and `packages/shared` are absent and npm tries to fetch `@bakeryops/shared`
   from the public registry (→ 404). Building from the repo root keeps the whole
   workspace present so it resolves as a local link.
   - The committed **root** `nixpacks.toml` + `railway.json` drive the build:
     `npm install --ignore-scripts` at the root (workspace links resolve), then
     `prisma generate` + `npm run build:api` (`tsc`), then start with
     `prisma migrate deploy` + `node apps/api/dist/index.js`. `railway.json` also
     sets the Nixpacks builder, the `/health` check, and the migrate-then-start
     command.
3. **Build/Start commands:** leave blank — the committed config files drive them.

### 1c. Environment variables (service → Variables)
Set at minimum (see ENVIRONMENT.md for the full list + optional integrations):

| Variable | Value |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (reference the Postgres plugin) |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` (reference the Redis plugin) |
| `JWT_SECRET` | your generated secret |
| `WEB_APP_ORIGIN` | `https://bakeryops.vercel.app` (set now; update in step 3 if the final Vercel URL differs) |
| `APP_URL` | same as `WEB_APP_ORIGIN` |
| `NODE_ENV` | `production` |
| `RESEND_API_KEY` | your Resend key (for invites / password resets) |

Optional (enable the corresponding features): `ANTHROPIC_API_KEY`,
`BAKERY_LAT`/`BAKERY_LNG`/`BAKERY_RADIUS_METRES`, the `VAPID_*` keys, the
`WHATSAPP_*` / `QUICKBOOKS_*` sets, and owner alert mappings.

### 1d. Deploy + verify
1. Trigger a deploy (Railway auto-deploys on push to `main`).
2. **Migrations run automatically** on start (`prisma migrate deploy`). No seed
   runs — see "Data" below.
3. Under **Settings → Networking**, generate a public domain. Note it, e.g.
   `https://main-bakeryops-production.up.railway.app`.
4. Verify: open `https://<railway-domain>/health` → should return
   `{ "status": "ok", "timestamp": "...", "environment": "production" }`.

---

## 2. Deploy the web app to Vercel

1. Vercel → **Add New… → Project** → import `melawlah/main-bakeryops`.
2. **Root Directory:** set to **`apps/web`**.
   - The committed `apps/web/vercel.json` handles install (`cd ../.. && npm
     install`), build (`cd ../.. && npm run build:web`), output (`dist`), SPA
     rewrites to `index.html`, service-worker cache headers, and security
     headers. Framework preset auto-detects as Vite.
3. **Environment Variables:**

   | Variable | Value |
   |---|---|
   | `VITE_API_URL` | the Railway API domain from step 1d, no trailing slash |
   | `VITE_VAPID_PUBLIC_KEY` | your public VAPID key (only if using web push) |

4. **Deploy.** The app comes up at `https://bakeryops.vercel.app` (or the
   project's assigned domain).

---

## 3. Wire the two origins together

Because each side needs the other's URL, reconcile after both exist:

1. **Railway:** confirm `WEB_APP_ORIGIN` (and `APP_URL`) exactly match the final
   Vercel URL (`https://bakeryops.vercel.app`, no trailing slash). Update +
   redeploy the API if they differ — CORS rejects any other origin in
   production.
2. **Vercel:** confirm `VITE_API_URL` matches the Railway domain. `VITE_`
   values are baked in at build time, so **redeploy** the web app after any
   change.
3. Smoke test: load the web app, sign in, confirm API calls succeed (no CORS
   errors in the browser console).

---

## 4. Data — production is never seeded

**The database seed (`prisma/seed.ts`) creates TEST data** (a demo bakery,
sample clients, staff, ingredients, recurring costs). It must **never** run in
production. Safeguards:

- `npm run db:setup` refuses to seed when `NODE_ENV=production`, and otherwise
  only seeds when `SEED_DATABASE=true`.
- The Railway start/release commands run **only** `prisma migrate deploy` — they
  never touch the seed.

Real production data (bakery profile, products, clients, inventory, staff) is
entered through the app UI.

> **First owner account (bootstrap):** the app has no public sign-up — new users
> are invited by an existing owner, so a fresh production DB has no one to log in
> as. Until a dedicated bootstrap command exists (see CLAUDE.md "What to tackle
> next"), create the first owner + bakery once by hand — e.g. connect to the
> Railway Postgres and insert a `Bakery` row and an `OWNER` `User` (bcrypt-hash
> the password), or run a one-off script. Do **not** run the full test seed
> against production to work around this.

---

## 5. Ongoing operations

- **Redeploys:** push to `main` — Railway and Vercel both auto-build. New API
  migrations are applied automatically on each deploy start.
- **New migrations:** create the migration locally (`prisma migrate dev` or a
  hand-written `migration.sql` applied via `prisma migrate deploy`), commit it,
  and push — Railway runs `prisma migrate deploy` on the next deploy.
- **Logs:** Railway service **→ Deployments → Logs** (look for the `[startup]`
  lines); Vercel **→ Deployments → Logs**.
- **Rollback:** both dashboards let you redeploy a previous successful build.

---

## Note on Root Directory (why the two platforms differ)

- **Railway (API): Root Directory = repo root (empty).** The API build needs the
  full npm workspace present so `@bakeryops/shared` resolves as a local link
  rather than a (nonexistent) registry package — so it must build from the root,
  driven by the root `nixpacks.toml` + `railway.json`.
- **Vercel (web): Root Directory = `apps/web`.** Vite bundles `@bakeryops/shared`
  from source, and `apps/web/vercel.json` runs the install from the repo root
  (`cd ../.. && npm install`) so the workspace is still set up. A root-level
  `vercel.json` is also committed if you'd rather set Vercel's Root Directory to
  the repo root instead (build `npm run build:web`, output `apps/web/dist`).
