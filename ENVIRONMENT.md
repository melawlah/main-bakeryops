# Environment variables

Complete reference for every environment variable BakeryOps reads, grouped by
service and criticality. See **DEPLOY.md** for where to set them (Railway for
the API, Vercel for the web app).

- **Secret?** — never commit; store only in the platform's secret manager.
- **Local dev** lives in `apps/api/.env` and `apps/web/.env` (both gitignored;
  copy from the respective `.env.example`).

---

## apps/api (Railway)

### Required — the API refuses to start without these

The process fails fast at boot (`index.ts`) with a clear message listing any
that are missing.

| Variable | Secret | Description |
|---|---|---|
| `DATABASE_URL` | ✅ | Postgres connection string. On Railway, add the **Postgres** plugin and reference its `DATABASE_URL`. |
| `JWT_SECRET` | ✅ | Signing key for auth tokens. Use a long random string (`openssl rand -hex 32`). |
| `REDIS_URL` | ✅ | Redis connection string for the BullMQ shift-notification queue/worker. On Railway, add the **Redis** plugin and reference its `REDIS_URL`. |
| `WEB_APP_ORIGIN` | ➖ | The deployed web origin, no trailing slash (e.g. `https://bakeryops.vercel.app`). This is the **only** allowed CORS origin in production; localhost is auto-allowed **only** when `NODE_ENV !== production`. |

### Server / core

| Variable | Secret | Default | Description |
|---|---|---|---|
| `NODE_ENV` | ➖ | `development` | Set to `production` on Railway. Controls CORS localhost allow-listing and log/behaviour. |
| `PORT` | ➖ | `4000` | Railway injects this automatically — do not hardcode. |
| `RATE_LIMIT_WINDOW_MS` | ➖ | `900000` (15 min) | Global rate-limit window. |
| `RATE_LIMIT_MAX_REQUESTS` | ➖ | `2000` | Max requests per window per IP. |

### Auth / tokens

| Variable | Secret | Default | Description |
|---|---|---|---|
| `JWT_EXPIRES_IN` | ➖ | `24h` | Standard token lifetime. |
| `JWT_REMEMBER_ME_EXPIRES_IN` | ➖ | `7d` | "Remember me" token lifetime. |
| `SESSION_SECRET` | ✅ | — | Reserved; not yet used. |

### Email (Resend)

Optional at boot (the app starts without them; email calls fail gracefully),
but required for invites / password-reset emails to actually send.

| Variable | Secret | Default | Description |
|---|---|---|---|
| `RESEND_API_KEY` | ✅ | — | Resend API key. |
| `RESEND_FROM_EMAIL` | ➖ | `onboarding@resend.dev` | Verified sender. The default only delivers to the account's own address — set a verified domain sender in production. |
| `APP_URL` | ➖ | — | Base URL used in email links (set to the web origin, e.g. `https://bakeryops.vercel.app`). |

### AI reporting (Anthropic) — optional, graceful fallback

| Variable | Secret | Default | Description |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | ✅ | — | Enables the reporting page's AI narrative + inventory-threshold suggestions. Without it (or without credits) the page uses a computed fallback. |
| `ANTHROPIC_MODEL` | ➖ | `claude-sonnet-5` | Model id override. |

### Geolocation (staff clock-in range check) — optional

| Variable | Secret | Description |
|---|---|---|
| `BAKERY_LAT` | ➖ | Bakery latitude (900 Hanwell Road: `45.9517003`). Unset → range checks are skipped (clock-in still allowed). |
| `BAKERY_LNG` | ➖ | Bakery longitude (`-66.6857648`). |
| `BAKERY_RADIUS_METRES` | ➖ | Allowed clock-in radius in metres (e.g. `200`). |

### WhatsApp (Meta / Twilio) — optional, no-ops while placeholders

| Variable | Secret | Description |
|---|---|---|
| `WHATSAPP_VERIFY_TOKEN` | ✅ | Shared secret for the `/webhooks/whatsapp` GET handshake. |
| `WHATSAPP_SECRET` | ✅ | App secret for HMAC-verifying inbound webhook signatures. |
| `WHATSAPP_ACCESS_TOKEN` | ✅ | Meta WhatsApp Business API token. While it starts with `placeholder`, outbound sends + signature enforcement are skipped (inbound parsing still runs). |
| `WHATSAPP_PHONE_NUMBER_ID` | ➖ | Meta phone number id. |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | ➖ | Meta business account id. |
| `WHATSAPP_FROM_NUMBER` | ➖ | Sending number. |
| `TWILIO_ACCOUNT_SID` | ✅ | Twilio SID (alternative transport, scaffolded). |
| `TWILIO_AUTH_TOKEN` | ✅ | Twilio auth token. |

### Web push (VAPID) — optional

| Variable | Secret | Description |
|---|---|---|
| `VAPID_PUBLIC_KEY` | ➖ | Public VAPID key. Generate: `node -e "console.log(require('web-push').generateVAPIDKeys())"`. Mirror the public half into the web app's `VITE_VAPID_PUBLIC_KEY`. |
| `VAPID_PRIVATE_KEY` | ✅ | Private VAPID key. |
| `VAPID_EMAIL` | ➖ | `mailto:` contact for push service. |

### Owner alert routing — optional

| Variable | Secret | Description |
|---|---|---|
| `FUNMILOLA_EMAIL` / `FUNMILOLA_WHATSAPP` | ➖ | Owner login email → personal WhatsApp for critical alerts. |
| `MOLOLUWA_EMAIL` / `MOLOLUWA_WHATSAPP` | ➖ | Second owner mapping. |

### QuickBooks Online — optional, no-ops while placeholders

`QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET` (✅ secrets),
`QUICKBOOKS_REDIRECT_URI`, `QUICKBOOKS_ENVIRONMENT` (`sandbox`/`production`),
and the four API URLs (`QUICKBOOKS_SANDBOX_BASE_URL`,
`QUICKBOOKS_PRODUCTION_BASE_URL`, `QUICKBOOKS_AUTH_URL`,
`QUICKBOOKS_TOKEN_URL`). The redirect URI must exactly match the Intuit app
config and point at the deployed API's callback route.

### Database setup (local only)

| Variable | Description |
|---|---|
| `SEED_DATABASE` | Set to `true` to let `npm run db:setup` load **test** data locally. Ignored in production — the seed never runs when `NODE_ENV=production`. |

---

## apps/web (Vercel)

Vite exposes only variables prefixed `VITE_` to the client bundle. Set these in
the Vercel project (Production + Preview).

| Variable | Secret | Description |
|---|---|---|
| `VITE_API_URL` | ➖ | Base URL of the deployed API, no trailing slash (e.g. `https://<service>.up.railway.app`). |
| `VITE_VAPID_PUBLIC_KEY` | ➖ | Public VAPID key (mirrors the API's `VAPID_PUBLIC_KEY`) for web-push subscription. |

> Client env vars are **not secret** — anything shipped to the browser is
> public. Never put an API key or private VAPID key in a `VITE_`-prefixed var.
