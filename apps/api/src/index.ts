import 'dotenv/config'
import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import { ordersRouter } from './modules/orders/index.js'
import { clientsRouter } from './modules/clients/index.js'
import { productsRouter } from './modules/products/index.js'
import { authRouter, requireAuth, requireOwner, requireRole } from './modules/auth/index.js'
import { dashboardRouter } from './modules/dashboard/index.js'
import { inventoryRouter } from './modules/inventory/index.js'
import { costsRouter, reportingRouter } from './modules/reporting/index.js'
import { productionRouter } from './modules/production/index.js'
import { bakeryRouter } from './modules/bakery/index.js'
import { staffRouter, sopRouter } from './modules/staff/index.js'
import { whatsappRouter, whatsappWebhookRouter } from './modules/whatsapp/index.js'
import { notificationsRouter, notificationsPublicRouter } from './modules/notifications/index.js'
import { quickbooksRouter, quickbooksPublicRouter } from './modules/quickbooks/index.js'
// Importing the worker registers + starts the BullMQ shift-notification worker.
import { shiftNotificationWorker } from './workers/shiftNotifications.worker.js'
import { redisStatus } from './lib/redis.js'

// --- Environment ---
// Fail fast at boot if any critical env var is missing, with one clear message
// listing all of them at once (better than crashing one-at-a-time at first
// use). In production a missing DATABASE_URL / JWT_SECRET / REDIS_URL would
// otherwise blow up deep inside Prisma, JWT signing, or the BullMQ worker —
// catch it here instead. WEB_APP_ORIGIN is required too (CORS reads it below).
// TODO: Replace with a validated env schema (e.g. zod) as more vars appear.
const REQUIRED_ENV_VARS = ['DATABASE_URL', 'JWT_SECRET', 'REDIS_URL', 'WEB_APP_ORIGIN'] as const
const missingEnv = REQUIRED_ENV_VARS.filter((name) => !process.env[name])
if (missingEnv.length > 0) {
  console.error(
    `[startup] Missing required environment variable(s): ${missingEnv.join(', ')}. ` +
      `Set them in the deployment environment (see ENVIRONMENT.md), or copy ` +
      `apps/api/.env.example to .env for local development.`,
  )
  process.exit(1)
}

const NODE_ENV = process.env.NODE_ENV ?? 'development'
const IS_PRODUCTION = NODE_ENV === 'production'
const PORT = Number(process.env.PORT) || 4000
const WEB_APP_ORIGIN = process.env.WEB_APP_ORIGIN as string

console.log('[startup] BakeryOps API starting')
console.log(`[startup] environment: ${NODE_ENV}`)
console.log(`[startup] port: ${PORT}`)
console.log(`[startup] web app origin (CORS): ${WEB_APP_ORIGIN}`)

const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000
const RATE_LIMIT_MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 100

const app = express()

// --- Security middleware ---
// Sets a broad set of protective HTTP headers (CSP, HSTS, X-Frame-Options, etc).
app.use(helmet())

// Restrictive CORS: only an allow-listed origin may call this API. Never
// set origin: '*' — credentials and cookies must not be exposed
// cross-origin to arbitrary callers.
//
// Vite picks the first free port starting at 5173, so a stale process
// holding an earlier port silently bumps the dev server to 5174, 5175,
// etc — a single hardcoded WEB_APP_ORIGIN breaks CORS every time that
// happens (this has actually happened in this project's own dev history).
// The fixed localhost ports are dev-only conveniences and are therefore
// only allow-listed when NODE_ENV !== 'production'; in production the sole
// allowed origin is WEB_APP_ORIGIN (fail-fast-required above), so a
// deployed API never accepts requests from localhost.
const allowedOrigins = [
  WEB_APP_ORIGIN,
  ...(IS_PRODUCTION
    ? []
    : ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175']),
].filter(Boolean)

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true)
      } else {
        callback(new Error('Not allowed by CORS'))
      }
    },
    credentials: true,
  }),
)

// Basic rate limiter applied to every route to protect against abuse.
// TODO: Tune per-route limits once auth exists — e.g. a stricter limiter on
// login/password-reset endpoints than on general read endpoints.
const globalRateLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  limit: RATE_LIMIT_MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
})
app.use(globalRateLimiter)

app.use(express.json())

// --- Routes ---
// Unprotected itself — GET /me is the only route inside that needs a
// session, and it applies requireAuth directly (see auth.routes.ts) since
// login/forgot-password/reset-password must stay reachable without one.
app.use('/api/auth', authRouter)

// requireAuth here covers every method/path under each prefix. A few
// specific routes need more than "authenticated" — requireOwner is
// applied per-route inside clients.routes.ts/products.routes.ts (DELETE
// on both, PATCH .../prices on products) since app-level middleware can't
// target a single route within a mounted router.
// TODO: replace SEEDED_BAKERY_ID (orders/clients/products routes) with
// req.user.bakeryId now that req.user is real — see each module's TODO.
// Orders stay open to ALL authenticated staff (staff need them for packing) —
// the orders service sanitizes financial + contact fields for the STAFF role
// (see orders.service.ts sanitizeOrderForStaff).
app.use('/api/orders', requireAuth, ordersRouter)
// Clients are OWNER/ADMIN-only (staff never see client contact/financial data)
// — gated at the mount so every route/method is covered. The extra per-route
// requireOwner on DELETE inside clients.routes.ts still applies (stricter).
app.use('/api/clients', requireAuth, requireRole('OWNER', 'ADMIN'), clientsRouter)
app.use('/api/products', requireAuth, productsRouter)

// dashboardRouter applies requireAuth + requireRole('OWNER','ADMIN') per-route
// internally (see dashboard.routes.ts) rather than at the mount point — the
// dashboard is a financial/ops overview, owners and admins only.
app.use('/api/dashboard', dashboardRouter)

// Inventory is OWNER/ADMIN-only (staff don't manage stock) — gated at the
// mount so every route/method is covered. The extra per-route requireOwner on
// DELETE / PATCH .../threshold inside inventory.routes.ts still applies.
app.use('/api/inventory', requireAuth, requireRole('OWNER', 'ADMIN'), inventoryRouter)

// Every route in costsRouter needs owner-level access (unlike inventory's
// mixed per-route pattern) — "only owners manage costs" per the brief — so
// requireOwner is applied here at the mount point rather than per-route.
// OWNER/ADMIN so admins can edit the weekly P&L operating costs; the
// /recurring and /populate routes inside carry an extra per-route
// requireOwner (recurring cost management is owner-only per the brief).
app.use('/api/costs', requireAuth, requireRole('OWNER', 'ADMIN'), costsRouter)

// requireAuth at the mount point covers every production route. Only the
// run-completion route needs more (Owner/Admin, since it deducts stock) —
// applied per-route inside production.routes.ts via requireRole, same
// pattern as inventory's per-route requireOwner.
app.use('/api/production', requireAuth, productionRouter)

// Bakery/Settings is OWNER-only across every route (name, currency, labour
// rate) — gated at the mount point. The web Settings page is already
// owner-gated; this makes the API enforce it too.
app.use('/api/bakery', requireAuth, requireOwner, bakeryRouter)

// requireAuth at the mount point; schedule/shift/SOP *mutations* are
// additionally gated with requireRole('OWNER','ADMIN') (SOP delete is
// owner-only) per-route inside the routers. Clock in/out and availability
// responses are open to any authenticated staff member.
app.use('/api/staff', requireAuth, staffRouter)
app.use('/api/sops', requireAuth, sopRouter)

// Weekly reporting is owner/admin-only across every route (revenue, AI
// analysis, emailing owners) — gated at the mount point.
app.use('/api/reporting', requireAuth, requireRole('OWNER', 'ADMIN'), reportingRouter)

// WhatsApp webhook — Meta calls these directly with no auth header, so it
// mounts WITHOUT requireAuth (verification + signature handling live inside).
// It's a public-facing endpoint; keep it before the authenticated API routes.
app.use('/webhooks/whatsapp', whatsappWebhookRouter)

// WhatsApp API surface (message review, send) — authenticated; /send is
// additionally owner-gated per-route inside the router.
// Excludes DRIVER: inbound messages carry customer phone numbers and free-text
// bodies, and a driver's remit is the delivery run only. Staff keep access
// because the Orders "Needs review" queue is built from these.
app.use('/api/whatsapp', requireAuth, requireRole('OWNER', 'ADMIN', 'STAFF'), whatsappRouter)

// Notifications: the vapid-key route is public (browsers fetch it before
// subscribing); subscription management applies requireAuth per-route.
app.use('/api/notifications', notificationsPublicRouter)
app.use('/api/notifications', notificationsRouter)

// QuickBooks: /callback is public (Intuit redirects here after OAuth with no
// auth header — the signed `state` carries the bakeryId); every other route is
// OWNER-only, gated at the mount point (the per-route requireOwner inside the
// router is now redundant but harmless).
app.use('/api/quickbooks', quickbooksPublicRouter)
app.use('/api/quickbooks', requireAuth, requireOwner, quickbooksRouter)

// TODO: Mount the remaining module routers here as each domain is (re)built
// on top of Prisma. WhatsApp and QuickBooks modules were removed during
// the 2026-07-15 rebuild's cleanup pass and will be re-added for real —
// see CLAUDE.md.
//   app.use('/api/whatsapp', requireAuth, whatsappRouter)
//   app.use('/webhooks/whatsapp', whatsappWebhookRouter)
//   app.use('/integrations/quickbooks', requireAuth, quickbooksRouter)
//   app.use('/api/production', requireAuth, productionRouter)
//   app.use('/api/invoicing', requireAuth, invoicingRouter)
//   app.use('/api/notifications', requireAuth, notificationsRouter)
//   app.use('/api/staff-scheduling', requireAuth, staffSchedulingRouter)

// Health check — used by Railway (railway.json healthcheckPath) and any
// external uptime monitor. Kept intentionally dependency-free (no DB/Redis
// round-trip) so it stays fast and can't be dragged down by a slow backing
// service; it reports only that the HTTP process is up.
app.get('/health', (_req: Request, res: Response) => {
  // `redis` is reported because an unreachable Redis is otherwise invisible from
  // outside the container — it silently stopped every shift notification from
  // being scheduled in production. Expect "ready" on both connections; anything
  // else (connecting / reconnecting / end) means REDIS_URL is wrong or the
  // Redis service isn't linked. Status only, no credentials.
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: NODE_ENV,
    redis: redisStatus(),
  })
})

// --- 404 handler ---
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' })
})

// --- Central error handler ---
// Every route/module handler must still wrap its own async logic in
// try/catch and call next(err) on failure — this only guarantees a
// consistent, non-leaky response shape once an error reaches here.
// TODO: Replace with structured logging (and error reporting, e.g. Sentry)
// once observability is set up. Never send err.stack or raw error messages
// to the client in production — they can leak internals.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err)
  res.status(500).json({ error: 'Internal server error' })
})

app.listen(PORT, () => {
  console.log(`[startup] BakeryOps API listening on port ${PORT} (${NODE_ENV})`)
  console.log('[startup] shift-notification worker running')
})

// Graceful shutdown — drain the BullMQ worker so in-flight jobs finish.
async function shutdown() {
  try {
    await shiftNotificationWorker.close()
  } catch (err) {
    console.error('[shutdown] worker close failed', err)
  }
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
