# Bakery Ops — Project Summary

Single-tenant-for-now SaaS scaffold for **Wazobia Bakery**, a wholesale
bread distributor. (The scaffold's models still support multiple bakeries
and both `retail`/`wholesale` portal variants, but the only real, seeded
bakery today is wholesale-only.) This document summarizes what was built,
every decision made, every `TODO:` left in the code, and what to tackle
next. It's updated at the end of each work session rather than kept
per-session, so treat it as the current source of truth, not a changelog.

## 2026-08-12 session (part 30): owner/admin order editing; manually-entered orders auto-confirm

### Edit an unfulfilled order (task 1)
`PATCH /api/orders/:id` (owner/admin) replaces an order's items and notes, with
`NewOrderDrawer` reused in edit mode (`order` prop → pre-filled, title "Edit
order", button "Save changes", client locked).

**The brief's `UpdateOrderDTO` was not used as written.** It accepted `name` and
`unitPrice` per item, i.e. it let the caller set its own prices — the exact thing
`CreateOrderDTO` has always refused (see its own comment: the create DTO
deliberately isn't `Omit<OrderItem,…>` for this reason). An edit endpoint that
accepts prices is a bigger hole than a create one, since it can rewrite an
existing order's value. `UpdateOrderDTO.items` is therefore
`CreateOrderItemInput[]` (productId + quantity), and a new shared
`resolveOrderItems()` re-resolves name/price/currency from Product/ProductPrice
for **both** create and update. Verified: a PATCH carrying
`unitPrice: 0.01, name: "Free Bread"` stored $4.50 and "Agege Bread".

**Delivered quantities survive an edit.** The brief's `deleteMany` +
`createMany` would have wiped `deliveredQuantity`/`deliveredTotal`/`deliveredAt`/
`deliveredById` while leaving a **stale `deliveredAmount`** on the order — and
that field is what QuickBooks invoices against (part 24) and what the weekly COGS
now reads (part 29), so it would have been a live money bug. Delivered quantities
are carried across the edit keyed by product, and `deliveredAmount` /
`hasDeliveryVariance` are recomputed from what survives (null when nothing was
recorded). Delivered quantities are recordable from CONFIRMED onwards, so this is
reachable, not theoretical.

Guards (all verified): FULFILLED/CANCELLED **400**, invoiced order **400** (same
rule as delete), empty items **400**, quantity < 1 **400**, unknown product
**400**, STAFF **403**. The client is not editable — moving an order between
clients would silently rewrite whose revenue it is. `PATCH /:id` does not shadow
`/:id/status` or `/:id/delivered` (Express `:id` matches one segment; re-checked
live).

### Manually-entered orders auto-confirm (task 2)
`create()` now sets `CONFIRMED` when `channel === 'manual'`, else `PENDING`.

**This needed a second change the brief didn't mention, or it would have done
nothing.** `NewOrderDrawer` derived the order's channel from the *client*
(`selectedClient.channel`), and **not one seeded client is on the 'manual'
channel** — all 8 are whatsapp/sms. So a typed-in order was recorded as a
whatsapp order and auto-confirm would essentially never have fired. `channel`
records how an order *arrived*, and an order typed into that form arrived
manually, so the drawer now always sends `'manual'`; the client's own channel is
shown as informational copy ("Usually orders via whatsapp"). Genuinely parsed
inbound orders are created by `whatsapp.service` with `channel: 'whatsapp'` and
still land in PENDING — that path is untouched.
**Consequence**: an order created from the WhatsApp review drawer is now manual +
CONFIRMED. That seems right (a human read the message and chose to create it),
and provenance is still recorded by the message's `parsedOrderId` link.

The success toast reads the returned status rather than assuming, so it says
"Order confirmed" for the manual path without lying if an order ever lands
PENDING.

### Verified
- All three workspaces `tsc --noEmit` clean; both apps build; the part-26
  timezone regression still passes under `TZ=UTC` and `TZ=America/Moncton`.
- **Auto-confirm**: manual channel → **CONFIRMED**; whatsapp channel →
  **PENDING**; a manual order for a *whatsapp client* → **CONFIRMED** with
  `channel: manual`.
- **Edit**: 10 → 20 units plus a second product recomputed the total to $102
  (90 + 12) with per-item totals agreeing; notes updated; price tampering
  ignored; after recording 15 delivered of 20 then editing the order to 25, the
  delivered 15 was preserved, `deliveredTotal` 67.5, `deliveredAmount` 67.5,
  variance `true`, `totalAmount` 112.5.
- Local dev DB reseeded pristine; Redis queue keys cleared.
- **Not verified in a browser** — the Chrome extension is still disconnected, so
  the Edit button, the locked client selector and the edit-mode drawer are
  typecheck/build-clean with curl-proven APIs, but were not eyeballed.

## 2026-08-11 session (part 29): COGS falls back to fulfilled orders; short AI advisory; Costs tab verified

### COGS from fulfilled orders (task 1)
`calculateCostOfGoods` had exactly two sources: mixes from completed production
runs, else mixes implied by **CONFIRMED** orders. Once a week's orders were all
fulfilled there were no confirmed orders left, so COGS fell to **$0** and the
page showed a 100% gross margin — which is what made reporting look broken.

New preference order: **production run → fulfilled orders → confirmed orders**,
with the fulfilled path using `deliveredQuantity ?? quantity` so a short delivery
costs what was actually baked out the door. `CostOfGoodsBucket.source` and
`WeeklyPnL.cogsSource` (`'production' | 'fulfilled' | 'confirmed'`) carry that
through to the UI, which now labels the estimate honestly instead of always
saying "projected from confirmed orders".

**Two deliberate deviations from the brief:**
1. **Scoped by `createdAt`, not `updatedAt`.** The brief queried fulfilled orders
   by `updatedAt`, but revenue comes from `fulfilledOrdersForWeek`, which uses
   `createdAt`. COGS must share the revenue window or gross profit subtracts one
   week's cost from another week's income. `updatedAt` also moves whenever an
   order is touched (recording delivered quantities, a QuickBooks sync), which
   would silently drag old orders into this week's costs.
2. **Loaves are aggregated per product across all orders before dividing into
   mixes.** The old code did `Math.ceil(quantity / loavesPerMix)` per order line,
   so three 10-loaf orders of a 24-per-mix product counted as 3 mixes instead of
   2 — inflating COGS ~50% on weeks with many small orders. You bake one batch of
   Agege for the week, not a part-mix per customer. (The brief's own snippet
   aggregates this way; it just doesn't call out that it's a fix.)

### Shorter AI advisory (task 2)
Replaced the "3–4 flowing paragraphs" prompt with the requested
**This week / Actions / Watch** format, → bullets, under 200 words, and dropped
`max_tokens` 1000 → 600. The prompt now also names the product range and passes
revenue-vs-last-week plus a note when COGS is an estimate, so the model can't
present an inferred figure as measured.
**Deviation**: kept the existing `AI_DISCLAIMER` constant rather than the brief's
shorter wording, so the AI and the no-key fallback path end with the same
disclaimer. It costs ~45 of the 200 words.

**The Anthropic account has credits again** — for the first time since part 10,
AI analysis actually ran rather than falling back. Real output: all three
sections, 10 arrow bullets, **199 words**, disclaimer intact, no paragraphs.

### Costs tab (task 3) — verified, nothing was broken
Exercised the full flow through the API: add *Vehicle insurance* / other / $45 →
**201**, appears in the list; edit to $50 → **200**, persisted; it
auto-populated $50 into a fresh week while active; deactivate → **204**, gone
from the list, row soft-deleted (`isActive: false`, not destroyed), and **0**
operating-cost rows on the next regeneration. No code changes were needed.
Note the field is **`defaultAmount`**, not `amount` — the drawer and the API
already agree on that; only my first probe used the wrong name.

### Verified
- All three workspaces `tsc --noEmit` clean; both apps build.
- **COGS, confirmed path**: 290/45/40/40 loaves at 24 per mix → 13+2+2+2 = **19
  mixes**, and the report's Flour line read **190 kg** (19 × 10 kg/mix). Exact.
- **COGS, fulfilled path**: after fulfilling those orders and short-delivering
  Agege (290 ordered → 260 delivered), the report read `cogsSource: 'fulfilled'`
  with Flour **170 kg = 17 mixes** — i.e. computed from *delivered*, not ordered
  (ordered would have been 190 kg / 19 mixes). Revenue $1745, COGS $728.70,
  gross margin **58.2%** instead of the previous 100%.
- Local dev DB reseeded pristine; Redis queue keys cleared.
- **Production cached `WeekReport` rows deleted** (2 rows) as requested.
- **Not verified in a browser** — the Chrome extension is still disconnected, so
  the new COGS source labels and the Costs tab UI are typecheck/build-clean with
  curl-proven APIs, but were not eyeballed.

### Ordering caveat for the operator
The cached-report deletion only takes effect against **deployed** code. These
changes are not deployed yet (the push still fails — see below), so the next
reporting page load will regenerate from the *current* production build and
re-cache a report without the COGS fallback. **Re-run the WeekReport deletion
after deploying**, then regenerate.

## 2026-08-11 session (part 28): the "stuck on Assigning…" and "no notification jobs" bugs were ONE bug

Reported as two separate production bugs. They are the same defect, and the
proposed fix for the first one could not have worked.

### Root cause: an unreachable Redis made the assign request hang forever
`lib/redis.ts` used one ioredis connection with `maxRetriesPerRequest: null`
(mandatory for BullMQ) and ioredis's default `enableOfflineQueue: true`. Together
those mean a command issued while disconnected is **buffered indefinitely** — it
neither succeeds nor rejects. So in production, with Redis unreachable:

1. `assignShift` writes the `StaffAssignment` row — **committed**.
2. `scheduleForAssignment` → `queue.add()` **never settles**.
3. `assignShift` never returns → the POST **never responds**.
4. The frontend's `await apiClient.post(...)` never resolves → `pendingCell`
   stays set → **"Assigning…" forever**, and the part-24 "render from the POST
   response" code never runs because there is no response.
5. A reload shows the assignment, because step 1 succeeded.

That single mechanism produces **every** reported symptom of both bugs: the stuck
spinner, "saves to the DB but the UI doesn't update", the reload-fixes-it, and
the empty `ShiftNotificationJob` table. Wrapping the call in try/catch never
helped because a pending promise is not a thrown error.

**Measured against production before fixing**: `GET /api/staff/shifts` 0.33s and
`GET /api/orders` 0.22s, while `POST /schedule/:id/assign` ran **60s with no
response** (curl exit 28). The row was in the DB afterwards with **0** notification
jobs. Test row removed afterwards.

**Note the part-26 correction**: I attributed production's empty job table purely
to past-dated shifts. That was true of the rows I looked at *then*, but a
future-dated assignment made on 2026-08-11 also produced zero jobs — so there was
a second, real cause underneath, and this is it.

### The fix
- **Two Redis connections** (`lib/redis.ts`), configured differently on purpose:
  the **producer** gets `enableOfflineQueue: false` so `add()` rejects instead of
  buffering; the **worker/QueueEvents** keeps buffering enabled, which is correct
  for a background consumer riding out blips. They are also separate sockets
  because the worker issues blocking commands that would stall the producer's.
- **A readiness pre-check** in `scheduleForAssignment`: `enableOfflineQueue:false`
  alone is NOT enough, because BullMQ's `add()` first awaits `waitUntilReady()`,
  which blocks on the *connection* rather than dispatching a command — so the
  offline-queue setting never gets a say. Measured: timeout-only = **5.03s** per
  assign with Redis down; with the status check = **0.018s**.
- **Every Redis touch is time-bounded** (`withTimeout`, 5s) as a backstop, so no
  future change can reintroduce an unbounded wait.
- **`cancelForAssignment` hardened**: removals are per-job try/caught and skipped
  entirely when Redis is down, and the DB rows are marked `cancelled` regardless.
  Previously a throw skipped the `updateMany`, stranding rows at `scheduled` for
  an assignment that no longer existed.
- **`/health` now reports Redis** (`{producer, worker, target}`, credentials
  stripped) — this outage was invisible from outside the container. Plus
  connect/ready/error/close logging per connection, the requested
  `[ShiftNotifications] Scheduling for assignment …` line, and a worker-ready log.
- **Client-side bound** (`lib/api.ts`): every request now has a 30s
  `AbortController` timeout. The UI must never freeze on a server that accepts a
  request and never answers, whatever the cause.

### On the proposed 500ms delay — deliberately not added
The brief asked for `await new Promise(r => setTimeout(r, 500))` before
refetching. It would not have fixed anything: the code after `await
apiClient.post(...)` never executed at all, so no amount of delay-then-refetch
would run. There is also no commit race to wait out — the POST doesn't resolve
until Prisma has committed, and the slot has rendered from the POST response
since part 24. Adding it would have slowed every assignment while leaving the bug
untouched. (The brief's names — `handleAssign`, `refetchSchedule`,
`closeAllDropdowns`, `setAssigningSlot`, "StaffPage.tsx Schedule tab" — don't
exist; the real code is `assign()` in `components/staff/ScheduleTab.tsx`.)

### Verified
- All three workspaces `tsc --noEmit` clean; both apps build.
- **Redis DOWN** (API started against a dead port, reproducing production):
  `/health` reports `producer: reconnecting`; assign returns **201 in 0.018s**
  instead of hanging; the log names the cause
  (`Redis is reconnecting — … Check REDIS_URL … (see /health)`).
- **Redis UP**: `/health` reports both connections `ready`; assign **201 in
  0.038s** creating exactly **3** jobs (19:30Z / 03:45Z / 04:00Z — correct ADT
  offsets) and **3** BullMQ delayed jobs; remove returns **204 in 0.016s**,
  flipping all 3 to `cancelled` and clearing Redis to 0.
- Local dev DB reseeded pristine; Redis queue keys cleared.
- **Still not verified in a browser** — the Chrome extension remains
  disconnected, so the UI behaviour is inferred from the (now bounded) API
  timings rather than observed.

### Outstanding for the operator
Production Redis was unreachable at the time of this fix. The code now degrades
loudly instead of hanging, but **reminders still won't schedule until REDIS_URL
points at a reachable Redis**. After deploying, check `GET /health` → `redis`:
both connections should read `ready`. If they read `reconnecting`/`end`, the
Redis service isn't linked or REDIS_URL is wrong — the `target` field shows what
the API is actually dialling.

## 2026-08-10 session (part 27): Railway build failed on missing @types (omit=dev)

One-line fix, but the reasoning matters. The Railway build failed with
`TS7016: Could not find a declaration file for module 'express'`.

**Mechanism**: Nixpacks sets `NODE_ENV=production` for the build; npm turns that
into `omit=dev` (the `npm warn config production` lines in the log), so
devDependencies — where every `@types/*` lives — were skipped, and `build:api`
runs `tsc`. Confirmed locally: `NODE_ENV=production npm config get omit` → `dev`.

**Fix**: `[phases.install]` is now
`npm install --include=dev --ignore-scripts` (`--include=dev` overrides
`omit=dev`; verified `npm config get omit --include=dev` → empty).

**Why not move `@types/*` into `dependencies`** (the other obvious fix, and the
one first proposed): it works today, but only by accident. Under `omit=dev` the
`tsc` binary survives *purely because* `prisma`/`@prisma/client` — runtime deps —
pull `typescript` in transitively. Nothing guarantees that, and if it ever stops
the build breaks again with a different error. The @types list is also easy to
get wrong: six are missing under `omit=dev` (express, cors, jsonwebtoken,
bcryptjs, web-push, **ioredis**), and `@types/node` is NOT among them (it arrives
transitively). One flag covers all of them plus any future build-time devDep.
Trade-off accepted: the runtime image keeps the dev packages, since Nixpacks
doesn't prune after build — image size, not correctness.

**Verified on a clean `git archive` checkout** (no node_modules), under
`NODE_ENV=production`, running the exact nixpacks phases:
- Old command → reproduced the real failure (`TS7016` on express/cors/etc.).
- New command → all seven @types present; `db:generate` OK; `build:api` **exit 0**;
  `apps/api/dist/index.js` emitted; `@bakeryops/shared` still fully **erased**
  from `dist/` (the part-20 no-runtime-dependency invariant holds).
- Start-command binaries resolve too: `db:migrate` reaches a `DATABASE_URL`
  complaint rather than "command not found", and `node dist/index.js` loads its
  whole module graph.

**Found while testing, not fixed**: `lib/resend.js` constructs the Resend client
at *import* time and throws `Missing API key` if `RESEND_API_KEY` is unset — which
happens **before** `index.ts`'s friendly fail-fast env check can report anything.
If that var is ever missing on Railway the boot failure will be an opaque stack
trace rather than the intended "missing env vars" message. Worth folding
`RESEND_API_KEY` into the startup check, or constructing the client lazily.

## 2026-08-10 session (part 26): the production timezone bug, DRIVER role, manual clock-out, location grouping

Six things, but the important one is the first: **shift times were three hours
wrong in production** and my part-24 verification could never have caught it.

### The shift-time timezone bug — and why local testing missed it (task 2)
Production stored Franklin's 17:00 Baker 1 shift as `2026-08-07T17:00:00Z`.
17:00 ADT is `20:00Z`, so every stored shift was **three hours early**.

Root cause: `atTime()` did `date.setHours(h, m)`, which uses the **server
process's** timezone. Reproduced deterministically:
- `TZ=UTC` (Railway): `atTime(Aug 7, "17:00")` → `2026-08-07T17:00:00Z` ✗
- `TZ=America/Moncton` (my Mac): → `2026-08-06T20:00:00Z` — right time of day,
  **wrong calendar day**, because a UTC-midnight productionDate is the previous
  day at 21:00 local.

So the code was wrong in *two* different ways and happened to look right locally.
**Part 24 verified `20:00Z` on this machine and I reported it as correct** — it
was correct for an ADT process and broken for the UTC one that actually runs in
production. Any future date/time work has to be checked under `TZ=UTC`.

The fix: `Bakery.timezone` (default `America/Moncton`, migration
`20260810232207_add_bakery_timezone` — additive with a default, so existing rows
backfill and the brief's manual UPDATE script was unnecessary), plus a new
dependency-free **`apps/api/src/lib/shiftTime.ts`** using `date-fns-tz`'s
`fromZonedTime`. It reads the production date's calendar day with **UTC getters**
(both a UTC-midnight and an ADT-midnight marker resolve to the same day across
the Americas — documented as not holding east of UTC), builds a naive
`YYYY-MM-DDTHH:mm:00` wall-clock string, and converts it in the bakery's zone.
Overnight shifts roll the **calendar date** before conversion rather than adding
24h, so a DST boundary stays correct.

Extracted to `lib/` rather than left in `staff.service.ts` because importing that
service pulls in Prisma, Redis and the WhatsApp client — the first test attempt
hung for two minutes on open connections. `timezone` is now on `BakeryProfile`
and editable in Settings → Bakery (validated server-side against `Intl`, not a
hardcoded list).

**Committed regression script**: `npm run check:shift-time --workspace apps/api`
(`scripts/check-shift-time.ts`) — asserts exact instants for the production bug
case, both marker forms, a same-day shift and a winter **AST (UTC-4)** shift.
**ALL PASS under `TZ=UTC`, `TZ=America/Moncton` and `TZ=Asia/Tokyo`.**

### Notification jobs (task 1) — not the bug it looked like
`ShiftNotificationJob` was empty in production, but **`scheduleForAssignment` was
being called correctly**. Every production assignment is dated Aug 6–7 and today
is Aug 10: `scheduleForAssignment` skips any reminder already in the past, so
zero rows is *correct* for historical shifts. The real defect was that the skip
was **silent** — indistinguishable from Redis being down. `assignShift` now logs
either the scheduled reminders with their times, a warning naming the shift when
all three are in the past, or a loud error on failure. (REDIS_URL must be set on
Railway or the API would fail its boot check and `/health` wouldn't answer, so
Redis is reachable there.)

### Keep me signed in (task 3)
The mechanism was already sound: 7-day token when `rememberMe` is set (verified
by decoding `exp`), `/me` returns the right shape, `ProtectedRoute` waits on
`isLoading`. But `restoreSession` cleared the token on **any** failure, so a
single offline moment or one 5xx permanently destroyed a valid 7-day session — on
a PWA used on phones in a bakery, that is very likely the lived symptom. Added
`ApiError` (carrying HTTP `status`, 0 for transport failures) and the token is now
discarded **only on 401/403**; anything else keeps it and logs, so the next load
retries.
**Note**: `bakeryops.vercel.app` currently serves a *different* application (a
Next.js "BakeryOps Platform" that redirects to `/admin`), not this Vite app — so
the deployed bundle for this codebase could not be inspected, and if the symptom
was seen there it wasn't this code. Worth confirming where this app is deployed.

### Manual clock-out (task 4)
`POST /api/staff/clock/manual-out` (owner/admin) → `clockService.manualClockOut`,
recording the **supplied** time rather than `now()`, with who did it written into
`notes` (there's no actor column). Guards: not-clocked-in, clock-out before
clock-in, and future times all **409**. No geolocation is recorded — the manager
wasn't necessarily where the staff member was. Timesheets tab shows the control
only for members `/api/staff/team` reports as currently clocked in.
Verified: an 18:00→02:00 overnight pair returns **8 hours**, and all three guards
plus a staff **403** fire.

### DRIVER role (task 5)
`UserRole` gained `DRIVER` (no migration — `role` is already a String).
- `sanitizeOrderForDriver` is an **allow-list**, not a strip-list: it copies out
  only id, status, client name/city/address/deliveryNotes, and item
  name/quantity/deliveredQuantity. A column added to `Order` later therefore
  cannot leak to drivers by default — the opposite of the staff sanitizer, where
  every new money field must be remembered. All three read paths now go through
  one `sanitizeOrderForRole`.
- Driver scope (today + CONFIRMED) is applied **server-side in `getAll`**, so it
  can't be widened by query params — verified with `?status=FULFILLED`.
  **TODO**: it keys off `createdAt`, a stand-in until orders carry a real
  delivery date, so an order taken yesterday for today's run won't appear.
- Driver nav is a single Orders entry (sidebar + bottom bar), post-login goes to
  Orders, and `ProtectedRoute` pins drivers to `/wholesale/orders` centrally —
  done there rather than per-route because most routes carry no `roles` prop and
  would otherwise be driver-visible.
- `/wholesale/orders` splits at the route (`OrdersRoute`) into `DriverManifest`
  vs `OrdersPage`, so a driver never runs the orders page's hooks (its WhatsApp
  review-queue fetch is not a driver's business).
- **Two leaks I introduced by adding the role, then fixed**: `/api/products`
  stripped prices only for `STAFF`, so DRIVER would have received them — now an
  allow-list (`OWNER`/`ADMIN` only), so future roles default to closed. And
  `/api/whatsapp` was any-authenticated, exposing customer phone numbers — now
  `OWNER`/`ADMIN`/`STAFF`.

### Orders grouped by location (task 6)
List / By location toggle, owner+admin, **Confirmed tab only**, grouped by
`client.city` with a "No location" bucket kept last. Grouping is
case-insensitive so "saint john" and "Saint John" don't split. Preference
persists to `localStorage['orders_view_preference']`.

### Verified
- All three workspaces `tsc --noEmit` clean; `build:api` + `build:web` succeed.
- **Timezone, under an API forced to `TZ=UTC` (Railway's exact condition)**:
  assigning Moulder 17:00–01:00 on Wed Aug 19 stored `shiftDate`
  **2026-08-19T20:00:00.000Z** and `shiftEndDate` **2026-08-20T04:00:00.000Z** —
  correct ADT instants, where the old code stored `17:00Z`. The server also
  produced UTC-midnight production dates, confirming the Railway shape.
- **Notification jobs**: that same future assignment created exactly **3** rows
  (19:30Z / 03:45Z / 04:00Z = 30-min-before, 15-min-before-end, at-end in ADT)
  plus **3** BullMQ delayed jobs, and logged them.
- **Driver**: invited via the API, logged in, `GET /api/orders` returned only
  today's CONFIRMED with top-level keys exactly `[client, id, items, status]`,
  client keys limited to the delivery fields, and item keys to
  `[name, quantity]`. **403** on staff/team, clients, inventory, dashboard,
  reporting, bakery profile and whatsapp. `getById` equally sanitized.
- **Prices by role**: owner True, staff False, driver False.
- Local dev DB **reseeded to pristine** (timezone `America/Moncton`, 0 drivers /
  schedules / notification jobs / clock events); Redis queue keys cleared.
- **Not verified in a browser**: the Chrome extension is *still* disconnected, so
  the Settings timezone select, the Timesheets manual-clock-out form, the driver
  manifest and the location-grouping toggle are typecheck/build-clean with
  curl-proven APIs but **were not eyeballed**.

## 2026-08-05 session (part 25): staff see zero money; owner-only reversal of fulfilled orders; owner-only delete

Three things: (1) closed **every** financial leak reachable by a STAFF user and
made `formatCurrency` structurally incapable of printing `$NaN`; (2) FULFILLED →
CONFIRMED reversal, owner-only, reason required, clearing the QuickBooks link;
(3) built the owner-only delete order button (it did not exist) and **fixed a
real hole**: `DELETE /api/orders/:id` had no owner guard at all.

### Staff see zero money (task 1)
The `$NaN` came from `OrdersPage`'s `OrderRow`, which called
`formatCurrency(order.totalAmount, …)` unconditionally — but `totalAmount` is
**absent** on STAFF responses (stripped by `sanitizeOrderForStaff` since part
21), and `Intl.NumberFormat().format(undefined)` yields `"$NaN"`.

- **`formatCurrency` now takes `number | undefined | null`** and returns an em
  dash for undefined/null/NaN. Deliberately a *backstop*, not the mechanism: the
  real fix is callers not rendering money they don't have. Unit-checked against
  the shipped function — `undefined`/`null`/`NaN` → `—`, and `0` still formats as
  `$0.00` (not swallowed as falsy).
- `OrdersPage` gained `useAuth`; `OrderRow` takes `showAmounts` and for staff the
  amount is **not formatted, not rendered, and its column not reserved**. The row
  now prefers `deliveredAmount ?? totalAmount` so the list agrees with the drawer.
- `OrderDetailDrawer` gained `isAdmin`/`isOwner`. Item pricing and the order total
  are now gated on `isAdmin` **in addition to** the part-24 presence checks, and
  the whole **Invoice** block is gated on `isOwner` — it exposed invoice number
  and payment status to staff, and `/api/quickbooks/*` is `requireOwner` anyway
  (so `qbConnected` was always false for them; the block was useless as well as
  leaky).
- **Two leaks the brief didn't mention, both real:**
  1. **`+ New order` was shown to staff.** `NewOrderDrawer` computes prices
     **client-side** from `/api/products` — which is only `requireAuth` — so a
     staff user opening it saw full unit prices and an order total. Nothing in
     the orders sanitizer covers that path. The trigger is now `isAdmin`-only,
     which also fixes a broken affordance: the drawer needs `/api/clients`, which
     **403s** for staff, so they could never have submitted anyway.
  2. **`/api/products` served prices to staff.** Now stripped for STAFF in
     `products.routes` (`prices: undefined`, dropped from the JSON). Safe because
     the only price consumers are the New Order drawer (owner/admin) and
     Settings → Products (owner); the **Production page uses the catalog for
     `loavesPerMix`/`bagType` only**, which are untouched. `Product.prices` stays
     required in the shared type, so it now *lies* at runtime for staff —
     `NewOrderDrawer.wholesalePrice` was made `?.`-safe accordingly.
- **Swept every `formatCurrency` call site** (8 files). The other five —
  `ClientDetailDrawer`, `PnLSection`, `ReportingPage`, `WholesaleDashboard`,
  `SettingsPage` — all sit behind `ProtectedRoute roles={['OWNER','ADMIN']}` or
  `['OWNER']` (verified in `App.tsx`), so staff cannot reach them. The three
  order surfaces were the whole exposure.

### Owner-only reversal (task 2)
`ALLOWED_TRANSITIONS.FULFILLED` is now `['CONFIRMED']`; `Order` gained
`reversalReason`/`reversalAt`/`reversalById` (migration
`20260805145655_add_order_reversal`, additive).

- **The brief's route guard was broken and was not used.** It proposed
  `if (status === 'CONFIRMED' && req.user.role !== 'OWNER') return 403`, which
  also rejects the ordinary **PENDING → CONFIRMED** confirmation for admins and
  staff — the target status alone cannot distinguish a reversal from a normal
  confirmation. Authorization therefore lives in `updateStatus`, the only place
  that knows the **current** status, throwing `ReversalNotPermittedError` → 403.
  Regression-tested: a STAFF user can still confirm a pending order (200) but
  cannot reverse a fulfilled one (403).
- **A reason is required server-side**, not just in the UI (it's the only record
  of why a fulfilled order was reopened) — empty or whitespace-only → 400. It is
  stored trimmed.
- Reversal clears `qbInvoiceId`/`qbInvoiceNumber`/`qbInvoiceSyncedAt`/
  `qbPaymentStatus`/`qbPaymentSyncedAt`. **This only unlinks locally — an invoice
  already raised in QuickBooks still exists there** and must be voided or
  credited by hand; the drawer says so. **Delivered quantities are deliberately
  NOT cleared**: they stay editable while CONFIRMED, so the owner corrects rather
  than re-enters them, and a CONFIRMED order isn't counted by the
  `delivery_update_needed` alert either way.
- Only the latest reversal is kept (no history table). A prior reversal is
  surfaced in the drawer as a golden-crust note with its reason and date.

### Owner-only delete (task 3)
There was **no** delete button in the drawer, and — more importantly —
`DELETE /api/orders/:id` carried **no role guard**: the `/api/orders` mount is
only `requireAuth`, so any staff user could soft-delete an order. Now
`requireOwner`, and the service refuses to delete an order with a `qbInvoiceId`
(400) — the client has been billed, so it can't just vanish. The UI mirrors both
rules (owner-only, hidden when invoiced) with an inline confirm.
**Known consequence:** reversing an order clears its local invoice link, which
then *permits* deletion even though the QuickBooks invoice still exists — void it
in QuickBooks first.

### Verified
- All three workspaces `tsc --noEmit` clean; `build:api` + `build:web` succeed.
- **`formatCurrency`**: unit-run against the real export — `undefined`/`null`/
  `NaN` → `—`; `0` → `$0.00`; `677.5` → `$677.50`; `-12.3` → `-$12.30`. No input
  produces `NaN`.
- **Staff money audit via curl**: across all 9 orders in the staff list response,
  **zero** of `totalAmount`/`deliveredAmount`/`customerContact`/`unitPrice`/
  `totalPrice`/`deliveredTotal` are present. Staff `/api/products` has **no
  `prices` key** while `loavesPerMix`/`bagType` remain; owner still gets prices
  (4.50). Staff get **403** on `/api/clients` and `/api/quickbooks/status`.
- **Reversal**: staff PENDING→CONFIRMED **200** (no regression); staff reversal
  **403**; owner reversal with no reason **400**, whitespace-only reason **400**;
  owner reversal with a reason **200** — status CONFIRMED, reason trimmed and
  stored, `reversalAt`/`reversalById` set, and **all five QB fields null**; the
  reversed order then re-fulfils **200**; CANCELLED → CONFIRMED still **422**.
- **Delete**: staff **403**; owner on an invoiced order **400**; owner on a clean
  order **204** and the row is confirmed soft-deleted (`deletedAt` set).
- Local dev DB **reseeded to pristine** (0 reversed, 0 soft-deleted, 0 delivered
  recorded, 0 schedules) and the `bull:shift-notifications:*` keys cleared.
- **Not verified in a browser**: the Chrome extension remains disconnected, so
  the reversal panel, the delete confirm, the hidden amount column and the
  now-hidden `+ New order` button are typecheck/build-clean with curl-proven
  APIs, but **were not eyeballed**. In particular "log in as staff and confirm no
  prices anywhere" was verified at the **API + code-gating** level, not visually.

## 2026-08-05 session (part 24): schedule assignment renders from the POST response; delivered-vs-ordered quantities on orders

Two things: (1) the schedule slot now fills in from the assign response instead
of depending on a refetch, and the refetch itself no longer discards everything
when one of its four requests fails; (2) a new **delivered quantity** layer on
orders — what was ordered stays immutable, what was actually delivered is
recorded afterwards, and **QuickBooks invoices the delivered figure**.

### Schedule assignment: "saves but the UI doesn't update" (task 1)
Root cause was **not** a commit race. `load()` fetched schedule + shifts + team +
unavailability with a single **`Promise.all`**, so *one* rejected request (an
expired token, a 429 from the global limiter, a dropped connection) threw away
**all four** results — `schedule` was never updated, the just-saved assignment
stayed invisible, and only a full reload fixed it. Worse, `load`'s internal catch
toasted an error that `assign` then immediately overwrote with its success toast,
so the UI claimed success while showing nothing.

- `load` now uses **`Promise.allSettled`** and applies each result independently,
  so a failure in one endpoint can't blank the schedule. On a `silent` refresh it
  logs instead of toasting (the caller has already applied its own authoritative
  result; a toast there would contradict the UI and clobber the caller's).
- `assign` **renders from the POST response**: the created/updated assignment is
  merged into `schedule.assignments` (replacing any existing row for that shift +
  production date), so the name appears the moment the request resolves and can
  never be left stale by a slow or failed background refetch. `unassign` removes
  it from state the same way. The refetch that follows only reconciles secondary
  data (availability marks, reminder counts).
- The double-submit guard was `if (pendingCell) return` — any in-flight
  assignment silently swallowed clicks on **every other** slot. Now scoped to
  `pendingCell === cellKey`.
- **Deliberately did not add the brief's `await new Promise(r => setTimeout(r,
  300))` before refetching.** The POST doesn't resolve until Prisma has
  committed, and an immediate `GET /schedule` verifiably returns the new
  assignment (curl-checked in part 23 and again here) — so there is no commit
  race to wait out. A sleep would slow every assignment while masking, not
  fixing, a stale read. Rendering from the response removes the dependency
  entirely.

### Delivered vs ordered quantities (task 2)
`OrderItem` gained `deliveredQuantity` / `deliveredTotal` / `deliveredAt` /
`deliveredById`; `Order` gained `deliveredAmount` / `hasDeliveryVariance`.
Migration **`20260805142400_add_delivered_quantity`** is purely additive (nullable
columns + a defaulted boolean), so it applies to production on the next deploy
via the existing `migrate deploy` start command. `deliveredById` is a plain
string, not an FK — same loose-provenance convention as `StaffAssignment.userId`.

- **`deliveredAmount: null` means "not recorded yet"**, which is deliberately
  distinct from `0.00` ("nothing arrived"). The dashboard alert keys off exactly
  that null.
- `PATCH /api/orders/:id/delivered` (`requireAuth`, **all roles** — the person who
  ran the delivery is usually the one who knows) → `updateDeliveredQuantities`.
  Allowed on **CONFIRMED or FULFILLED** only; PENDING/CANCELLED → 400. The
  brief's prose ("editable anytime after order is confirmed") conflicted with its
  own button snippet (`status === 'FULFILLED'`); the permissive reading won and
  the UI matches the service, same way part 7 reconciled `startAnyway`.
- **Fixed a real bug in the brief's service code**: it summed `deliveredAmount`
  over *only the submitted items*, so PATCHing a subset would understate the
  invoice total. The rewrite recomputes across **every** item on the order
  (submitted value → previously recorded value → ordered quantity), and writes
  items + order totals in **one `$transaction`** so a half-applied update can
  never feed a wrong figure to QuickBooks. Verified: patching one of two items
  returned **669.5**, where the brief's version would have returned 152.
- Unknown `orderItemId` is **rejected (400)**, not silently skipped as the brief
  had it — skipping would report success having changed nothing.
- **Security gap the brief missed**: `sanitizeOrderForStaff` had to be extended,
  or the feature would have leaked money to STAFF. It now also strips
  `deliveredAmount` and each item's `deliveredTotal`. `deliveredQuantity` and
  `hasDeliveryVariance` are **kept** — they're counts/flags, not money, and staff
  are the ones recording them.
- **QuickBooks** (`createInvoice`) bills `item.deliveredQuantity ?? item.quantity`
  and appends `(ordered: N)` to the line description when the two differ. Note the
  invoice payload sends **no total** — QuickBooks derives `TotalAmt` from the line
  amounts — so the brief's `invoiceTotal`/`deliveredAmount` variable had nothing
  to assign to and was omitted; using delivered quantities per line is what makes
  the invoice total correct.
- **Order detail drawer**: items show `Ordered: N` and, once recorded,
  `Delivered: M (±d)` in golden-crust on a variance, with the billed amount and
  the original struck through. Money renders **only when present** rather than
  behind a client-side role check — staff responses have no price fields at all,
  so presence is the more robust test. "Update delivered quantities" opens an
  inline editor seeded with the ordered quantities (so "all arrived" is one
  Save); hidden once invoiced, replaced by a
  "⚠ Delivered quantities differ from the invoice" warning. The brief's price
  expression `(item.deliveredQuantity ?? item.quantity) * item.unitPrice.toFixed(2)`
  multiplies a number by a **string** (→ NaN) — used `formatCurrency` instead.
- New optional `onOrderUpdated` prop on the drawer refreshes the list **without
  closing** (unlike `onStatusChanged`), since the user stays on the order.
- Orders list shows a `⚠ variance` chip next to the status badge (both the
  desktop row and the mobile two-line layout).
- Dashboard: new `delivery_update_needed` alert (`DashboardAlertType` extended)
  counting FULFILLED orders with `deliveredAmount IS NULL`, limited to the last
  14 days so the queue doesn't grow forever over historical orders.

### Verified
- All three workspaces `tsc --noEmit` clean; `build:api` + `build:web` succeed
  (PWA emitted, 30 precache entries; the ~768 kB chunk warning is pre-existing).
- **Delivered quantities, end to end via curl**: ordered Agege 120 @4.50 +
  Sardine 40 @4.00 (total 700) → delivered 115/40 gave `deliveredAmount` **677.5**
  and `hasDeliveryVariance: true`, with per-item `deliveredTotal` 517.5/160 and
  `deliveredAt`/`deliveredById` set; patching **only** Sardine→38 recomputed to
  **669.5** (proving the cross-item sum); setting both back to exactly ordered
  returned **700** and cleared the variance flag. Validation: negative,
  fractional, empty-array and unknown-item-id all **400**; PENDING order **400**.
- **STAFF sanitization**: a staff GET of the same order exposes **none** of
  `totalAmount`/`deliveredAmount`/`customerContact`/`unitPrice`/`totalPrice`/
  `deliveredTotal`/`currency`, while `quantity`, `deliveredQuantity` and
  `hasDeliveryVariance` remain — and a staff PATCH of delivered quantities
  **succeeds** (200) without leaking totals in the response.
- **Dashboard alert**: read 3 with three fulfilled orders unrecorded; fulfilling a
  fourth order that *already had* delivered quantities left it at **3** (proving
  the `null` filter), and recording delivery on one dropped it to **2**.
- QuickBooks still returns a graceful **400** ("QuickBooks not connected").
- Local dev DB **reseeded to pristine** (0 delivered quantities, 0 variance
  orders, 0 schedules/notification jobs) and the `bull:shift-notifications:*`
  keys cleared from Redis.
- **Not verified in a browser**: the Chrome extension is *still* disconnected, so
  the schedule slot, the drawer's delivered/ordered rows, the inline editor and
  the `⚠ variance` chip are typecheck/build-clean and their APIs are curl-proven,
  but **were not eyeballed**. The **QuickBooks line-item change is verified by
  code inspection only** — `createInvoice` throws `QuickBooksNotConnectedError`
  before it ever builds the lines while creds are placeholders, so the delivered
  quantity reaching a real Intuit invoice remains unproven until a sandbox app is
  connected.

## 2026-08-04 session (part 23): real staff accounts in production, schedule-assignment UX fix, invite credentials shown in the UI

Three things: (1) created the **five real staff accounts** in the **production**
database and deleted the four seeded placeholders; (2) found and fixed why
assigning a staff member to a shift "wasn't responding" — the bugs were entirely
in `ScheduleTab.tsx`, the API was correct throughout; (3) `POST /api/auth/invite`
now returns the **temporary password** and the Settings Team tab shows it in a
modal with a one-tap WhatsApp-ready copy, because Resend's test sender can't
deliver to arbitrary addresses.

### Production staff accounts (task 1)
- **Railway CLI is not installed here**, but `apps/api/.env` carries the Railway
  Postgres public-proxy URL as a **commented** second `DATABASE_URL`
  (`reseau.proxy.rlwy.net`). Ran the work against that by passing
  `DATABASE_URL=…` explicitly on the command line — same end result as a Railway
  shell, no dashboard needed. **The active (uncommented) `DATABASE_URL` is still
  localhost**, so ordinary dev work is untouched.
- New committed script **`apps/api/scripts/create-staff.ts`** (idempotent, and
  supports `--dry-run`, which was run first). Created Franklin
  (franklin.forson@gmail.com), Farida (fareedahokejimi@gmail.com), Kosi
  (onyiukekosiso@gmail.com), Precious (podusole@gmail.com) and Jade
  (dinyojade@gmail.com) — all `STAFF` / `wholesale` / active, bcrypt cost 12
  (matching `BCRYPT_ROUNDS`), password `WazobiaTest2026!`.
- Deleted the four `<name>@wazobiabakery.com` placeholders. **Because no model
  has a real FK to `User`** (every `userId` is a plain string — see the schema
  notes below), deleting a user does not cascade, so the script also deletes
  that user's own `StaffAssignment` / `StaffUnavailability` /
  `AvailabilityRequest` / `ClockEvent` rows. Without that, the 1 assignment + 1
  unavailability those placeholders owned would have become orphans pointing at
  a non-existent user and rendered as broken schedule slots.
- **Verified**: all 5 rows present with the right role/variant/bakery; 0
  placeholders left; 0 orphaned scheduling rows; `bcrypt.compare` accepts the
  real password and rejects a wrong one for all five; and a **live login against
  the deployed API** (`main-bakeryops-production.up.railway.app`) returns 200 +
  token for Franklin while the deleted placeholder returns **401**.
- Left alone deliberately: `lawlahsweets@gmail.com` ("Funmi", STAFF) — a real
  address, not one of the placeholders in the brief.
- **Found, not fixed** (needs the Railway dashboard): the deployed API reports
  `"environment":"development"` on `/health`, i.e. **`NODE_ENV` is not set to
  `production` on Railway**. Consequence: the part-20 CORS hardening never
  engages, so the localhost dev origins stay allow-listed in production. Set
  `NODE_ENV=production` in the Railway service variables.

### Schedule assignment UX (task 2) — the API was never broken
Exercised the whole flow against a local API with Redis up: `POST
/schedule/:id/assign` → **201**, three `ShiftNotificationJob` rows +
3 BullMQ delayed jobs at exactly 30-min-before-start / 15-min-before-end /
at-end; `GET /schedule` returns the assignment; `DELETE /assignments/:id` →
**204**, all three flipped to `cancelled` and removed from Redis.
`assignShift` **already** calls `shiftNotificationsService.scheduleForAssignment`
(part 16) — **no backend change was needed**. Production showing 0 notification
jobs for 2 assignments is correct, not a bug: both were for a past week and
`scheduleForAssignment` skips any reminder whose time has already passed.

The real defects, all in `ScheduleTab.tsx`:
1. **Unavailable staff were `disabled` in the picker** — clicking them did
   literally nothing. The brief wants them greyed + flagged but **still
   assignable**, and the API never blocked them. Now selectable, greyed, with an
   `(unavailable)` label and an explanatory `title`.
2. **`load()` flipped `isLoading`, so every assign blanked the entire grid** to
   the skeleton and **`setDayIdx(0)` threw the mobile pager back to day 1** — on
   a phone, assigning someone on day 2 looked exactly like nothing happening.
   `load({ silent: true })` now refetches in place, and the pager resets only
   when the week actually changes.
3. **The affordance was a tiny lowercase `assign` text link** that didn't read
   as a control. Now a full-width dashed `+ Assign staff ⌄` button on empty
   slots; an assigned slot is a `[Name ✓ ⌄]` chip (reassign) plus a separate
   **`[×]`** button (remove), per the brief — removal was previously buried
   inside the dropdown.
4. **The picker listed owners/admins too** (`team.map` unfiltered). Now filtered
   to `role === 'STAFF'`, matching the availability strip.
5. No dismissal, no double-submit guard, silent success. Added outside-click +
   Escape close, a per-slot in-flight lock (`pendingCell`) that shows
   "Assigning…", and success toasts.

**Outside-click needed care**: every slot renders **twice** (the desktop column
grid and the mobile pager are both always in the DOM, one hidden by CSS), so a
single `ref` binds to whichever copy rendered last — a click on the *visible*
dropdown would count as "outside" and close it on `mousedown` before the click
landed, which would have **reintroduced the exact bug being fixed**. "Inside" is
therefore matched by `closest('[data-assign-open="true"]')`, which either copy
satisfies.

### Invite shows credentials (task 3)
- `inviteUser` now returns `{ …TeamMember, temporaryPassword, emailDelivered }`
  (new shared type **`InvitedUserResult`**); the route already passed its result
  straight through, so it needed no change. The email still sends via Resend
  first and `emailDelivered` reports whether it actually went out. The password
  is **still never logged** — but it *is* now returned to the caller, reversing
  the part-8 "never returned" rule. That's a deliberate, owner-only
  (`requireOwner`) weakening: with the current `onboarding@resend.dev` sender,
  mail only reaches the Resend account's own verified address, so an owner
  inviting a staff member had no way to learn the password at all.
- New `components/settings/InviteCredentialsModal.tsx`: shows Login URL / Email /
  Password, plus **Copy login details** producing the brief's WhatsApp message
  verbatim, and Done. `InviteUserDrawer.onInvited` now hands the whole result up
  instead of a toast string. Login URL is `window.location.origin + '/login'` —
  correct in dev and production with no extra env var.
- **Verified**: invite → **201** returning a 16-char `temporaryPassword` and
  `emailDelivered: true`; **that password then logs in successfully** (200 +
  token); a duplicate invite still **409**s. Test user deleted afterwards.

### Verified / not verified
- All three workspaces `tsc --noEmit` clean; `build:api` and `build:web` both
  succeed (PWA emitted, 30 precache entries; the ~768 kB chunk warning is the
  known pre-existing one).
- **The Chrome extension is still disconnected**, so — as in parts 8–22 — the
  schedule and modal changes are typecheck/build-clean and their API paths are
  curl-verified, but **the UI was not eyeballed**. The three UX fixes above are
  reasoned from the code, not observed in a browser; item 4 of "what to tackle
  next" still stands.
- Local dev DB **reseeded to pristine** at the end (0 schedules / assignments /
  notification jobs / unavailability, 6 users) and the leftover
  `bull:shift-notifications:*` keys cleared from Redis (a reseed never touches
  Redis).

## 2026-07-21 session (part 22): reverse the Packing page — staff use Orders instead

Undid part 21's separate staff **Packing** page. Staff now access the real
**Orders** page directly (the backend already sanitizes financials + contact for
the STAFF role via `sanitizeOrderForStaff`, so no sensitive data leaks — that
enforcement is unchanged). Frontend-only change.

### What changed
- **Deleted** `apps/web/src/pages/wholesale/PackingPage.tsx`.
- `App.tsx`: removed the `PackingPage` import + the `/wholesale/packing` route;
  **moved `/wholesale/orders` out of the OWNER/ADMIN group to the all-authenticated
  group** (no `roles` prop) so staff can open it.
- `Sidebar.tsx`: `STAFF_NAV` is now **Orders · Production · Staff** (Packing
  removed, Orders added); dropped the now-unused `PackageCheck` import.
- `BottomTabBar.tsx`: `STAFF_TABS` is now **Orders · Production · Staff**
  (Packing removed); dropped `PackageCheck`.
- `AuthContext.tsx`: staff post-login redirect now → **`/wholesale/orders`**
  (was `/wholesale/production`).

### Verified
- All three workspaces typecheck clean; `npm run build --workspace=@bakeryops/web`
  builds clean; no `Packing`/`packing` references remain in `apps/web/src`.
- Against the live API with a STAFF token, both endpoints the Orders page loads
  return **200**: `/api/orders` (sanitized) and
  `/api/whatsapp/messages?status=REVIEW_REQUIRED&hasOrder=false` — so the page
  loads without a 403. Orders remain sanitized for staff (no totalAmount /
  customerContact / item pricing; client reduced to `{id,name}`).

### Decisions
- **Staff bottom bar has no "More" button** (brief listed "Orders | Production |
  Staff | More", but staff have no pages beyond those three tabs, so the More
  drawer is empty and the button stays hidden — the `drawerItems.length > 0`
  guard from part 21 handles this). Showing an empty drawer would be broken UX;
  all three meaningful tabs are present.
- **`ProtectedRoute`'s role-mismatch fallback stays `/wholesale/production`** —
  still a valid all-access page; not worth changing for this narrow brief.
- The part-21 backend sanitization + the OWNER/ADMIN gates on
  dashboard/clients/inventory/reporting/costs/bakery/quickbooks are all
  **unchanged** — only Orders' frontend route restriction was lifted (the API
  already treated `/api/orders` as all-authenticated + sanitized).

## 2026-07-21 session (part 21): role-based access control (staff vs owner/admin)

Locked the app down by role. **STAFF** users now get a narrow, packing-focused
experience; **OWNER/ADMIN** keep the full portal; **OWNER**-only surfaces
(Settings, QuickBooks) stay owner-only. Enforced on **both** the API (403s +
field sanitization) and the frontend (nav, route guards, redirects). Steps 6
(team name/email editing) and 7 (password eye-toggle) were already delivered in
the two prior sessions — verified against this brief and the Step-6 toast
reworded to "User updated".

### Verified this session (curl against the live dev API + typecheck + build)
- **All three workspaces typecheck clean**; `npm run build --workspace=@bakeryops/web`
  builds clean (PWA emitted, 30 precache entries).
- **403 matrix** (owner token vs Franklin/STAFF token): dashboard
  summary/alerts, `/api/clients`, `/api/inventory`, `/api/reporting/*`,
  `/api/costs/*`, `/api/bakery/profile`, `/api/quickbooks/status`,
  `/api/staff/team` → **200 owner / 403 staff**. `/api/staff/hours`,
  `/api/staff/clock/history`, `/api/orders` → **200 for both**.
- **Orders sanitization for STAFF**: staff response drops `totalAmount` and
  `customerContact` (keys absent), reduces `client` to `{id,name}`, strips
  `unitPrice`/`totalPrice`/`currency` from every item — while `customerName`
  and quantities remain (needed to pack). Owner response keeps all fields.
- `/api/orders?status=CONFIRMED&week=current` (the Packing feed) → 200 for staff.

### What changed
- **API mount guards** (`index.ts`): `/api/clients` + `/api/inventory` →
  `requireAuth, requireRole('OWNER','ADMIN')`; `/api/bakery` + `/api/quickbooks`
  (authed router) → `requireAuth, requireOwner`. `/api/reporting` + `/api/costs`
  were already OWNER/ADMIN. `/api/orders` stays all-authenticated (sanitized).
- **Dashboard** (`dashboard.routes.ts`): every route now `requireAuth` +
  `requireRole('OWNER','ADMIN')`.
- **Orders** (`orders.service.ts` + `orders.routes.ts`): added
  `sanitizeOrderForStaff`; `getAll`/`getById`/`getByClient` take a `userRole`
  and sanitize when it's `STAFF`; routes pass `req.user.role`.
- **Staff** (`staff.routes.ts`): `/team` → OWNER/ADMIN; `/hours` filters to the
  caller's own row for staff (owners/admins get the whole team);
  `/clock/history` was already own-only (`req.user.userId`).
- **Frontend**: `ProtectedRoute` gained a `roles?` prop (redirects
  non-matching users to `/wholesale/production`); `App.tsx` gates
  dashboard/orders/reporting/clients/inventory to OWNER/ADMIN and settings to
  OWNER, and adds the `/wholesale/packing` route (all authenticated);
  `AuthContext.login` redirects by role (STAFF → production, else dashboard) and
  `LoginPage` no longer hardcodes `/wholesale`; `Sidebar` + `BottomTabBar`
  render role-specific nav (staff: Production/Packing/Staff, no "More" drawer);
  `StaffPage` shows staff only Clock in/out + SOPs (owner/admin see all four
  tabs); new `PackingPage` (staff packing list).

## Key decisions — this session (2026-07-21, part 21)

### Role guards at the mount point (index.ts), not per-route, for whole-router gates
- `clients`/`inventory`/`bakery`/`quickbooks` are gated entirely to a role, so
  the guard goes once at the `app.use(...)` mount (covers every method/path
  including `:id` variants) rather than being repeated per-route — less
  repetition, impossible to miss a route. `dashboard` is the exception: it
  applies `requireAuth` per-route internally, so `requireRole` was added
  per-route there too (a mount-level `requireRole` would run before the
  per-route `requireAuth` and see no `req.user`).

### Existing stricter per-route guards are kept (not relaxed to the brief's OWNER/ADMIN)
- The brief lists `DELETE /api/clients/:id` and the inventory `DELETE` /
  `PATCH .../threshold` as OWNER/ADMIN, but those already carry a per-route
  `requireOwner` (owner-only). This is a **hardening** brief, so keeping them
  owner-only (stricter) is faithful to the intent (exclude staff) and I did
  **not** loosen them to let admins delete. Documented deviation.

### `sanitizeOrderForStaff` strips item pricing too (beyond the brief's example)
- The brief's sample strips `totalAmount`, `customerContact`, and reduces
  `client` to `{id,name}`. I also strip each item's `unitPrice`/`totalPrice`/
  `currency` — the brief's stated goal is "no financial information", and the
  packing view needs only product + quantity. Fields set to `undefined` are
  dropped from the JSON entirely. Applied to `getByClient` as well (defensive —
  orders routes are all-authenticated, so a staff user could hit it).

### QuickBooks + Bakery are now OWNER-only across the board
- Previously `/api/quickbooks/status` + invoice create/sync were any-authenticated
  and `/api/bakery/*` was any-authenticated. The brief makes both owner-only, so
  they're gated at the mount. **Consequence**: an ADMIN opening an order drawer
  gets a 403 from `/api/quickbooks/status` — the drawer already
  `.catch(() => setQbConnected(false))`, so it degrades gracefully (shows the QB
  section as not connected) rather than crashing. `/api/bakery` is only called
  from the owner-only Settings page, so no non-owner flow breaks.

### Post-login redirect + route-guard fallback both target Production
- `AuthContext.login` sends STAFF to `/wholesale/production` and everyone else
  to `/wholesale` (removed the hardcoded `navigate('/wholesale')` in
  `LoginPage`). `ProtectedRoute`'s `roles` mismatch also redirects to
  `/wholesale/production` — the one page every authenticated user can reach — so
  a staff user typing `/wholesale/clients` lands on Production, not a blank/403.

### Staff bottom bar has no "More" (its drawer would be empty)
- Staff nav is exactly Production / Packing / Staff — all fit as bottom tabs, so
  the "More" button is hidden for staff (rendered only when the drawer has
  items). Owner/admin keep Dashboard / Orders / Production / More. The staff
  "SOPs" and "Clock in/out" from the brief's bottom-bar sketch are **tabs inside
  the Staff page**, not routes, so they live under the Staff tab.

### Timesheets-title-for-staff is moot; API filtering is the real enforcement
- The brief asks the Timesheets tab to title staff hours "Your hours this week",
  but Step 4 removes the Timesheets tab from the staff view entirely (staff see
  only Clock in/out + SOPs). So no title change was needed; `/api/staff/hours`
  still filters to the caller's own row for staff as defence-in-depth. Staff see
  their own hours via the Clock tab.

## 2026-07-20 session (part 20): deployment — Railway (API) + Vercel (web)

Prepared the monorepo to ship: `apps/api` → **Railway** (Node + Postgres +
Redis), `apps/web` → **Vercel** (target `bakeryops.vercel.app`), GitHub
`melawlah/main-bakeryops`. No feature work — production hardening + config +
docs only. The actual deploy is manual (Claude Code can't click through the
Railway/Vercel dashboards); the full click-path is in the new **DEPLOY.md**.

### The one real blocker, and why it turned out to be a non-issue
The API runs on `tsx watch` in dev and imports `@bakeryops/shared`, which is
**consumed as source** (`packages/shared/package.json` `main`/`exports` point
at `./src/index.ts`, raw TS). The obvious fear: a compiled `node dist/index.js`
would try to import a `.ts` file at runtime and fail. **It doesn't** — because
`packages/shared` is **100% types** (no runtime exports) and every one of the
API's imports from it is type-only (28 `import type`, 0 value imports). `tsc`
therefore **erases every `@bakeryops/shared` import at emit** — verified:
`grep -rl "@bakeryops/shared" apps/api/dist/` returns nothing. So the compiled
API has **no runtime dependency** on the source-only shared package, and
`node dist/index.js` runs. `tsc` still needs shared resolvable at *build* time
(for type-checking), which the workspace install provides. No bundler, no
repointing shared's exports — the existing `tsc` build already works.

### Verified this session
- **API production build** (`npm run build:api` → `tsc -p tsconfig.build.json`)
  emits `dist/index.js`; shared fully erased; `scripts/` + `prisma/` kept out of
  `dist` (src-only build). Running `node dist/index.js` loads the **entire
  module graph**, passes the fail-fast env check, connects Redis/DB, and reaches
  `app.listen` (only failing on `EADDRINUSE` because the dev server holds 4000 —
  proof the compiled server is fully functional).
- **Web production build** (`npm run build:web` → `tsc -b && vite build`)
  succeeds; emits `dist/index.html`, `sw.js`, `manifest.webmanifest`, workbox SW
  (30 precache entries). The 760 kB main-chunk size warning is informational.
- **All three workspaces** `typecheck` (`tsc --noEmit`, `tsc -b --noEmit` for
  web) pass with zero errors.
- `.gitignore` already excludes `.env*`, `dist/`, `node_modules/` — no secrets
  or build artifacts committed.

### What was created / changed
- `apps/api/src/index.ts` — **STEP 1 + 8 hardening**: fail-fast boot check for
  `DATABASE_URL`/`JWT_SECRET`/`REDIS_URL`/`WEB_APP_ORIGIN` (one message listing
  all missing, `process.exit(1)`); `[startup]` logs (env, port, CORS origin);
  CORS now allow-lists localhost **only when `NODE_ENV !== production`** (prod's
  sole origin is `WEB_APP_ORIGIN`); `/health` now returns
  `{ status, timestamp, environment }`.
- `apps/api/package.json` — scripts: `build` → `tsc -p tsconfig.build.json`,
  `db:generate` (`prisma generate`), `db:migrate` (`prisma migrate deploy`),
  `db:setup` (`tsx scripts/migrate-and-seed.ts`), `postinstall` (`prisma
  generate`). `start` unchanged (`node dist/index.js`).
- `apps/api/tsconfig.build.json` — prod build config: extends the dev tsconfig,
  scoped to `src` only (keeps `prisma/seed.ts` + `scripts/` out of `dist`), no
  source maps/declarations.
- `apps/api/scripts/migrate-and-seed.ts` (`db:setup`) — migrate deploy +
  generate, and seeds **only** when `NODE_ENV !== production` **and**
  `SEED_DATABASE=true`. Production never seeds.
- `apps/api/railway.json`, `apps/api/nixpacks.toml`, `apps/api/Procfile` —
  Railway config (Nixpacks builder, `/health` check, migrate-then-start).
- `apps/web/vercel.json` + root `vercel.json` — Vite framework, workspace
  install/build, SPA rewrites to `index.html`, `sw.js`/`sw-push.js` no-cache
  headers, security headers.
- `ENVIRONMENT.md` — full env-var reference (required vs optional, secret vs
  public, per platform).
- `DEPLOY.md` — the manual Railway + Vercel click-path.

## Key decisions — this session (2026-07-20, part 20)

### Railway Root Directory = **repo root** (config lives at the root)
- Railway must build the API **from the monorepo root** (Root Directory left
  EMPTY), so `nixpacks.toml` + `railway.json` live at the **repo root**, not in
  `apps/api`. Three deploy failures walked this in:
  1. **`postinstall` → `Tracker "idealTree" already exists`** — a `postinstall`
     running `prisma generate` during the workspace `npm install` triggered npm's
     reentrancy error. Fix: removed `postinstall`; install uses
     `--ignore-scripts`; Prisma generate moved to the build phase only.
  2. **`cd ../..` → path above WORKDIR** — an install that stepped above the
     container root.
  3. **`@bakeryops/shared` 404 from the npm registry** — the real root cause:
     with **Root Directory = `apps/api`**, Railway isolates the build context to
     that subfolder, so the root `workspaces` config and `packages/shared` are
     absent and npm treats `@bakeryops/shared` as a registry package. Confirmed
     the local lockfile records it as a workspace link
     (`"resolved":"packages/shared","link":true`) — the setup is correct; only
     the isolated context broke it.
- **Final config (root-based):** `nixpacks.toml` install
  `npm install --ignore-scripts` (at `/app` = repo root, so the whole workspace
  is present and `@bakeryops/shared` links locally; type-only import, erased at
  emit → no runtime dep), build `npx prisma generate --schema=apps/api/prisma/
  schema.prisma` + `npm run build:api` (`tsc`), start `cd apps/api && prisma
  migrate deploy && node dist/index.js`. `railway.json` sets the Nixpacks
  builder, `/health` check, and the same migrate-then-start command.
- **Vercel differs on purpose:** web keeps Root Directory = `apps/web` (Vite
  bundles shared from source; `apps/web/vercel.json` installs from the repo root
  via `cd ../..`). See DEPLOY.md's "Note on Root Directory".

### Migrations auto-apply on deploy; production is NEVER seeded
- `railway.json` `deploy.startCommand` (and the `Procfile` `web:`/`release:`)
  run `prisma migrate deploy` before the server starts, so every deploy applies
  pending migrations. The seed is **test data** and is guarded three ways: the
  start command never calls it, `db:setup` refuses when `NODE_ENV=production`,
  and even in dev it only seeds with `SEED_DATABASE=true`. **Consequence /
  known gap**: a fresh prod DB has no login (no public sign-up; users are
  owner-invited). The first owner + bakery must be bootstrapped by hand (SQL /
  one-off script) — documented in DEPLOY.md §4 and added as the top post-deploy
  TODO. Deliberately did **not** build a bootstrap script (out of this brief's
  scope) nor relax the no-seed-in-prod rule.

### `@bakeryops/shared` stays source-only — build works via type-erasure
- Did **not** repoint shared's `package.json` to built JS, add project
  references, or bundle the API. Because shared is pure types and all API
  imports are type-only, `tsc` erases them; the existing build is sufficient and
  the "consumed as source" invariant (dev + Vite) is preserved unchanged. If a
  **runtime** value is ever added to `packages/shared`, this breaks — the API
  would then need shared built to JS (or bundled). Flagged as a TODO.

### CORS localhost is dev-only; `postinstall` runs `prisma generate`
- Production (`NODE_ENV=production`) allows exactly one origin, `WEB_APP_ORIGIN`
  — the localhost dev ports are conditionally excluded. `postinstall` →
  `prisma generate` ensures the Prisma client exists after any install
  (Railway build, local, and — harmlessly — Vercel's workspace install); the
  Nixpacks build phase also runs `db:generate` as belt-and-suspenders.

## 2026-07-20 session (part 19): Orders tab counts were an inconsistent partition (investigated, then fixed)

**Bug**: the Orders page showed e.g. `All (5) | Needs review 5 | Confirmed
(3) | Fulfilled (0) | Cancelled (0)` — "Needs review" appearing to exceed
"All", which looks mathematically impossible.

### Root cause (investigated against real data + the code)
The tab counts used **two different denominators**:
- `All` = `ordersInWeek.length` — **orders only, week-scoped** (createdAt in
  the current Mon–Sun week, `deletedAt IS NULL`).
- `Needs review` = `pendingOrders.length + visibleMessages.length`, where
  `pendingOrders` was **all-week** PENDING orders and `visibleMessages` were
  **WhatsApp messages** (REVIEW_REQUIRED, no linked order) — **not orders and
  not counted in `All`**, and not week-scoped.
- Confirmed/Fulfilled/Cancelled were week-scoped order counts.

So the 3 WhatsApp messages folded into "Needs review" but not into "All"
inflated it past "All" (the real DB had 5 week orders + 3 review messages;
"Needs review" = 2 pending + 3 messages = 5, "All" = 5). The counts weren't a
partition of a single set. (`recurringCostId`-style investigation confirmed:
messages have `parsedOrderId IS NULL` + status REVIEW_REQUIRED; the two counts
genuinely queried different universes.)

### Fix (frontend-only — make the tabs one consistent partition)
- **Count WhatsApp review messages in `All` too** (and render them in the All
  tab, alongside the status-tab-style order rows), so All = week orders +
  review messages.
- **Week-scope pending orders** (derive from `ordersInWeek`) so a pending
  order can never sit in Needs review without also being in All.
- Now `All = Needs review + Confirmed + Fulfilled + Cancelled` and
  `All ≥ Needs review` always hold. Verified against live data: `All (8) |
  Needs review 5 | Confirmed (3) | Fulfilled (0) | Cancelled (0)` →
  5 + 3 + 0 + 0 = 8 = All. Both the All and Needs review tabs render a merged,
  date-sorted list (order rows + message rows) via a shared `mergeItems`
  helper; the badge equals the visible row count in every tab.
- Kept messages **not** week-scoped (inbox model) — that's fine for the
  partition because they're counted identically in All and Needs review, and
  it keeps the Orders "Needs review" tab count equal to the sidebar/dashboard
  action-queue badge. The one accepted divergence: the sidebar counts
  **all-week** pending orders while the Orders tabs are week-scoped, so they
  differ only if a pending order sits outside the current week (rare; a
  pending order needing review is effectively always current).

`tsc --noEmit` clean in all three workspaces; `vite build` succeeds. No
API/DB change, so nothing to reseed.

**Note**: the message mentioned "two persistent bugs" but only BUG 1 (the tab
counts) was described — BUG 2 had no details, so only BUG 1 was fixed.

## 2026-07-20 session (part 18): the recurring-cost duplication bug — real root cause & DB-level fix

The long-standing "recurring costs show twice on the reporting page" bug —
which survived the part-14 fix — was finally root-caused and fixed at the
database level. **Root cause: a check-then-act race in `autopopulateWeek`,
triggered on every page load by React `<StrictMode>`.**

### Root cause (investigated, then proven)
- The reporting page auto-generates a report when none exists:
  `useEffect(() => load())` → `GET /week` (null) → `POST /week/generate`.
- `<StrictMode>` (main.tsx) **double-invokes the mount effect in dev**, so
  `load()` runs twice. Both `GET /week` return null (no report saved yet), so
  **both fire `POST /week/generate` concurrently**.
- Each generate → `computeReportData` → `autopopulateWeek`, which (part 14)
  did, per recurring cost: `findFirst(recurringCostId, week)` → if none,
  `create(...)`. That read-then-write is **not atomic**: two concurrent calls
  both read "not found", then both insert → duplicate lines. Every prior fix
  (idempotency guards, the part-14 per-cost check) still read-before-write, so
  none could stop concurrent inserts.
- **Proven empirically**: firing 10 concurrent `POST /generate` on a pristine
  week produced **43** operating costs (should be 8), each recurring line
  duplicated up to 6×. `recurringCostId` was confirmed correctly set (not
  null), and there was **no** unique constraint on the table.

### The fix (DB-level — duplicates now impossible regardless of concurrency)
- Added **`@@unique([bakeryId, recurringCostId, weekOf])`** on `OperatingCost`
  (migration `operating_cost_unique_recurring`, applied via `migrate deploy`).
  Postgres treats NULL `recurringCostId` as distinct, so manually-entered and
  labour lines (null) are **unaffected** — only auto-populated recurring lines
  are constrained. The migration first de-dupes existing rows (keeps the
  earliest per bakery/template/week via a `ctid` self-join) so the index can
  be created.
- Rewrote `autopopulateWeek`'s recurring copy from the findFirst/create loop to
  a single `prisma.operatingCost.createMany({ data: [...], skipDuplicates:
  true })`. `skipDuplicates` compiles to `INSERT … ON CONFLICT DO NOTHING`
  against the new index — **atomic and concurrency-safe**: overlapping
  generations insert once and silently skip the rest, no duplicate and no
  unique-violation error surfaced.

### Verified
- After the fix, **10 concurrent generates → exactly 8** operating costs, 0
  duplicate descriptions. Generating **3 times in a row** kept the count at 8
  each time; the reporting page's `pnl.operatingCosts` payload carries 8
  lines (one of each). The unique index
  `OperatingCost_bakeryId_recurringCostId_weekOf_key` is present. Reseeded to
  pristine (0 operating costs). `tsc --noEmit` clean in all three workspaces.
- **Known residual (benign, not the bug)**: StrictMode still fires two
  `POST /generate` per dev page load (two AI calls + report upserts) — now
  harmless (idempotent) but wasteful; guarding the frontend against the
  double-generate is a minor follow-up. The **labour** line (null
  `recurringCostId`) is not covered by the constraint and still uses
  findFirst/create — a duplicate there needs clock hours **and** concurrency
  (0 on pristine data); left as-is, documented.

## 2026-07-19 session (part 17): PWA — installable app, offline shell, brand icons

Made the web app an installable PWA with `vite-plugin-pwa`: a web manifest, a
Workbox-generated service worker (precache + runtime caching), brand icons
generated programmatically, install prompts (Android/desktop + an iOS Safari
banner), an offline page, and iPhone safe-area handling. Push notifications
(part 13) keep working — their handlers moved into a separate file the Workbox
SW imports. This unblocks the last item before deployment.

Verified working as of this session (build + preview + curl; no Chrome, so no
live Lighthouse run — see the checklist below):
- `tsc --noEmit` passes in all three workspaces; `vite build` succeeds and
  emits the PWA: `dist/manifest.webmanifest`, `dist/sw.js` (+ `workbox-*.js`),
  `dist/sw-push.js`, all 8 sized icons + apple-touch + favicon + maskable +
  `icon.svg`. Precache = **30 entries (~850 KiB)**.
- `dist/sw.js` `importScripts` references `/sw-push.js`; `dist/index.html`
  carries the manifest link, `theme-color`, `apple-touch-icon`,
  `apple-mobile-web-app-title`, and `viewport-fit=cover`.
- `npm run preview` serves everything 200: `/`, `/manifest.webmanifest`
  (content-type `application/manifest+json`), `/sw.js`, `/sw-push.js`,
  `/icon-192.png`. Icons are valid PNGs (sharp-generated, e.g. icon-512 =
  512×512).
- No DB/API changes this session (frontend-only), so nothing to reseed.

**PWA checklist (Lighthouse unavailable — no Chrome in this environment):**
web app manifest ✓ · icons for all sizes (72→512 + maskable) ✓ · service
worker (Workbox generateSW) ✓ · theme colour (#2C1810) ✓ · installable
(manifest + SW + start_url) ✓ · works offline (precache app shell + NetworkFirst
dashboard cache) ✓. Run a real Lighthouse PWA audit once deployed over HTTPS
and record the score.

## Key decisions — this session (2026-07-19, part 17)

### Push handlers split into `public/sw-push.js`, imported by the Workbox SW
- `vite-plugin-pwa` (`generateSW` mode) generates `dist/sw.js` and would
  overwrite any manual `public/sw.js`, so the part-13 manual SW was **deleted**
  and its `push`/`notificationclick` handlers moved to `public/sw-push.js`,
  pulled into the generated SW via `workbox.importScripts: ['/sw-push.js']`.
  Workbox owns precache + runtime caching; sw-push owns push. Registration is
  now `registerSW` from `virtual:pwa-register` in `main.tsx` (was a manual
  `navigator.serviceWorker.register('/sw.js')`).

### Icons are generated programmatically with `sharp` from an inline SVG
- `scripts/generate-icons.ts` (run via `npm run generate-icons`) renders a
  bread-loaf SVG (espresso on flour-white + a brick-oven wheat accent — brand
  colours only, reads as intentional not placeholder) to PNGs at 72/96/128/
  144/152/192/384/512, plus apple-touch (180), favicon (32), and a full-bleed
  maskable-512 (rounded corners removed). **To rebrand: replace the image
  files in `public/` — no code change** (or edit the SVG + re-run the script).
  The icons are committed to `public/`, not generated at build time.

### `registerType: autoUpdate` with a refresh confirm; PWA off in dev
- The SW auto-updates; `onNeedRefresh` shows a confirm() to reload to the new
  version, `onOfflineReady` logs. `devOptions.enabled: false` keeps the SW out
  of `npm run dev` so stale caches never confuse local development (the SW only
  exists in production builds).

### Caching strategy: precache the shell, NetworkFirst dashboard, CacheFirst fonts
- Workbox precaches all built `js/css/html/png/svg/woff2`. Runtime:
  `/api/dashboard/*` is **NetworkFirst** (5-min, 10-entry cache) so the
  dashboard shows last-known data offline; Google Fonts are CacheFirst (1yr).
  `navigateFallback: '/index.html'` serves the SPA shell offline, with
  `/api/*` and `/webhooks/*` on the denylist so those never get the shell.
  Other API calls aren't cached (they need fresh data — they simply fail
  offline; `OfflinePage` is available for that state).

### Install prompts are delayed, dismissible, and platform-aware
- `InstallPrompt` listens for `beforeinstallprompt` (Android/desktop Chrome),
  shows after 30s, and remembers dismissal in localStorage. `IOSInstallBanner`
  (iOS Safari only — no `beforeinstallprompt` there) shows manual "Share → Add
  to Home Screen" steps after 60s. Both hide when already `display-mode:
  standalone`. Rendered app-wide in `App.tsx` (outside `<Routes>`).

### iPhone safe-area insets
- `index.css` declares `--safe-area-inset-*` vars; `AppLayout`'s `<main>` pads
  top for the notch and bottom for `calc(4rem + env(safe-area-inset-bottom))`
  (tab-bar height + home indicator) on mobile, none on desktop. `BottomTabBar`
  already carried `pb-[env(safe-area-inset-bottom)]` (part 13). `index.html`
  uses `viewport-fit=cover` so env() insets are non-zero on notched devices.

## 2026-07-19 session (part 16): staff shift notifications (BullMQ/Redis), staff WhatsApp classification & unavailability

Wired up **scheduled shift notifications** with BullMQ + Redis: assigning a
staff member to a shift enqueues three delayed reminders (30 min before
start, 15 min before end, at shift end — WhatsApp + push), cancelled if the
assignment is removed. Also added **staff WhatsApp message classification**
(strict YES/NO availability replies, free-text "I'm unavailable" notices, and
owner alerts for anything else), a **StaffUnavailability** model + a
mark-unavailable UI on the schedule, and a **WhatsApp number field** on the
Team tab. Redis is running locally (verified `PONG`).

Verified working as of this session (curl + psql + redis-cli; Chrome
extension still disconnected — UI is typecheck/build-clean but not eyeballed):
- `tsc --noEmit` passes in all three workspaces; `vite build` succeeds.
- **Worker boots**: API startup logs "Shift notification worker running".
- **3 jobs per assignment**: assigning Franklin→Moulder for next week created
  exactly 3 `ShiftNotificationJob` rows (shift_reminder / clockout_reminder /
  checklist_reminder), all `scheduled`, at the correct UTC times (16:30 /
  00:45 / 01:00 Atlantic for the 5pm–1am Moulder shift). Removing the
  assignment flipped them 3 `scheduled` → 0 `scheduled`, 3 `cancelled` (BullMQ
  delayed jobs removed from Redis too).
- **Staff WhatsApp classification**: a webhook `YES` from Franklin's number →
  his latest PENDING availability request became `AVAILABLE`; a `NO` from
  Precious → `UNAVAILABLE`; both staff messages stored as `PARSED` (never in
  the order review queue); owner "✅ Staff confirmed" / "⚠️ Staff unavailable"
  notifications fired (2 rows each — one per owner).
- **Unavailability**: `POST /api/staff/unavailability` marked Farida off for a
  week, `GET …?weekOf=` returned it, `DELETE` removed it (204).
- **Team WhatsApp**: `GET /api/auth/users` returns `whatsappNumber`;
  `PATCH /api/auth/users/:id` set then cleared (null) a number.
- **Reseeded** pristine (0 shift jobs / unavailability / schedules) and
  **cleared the BullMQ queue keys from Redis** (reseed doesn't touch Redis).

## Key decisions — this session (2026-07-19, part 16)

### Three delayed reminders per assignment, tracked for cancellation
- `shiftNotificationsService.scheduleForAssignment` enqueues a BullMQ delayed
  job for each of: 30 min before `shiftDate` (shift_reminder), 15 min before
  `shiftEndDate` (clockout_reminder), and at `shiftEndDate` (checklist_reminder)
  — but only if that time is still in the future. Each enqueue writes a
  `ShiftNotificationJob` row (status `scheduled`, `bullJobId` recorded) so it
  can be found and removed. `cancelForAssignment` removes the BullMQ jobs and
  marks the rows `cancelled`. `assignShift` schedules on create/reassign
  (cancelling the prior person's jobs first); `removeAssignment` cancels.

### Scheduling is best-effort; Redis being down never breaks an assignment
- `lib/redis.ts` uses ioredis with `maxRetriesPerRequest: null` and logs
  (never throws) on connection errors, so the API boots even without Redis.
  `assignShift`/`removeAssignment` wrap the notification calls in `.catch()`
  and log — the assignment itself always succeeds. The worker is started by
  importing it in `index.ts`; `SIGTERM`/`SIGINT` drain it via `worker.close()`.

### The worker sends WhatsApp + push + writes the notification audit row
- `workers/shiftNotifications.worker.ts` builds a per-type message (the
  checklist reminder embeds the end-of-shift SOP), sends WhatsApp (no-op/log
  while Meta creds are placeholders) + `notificationsService.sendToUser`
  (push + `Notification` row), then marks the `ShiftNotificationJob` `sent`.
  `NotificationType` gained `shift_reminder`/`clockout_reminder`/
  `checklist_reminder` so payloads are typed (no `as any`).

### Inbound WhatsApp is routed by sender: staff → client → unknown
- `processIncomingMessage` now checks the sender against staff
  (`STAFF`/`ADMIN` by `whatsappNumber`) **first** → `handleStaffWhatsAppMessage`
  (not an order); else a known client → AI order parsing; else **unknown
  sender → REVIEW_REQUIRED** (we no longer auto-parse orders from random
  numbers — a human reviews and can create the client + order). The old
  `handleStaffAvailabilityResponse` pre-check was folded into this.

### Staff message classification is strict YES/NO + keyword unavailability + AI week-parse
- `classifyStaffMessage` (on the trimmed, upper-cased body): exact `YES` →
  availability_yes, exact `NO` → availability_no (per owner direction — strict,
  no fuzzy matching), a small keyword set ("NOT AVAILABLE", "CAN'T MAKE IT", …)
  → unavailability_notice, else unknown. YES/NO update the staff member's most
  recent PENDING `AvailabilityRequest` + reply + notify owners; if there's no
  pending request, a clarification is sent. An unavailability notice is fed to
  the AI (`parseUnavailabilityWeek`) to extract the Monday-week, then recorded
  via `staffService.markUnavailable(source:'whatsapp')`; if the week can't be
  parsed (no AI credits / ambiguous) the owner is asked to follow up. Unknown
  staff messages just notify owners. Every staff message is marked `PARSED`.

### `extractMessages` tolerates several webhook payload shapes
- Real Meta sends `text: { body }`; the extractor now also accepts `text` as a
  raw string and a `body`/`body.text` variant, so test harnesses (and the
  brief's own verification curl) work without a perfectly Meta-shaped payload.

### StaffUnavailability is week-level, Monday-normalized, unique per (user, week)
- `@@unique([userId, weekOf])`; `markUnavailable` normalizes `weekOf` to the
  week's Monday and upserts (so re-marking is idempotent). The schedule tab
  greys unavailable staff in the assign picker (can't be assigned) and shows a
  "Staff availability" strip with per-staff Mark unavailable / Mark available
  toggles. Marking is OWNER/ADMIN-gated.

### Team WhatsApp editing via a new generic `PATCH /api/auth/users/:id`
- `TeamMember`/`User` gained `whatsappNumber`; the invite flow accepts it and
  the Team tab edits it inline (empty → null clears it). The new route is
  owner-only and mounted before `/users/:id/role` (distinct paths, no capture
  conflict). Used for shift reminders + availability requests.

## 2026-07-19 session (part 15): QuickBooks Online integration (OAuth, auto-invoicing, payment sync, payroll export) + sidebar fix

Built the `modules/quickbooks` integration end-to-end and fixed the sidebar
collapse button. QuickBooks Online connects per-bakery via OAuth; fulfilled
orders auto-create + email invoices; payment status syncs back; and staff
hours export to a QuickBooks-Payroll CSV. All on **placeholder credentials**
(so real API calls fail gracefully with a 400 until Funmilola connects a real
sandbox app), but the whole surface — schema, service, routes, order/client
drawers, and a new Settings **Integrations** tab — is wired and typecheck/
build-clean. Also carried forward and re-verified the part-14 review-count
and duplicate-recurring-cost fixes.

Verified working as of this session (curl + psql; Chrome extension still
disconnected — UI is typecheck/build-clean but not eyeballed):
- `tsc --noEmit` passes in all three workspaces; `vite build` succeeds.
- **Connection status**: `GET /api/quickbooks/status` → `{isConnected:false}`
  on pristine data. `GET /api/quickbooks/connect` returns the Intuit OAuth
  URL (`https://appcenter.intuit.com/connect/oauth2?client_id=...`).
- **Graceful when disconnected**: `POST /api/quickbooks/invoices/:id` → **400**
  ("QuickBooks not connected") rather than a crash.
- **Payroll export**: `GET /api/quickbooks/payroll/export?periodStart=&periodEnd=`
  returns 4 staff (owners excluded), 0 hrs on pristine data (no clock events),
  a correct CSV header + per-staff rows, and saves a `PayrollExport` row;
  `GET /payroll/exports` lists it.
- **Carry-forward re-verified**: dashboard review count **5** = 2 pending
  orders + 3 unreviewed messages; generating a report **twice** yields 8
  operating costs with **zero** duplicates and every recurring op-cost row
  carrying a non-null `recurringCostId`.
- **Reseeded** to pristine (0 operating costs / payroll exports / QB logs /
  week reports, `qbIsConnected:false`). The seed reset block now clears the
  two new QB-related tables first (they FK to Bakery).

## Key decisions — this session (2026-07-19, part 15)

### QuickBooks is per-bakery OAuth; everything degrades gracefully while disconnected
- The six `qb*` columns on `Bakery` hold the OAuth tokens + realm.
  `getTokens` throws `QuickBooksNotConnectedError` unless `qbIsConnected`,
  and refreshes the access token when within 5 min of expiry.
  `createInvoice`/`syncPaymentStatus`/`syncAllPayments` therefore return a
  **400** (not a 500) when disconnected, and the order drawer shows "Connect
  QuickBooks in Settings". `getAuthUrl` still builds a valid Intuit OAuth URL
  from whatever creds are set (placeholders included), so the Connect button
  redirects even before real creds exist (the redirect just fails at Intuit).

### Auto-invoice on fulfilment is fire-and-forget, never blocks the status change
- `orders.service.updateStatus` — when an order goes to **FULFILLED** and the
  bakery has `qbIsConnected` and the order isn't already invoiced — calls
  `quickbooksService.createInvoice` **without awaiting** (via a dynamic
  `import`, so QuickBooks stays out of the orders module's static graph). A
  failure is logged to console + the `QuickBooksLog`, but the status update
  still succeeds; the owner retries from the order detail drawer.

### The OAuth callback is public; `state` carries the bakeryId
- Intuit redirects to `GET /api/quickbooks/callback` with no auth header, so
  it mounts on a **public** sub-router (before the authenticated one). The
  `state` param is base64url-encoded JSON `{bakeryId, nonce}`; the callback
  decodes it to know which bakery to attach tokens to, then redirects the
  browser to `…/settings?tab=integrations&qb=connected|error`. **TODO**: the
  nonce isn't yet stored/verified server-side, so `state` is not true CSRF
  protection — fine for the single-tenant scaffold, harden before multi-tenant.

### Invoices: QB customer is auto-created on first invoice; line items use a placeholder QB item
- `findOrCreateCustomer` searches QuickBooks for a customer by `DisplayName`,
  links it if found, else creates one from the client's name/email/phone/
  address — all lazily on the first invoice (no manual linking UI; the client
  drawer just shows the link status). Invoice line items reference a single
  placeholder QB item (`ItemRef {value:'1', name:'Services'}`) — **TODO**: map
  to real QuickBooks item IDs once products are set up in QB. Invoices are net-30,
  `EmailStatus:'NeedToSend'` when the client has an email (QuickBooks emails
  them automatically), and every attempt (success or failure) writes a
  `QuickBooksLog` row with the request/response payloads.

### Payment status is derived from the invoice balance; sync is manual or bulk
- `syncPaymentStatus` reads the QB invoice and maps `Balance === 0 → paid`,
  `0 < Balance < TotalAmt → partial`, else `unpaid`, writing
  `qbPaymentStatus`/`qbPaymentSyncedAt` on the order. The order drawer has a
  per-invoice "↻ Sync payment status"; Settings → Integrations has a
  "Sync all payments" that loops every unpaid/partial invoice
  (`syncAllPayments`) and reports how many succeeded.

### Payroll export is clock-derived, owner-excluded, saved + re-downloadable
- `generatePayrollExport` pairs each non-owner staff member's clock events
  over the period (own CLOCK_IN→CLOCK_OUT pairing, overnight-safe via the
  +24h guard), × the bakery `labourRatePerHour`, into a CSV. It saves a
  `PayrollExport` row (with the full file content) and returns the summary +
  `csvContent`; the frontend triggers a client-side blob download and toasts
  the totals. Previous exports are listed (`GET /payroll/exports`) and
  re-downloadable (`GET /payroll/exports/:id/download`, served as `text/csv`).
  `shiftName` is a generic "Production shift" (clock events aren't tied to a
  shift template) — a refinement, not a blocker.

### Settings gains a 7th "Integrations" tab; the QB callback deep-links to it
- `SettingsPage` reads `?tab=` to open a specific tab (so the OAuth callback's
  `…?tab=integrations&qb=connected` lands there) and surfaces `?qb=` as a toast
  before stripping it from the URL. The Integrations tab holds the QuickBooks
  connect/disconnect/sync-all UI and the payroll-export date-range + previous
  exports. Route mount stays `ProtectedRoute` (Settings nav is owner-gated;
  the QB mutation routes are additionally `requireOwner`).

### Sidebar collapse button: a real icon, not a raw "[" character (Step 10)
- `Sidebar.tsx`'s collapse toggle rendered a literal `[`. Replaced with
  Lucide `PanelLeftClose` (expanded) / `PanelLeftOpen` (collapsed), subtle
  `text-flour-white/30 hover:text-flour-white/60`, with title + aria-label.

### Step 11 (carry-forward) needed no new code — part 14's fixes hold
- The inflated review count and duplicate recurring costs were already fixed
  in part 14 (parsedOrderId-aware counts everywhere; per-recurring-cost
  defensive `autopopulateWeek`; `RecurringCost` unique constraint; seed
  upsert). Re-verified this session against fresh data — counts are
  consistent and generating twice produces no duplicates, with every
  autopopulated row carrying its `recurringCostId`. Only change needed was
  extending the **seed reset** to delete `QuickBooksLog`/`PayrollExport`
  before `Bakery` (new FKs), which had silently broken reseeding.

## 2026-07-18 session (part 14): bug-fix pass — review counts, message→order linking, duplicate costs, premix visibility, schedule add-day

A focused fixes session on five defects surfaced by browser testing.
**(1)** The Orders "Needs review" count was inflated (it counted messages
regardless of whether they'd already become orders). **(2)** Creating an
order from a WhatsApp message didn't remove the message from the review
queue. **(3)** Recurring costs duplicated in a week's P&L (5 fixed costs
showed twice). **(4)** The premix section still wasn't reliably the first
thing on the Production page. **(5)** The Staff schedule had no way to add
an extra production day. All five are fixed, typecheck clean, and verified
via curl + psql.

Verified working as of this session (curl + psql; Chrome extension still
disconnected, so UI is typecheck/build-clean but not eyeballed):
- **Review counts consistent**: pristine data has 2 pending orders + 3
  genuinely-unreviewed messages. `GET /api/dashboard/alerts` → count **5**;
  `GET /api/whatsapp/unreviewed-count` → **3**; `GET
  /api/whatsapp/messages?status=REVIEW_REQUIRED&hasOrder=false` → **3** (vs
  5 for all messages). These now all agree.
- **Message→order linking**: `POST /messages/:id/review` with
  `{status:'ORDER_CREATED', parsedOrderId}` flips the message and drops the
  unreviewed count 3→2 immediately (it leaves the Needs review queue).
- **No duplicate costs**: generating a report **twice** produces exactly 8
  operating costs (5 fixed + 3 delivery), zero duplicates by
  description+week; `RecurringCost` has zero duplicate descriptions.
- **Schedule add-day**: creating a schedule shows derived [Wed, Thu];
  `POST /schedule/:id/days` with Friday → productionDates [Wed, Thu, Fri];
  a duplicate date → 400; an out-of-week date → 400.
- **Reseeded** to pristine (0 operating costs, 8 recurring, 5 messages, 0
  reports, 0 schedules, 3 unreviewed messages).

## Key decisions — this session (2026-07-18, part 14)

### "Needs review" = genuinely-unreviewed messages + PENDING orders (SUPERSEDED by part 19)
- A message needing review is `REVIEW_REQUIRED` **and** `parsedOrderId IS
  NULL` (flagged, not yet an order) — that definition is unchanged and shared
  by `dashboard.getAlerts`, the sidebar/mobile badge, and `getUnreviewedCount`.
  **Part 13/14 originally made the Orders "Needs review" tab count all-week
  pending orders + messages while "All" counted only week-scoped orders,
  which made "Needs review" appear to exceed "All".** Part 19 fixed that: on
  the Orders page, pending orders are now **week-scoped** (like the other
  status tabs) and **review messages are counted in `All` too** (and rendered
  in the All tab), so the tabs form a real partition
  (`All = Needs review + Confirmed + Fulfilled + Cancelled`, `All ≥ Needs
  review`). The sidebar/dashboard badge stays the all-week action queue —
  it can differ from the week-scoped Orders tabs only if a pending order sits
  outside the current week. See the part-19 entry.

### `hasOrder` filter + `parsedOrderId`-aware count are the core of the fix
- `getMessages` gained a `hasOrder?: boolean` filter (`false` →
  `parsedOrderId: null`, `true` → `{ not: null }`); the route maps
  `?hasOrder=false|true`. `getUnreviewedCount` now filters `status:
  REVIEW_REQUIRED, parsedOrderId: null`. `dashboard.getAlerts` counts
  pending orders (no week filter) + the same parsedOrderId-null message
  count. The Orders page fetches `?status=REVIEW_REQUIRED&hasOrder=false`.

### Creating an order from a message links + resolves it in one step
- `NewOrderDrawer.onCreated` now passes the created `Order` back.
  `MessageDetailDrawer` uses it to `POST /messages/:id/review` with
  `{status:'ORDER_CREATED', parsedOrderId: order.id}`, so the message
  immediately leaves the review queue (which filters on REVIEW_REQUIRED +
  parsedOrderId null) and links to its order. `markAsReviewed` gained an
  optional `{status?, parsedOrderId?}` body (defaults to PARSED for the
  plain "mark resolved" path). The Orders page refetches after either.

### Duplicate costs: `autopopulateWeek` is now defensive PER recurring cost
- The old guard ("does the week have ANY operating cost? if so, skip") could
  double-populate when the set of recurring costs changed between
  generations (which is exactly how the 5-fixed-costs-twice bug arose —
  delivery costs were added to the templates after an earlier populate).
  Now each active recurring cost is copied only if the week has no
  `OperatingCost` with that `recurringCostId` yet — so regenerating is
  always safe and newly-added templates get picked up. **Consequence**:
  deleting a recurring line for one week is no longer permanent —
  regenerating re-adds it (there's no per-week tombstone). Manual /
  non-recurring lines (labour, ad-hoc) are never touched.

### `RecurringCost` gets a `@@unique([bakeryId, description])` constraint
- Prevents duplicate recurring-cost *templates* (a second "Rent"), which
  would then double-populate. The seed **upserts** by that key (safe to
  re-run without a full reset); `recurringService.create` checks for an
  existing row first and **reactivates** a soft-deleted (`isActive:false`)
  one with the same description rather than colliding, or throws
  `DuplicateRecurringCostError` (→ 400) if an active one already exists.
  Migration `add-recurring-cost-unique` was written by hand and applied with
  `prisma migrate deploy` because `migrate dev` is non-interactive in this
  environment and balks at the constraint's "could fail on dup data" prompt
  (there were no dup templates, so it applied cleanly).

### PremixSection extracted to its own file; renders always, second, from an independent fetch
- `components/production/PremixSection.tsx` now owns the premix UI and
  accepts `premix: PremixStatus | null` (rendering **0** while data loads),
  so it can never be conditionally hidden. On the Production page it renders
  immediately after the header — before the loading/skeleton branch and the
  week-plan conditional — and its data is fetched **independently** of the
  week/mix/product requests (a separate `apiClient.get('/premix').then(...)`,
  not awaited inside the week `Promise.all`), so it paints as soon as its own
  response returns. Premix history stays inside the week-plan block (there's
  nothing to show without a plan).

### Schedule "add day" persists extra dates via `Schedule.additionalDates`
- The grid's `productionDates` are derived (ProductionWeek days else
  Wed/Thu), so adding an arbitrary day needs persistence:
  `Schedule.additionalDates DateTime[]` holds user-added days.
  `mergeProductionDates(derived, additional)` unions them (de-duped by
  calendar day, sorted) everywhere productionDates are computed (getSchedule,
  createSchedule, sendAvailabilityRequests). `addScheduleDay` (POST
  `/api/staff/schedule/:id/days`, manager-gated) validates the date is
  within the schedule's Mon–Sun week and not already present, then pushes it.
  The new column's empty shift slots render client-side (no placeholder
  StaffAssignment rows — same pattern as an empty schedule). Availability
  requests sent afterward include the added days. Migration
  `add-schedule-additional-dates` applied via `migrate deploy` (same
  non-interactive reason as above).

## 2026-07-18 session (part 13): Messages→Orders merge, reporting section-collapsing, projected COGS & the notifications module

Four themes. **(1) Messages merged into Orders**: the standalone
`/wholesale/messages` page (part 12) is **deleted**; unreviewed WhatsApp
messages now live in the Orders page's **Needs review** tab alongside
pending orders (two visually distinct row types), and the dashboard/sidebar
badges collapse to a single combined "needs review" count. **(2) Reporting
section-collapsing**: the reporting page's major sections (P&L, 5-week
trend, Client performance, Products to watch, AI analysis, Inventory
suggestions) are now **top-level collapsible**, all collapsed by default
with the key-metrics row always visible; the per-week collapse state
persists to localStorage. The part-12 *internal* P&L collapsing was removed
(wrong level) — the P&L section renders flat when its page-level section is
open. **(3) Projected COGS**: cost of goods is computed both from completed
production runs (actual) and from confirmed orders (projected); the P&L
shows projected pre-production and switches to actual once a run completes.
**(4) Notifications module** (`modules/notifications`): web-push + WhatsApp
owner alerts on low stock and messages needing review, with a service
worker, a Settings toggle, and VAPID keys generated into `.env`.

Verified working as of this session (curl + psql; Chrome extension still
disconnected, so the new UI typechecks + production-builds clean but was
not eyeballed):
- `tsc --noEmit` passes in all three workspaces; `vite build` succeeds.
- **Dashboard alert** is now a single combined line: "6 orders need your
  review before production" (pending orders + unreviewed messages), taps
  through to `/wholesale/orders?tab=review`.
- **Projected COGS**: generating a report for a week with no completed runs
  returns `cogsIsActual:false`, `costOfGoods` = `costOfGoodsProjected`
  ($814.43 from confirmed orders), `costOfGoodsActual:0`. After a run it
  flips to actual (part-11 path, unchanged math).
- **Notifications**: `GET /api/notifications/vapid-key` returns the public
  key (no auth). Setting Flour below threshold via `PATCH
  /api/inventory/:id/stock` wrote **two `low_stock` Notification rows**
  (one per owner) — "Flour is running low — 15 bags remaining (threshold:
  20 bags)". Push send no-ops (VAPID set but no subscriptions), WhatsApp
  send no-ops (placeholder creds), the Notification row is always logged.
- **Reseeded** to pristine (0 notifications, 0 subscriptions, 5 messages,
  0 reports/operating costs) — the reset block now clears
  `Notification`/`PushSubscription` too.

## Key decisions — this session (2026-07-18, part 13)

### Unreviewed WhatsApp messages live in the Orders "Needs review" tab, not week-scoped
- The Needs review tab merges **week-scoped pending orders** with **all**
  unreviewed WhatsApp messages (status REVIEW_REQUIRED), sorted newest
  first. Messages are deliberately *not* week-scoped — the review queue is
  an inbox, and this makes the tab count match the dashboard/sidebar
  combined badge (server `getAlerts` counts all review messages + this
  week's pending orders). Order rows keep the existing design; message rows
  are visually distinct (`bg-golden-crust/5`, message icon, golden "Needs
  review" badge) and open the new `MessageDetailDrawer` rather than the
  order drawer. Other tabs (All / Confirmed / Fulfilled / Cancelled) show
  orders only.

### The Orders nav badge reuses the dashboard alert's combined count (one source of truth)
- Both the sidebar Orders item and the mobile Orders tab fetch
  `GET /api/dashboard/alerts` and read the `review_required` alert's
  `count`, rather than re-summing orders + messages client-side. The old
  Messages-specific `/whatsapp/unreviewed-count` badge is gone. Refetched
  on every route change so it clears as the queue is worked.

### Dashboard "needs review" is one alert, one count, phrased as orders
- `dashboard.service.getAlerts` now emits a single `review_required` alert
  with `count = pendingOrders + unreviewedMessages`, worded "N orders need
  your review before production" (messages are folded into the orders
  review concept now that they share a tab). Replaces part 12's "N orders
  and M messages" two-part phrasing.

### MessageDetailDrawer moved to `components/orders/`, and "create order" also resolves the message
- The message-review drawer now lives at
  `components/orders/MessageDetailDrawer.tsx` (it belongs with Orders).
  "Create order from this message →" opens `NewOrderDrawer` pre-filled with
  the client + message body (part-12 prefill props), and on success it also
  POSTs `/whatsapp/messages/:id/review` so the message leaves the queue
  (the new PENDING order now carries the review). "Mark as resolved" flips
  the message to PARSED via the same endpoint. The parent refetches on
  either, so the Needs review tab updates without a manual refresh.

### Reporting sections collapse at the page level; the P&L renders flat inside
- Part 12 made the *P&L subsections* collapsible; that was the wrong level.
  This session removed that and made the six **major sections** (P&L,
  5-week trend, Client performance, Products to watch, AI analysis,
  Inventory suggestions) collapsible via a shared `CollapsibleSection`
  header, all collapsed by default, with the key-metrics row pinned above
  them always-visible. `PnLSection` now renders every subsection flat
  (Revenue, COGS, Labour, Delivery, Fixed costs, summary) whenever the P&L
  page-section is open. Collapse state persists to
  `localStorage['report_sections_${weekKey}']` per week (date-only key), so
  each week independently remembers what was open.

### Cost of goods is computed both ways; the P&L prefers actual, falls back to projected
- `calculateCostOfGoods` returns `{ actual, projected }`. **actual** scales
  the per-mix recipe by mixes completed in this week's production runs;
  **projected** scales it by the mixes *needed* to fill this week's
  CONFIRMED orders (`Σ Math.ceil(item.quantity / product.loavesPerMix)`).
  `computeReportData` shows actual when a run has completed
  (`cogs.actual.hasData`), otherwise projected — so the P&L is never blank
  before production. `WeeklyPnL` gained `costOfGoodsActual`,
  `costOfGoodsProjected`, `cogsIsActual`; the reporting page/PnLSection
  label the COGS section "from production runs" vs "projected from
  confirmed orders" (+ an italic "updates to actual after production" note)
  and the Cost-of-goods metric card shows "projected" when applicable.

### Notifications fan out to push + WhatsApp + a log row; the module cycle is broken by a dynamic import
- `notificationsService.sendToOwners` → `sendToUser` sends a web-push
  message to each of the user's `PushSubscription`s, a WhatsApp message to
  their personal number, and always writes a `Notification` audit row
  (`channel:'both'`). `sendPush` prunes dead subscriptions on 404/410.
  `notifications.service` and `whatsapp.service` form a cycle (whatsapp
  triggers review notifications; notifications send via whatsapp), broken
  by **dynamically importing** `whatsappService` inside
  `sendWhatsApp` — so only whatsapp→notifications is a static edge.

### Push/WhatsApp degrade to logging; the Notification row is always written
- Web push no-ops (logs) when VAPID keys are unset or the user has no
  subscription; WhatsApp alerts no-op while Meta creds are placeholders;
  either way the `Notification` row is still created, so the audit trail is
  complete regardless of delivery. VAPID keys were **generated this session
  and committed to `apps/api/.env`** (dev), public key mirrored to
  `apps/web/.env` as `VITE_VAPID_PUBLIC_KEY`.

### Notification triggers: low stock (2 paths) + message-needs-review (3 paths)
- `inventory.service.notifyIfLowStock` (exported) fires from `updateStock`
  after a manual stock edit and from `completeProductionRun` for each
  ingredient that drops to/below threshold post-deduction. A shared
  `whatsapp.service.flagForReview` sets a message REVIEW_REQUIRED **and**
  notifies owners — called from all three review paths (no AI key, AI
  flagged, no product match). All triggers are best-effort (try/catch;
  a notification failure never breaks the underlying write).

### Owners' personal WhatsApp numbers live in env, keyed by login email
- `sendWhatsApp` maps `FUNMILOLA_EMAIL`/`MOLOLUWA_EMAIL` →
  `FUNMILOLA_WHATSAPP`/`MOLOLUWA_WHATSAPP` (placeholders today), falling
  back to the user's client-facing `whatsappNumber`. Separate from the
  client-facing WhatsApp number so owner alerts and client messaging can
  use different numbers.

## 2026-07-17 session (part 12): P&L UX overhaul (auto-generate, collapsible sections, automatic labour + delivery) & the WhatsApp integration

Two big themes. **(1) Reporting UX**: the reporting page now
**auto-generates** a report the moment you land on a week with none (no
click); the P&L became a set of **collapsible sections** (Revenue always
shown, Cost of goods / Labour / Delivery / Fixed costs collapsed by
default showing only their totals, P&L summary pinned); **labour is
auto-calculated** from staff clock records × a new bakery `labourRatePerHour`
(default $15.65, editable in Settings) and auto-added to each week's P&L,
with a per-staff breakdown when expanded and a manual-override escape hatch;
**delivery costs** for Fredericton/Saint John/Moncton are seeded as
recurring costs so every week is pre-populated. **(2) WhatsApp**
(`modules/whatsapp`): a real inbound webhook → AI order-parsing → auto-create
(PENDING) or flag-for-review pipeline, a new **Messages** page (the eighth
wholesale sidebar page) with filters + a review drawer, a sidebar/mobile
**unreviewed badge**, the dashboard alert now counts messages too, and
staff **availability requests go out over WhatsApp** with inbound YES/NO
handling. All credentials are placeholders, so outbound sends + signature
enforcement are skipped while inbound parsing still runs.

Verified working as of this session (curl + psql; Chrome extension still
disconnected, so the new UI typechecks + production-builds clean but was
not eyeballed):
- `tsc --noEmit` passes in all three workspaces; `vite build` succeeds.
- **Labour cost**: `GET /api/reporting/labour?weekOf=` returns
  `{totalHours:0, labourRatePerHour:15.65, totalCost:0, staffBreakdown:[]}`
  on pristine data (no clock events). `PATCH /api/bakery/labour-rate`
  `{labourRatePerHour:16}` updated it (reverted). Report generation
  autopopulates the 5 fixed + **3 delivery** recurring costs (Fredericton
  70, Saint John 175, Moncton 40) → `totalOperatingCosts 750.66`; no
  labour line is added when there are 0 clocked hours (correct — it's
  added once, only when hours > 0).
- **Auto-generate**: the reporting page's loader now GETs the saved
  report and, if null, immediately POSTs `/week/generate` (backend
  unchanged; this is a frontend behaviour change).
- **WhatsApp webhook**: `GET /webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=bakeryops_webhook_verify_2026&hub.challenge=test123`
  → returns `test123`; a wrong token → **403**. A `POST` with a
  Meta-shaped payload (`entry[].changes[].value.messages[]`) extracted the
  message, saved it, and fired the real Anthropic parse call — which
  returned **FAILED** with "credit balance is too low" (the account is out
  of credits, same as parts 10–11), proving the pipeline is wired
  end-to-end; with credits it would auto-create an order or flag for
  review.
- **Messages API**: seed creates **5 test messages** (2 ORDER_CREATED
  linked to real orders, 3 REVIEW_REQUIRED). `GET /api/whatsapp/messages`
  returns all 5 with client joined; `GET /unreviewed-count` → `{count:3}`;
  `POST /messages/:id/review` flipped one to **PARSED** and dropped the
  count to 2. `GET /api/dashboard/alerts` now reads **"2 orders and 3
  messages need your review before production"**.
- **Reseeded** to pristine (5 messages, 0 reports, 0 operating costs,
  labour rate 15.65, 8 recurring costs).

## Key decisions — this session (2026-07-17, part 12)

### Labour cost is auto-calculated from clock records; the rate lives on the Bakery
- `Bakery.labourRatePerHour` (Float, default 15.65) is the hourly rate.
  `recurringService.calculateLabourCost(bakeryId, weekOf)` pairs each
  staff member's clock events for the week (reusing `clock.service`'s
  `pairClockEvents`, which handles overnight shifts via full timestamps),
  sums hours, and multiplies by the rate. Hours are attributed to the
  clock-in; an open clock-in accrues only up to the **week's end** (never
  runaway to "now" for a past week). `GET /api/reporting/labour?weekOf=`
  returns the total + per-staff breakdown for the P&L Labour section's
  expanded view. The rate is edited via **`PATCH /api/bakery/labour-rate`**
  (owner-only) from Settings → Bakery.

### `calculateLabourCost` lives in `recurring.service.ts`, not `reporting.service.ts` — to dodge a circular import
- The brief put it in `reporting.service.ts`, but `autopopulateWeek`
  (in `recurring.service.ts`) needs it, and `reporting.service` already
  imports `recurring.service` — so putting it in reporting would create a
  cycle. It's defined in `recurring.service.ts` and **re-exported** on
  `reportingService.calculateLabourCost` so the route + service surface
  the brief specified still exists. Documented deviation.

### `autopopulateWeek` now seeds recurring costs AND an auto labour line — two independent idempotency checks
- Previously it no-op'd entirely if the week had *any* operating cost.
  Now the recurring-cost copy is still guarded by "no operating costs
  yet," but labour is a **separate** check: if the week has no `labour`
  category row and clocked hours > 0, it adds one (`description:
  "Weekly staff — N hrs"`, `isRecurring:false`). So a labour line lands on
  first generation without clobbering manual edits, and never duplicates.

### Delivery costs are seeded recurring costs (per-city), not a special case
- Fredericton ($70), Saint John ($175), Moncton ($40) are seeded as
  `category:'delivery'` recurring costs, so they autopopulate every week
  through the exact same path as the fixed costs. They're editable per
  week (amounts vary by driver) without touching the templates. Total
  recurring costs is now **8** (5 fixed + 3 delivery).

### Manual labour override is detected by comparing stored vs computed, no schema flag
- The Labour section's total is the stored labour operating-cost row's
  amount; the expanded breakdown shows the live computed figure from
  `/labour`. "(manually adjusted)" shows when the two differ by > $0.01
  (and a computed value exists) — a derivation that survives reloads with
  no extra schema. "Edit amount manually" edits the labour row (or creates
  one if none exists, e.g. zero clocked hours).

### P&L sections are collapsible; all collapsed by default, summary pinned
- `PnLSection` keeps an `expanded` record (`cogs/labour/delivery/fixed`,
  all false initially). Revenue is a plain always-visible line (no toggle);
  each cost section is a header (name · total · chevron) that expands to
  its breakdown; the P&L summary (Revenue → Gross profit → Labour /
  Delivery / Fixed → Net profit) is always visible at the bottom. The
  labour breakdown is fetched lazily the first time that section opens.

### Reporting page auto-generates on landing; "Regenerate" became a quiet "↻ Refresh report"
- The page loader GETs the saved report and, when there is none,
  immediately POSTs `/week/generate` (showing the generating skeleton).
  Since a report almost always exists after that, the old prominent
  "Regenerate report" button is now a small, quiet **↻ Refresh report**
  link at the top right. Auto-generation runs for **any** week with no
  saved report (not just the current one) — matching the brief's loader.

### WhatsApp: inbound webhook → AI parse → auto-create (PENDING) or flag for review
- `whatsapp.service.processWebhookPayload` extracts messages from Meta's
  nested payload shape, matches the sender to a `Client` by phone (trailing
  10 digits), saves a `WhatsAppMessage`, then AI-parses it. **High
  confidence + not flagged + ≥1 catalog-matched product → auto-create a
  `wholesale` order** via `ordersService.create` (status **always PENDING**
  — a human still confirms it on the Orders page); otherwise the message
  is set **REVIEW_REQUIRED** with the AI's reason. No API key, or a parse
  error, routes to REVIEW_REQUIRED / FAILED respectively (never a silent
  bad order). Parsing is **inline** (no job queue yet — TODO).
- Model is `process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5'` (the brief's
  `claude-sonnet-4-6` isn't a real id — same call made in parts 10–11).

### WhatsApp is "not configured" while credentials are placeholders — inbound still works, outbound + signature check are skipped
- `whatsappConfigured()` treats the integration as off while
  `WHATSAPP_ACCESS_TOKEN`/`WHATSAPP_PHONE_NUMBER_ID` start with
  "placeholder". In that state `sendMessage` logs instead of calling Meta,
  and the webhook signature (`x-hub-signature-256`) is not enforced — the
  raw-body HMAC check is a documented **TODO** that needs `express.raw()`
  wired before the global `express.json()` once real creds land. Inbound
  parsing runs regardless, so the Messages page works on seeded/test data.

### Webhook is public (no auth), rate-limited separately; the API surface is authenticated
- `whatsappWebhookRouter` mounts at `/webhooks/whatsapp` **before** the
  authenticated routes and has its own 100-req/min limiter (Meta sends
  bursts). It always responds 200 (even on internal error) so Meta doesn't
  retry. The `whatsappRouter` (`/api/whatsapp/*`) is `requireAuth` at the
  mount; `/send` is additionally `requireOwner`. The webhook attributes
  inbound messages to `SEEDED_BAKERY_ID` (single-tenant — TODO: resolve
  bakery from the payload's `phone_number_id` when multi-tenant).

### Staff availability requests now send over WhatsApp; inbound YES/NO is handled before order parsing
- `staff.service.sendAvailabilityRequests` still persists PENDING
  requests, then sends a WhatsApp message to each staff member who has a
  `whatsappNumber` (new nullable column on `User`; seeded with placeholder
  NB numbers). Inbound, `handleStaffAvailabilityResponse` runs **before**
  order parsing: if the sender matches a staff `whatsappNumber` with a
  pending request, a `YES`/`NO` updates it to AVAILABLE/UNAVAILABLE and
  replies with a confirmation — so a staffer's "YES" is never mis-parsed
  as an order.

### Dashboard "needs review" alert now counts orders + messages in one line
- `dashboard.service.getAlerts` counts REVIEW_REQUIRED WhatsApp messages
  (queried directly, no cross-module import) alongside pending orders and
  emits a single combined alert: "N orders and M messages need your review
  before production" (either half omitted when zero).

### Messages page is the 8th wholesale page; sidebar/mobile carry a live unreviewed badge
- New `MessageReviewPage` at `/wholesale/messages` (between Dashboard and
  Orders in the sidebar; in the mobile "More" drawer). Filter tabs (All /
  Needs review / Order created / Failed), a row list, and a detail drawer:
  ORDER_CREATED shows the parsed order (fetched by `parsedOrderId`) with a
  "View created order →" link; REVIEW_REQUIRED/FAILED offer "Create order
  manually →" (opens `NewOrderDrawer` pre-filled with the client + message
  body — two new optional props), "Mark as resolved" (→ PARSED), and
  "Reply on WhatsApp" (with the "available once credentials are configured"
  notice). Sidebar + `BottomTabBar` fetch `/unreviewed-count` on every
  route change and render a badge (a dot on mobile "More").

## 2026-07-17 session (part 11): cost of goods & the weekly profit-and-loss report

Building on part 10's reporting page, this session added a full
**cost-of-goods and profit-and-loss** layer. Ingredients gained a
per-base-unit **`unitCost`** (CAD); a new **`RecurringCost`** model holds
weekly fixed costs (rent, insurance, software, utilities, bank charges)
that are **auto-populated** into each week's operating costs the first
time a report is generated for that week. The reporting service now
computes real COGS from completed production runs (mixes × per-mix
quantity × unit cost) and a genuine P&L (revenue → COGS → gross profit →
operating costs → net profit). The reporting page's top metrics became a
**P&L headline** (Revenue / Cost of goods / Net profit) and gained a full
**editable P&L section** — read-only revenue + COGS breakdown, plus
Labour / Delivery / Fixed-costs subsections with inline add/edit/delete
that update the net-profit total in real time, and a pinned P&L summary.
Settings gained a sixth **Costs** tab for managing recurring costs, and
the ingredient edit drawer gained a **unit cost** field. The AI narrative
prompt now receives the real P&L figures (framed for New Brunswick).

Verified working as of this session:
- `tsc --noEmit` passes in all three workspaces (`tsc -b --noEmit` for
  web), checked after the schema/seed/types, each API module, and each
  frontend surface. The web **production build** (`vite build`) also
  succeeds.
- **The Chrome extension is still disconnected** (as it has been for
  several sessions), so the visual walkthrough could not be run. Every
  claim below was verified via `curl` + `psql`; the purely visual pieces
  (the P&L section layout, the Costs tab, the unit-cost field) are
  structurally sound and typecheck/build clean but were not eyeballed.
- **Recurring costs + autopopulation**: seed creates 5 recurring costs
  (Rent 345, Insurance 11.56, QuickBooks/software 8, Power/utilities
  91.10, Bank charges 10 = **$465.66/week**). `GET /api/costs/recurring`
  returns all 5. `POST /api/reporting/week/generate` for a fresh week
  auto-copied all 5 into `OperatingCost` rows (`isRecurring: true`,
  `recurringCostId` set); `GET /api/costs?weekOf=` then returned those 5
  rows. Re-generating the same week did **not** duplicate them
  (idempotent — `autopopulateWeek` no-ops if the week already has any
  operating cost).
- **COGS math**: completed a real production run of **5 mixes** this week,
  regenerated, and confirmed COGS = $214.32 with a correct per-ingredient
  breakdown (Flour 10kg/mix × 5 = 50kg × $1.80 = **$90**; Milk 2.5kg ×
  $14.678 = $36.70; Mini Stickers 120 × $0.15 = $18; Eggs 50 × $0.34 =
  $17; Margarine 3kg × $4.095 = $12.29; …). With $0 revenue that week and
  $465.66 operating costs, net profit read **−$679.98** — the negative is
  intended and renders in `brick-oven`.
- **Ingredient `unitCost` round-trip**: `PATCH /api/inventory/:id`
  `{unitCost:1.99}` set it; `{unitCost:null}` cleared it; `{unitCost:-5}`
  returned a 400 field error; restored to the seed's 1.80. (This required
  new plumbing — see the found-and-fixed decision below.)
- **P&L payload shape**: `reportData.pnl` carries
  `revenue/costOfGoods/grossProfit/grossMarginPercent/operatingCosts/`
  `totalOperatingCosts/netProfit/netMarginPercent/currency/weekOf`; each
  operating-cost line item carries `id` (needed for inline edit/delete),
  and `reportData.costOfGoodsLineItems` carries
  `ingredientName/quantityUsed/unit/unitCost/totalCost`.
- **Reseeded at the end** to pristine (clears the generated `WeekReport`
  and the autopopulated operating costs from the COGS test), per the
  standing convention.

## Key decisions — this session (2026-07-17, part 11)

### Recurring costs auto-populate a week on first report generation, once
- `recurringService.autopopulateWeek(bakeryId, weekStart)` copies every
  active `RecurringCost` into `OperatingCost` rows for that week, but only
  if the week has **no** operating costs yet — so it's idempotent and
  safe to call on every `generate`/regenerate. It's invoked from
  `computeReportData` before the operating costs are read, so the very
  first report for a week already reflects the fixed costs without the
  user entering anything. Editing or deleting an auto-added line for a
  given week is allowed (it's a normal `OperatingCost` row) and is a
  per-week override — it does not touch the `RecurringCost` template.

### COGS is computed from completed production runs, not orders
- `calculateCostOfGoods` sums, over the week's **completed** runs,
  `mixesCompleted × MixIngredient.quantityPerMix × Ingredient.unitCost`
  for every tracked ingredient that has a `unitCost` set. Rationale:
  ingredient consumption is driven by what was actually *baked* (mixes),
  which is exactly what production runs record — orders describe demand,
  not flour used. Ingredients with no `unitCost` (e.g. Mini Loaf Bags in
  the seed) are silently skipped rather than counted as $0, so a missing
  supplier price understates COGS visibly (line absent) rather than
  invisibly (line at zero).

### `unitCost` needed new write-plumbing the shared type alone didn't give
- Found-and-fixed, same class of gap as part 6's client location fields:
  adding `Ingredient.unitCost` to the schema and the `Ingredient` shared
  type was **not** enough for the edit drawer to persist it.
  `CreateIngredientDTO` didn't include `unitCost`, and the inventory
  create/update route + service never read it — so a `PATCH` carrying
  `unitCost` silently dropped it. Fixed by adding `unitCost?` to
  `CreateIngredientDTO`, validating it in both the create and patch body
  validators (number ≥ 0, or `null` on patch to clear), and persisting it
  in `inventory.service.ts`'s `create`/`update`. The service's `update`
  signature is `Omit<Partial<CreateIngredientDTO>, 'unitCost'> &
  { unitCost?: number | null }` — an **`Omit` override, not an
  intersection**, because intersecting `number | undefined` with
  `number | null | undefined` narrows back to `number | undefined` (the
  `null` is lost) and won't compile against the null-clear path.

### The P&L section edits operating costs client-side; revenue & COGS stay
read-only from the saved report
- The reporting page keeps the editable `operatingCosts` in local React
  state (seeded from `report.reportData.pnl.operatingCosts`) and derives
  net profit live as `revenue − costOfGoods − Σ operatingCosts`. Add/edit/
  delete call `POST/PATCH/DELETE /api/costs` and then mutate that local
  state, so totals (and the top **Net profit** headline card) update
  instantly **without** re-running the AI analysis (which is slow and
  costs credits). Revenue and COGS are never editable here — they come
  from fulfilled orders and completed production and would only change on
  a full regenerate. `sumOperatingCosts` is exported from `PnLSection`
  and reused by the page for the headline card so the two never drift.

### Operating-cost categories: Labour / Delivery are single-category
subsections; Fixed costs groups the rest
- `OperatingCostCategory` expanded to
  `labour | delivery | rent | utilities | insurance | software |
  bank_charges | other`. The P&L section renders three subsections:
  **Labour** (`labour`), **Delivery** (`delivery`), and **Fixed costs**
  (everything else). Adding a line in Labour/Delivery uses that fixed
  category; adding in Fixed costs shows a category dropdown. This mirrors
  how a small bakery actually thinks about its cost lines and keeps the
  common case (one labour line, one delivery line, a handful of fixed
  costs) to the fewest clicks.

### The top metrics row is now a P&L headline; the standalone
gross-margin and active-clients cards were dropped from it
- Per the brief ("replace the gross-margin card with three P&L cards:
  Revenue / Cost of goods / Net profit"), the four-card metrics grid
  became **Revenue · Cost of goods · Net profit · Loaves baked**. Gross
  margin now shows as sub-text under the Cost-of-goods card (and in the
  P&L section), and Active clients was dropped from the headline since the
  client-performance table right below already lists every active client.
  Net profit renders in `brick-oven` when negative (card value + is the
  one card whose value colour is data-driven, via a new optional
  `valueClassName` on `MetricCard`).

### Recurring costs are a hard delete-by-deactivation (`isActive:false`),
weekly operating costs remain a hard delete
- `recurringService.deactivate` sets `isActive:false` (soft delete — the
  template stops populating future weeks but past weeks keep any lines
  already added), consistent with `Ingredient`/`Client`/`Product`
  archival. Individual weekly `OperatingCost` rows keep the genuine hard
  delete established in part 6 (user-entered bookkeeping, correction not
  history). The two deletes intentionally differ because a recurring
  *template* has downstream weeks that shouldn't silently lose their
  already-recorded costs, whereas a single mis-entered weekly line is
  just a typo to remove.

### Costs are OWNER/ADMIN for weekly P&L editing, OWNER-only for recurring
- The `/api/costs` mount is `requireRole('OWNER','ADMIN')` (part 10
  widened it so admins can edit a week's P&L), but the `/recurring` and
  `/populate` routes inside carry an **extra per-route `requireOwner`** —
  managing the recurring templates themselves is owner-only per the
  brief, even though editing a given week's numbers is not. The Settings
  Costs tab is only reachable behind the already owner-gated Settings
  page.

## 2026-07-17 session (part 10): pack-size inventory, production fixes, orders bug & the reporting page

A broad session: (1) inventory was overhauled to a **pack-based** model
(everything shown and edited in bags/crates/packs, stock still stored in
base units); (2) three production fixes (premix section always visible,
"+ Add production day", packaging deduction clamped at zero); (3) the
orders "Needs review" double-number bug; (4) the mix-recipe add flow moved
to a proper drawer; and (5) a whole new **Weekly Reporting** page — the
seventh wholesale sidebar page — with revenue/margin metrics, a 5-week
Recharts trend, a client table, products-to-watch, an **AI narrative
analysis** (Anthropic), AI **inventory threshold suggestions**, and
email-to-owners. Bakery geolocation coords (900 Hanwell Road) are live
from last session.

Verified working as of this session:
- `tsc --noEmit` (`tsc -b --noEmit` for web) passes with zero errors in
  all three workspaces, checked after schema/types, each API area, and
  each frontend surface.
- **The Chrome extension has been disconnected for several sessions**, so
  the visual walkthrough could not be run. Everything below was verified
  via `curl` + `psql` and all three workspaces typecheck clean. The purely
  visual checklist items (pack UI, the Recharts chart, mobile client-table
  stacking, drawers) are structurally sound but not eyeballed.
- **Pack sizes**: all 13 ingredients seeded with packSize/packUnit (Flour
  10kg/bag, Eggs 18/crate, Yeast 0.454kg/pack, packaging 100/pack
  placeholders). `GET /api/inventory` returns `packDisplay` "40 × 10kg
  bag (400kg total)" and `thresholdDisplay`; `PATCH /:id/stock`
  `{packsCount:35}` set Flour to 350kg (35 × 10). Reverted to 40 bags.
- **Production**: created a week plan, added a Tuesday day (5 mixes) via
  `POST /weeks/:id/days` — week total 19→24, productionDays 2→3;
  mixes=13 → 400, duplicate date → 400. Packaging deduction now clamps at
  zero (`Math.max(0, …)`), and only the loaf types present in the week's
  confirmed orders are deducted (part-9 gating retained).
- **Reporting**: `POST /week/generate` computed revenue, 5-week trend,
  client performance (8 rows), product breakdown, inventory-near-threshold;
  saved a `WeekReport`; `GET /week` returns it (null before generate).
  `POST /email` sent to both owners via Resend (`sent: true`). Email
  before generate → 400. **Staff role → 403** on every reporting route
  (owner/admin gate). `GET /inventory-suggestions` returns
  `aiAvailable: false` + `[]` with no API key (graceful).
- **Reseeded** to pristine: 0 week reports, 13 ingredients all with pack
  sizes, Flour back to 400kg / 10kg bag.

## Key decisions — this session (2026-07-17, part 10)

### Inventory is pack-based in the UI, base-unit in storage
- `Ingredient` gained `packSize` (base units per pack) + `packUnit`
  (label). `currentStock`/`lowStockThreshold` stay in base units (kg /
  count); the UI shows and edits **packs**. `updateStock`/`updateThreshold`
  now take `packsCount` and convert (`packs × packSize`). A single
  `calculatePacks(ingredient)` in `inventory.service.ts` produces the
  pack figures + display strings and is **exported and reused by
  reporting**. The web `utils/packs.ts` mirrors the formatting for live
  drawer/quick-edit previews and pluralizes the pack unit (server stores
  it singular, e.g. "bag").

### `InventoryOverview` now carries `IngredientInPacks[]`, not raw ingredients
- `getAll` returns the same grouped shape but each item is an
  `IngredientInPacks` (ingredient + packsOnHand/packsAtThreshold +
  displays + isLow/isGettingLow). Consumers updated: `dashboard.service`
  low-stock alerts read `item.ingredient.*` and now render in pack units
  ("Flour is running low — 18 bags remaining, reorder at 20 bags"); the
  Settings recipe/add-ingredient flow maps `.ingredient`.

### Threshold endpoint widened to OWNER/ADMIN and takes packs
- `PATCH /api/inventory/:id/threshold` was owner-only (part 6); widened to
  `requireRole('OWNER','ADMIN')` so admins can apply the reporting page's
  threshold suggestions, and its body is now `{ packsCount }` (converted
  to base units). Reporting's "Apply suggestion" converts the kg
  suggestion back to packs (`suggestedThreshold / packSize`) before
  calling.

### Production packaging deduction clamps at zero (the part-7/9 negative-stock fix)
- `completeProductionRun` now sets each ingredient's `currentStock` to
  `Math.max(0, currentStock - deducted)` (was a raw `decrement`, which
  went negative — Mini Loaf Bags → −94 in part 9). The which-loaf-types
  gating (hasStandard/hasMini from the week's confirmed orders) was
  already correct from part 9 and is retained; only the clamp is new.

### Premix section always visible; "+ Add production day"
- The premix status block moved above the week-plan conditional so it
  renders regardless of plan state (Step 6 Fix 1). `addProductionDay`
  (+ `POST /api/production/weeks/:id/days`) validates the date is within
  the plan's Monday–Sunday week, mixes 1–12, and no duplicate date; it
  recomputes the week's `totalMixesNeeded` + `productionDays`.

### Orders "Needs review" shows its count once
- The tab rendered both `Needs review (2)` and a separate red "2" badge.
  Now the Needs-review tab renders the label + badge only (no
  parenthetical); other tabs keep their `(count)`.

### Mix recipe: a proper AddToRecipeDrawer
- The inline "+ Add ingredient to recipe" form is replaced by a
  `+ Add to recipe` button opening `AddToRecipeDrawer` (ingredient picker
  filtered to inventory items not already in the recipe, quantity, unit
  auto-filled). Still posts to `POST /api/production/mix-ingredients/add`.

### Reporting: computed data + AI, saved per week, graceful without a key
- New `WeekReport` model (`@@unique([bakeryId, weekOf])`, weekOf
  normalized to Monday). `reporting.service` has `computeReportData`
  (revenue/loaves from FULFILLED orders, 5-week trend, growth streak,
  client performance incl. zero-order clients, product breakdown,
  products-to-watch, operating costs, inventory-near-threshold),
  `generateReport` (compute → AI → upsert), `getInventoryThresholdSuggestions`,
  and `emailReport`. Reports are **saved** and only regenerated on demand
  (not per page load).
- **Anthropic**: `@anthropic-ai/sdk`. The brief specified
  `claude-sonnet-4-6`, which isn't a current model id — used
  **`claude-sonnet-5`**, overridable via `ANTHROPIC_MODEL`. With **no
  `ANTHROPIC_API_KEY`** (current state), `generateAIAnalysis` returns a
  computed fallback narrative (real figures + a note that AI is
  unavailable) and suggestions return `aiAvailable: false` — the page
  fully works without AI. Funmilola sets `ANTHROPIC_API_KEY` to enable it.
- **Ingredient cost is 0 / margin reflects revenue only** — there is no
  `Ingredient.unitCost` field yet (explicit TODO). Gross margin is
  computed as `(revenue − 0)/revenue = 100%`; the report UI and AI prompt
  both flag that cost tracking isn't enabled. Add `unitCost` for real
  margins.
- Reporting is **owner/admin-only** (mount-point `requireRole`). Email
  goes to all active owners via Resend.
- **Recharts 3.9** for the 5-week trend (current week bar in brick-oven,
  prior weeks warm-dough, no grid lines, tooltip).

## 2026-07-17 session (part 9): staff scheduling, clock-in/out, timesheets & SOPs

The wholesale portal's **sixth and final** sidebar page went real:
`/wholesale/staff` (`StaffPage`) with four tabs — Schedule, Timesheets,
Clock in/out, SOPs — backed by a new `staff` module (staff/clock/SOP
services + routes) and six new Prisma models. The Settings page also
gained a fifth **Shifts** tab (shift-template CRUD) and an "+ Add
ingredient to recipe" flow on the Mix recipe tab. Geolocation-gated
clock-in (haversine range check), a full clock-event/timesheet pipeline
with overnight handling, availability requests (DB-only until WhatsApp is
built), and 5 seeded SOPs from Wazobia's production plan all landed.

Per the owner's direction: **staff carry no fixed role** beyond `STAFF` —
the shift *type* (Moulder, Mixer, Cutter, Cleaner) is assigned per
production day when the schedule is built, because people rotate.

Verified working as of this session:
- `tsc --noEmit` (`tsc -b --noEmit` for web) passes with zero errors in
  all three workspaces, checked after the schema/types, each API module,
  and each frontend surface.
- **The Chrome extension was disconnected again this session, so the
  visual browser walkthrough could not be run.** Everything below was
  verified end-to-end via `curl` + `psql` and every frontend surface
  typechecks clean. The purely-visual checklist items (all 4 tabs
  rendering, the schedule grid columns, SOP checkboxes, the 64px mobile
  clock buttons, mobile viewport) are covered structurally but were not
  eyeballed — flagged honestly, not claimed.
- **Seed**: 6 users (2 owners + 4 staff: Franklin/Precious/Farida/Kosi),
  4 shift templates (Moulder 5pm–1am/8h, Mixer 5pm–11pm/6h, Cutter
  11pm–6am/7h, Cleaner 1am–6am/5h), 5 SOPs (1 Cleaning & Security, 4
  Production) — confirmed via `psql`.
- **Schedule flow**: `GET /schedule` null before creation → `POST
  /schedule` creates a DRAFT with derived productionDates (Wed 2026-07-15
  + Thu 2026-07-16) → assigned Franklin→Moulder and Precious→Mixer
  (shiftDate 5pm, shiftEndDate next-day 1am for the midnight-crossing
  Moulder) → `POST /send-availability` created 8 requests (4 staff × 2
  dates) and flipped status to SENT → `PATCH /availability/:id` recorded
  an AVAILABLE response with `respondedAt`.
- **Clock**: clock-in → status flips clockedIn, threshold 200 returned;
  double clock-in → **409**; clock-out → returns `hoursWorked`; a far
  coordinate with env coords unset → range null, clock-in still allowed
  (the "still allow, flag it" path). **Haversine verified** against a
  Python reference: 0.001° latitude = 111m, a ~450m point = 445m —
  identical.
- **Timesheets**: `GET /hours` returns every active user with 0 hours and
  empty shifts on pristine data (matching the checklist's "both owners
  show with zero hours").
- **SOPs**: `GET /api/sops` returns 5 grouped by category; created a
  "General hygiene" SOP (category General, auto-order 6); grouping
  updated to Cleaning & Security / Production / General.
- **Settings Shifts**: 4 templates returned; edited Moulder's name (and
  reverted); duration/crossesMidnight recompute on edit.
- **Recipe add-ingredient**: adding an already-in-recipe ingredient →
  **400**; all 13 seeded inventory items are *already* in the recipe, so
  there's nothing addable on pristine data (the UI shows "Every active
  inventory item is already in the recipe"). Verified the endpoint by
  creating a temporary "Vegetable Oil" inventory item and adding it
  (recipe 13 → 14), then reseeding it away.
- **Reseeded at the end**: 6 users, 4 shifts, 5 SOPs, 0
  schedules/assignments/clock-events, 13 ingredients, 13 mix ingredients.

## Key decisions — this session (2026-07-17, part 9)

### Staff have no fixed shift role — shift type is assigned per production day
- Per the owner's explicit direction, staff users carry only `role:
  'STAFF'`; there is no "Moulder"/"Mixer" attribute on the person. Shift
  *type* is a `ShiftTemplate` assigned to a staff member for a specific
  production date via `StaffAssignment`, because staff rotate roles
  night to night. The schedule grid is therefore shift-template rows ×
  production-date columns, with people slotted in per cell.

### Schedule production-date columns are derived, not persisted
- The `Schedule` model has no productionDates column, so the grid's
  columns are derived server-side: the week's `ProductionWeek` day dates
  when a plan exists, else the bakery's standard two production nights
  (Wed + Thu). Returned via an additive optional `productionDates?` on
  the shared `Schedule` type so `getSchedule` and the UI always agree.
  `CreateScheduleDTO.productionDates` is accepted but the server derives
  the authoritative set (the frontend renders from the response, not its
  own input). No placeholder `StaffAssignment` rows are created (they'd
  need a real user + shift) — empty slots render client-side.

### Clock events use full timestamps; overnight is handled by the timestamp itself
- `ClockEvent.clockedAt` is a real timestamp, so a shift crossing
  midnight already spans the date boundary — no time-of-day arithmetic
  needed. A shared `pairClockEvents` helper pairs CLOCK_IN→CLOCK_OUT (an
  open clock-in accrues hours up to `now`); it backs weekly hours, team
  status, and "hours today". Hours are attributed to the clock-in's date.

### Geolocation: haversine server-side; range flagged, never a hard gate
- Distance is computed on the server (`clock.service.ts` haversine) from
  `BAKERY_LAT`/`BAKERY_LNG`/`BAKERY_RADIUS_METRES`. **Funmilola must fill
  in `BAKERY_LAT`/`BAKERY_LNG` in `apps/api/.env` and restart the API
  before range checks work** — until then coords are unset, `NaN`-guarded,
  and `distanceFromBakery`/`isWithinRange` are left null (clock-in still
  works). Clock-in is *never* blocked by range: an out-of-range event is
  recorded and flagged (`isWithinRange: false`). The brief's pre-confirm
  "Clock in anyway / Cancel" dialog is simplified to a **post-hoc flag
  banner** because the browser has no bakery coordinates to pre-check
  against (only the server does) — documented deviation. The web only
  gets `VITE_BAKERY_RADIUS_METRES` (for the "threshold is Nm" copy); the
  LAT/LNG placeholders in `apps/web/.env` are not read by the client.

### Availability requests are DB-only until WhatsApp exists
- `sendAvailabilityRequests` creates one `AvailabilityRequest` (PENDING,
  channel 'whatsapp') per active staff × production date, sets the
  schedule to SENT, and logs — **no message is actually sent** (explicit
  `TODO` to wire WhatsApp). Staff respond in-app via `PATCH
  /availability/:id`; when WhatsApp lands, the same records get real
  outbound messages. Indicators on the grid: ✓ green AVAILABLE, ✗ red
  UNAVAILABLE, ? golden PENDING/unknown.

### SOP reorder: drag/drop skipped per the brief's escape hatch
- The brief allowed skipping drag-and-drop if complex. Done — reordering
  is via the **manual "Order" number field** in the SOP edit drawer
  (lower = first). The `PATCH /api/sops/reorder` endpoint + `reorder`
  service exist and work (bulk index update), ready for a drag UI later,
  but no drag handles were built this session.

### getWeeklyHours is clock-derived, shift name resolved from the day's assignment
- Weekly hours are built from each user's clock pairs (actual worked
  time), with each shift's `shiftName` resolved from a `StaffAssignment`
  on the same production date (falling back to "Shift"). On pristine data
  (no clock events) every user shows 0 hours / no shifts — matching the
  checklist. The Timesheets CSV export is built client-side from this
  same shape (`TODO: QuickBooks payroll export`).

### All seeded inventory is already in the recipe — nothing addable by default
- The 13 seeded `MixIngredient` rows already cover all 13 seeded
  inventory items, so the Settings "+ Add ingredient to recipe" select is
  empty on pristine data (shows "Every active inventory item is already
  in the recipe"). The Vegetable Oil from the brief's checklist doesn't
  exist in the seed; the flow is exercised only once a *new* inventory
  item is created. Endpoint verified via a temp item.

### Access control mirrors the brief
- Schedule creation/assignment/removal/send-availability + shift-template
  CRUD + SOP create/edit require `requireRole('OWNER','ADMIN')`; SOP
  delete is owner-only; clock in/out and availability responses are open
  to any authenticated staff. Both routers mount under `requireAuth`; the
  per-route role guards live inside them.

## 2026-07-16 session (part 8): premix tracking & the Settings page

Two big additions. First, **premix** became a real, tracked bakery-level
resource: a running count on `Bakery` (`premixCount`) with a full
`PremixLog` audit trail, add/set controls on the Production page, a
premix-vs-mixes-needed indicator, auto-deduction (clamped at 0) when a
production run completes, and a fifth dashboard stat card. Second, the
**Settings page** — the sixth and last sidebar page off `PlaceholderPage`
— shipped with four tabs (Bakery profile, Products, Mix recipe, Team),
including a real team-management flow (invite via emailed temp password,
change role, deactivate) and owner-only gating on the whole surface.

Verified working as of this session:
- `tsc --noEmit` (`tsc -b --noEmit` for web) passes with zero errors in
  all three workspaces, checked after the schema/types, each API module,
  and each frontend surface.
- **The Chrome extension was disconnected this session, so the visual
  browser walkthrough could not be run.** Everything below was instead
  verified end-to-end via `curl` against the live API plus `psql`, and
  every frontend surface typechecks clean (`tsc -b`). The one checklist
  item that is purely visual/manual — the owner-only sidebar hiding and
  the mobile-viewport pass — is covered structurally (the `isOwner` gate
  in `Sidebar.tsx` + `BottomTabBar.tsx`) but was not eyeballed. Flagged
  honestly here rather than claimed.
- **Settings tab back-ends** all return correctly: `GET /api/bakery/profile`
  (Wazobia Bakery / CAD), `GET /api/products` (4), `GET
  /api/production/mix-ingredients` (13), `GET /api/auth/users` (2 owners).
- **Bakery profile**: PATCH name → "Wazobia Bakery Ltd" then reverted to
  "Wazobia Bakery"; currency select persists across every ProductPrice.
- **Products**: Agege wholesale 4.50 → 4.75 via `PATCH .../prices`;
  `loavesPerMix`/`bagType` now editable via `PATCH /api/products/:id`
  (24 → 25 → reverted).
- **Mix recipe**: bulk `PATCH /api/production/mix-ingredients` set Flour
  10 → 10.5 → back to 10.
- **Premix**: `add 12` → count 12; `set 24` → count 24; `GET
  /premix/log` shows both entries with resolved recorder names; dashboard
  summary then reported `premixCount 24 · needs 19 · surplus 5 · status
  sufficient`.
- **Team**: invited "Test Staff" (STAFF) → created; `PATCH .../role` →
  ADMIN; `PATCH .../deactivate` → isActive false (UI filters inactive out
  of the list); owner self-deactivate correctly blocked with **HTTP 400**.
  (The invite email is sent via Resend; with the current
  `onboarding@resend.dev` sender it only actually delivers to the
  account's own verified address, so a send to a fake address is caught,
  logged, and the user is still created — see decision below.)
- **Day-mixes edit**: `PATCH /api/production/days/:id/mixes` changed
  Wednesday 12 → 10 and the week's `totalMixesNeeded` recomputed 19 → 17;
  a value of 13 was rejected with **HTTP 400** (1–12 bound).
- **Premix auto-deduction**: completing a 5-mix run deducted Flour by
  50kg (5 × 10) and dropped premix 24 → 19 in the same transaction, with
  a `deduct 5 → 19` `PremixLog` entry.
- **Reseeded at the end**: confirmed 0 premix logs, 0 production
  weeks/runs, premix 0, 2 users (the test staff gone), 0 inactive users,
  and Agege `loavesPerMix` back to 24.

## Key decisions — this session (2026-07-16, part 8)

### Premix is a single bakery-level pool — the per-day premix model from
part 7 is retired
- Part 7 recorded premixes per `ProductionDay` and gated `startProductionRun`
  on `day.premixCount >= day.mixesAssigned` (with a "Start anyway"
  override). This brief replaces that with one bakery-level count
  (`Bakery.premixCount`). Consequences: `startProductionRun` no longer
  checks premix at all (a run starts directly from a PENDING day); the
  per-day premix fields, the `PREMIX_RECORDED` day status, `recordPremix`,
  the `RecordPremixDTO`, `InsufficientPremixError`, and the `startAnyway`
  flag are all **superseded and now unused** (left in place, not deleted,
  to avoid churn — documented as dead paths). Premix is now informational
  on the day card ("Premixes available: N ✓ (bakery total)") and is
  deducted at completion.

### Premix auto-deduction clamps at 0 and rides the completion transaction
- `completeProductionRun` deducts `run.mixesCompleted` from
  `Bakery.premixCount`, floored at 0 (never negative — unlike the
  packaging inventory deduction, which the part-7 brief deliberately let
  go negative). The bakery update + a `deduct` `PremixLog` row are added
  to the same `$transaction` as the inventory writes, so premix, stock,
  run, and day all commit atomically. `createdBy` on the auto-deduct log
  is the run's `confirmedById` (completeProductionRun has no separate
  userId).

### `PremixAction` includes `deduct`, but only 'add'/'set' are user-facing
- The shared `PremixAction` union is `'add' | 'set' | 'deduct'`. The
  `POST /api/production/premix` route only accepts `add`/`set`; `deduct`
  is written solely by the run-completion path. `getPremixStatus`/
  `getPremixLog` resolve `createdBy` ids → display names server-side
  (same pattern as `ProductionDay.premixRecordedByName`).

### `premixStatus` level ordering resolves the brief's 0/0 overlap
- `empty` is checked first (premixCount === 0 always reads empty, the
  clearest no-premix signal, even when nothing is needed), then
  `sufficient` (>= needed), else `low`. Used identically by the dashboard
  service and the Production page's indicator/bar colours (espresso /
  golden-crust / brick-oven).

### `mixesNeededThisWeek` prefers a saved plan, falls back to a calc
- The dashboard reads the week's `ProductionWeek.totalMixesNeeded` when a
  plan exists, else calls `productionService.calculateWeekPlan` on the
  fly (confirmed-orders → mixes). `updateDayMixes` keeps
  `totalMixesNeeded` coherent by recomputing it from the days' assigned
  mixes after an edit, so the dashboard/summary stays consistent.

### Bakery `defaultCurrency` lives on `ProductPrice`, not a new column
- `Bakery` has no currency column, and all `ProductPrice` rows already
  share one catalog currency (CAD). Rather than add a column mid-brief,
  `bakery.service.ts` reads the currency off any `ProductPrice` and, on
  update, applies the chosen currency across every price row for the
  bakery. Documented as a deliberate shortcut — revisit if a real
  bakery-level currency field is ever needed independent of prices.

### Invited users get an emailed temp password; delivery is best-effort
- `POST /api/auth/invite` (owner-only) creates the user with
  `crypto.randomBytes(8).toString('hex')` as a bcrypt-hashed temp
  password and emails it via Resend. The temp password is **never**
  returned to the caller or logged. A send failure (e.g. Resend's test
  sender only delivering to the account's own address) is caught and
  logged — the user is still created so the owner can trigger a reset.
  First-login forced password change is prompted in the email copy but
  **not yet enforced** (still an open TODO, same as the seed password).

### Settings is owner-only, gated in the UI (both nav surfaces)
- Every Settings surface (bakery profile, product editing, recipe
  editing, team management) is owner-scoped, so the whole page is hidden
  from non-owners via `isOwner` in `Sidebar.tsx` **and** the mobile
  `BottomTabBar.tsx` drawer. The team-mutation endpoints are additionally
  `requireOwner` on the server, so hiding the nav is defence-in-depth,
  not the only guard. (The `/wholesale/settings` route itself is only
  `ProtectedRoute`, not owner-gated — a non-owner who typed the URL would
  load the page but every mutation would 403; documented as an acceptable
  gap for now.)

### `loavesPerMix`/`bagType` editing reuses the products PATCH route
- The Settings Products tab edits name + both prices +
  `loavesPerMix`/`bagType`. The route already existed for name/description;
  this session added `loavesPerMix`/`bagType` validation + persistence to
  `PATCH /api/products/:id`, and the drawer calls `PATCH .../prices` once
  per variant (wholesale + retail). Products are edit-only from Settings
  (no add/archive — that stays in Inventory, per the brief).

## 2026-07-16 session (part 7): production runs & mix-based inventory deduction

The wholesale portal now has a real Production page — the fifth of six
sidebar pages off `PlaceholderPage` (after Dashboard, Orders, Clients,
Inventory). It turns the week's **confirmed** orders into a concrete
production plan (loaves → mixes → production days), then walks staff
through the whole run lifecycle on a single conditionally-rendered page:
calculate-and-preview a plan, save it, record premixes per day, start a
run, tick mixes completed up/down on a big thumb-friendly counter, and
complete the run — which **deducts ingredients + packaging from real
inventory in one transaction** using the newly-seeded per-mix recipe and
surfaces any low-stock alerts triggered. A new production-status strip on
the dashboard links straight into it. A parallel mix-recipe API
(`GET /api/production/mix-ingredients`) also landed for the future
Settings page.

Verified working as of this session:
- `tsc --noEmit` (`tsc -b --noEmit` for web) passes with zero errors in
  all three workspaces, checked after the schema/types, the API, and each
  frontend surface.
- **API-level checks via curl** (OWNER `lawlahruth@gmail.com`):
  `GET /api/production/calculate` for the current week returns 415 loaves
  → 19 mixes → 2 days, split `[12, 7]` across Wed Jul 15 + Thu Jul 16,
  with the per-product breakdown (Agege 290/13, Mini 40/2, Sardine 40/2,
  Coconut 45/2); `GET /api/production/week` returns `null` before a plan
  exists. (Confirmed the day-count thresholds and the 12-cap greedy split
  in code — see decisions below.)
- **Full browser walkthrough** through every view: "No plan yet" empty
  state → "Calculate production plan" preview card (numbers matching the
  API) → "Confirm and create plan" → two day cards + week summary bar
  ("0 of 2 days complete"); recorded 12 premixes for Wednesday inline and
  watched it flip to "Premix ready: 12 ✓ — recorded by Funmilola, {time}"
  (recorder name resolved server-side); "Start production run →" opened
  the espresso in-progress card with the big −/+ counter; incremented to
  6 (each tap PATCHing the run), completed with the inline confirmation
  ("6 mixes will be recorded and inventory will be deducted
  automatically"), and saw View 5's per-ingredient deduction list
  (Flour 60kg, Sugar 8.4kg, Salt 0.96kg, Improver 1.08kg, … all 13 lines
  via "View full deduction summary") plus a low-stock alert. **Verified
  the exact deductions in `psql`**: Flour 400 → 340 (−60kg = 6 mixes ×
  10kg/mix, matching the brief's own checklist figure), and every other
  core ingredient + packaging line deducted by `quantityPerMix × 6`. The
  Inventory page then showed Flour at 340kg and a low-stock banner; the
  dashboard showed the tappable "Production this week — Wed: Complete ✓ |
  Thu: Pending" strip, which navigates to `/wholesale/production`.
- **Mobile viewport** (same forced-visual-state workaround as prior
  sessions — hide `<aside>`, show the bottom `<nav>`): confirmed the
  −/+ counter buttons render as large 56px circles (thumb-friendly per
  the brief), the day cards stack cleanly, and the completed-day
  deduction list reconstructs correctly after a reload (see decision on
  reconstruction below).
- **Found (not a code bug — a modelling consequence of the brief's own
  spec + seed values):** completing a 6-mix run drove **Mini Loaf Bags
  to −94** (50 in stock − 24/mix × 6 = 144 deducted). This is faithful
  to the brief's explicit per-mix packaging formula and its "packaging
  quantities per mix are estimates — confirm with Funmilola" flag, but
  it exposes a real over-deduction: a run isn't tied to specific
  products, so for a mixed week **both** regular (Bread Bags) and mini
  (Mini Loaf Bags / Mini Stickers) packaging are deducted per mix even
  though any given mix is only one loaf type. Left faithful to the spec
  (no clamp — the brief says `currentStock -= deduction`), and flagged
  as a TODO to refine once real per-product mix counts exist. See the
  decision + TODO below.
- **Reseeded at the end** per the standing convention: confirmed 0
  production weeks/days/runs, 13 ingredients, 13 mix ingredients, and
  Flour/Mini Loaf Bags back to 400/50.

## Key decisions — this session (2026-07-16, part 7)

### Day-count thresholds and the 12-cap greedy mix split
- Production days are chosen by total mixes: `<= 12` → 1 day (Wed),
  `<= 24` → 2 days (Wed + Thu), `> 24` → 3 days (Tue + Wed + Thu), with
  offsets from the week's Monday (Tue +1, Wed +2, Thu +3). Mixes are then
  filled onto days **greedily up to a 12/day cap** in date order, not
  split evenly. The brief's own worked example (20 mixes over 2 days →
  **12 + 8**, not 10 + 10) makes the cap-fill authoritative over the
  looser "distribute evenly" phrasing, so that's what `splitMixesAcrossDays`
  does — the current week's 19 mixes correctly become `[12, 7]`.
- The brief's illustrative preview numbers aren't internally consistent
  with strict `Math.ceil` (it shows 100 loaves → 4 mixes, which would be
  5 under ceil), so the **algorithm text**, not the example arithmetic,
  is authoritative: mixes per product = `Math.ceil(totalLoaves /
  product.loavesPerMix)`, summed for `totalMixesNeeded`.

### Packaging deduction is gated by the week's loaf types, by ingredient
name — and can go negative (flagged)
- A `ProductionRun` isn't linked to specific products, so
  `completeProductionRun` decides which packaging applies by looking at
  the week's confirmed orders: if any ordered product is `bagType
  'regular'`, standard packaging (Bread Bags) applies; if any is `'mini'`,
  mini packaging (Mini Loaf Bags + Mini Stickers) applies; Twist Ties
  always apply. The gate keys off ingredient **name** (the brief's rules
  are name-specific); any other packaging defaults to always-deduct.
- This over-counts for mixed weeks (deducts both regular and mini
  packaging per mix) and is not clamped at zero — both are deliberate,
  documented consequences of the brief's explicit formula and its own
  "estimates — confirm with Funmilola" note. TODO below.

### Ingredient deduction skips `trackStock: false`; all deductions are one transaction
- `completeProductionRun` deducts `quantityPerMix × mixesCompleted` for
  every mix ingredient whose `Ingredient.trackStock` is true, skipping
  any flagged false (all seed ingredients are true today, so no behaviour
  change yet — it's the correct semantic for the new field). Every
  `currentStock` decrement plus the run + day status updates run in a
  single `prisma.$transaction`, so stock can never be left half-deducted.
- Low-stock alerts are computed post-deduction with the same `<=` rule as
  inventory and returned in the completion summary.

### Week status only uses PLANNED → COMPLETED; day status carries the intermediate state
- The four `ProductionWeekStatus` values exist in the shared union, but
  the service only ever sets the week to `PLANNED` (on create) and
  `COMPLETED` (when every day is complete) — exactly the two transitions
  the brief's service section spells out. `PREMIX_READY` / `IN_PROGRESS`
  at the *week* level are intentionally unused; the granular state lives
  on each `ProductionDay` (`PENDING` → `PREMIX_RECORDED` → `IN_PROGRESS`
  → `COMPLETED`), which is what every UI surface reads.

### `startAnyway` — an additive flag reconciling the brief's own API/UI conflict
- The brief's `startProductionRun` says "validate premix count ≥ mixes
  assigned — throw if insufficient", but its View 3 also requires a
  "Start anyway" button for exactly the insufficient case. Those
  contradict. Resolved by keeping the sufficiency check **and** accepting
  an optional `startAnyway: boolean` (additive to the specified
  `StartProductionRunDTO`) that waives only the sufficiency check — a
  *null* premix count (never recorded) is never waivable. When a brief's
  API spec and UI spec conflict, support both via a minimal additive flag.

### `premixRecordedByName` — additive shared field so the UI can show the recorder
- `ProductionDay` stores only `premixRecordedById` and has no User
  relation, but View 3 must show "recorded by {name}". Rather than add a
  schema relation + migration, `getWeekPlan` resolves recorder ids →
  display names server-side and attaches an optional
  `premixRecordedByName` (added to the shared `ProductionDay` type). One
  batched `user.findMany` per week load.

### Completed-day deductions: server summary in memory, client reconstruction on reload
- Right after completing a run, View 5 renders the **exact** server
  completion summary (deductions + low-stock alerts), kept in state keyed
  by day id. On a plain reload that state is gone, so the page
  reconstructs the deduction list client-side from
  `GET /api/production/mix-ingredients` × the day's completed-run mixes,
  mirroring the server's packaging gate (derived from
  `GET /api/production/calculate` product breakdown joined to product
  `bagType`). Low-stock alerts are only shown from the fresh server
  summary — recomputing those would need a live inventory read the
  completed-day card doesn't warrant.

### `loavesPerMix`/`bagType` made optional in `CreateProductDTO`
- Adding these two required fields to the `Product` type broke the
  existing product-create validator (which doesn't collect them). Both
  have DB defaults (`24` / `'regular'`), so they're omitted from
  `CreateProductDTO`'s required base and re-added as optional — product
  creation isn't forced to supply them (they're set by the seed and,
  later, a Settings page). No behaviour change to the products API.

### Run completion is Owner/Admin-only; everything else is any authenticated user
- `POST /api/production/runs/:id/complete` carries `requireRole('OWNER',
  'ADMIN')` per-route (it deducts real stock — a consequential action),
  matching the brief. Every other production route is `requireAuth` at
  the mount point, including plan creation and premix recording, which
  the brief explicitly opens to all authenticated staff.

## 2026-07-16 session (part 6): inventory, operating costs, client location & search

The wholesale portal now has a real Inventory page — the fourth of six
sidebar pages off `PlaceholderPage` (after Dashboard, Orders, Clients).
Staff can see all 12 tracked ingredients/packaging items grouped by
category, a live low-stock banner, a stock-level bar per item, a
one-tap inline "Update stock" quick-edit, and a full add/edit/archive
drawer. A parallel operating-costs API (owner-only, week-scoped) also
landed this session even though no UI consumes it yet — it's for a
future costs page, most likely alongside the production runs page.
Clients also gained real-time client-side search + pagination and three
new location fields (address/city/delivery notes) surfaced in both the
edit drawer and the detail drawer's new "Delivery details" section.
Dashboard's low-stock alerts are now backed by real ingredient data
instead of a hardcoded empty array.

Verified working as of this session:
- `tsc --noEmit` (`tsc -b --noEmit` for web) passes with zero errors in
  all three workspaces, checked after every module (inventory API, costs
  API, dashboard wiring, each frontend page/drawer).
- **API-level round-trip via curl**, logged in as `lawlahruth@gmail.com`
  (OWNER): confirmed `GET /api/inventory` returns 9 ingredients + 3
  packaging with `lowStockCount: 0` (matches the seed — Yeast at 9kg vs.
  a 1kg threshold correctly does **not** trigger, since low stock is
  `currentStock <= lowStockThreshold`); `PATCH .../stock` on Flour to
  180kg (below its 200kg threshold) flipped `lowStockCount` to 1 and
  produced a real `low_stock` dashboard alert with the exact message
  format from the brief; created a "Vegetable Oil" test ingredient,
  updated its threshold via the owner-gated endpoint, archived it via
  `DELETE`, and confirmed it disappeared from `GET /api/inventory`
  (soft-deleted, not hard-deleted — `isActive: false`); reverted Flour
  back to 400kg and confirmed `lowStockCount` returned to 0.
- **Full browser walkthrough** repeated everything above through the
  actual UI: Inventory page renders 12 items in two sections with green
  bars throughout on load (no banner); clicking "Update stock" on Flour,
  entering 180, and saving turned that row's bar `brick-oven` red,
  surfaced the "1 item running low — Flour" banner, and produced a
  matching real alert on `/wholesale` (not the dashboard's old
  hardcoded-empty low-stock array); reverted Flour to 400 via the same
  inline control; added Vegetable Oil (ingredient, L, 10/3) via **+ Add
  item**, edited its threshold to 4 via the edit drawer, archived it with
  the inline confirmation, and watched it disappear from the list.
  Clients page: typed into the new search bar and confirmed real-time,
  case-insensitive substring filtering with a working clear (×) button;
  edited a client (Afro Latino) to add an address, city, and delivery
  notes, saved, and confirmed a new "Delivery details" section (MapPin
  icon) appeared in the detail drawer with the address/city on one line
  and notes below. Orders page: clicked "View all orders →" from a
  client's detail drawer, confirmed the existing "Filtered to {name}"
  chip now has a "← Back to clients" link above it (not replacing it),
  and confirmed clicking it lands back on `/wholesale/clients`.
- **Mobile viewport**: same sandbox `resize_window` limitation as every
  prior session (the browser's actual `window.innerWidth` doesn't change),
  same forced-visual-state workaround (hide `<aside>`, show the bottom
  `<nav>`, toggle each component's own `hidden md:flex`/`flex md:hidden`
  pair). Confirmed the bottom tab bar + hidden sidebar on Clients,
  Inventory, and the client-filtered Orders view; `InventoryPage`'s rows
  don't have separate mobile/desktop variants (single responsive layout
  throughout), so there was nothing to toggle there beyond the shell.
- **Found and fixed a real bug while verifying Step 9**: saving a
  client's new address/city/deliveryNotes fields silently did nothing —
  the fields round-tripped through the frontend form correctly, but
  `modules/clients/clients.routes.ts` and `clients.service.ts` had never
  been updated to accept, validate, or persist them (they only exist in
  the `Client` type and Prisma schema from Step 1/3 of this same brief).
  Fixed by adding all three fields to both the create/update body
  validators and the Prisma `create`/`update` calls in
  `clients.service.ts`, matching the exact `!== undefined` partial-update
  pattern already used for every other optional field there. Re-verified
  via curl and then the browser after the fix — this is the only
  actual defect found this session; everything else worked on first
  pass.
- **Reseeded at the end** to restore pristine state — the Flour/Vegetable
  Oil test mutations were already manually reverted/archived before this,
  but a full `npx prisma db seed` was still run afterward per this
  project's standing end-of-session convention, both to clear the two
  now-harmless archived "Vegetable Oil" rows left in the database (soft
  deletes are never physically removed) and to reset the Afro Latino
  location-field edit made during verification. Confirmed via `psql`
  afterward: 9/3 ingredient split, zero archived rows, zero clients with
  any location field set, and a working login against the reseeded data.

## Key decisions — this session (2026-07-16, part 6)

### `Ingredient`/`OperatingCost` are flat `String` columns for
`category`, not Postgres enums
- Same reasoning already established for `Order.status`/`.channel`/
  `.variant` two-plus sessions ago: Prisma's generated type for a plain
  `String` column is `string`, not the narrower shared union
  (`IngredientCategory`, `OperatingCostCategory`). Both
  `inventory.service.ts` and `costs.service.ts` deliberately do **not**
  annotate their read functions with the shared `InventoryOverview`/
  `OperatingCost` types for this reason — annotating would force a cast
  at every call site for no behavioral gain, since the JSON shape sent
  over the wire is identical either way. This is now a four-times-
  repeated pattern across the codebase (`orders`, `clients`, `products`,
  now `inventory`/`reporting`) — worth a shared lint note if a fifth
  module ever hits it, but not worth an abstraction for its own sake yet.

### Low-stock is `currentStock <= lowStockThreshold`, not `<`
- Chosen so a value sitting exactly on the reorder line reads as "time to
  reorder now," not "still fine." This is also why Yeast (9kg stock,
  1kg threshold) does *not* trigger in the seed data — it's comfortably
  above its threshold, not sitting on top of it. The brief's own
  completion checklist explicitly names this as an expected non-trigger,
  confirmed both via `psql` and the live dashboard/inventory pages.

### No stock-history/audit table yet — `updateStock` logs to `console` +
overwrites `notes`
- The brief says "logs the change" but the agreed schema for this
  session has no `StockAdjustment` table. `inventory.service.ts`'s
  `updateStock()` writes a structured line to the server console (old
  value → new value, plus any note) and persists the given note onto the
  ingredient's own `notes` field — visible and useful today, but not
  queryable stock history. Explicit `TODO` left to promote this to a
  real audit table once "show me every stock change for Flour this
  month" becomes a real ask rather than a hypothetical one.

### Stock-level bar has no real "100% full" reference point — uses
`2 × lowStockThreshold` as a visual anchor
- `Ingredient` has no `maxStock`/`parLevel` field, and the brief didn't
  ask for one. Rather than inventing a new schema field just to feed a
  progress bar, `InventoryPage.tsx`'s `stockFillPercent()` treats twice
  the reorder threshold as "comfortably full" and caps at 100% — cheap,
  requires no new data, and produces sensible bars against every seeded
  value. Bar color is threshold-relative too: `brick-oven` (red) at or
  below threshold, `golden-crust` (amber) up to 1.5× threshold, green
  above that. This is the one place this session reached outside the
  existing espresso/brick-oven/golden-crust palette (using Tailwind's
  stock `green-600`) since none of the existing brand colors read as
  "healthy stock" — worth reconsidering once real brand colors are
  locked (same open item already flagged for `PortalCard.tsx` contrast).

### Costs are owner-gated at the router mount point, not per-route
- Every `costsRouter` route needs `requireOwner` per the brief ("only
  owners manage costs") — unlike `inventory`, where only `DELETE` and
  `PATCH .../threshold` are owner-only. Since the *entire* router shares
  the same requirement, `requireOwner` is applied once in
  `apps/api/src/index.ts` (`app.use('/api/costs', requireAuth,
  requireOwner, costsRouter)`) instead of on every individual route
  inside `costs.routes.ts` — less repetition, and the mount point is the
  more honest place to express "this whole surface is owner-only."

### `OperatingCost.weekOf` is matched by range, not exact timestamp
- `costsService.getWeekCosts(bakeryId, weekOf)` normalizes the incoming
  date to that week's Monday via the existing `getMostRecentMonday`/
  `getWeekEnd` helpers (already used by `dashboard.service.ts` and
  duplicated in `apps/web/src/utils/week.ts`) and queries
  `weekOf: { gte: weekStart, lt: weekEnd }` rather than an exact-equality
  match — consistent with every other week-scoped query in this
  codebase, and safe against a caller passing any day within the week
  (or a timestamp with a non-midnight time component) rather than
  requiring the exact stored Monday-at-midnight value.

### Operating costs use a genuine hard delete — the one intentional
exception to this codebase's soft-delete convention
- Every other "delete" in this codebase (`Ingredient.archive`,
  `Client.deactivate`, `Product.archive`) sets `isActive: false`.
  `costsService.delete()` calls `prisma.operatingCost.delete()` for
  real, per the brief's explicit instruction ("hard delete is fine here,
  costs are user-entered data") — a mis-entered weekly cost line is a
  correction, not a business event worth preserving a tombstone for.

### Inline "Update stock" quick-edit lives alongside, not instead of,
the full edit drawer
- Each `IngredientRow` has its own quick-stock form (a number input +
  Save/Cancel, calling `PATCH .../stock` directly) *and* opens the full
  `IngredientDrawer` on a row click for everything else (name, category,
  unit, threshold, notes, archive). The brief's completion checklist
  exercises both paths separately (the Flour stock-only update, and the
  full add/edit/archive flow on a new ingredient), so both needed to
  exist as genuinely separate, independently-usable affordances rather
  than one subsuming the other.

### Real-time client search is frontend-only, matching the brief's
explicit framing
- `ClientsPage`'s search filters the already-loaded client list in
  `useMemo`, no new endpoint. The brief itself frames pagination as
  "logic in place for growth" at today's 8-client volume — the same
  spirit applies to search. Revisit with a real `GET /api/clients?q=`
  once client count makes client-side filtering impractical.

### Found-and-fixed: `clients` module never accepted the location
fields added earlier in this same brief
- Step 1 (schema) and Step 3 (shared types) added `address`/`city`/
  `deliveryNotes` to `Client`, but Step 9's frontend work assumed
  Step 1–3 alone were sufficient plumbing — they weren't.
  `clients.routes.ts`'s create/update body validators and
  `clients.service.ts`'s `create()`/`update()` Prisma calls both needed
  the same three fields added explicitly; without this, the API
  silently dropped them on every request (no error — they just never
  reached the database). See "Verified working" above for how this was
  caught (browser walkthrough, not typecheck — this is a pure runtime
  gap that `tsc` has no way to see, since `UpdateClientDTO` already
  typed these fields correctly as optional).

## Monorepo structure

```
bakeryops/
├── package.json              npm workspaces root ("apps/*", "packages/*")
├── apps/
│   ├── web/                  Vite + React 18 + TypeScript + Tailwind v4
│   │   └── src/
│   │       ├── main.tsx          BrowserRouter > AuthProvider > App; registerSW (vite-plugin-pwa, part 17)
│   │       ├── App.tsx           <Routes> + InstallPrompt/IOSInstallBanner (part 17) — see routing table below
│   │       ├── index.css         design tokens (@theme) + safe-area vars (part 17)
│   │       (public/: PWA icons + sw-push.js + icon.svg; sw.js/manifest generated at build — part 17)
│   │       (scripts/generate-icons.ts — sharp icon generator, part 17)
│   │       ├── lib/api.ts        typed apiClient — Bearer token + network-error handling
│   │       ├── utils/
│   │       │   ├── currency.ts   formatCurrency / getDefaultCurrency
│   │       │   ├── week.ts       getMostRecentMonday/getWeekEnd/addWeeks/formatWeekRange
│   │       │   ├── orderMeta.ts  CHANNEL_META / STATUS_BADGES
│   │       │   ├── initials.ts   initialsOf
│   │       │   └── shift.ts      formatTime12h/formatShiftRange/computeShiftMeta — new this session
│   │       ├── context/AuthContext.tsx
│   │       ├── components/
│   │       │   ├── PortalCard.tsx, ProtectedRoute.tsx, PlaceholderPage.tsx
│   │       │   ├── layout/            AppLayout, Sidebar, BottomTabBar
│   │       │   ├── orders/            NewOrderDrawer (prefill props), OrderDetailDrawer (+ QB invoice section, part 15), MessageDetailDrawer
│   │       │   ├── clients/           ClientDrawer, ClientDetailDrawer (+ QB customer link, part 15)
│   │       │   ├── inventory/         IngredientDrawer.tsx (unit-cost field new in part 11)
│   │       │   ├── settings/          ProductEditDrawer, InviteUserDrawer, ShiftTemplateDrawer, AddToRecipeDrawer, RecurringCostDrawer (new in part 11)
│   │       │   ├── production/        PremixSection.tsx — extracted in part 14 (always-visible premix status)
│   │       │   ├── reporting/         PnLSection.tsx — flat P&L + labour breakdown + projected/actual COGS (part 13)
│   │       │   ├── staff/             ScheduleTab (+ unavailability + reminder indicators, part 16), TimesheetsTab, ClockTab, SOPsTab, SOP*Drawer
│   │       │   └── ui/Toast.tsx
│   │       │   (utils/packs.ts — pack display/pluralization — new this session)
│   │       └── pages/
│   │           ├── HomePage.tsx, LoginPage.tsx, ForgotPasswordPage.tsx,
│   │           │   ResetPasswordPage.tsx, NotFoundPage.tsx
│   │           └── wholesale/
│   │               ├── WholesaleDashboard.tsx
│   │               ├── OrdersPage.tsx          Needs-review merges pending orders + WhatsApp review messages (part 13)
│   │               ├── ClientsPage.tsx
│   │               ├── InventoryPage.tsx       pack-based
│   │               ├── ProductionPage.tsx      premix always visible + add-day
│   │               ├── SettingsPage.tsx        7 tabs; + Integrations (QuickBooks + payroll export), part 15
│   │               ├── StaffPage.tsx
│   │               └── ReportingPage.tsx       auto-generate + page-level collapsible sections (part 13)
│   │               (MessageReviewPage.tsx removed in part 13 — merged into Orders)
│   └── api/                  Node.js + Express + TypeScript (tsx for dev)
│       ├── src/
│       │   ├── index.ts          Express app: security middleware + routes + BullMQ worker start
│       │   ├── lib/prisma.ts, resend.ts, week.ts, redis.ts, queues.ts (BullMQ, part 16)
│       │   ├── workers/shiftNotifications.worker.ts   BullMQ worker — shift reminders (part 16)
│       │   ├── config/seeded-bakery.ts   SEEDED_BAKERY_ID — products only now
│       │   ├── types/express.d.ts        req.user: TokenPayload augmentation
│       │   └── modules/
│       │       ├── auth/         login/forgot/reset/me + team mgmt (users/invite/role/deactivate; requireOwner)
│       │       ├── orders/       requireAuth-gated, req.user.bakeryId
│       │       ├── clients/      requireAuth-gated, req.user.bakeryId (DELETE also requireOwner)
│       │       ├── products/     requireAuth-gated, SEEDED_BAKERY_ID (DELETE + PATCH .../prices also requireOwner; PATCH edits loavesPerMix/bagType)
│       │       ├── dashboard/    requireAuth-gated, req.user.bakeryId (low-stock alerts now in pack units)
│       │       ├── inventory/    requireAuth-gated, pack-based (packsCount); calculatePacks exported; threshold now OWNER/ADMIN
│       │       ├── reporting/    costs + recurring (part 11) + reporting.service/routes (WeekReport, AI analysis, suggestions, email, COGS + P&L) — OWNER/ADMIN; recurring routes OWNER-only
│       │       ├── production/   requireAuth-gated (+ weeks/:id/days this session; packaging deduction clamped)
│       │       ├── bakery/       bakery.service.ts + bakery.routes.ts (GET/PATCH /profile; PATCH /labour-rate owner-only, part 12)
│       │       ├── staff/        staff/clock/sop/shiftNotifications services + routes (unavailability + notifications endpoints, part 16)
│       │       ├── whatsapp/     whatsapp.service + whatsapp.routes (webhook + API) — inbound parse→order, review→notify, send (part 12/13)
│       │       ├── notifications/ notifications.service + routes — web-push + WhatsApp owner alerts, subscribe/vapid-key (part 13)
│       │       └── quickbooks/   quickbooks.service + routes — OAuth, auto-invoice, payment sync, payroll export (part 15)
│       └── prisma/
│           ├── schema.prisma     + Ingredient packSize/packUnit, WeekReport this session
│           ├── seed.ts           13 ingredients w/ pack sizes; 13 mix ingredients; 4 staff, 4 shifts, 5 SOPs
│           └── migrations/
└── packages/
    └── shared/                TypeScript types shared by both apps
        └── src/types/bakery.ts    all shared types still live in this one file
```

**Route table** (`apps/web/src/App.tsx`):
| Path | Access | Component |
|---|---|---|
| `/` | public | `HomePage` |
| `/login` | public | `LoginPage` |
| `/forgot-password` | public | `ForgotPasswordPage` |
| `/reset-password` | public (reads `?token=`) | `ResetPasswordPage` |
| `/wholesale` | `ProtectedRoute roles={['OWNER','ADMIN']}` | `WholesaleDashboard` (real) |
| `/wholesale/orders` | `ProtectedRoute` (all authed) | `OrdersPage` (real; reads `?status=`, `?clientId=`; sanitized for staff) |
| `/wholesale/clients` | `ProtectedRoute roles={['OWNER','ADMIN']}` | `ClientsPage` (real) |
| `/wholesale/production` | `ProtectedRoute` (all authed) | `ProductionPage` (real) |
| `/wholesale/reporting` | `ProtectedRoute roles={['OWNER','ADMIN']}` | `ReportingPage` (real; API owner/admin-only) |
| `/wholesale/inventory` | `ProtectedRoute roles={['OWNER','ADMIN']}` | `InventoryPage` (real) |
| `/wholesale/staff` | `ProtectedRoute` (all authed) | `StaffPage` (staff: Clock/SOPs; owner/admin: all 4 tabs) |
| `/wholesale/settings` | `ProtectedRoute roles={['OWNER']}` | `SettingsPage` (real; 7 tabs incl. Costs + Integrations) |
| `*` | public | `NotFoundPage` |

Role gating (part 21, amended part 22): `ProtectedRoute` takes a `roles?` prop; a
role mismatch redirects to `/wholesale/production`. Post-login, STAFF land on
**Orders** (part 22; was Production), others on the Dashboard. Sidebar/BottomTabBar
render role-specific nav — **staff** see Orders · Production · Staff (no "More");
**owner/admin** see Dashboard · Orders · Production · Reports · (Manage) Clients ·
Inventory · Staff · Settings (owner-only). The separate staff Packing page from
part 21 was removed in part 22 — staff use the sanitized Orders page instead.
(The Messages page was removed in part 13 — its review queue lives in Orders →
Needs review.)

**Every wholesale sidebar page is now real — no `PlaceholderPage` remains
in the route table.** (`PlaceholderPage.tsx` still exists as a component
but is no longer imported by `App.tsx`.)

## Key decisions — foundational (still true)

- **Package manager**: npm workspaces, no extra tooling.
- **`packages/shared` is consumed as source, not built.**
- **`apps/api` runs on `tsx watch` in dev.**
- **Tailwind v4** via `@tailwindcss/vite` — CSS-first `@theme` block in
  `apps/web/src/index.css`.
- **Prisma pinned to 6.19.3**, not 7.x (7.x dropped `datasource.url` from
  schema files).
- **`npm audit` reports a moderate/high advisory in `esbuild`/`vite@5.4.x`**
  (dev-server-only). Left as-is.

## Every `TODO:` left in the code, by location

### `apps/web`
- `src/pages/wholesale/OrdersPage.tsx` — client-side week-bucketing over
  a single unfiltered fetch; replace with real server-side date-range
  filtering + pagination once order volume makes it impractical.
- `src/components/orders/NewOrderDrawer.tsx` — no customer-contact form
  field exists for order creation (distinct from the client form, which
  now has real channel-conditional contact validation); the value is
  derived automatically rather than collected.
- `src/pages/LoginPage.tsx` — post-login redirect still always goes to
  `/wholesale`.
- `src/pages/wholesale/ClientsPage.tsx` — search is frontend-only over
  the already-loaded client list; revisit with a real `?q=` endpoint once
  client count makes that impractical (see decision above).
- No operating-costs UI yet — `costs.service.ts`/`costs.routes.ts` are
  real and owner-gated, but nothing in `apps/web` calls `/api/costs` yet.
  Natural to add as a fifth Settings tab or a production-reporting surface.
- `src/pages/wholesale/ProductionPage.tsx` — completed-day deduction list
  is reconstructed client-side on reload (from the mix recipe × completed
  mixes) rather than persisted; low-stock alerts only show from the fresh
  completion summary, not after a reload. Fine today; revisit if a
  persisted per-run deduction ledger is ever needed.
- `/wholesale/settings` route is `ProtectedRoute` only, not owner-gated —
  the sidebar entry is hidden from non-owners, but a non-owner who typed
  the URL would load the page (every mutation still 403s server-side).
  Add an owner-only route guard if that surface should hard-block.
- `src/components/staff/ClockTab.tsx` — the out-of-range "Clock in
  anyway / Cancel" pre-confirm from the brief is simplified to a
  post-clock flag banner (the browser has no bakery coords to pre-check;
  only the server does). Clock-in is never blocked, just flagged.
- `src/components/staff/SOPsTab.tsx` — SOP reordering is via the manual
  "Order" number field, not drag-and-drop (brief's allowed escape hatch).
  `PATCH /api/sops/reorder` exists and works, ready for a drag UI later.
- `src/lib/api.ts` (part 28) — every request is bounded by a 30s
  `AbortController` timeout, so a server that accepts a request and never
  responds surfaces as a recoverable error rather than a frozen button.
- `src/lib/api.ts` + `src/context/AuthContext.tsx` (part 26) — `ApiError` carries
  the HTTP status (0 = transport failure). Session restore discards the token
  **only on 401/403**; previously any failure (offline, 5xx) destroyed a valid
  7-day session. Keep that distinction when touching restore.
- `src/pages/wholesale/DriverManifest.tsx` (part 26) — the driver's only screen.
  Read-only by design: no status actions, no delivered-quantity entry (a driver
  recording deliveries would be a sensible follow-up, and the API already allows
  all roles on `PATCH /:id/delivered`).
- `src/pages/wholesale/OrdersPage.tsx` (part 26) — location grouping is
  Confirmed-tab-only and owner/admin-only; preference in
  `localStorage['orders_view_preference']`.
- `src/utils/currency.ts` (part 25) — `formatCurrency` accepts
  `number | undefined | null` and renders `—` rather than `$NaN`. It is a
  backstop: callers should still gate money on role, since a stray `—` in an
  owner view means a genuine data bug that the formatter is now hiding.
- `src/pages/wholesale/OrdersPage.tsx` (part 25) — `+ New order` is
  owner/admin-only (the drawer prices client-side off `/api/products` and needs
  `/api/clients`, which 403s for staff). `OrderRow` takes `showAmounts`.
- `src/components/orders/OrderDetailDrawer.tsx` (part 25) — money is gated on
  `isAdmin`, the Invoice block and the reversal/delete controls on `isOwner`.
  Reversal/delete errors use their own `dangerError` state so they render inside
  their panels rather than beside the status buttons far above.
- `src/components/orders/OrderDetailDrawer.tsx` (part 24) — the delivered-quantity
  editor is hidden once an order is invoiced (changing it then would silently
  diverge from what the client was billed). Money is rendered on a
  **presence** check rather than a role check, because STAFF responses omit the
  price fields entirely. No per-item "reset to ordered" affordance; Cancel
  restores the whole form.
- `src/components/staff/ScheduleTab.tsx` — the slot is filled from the assign
  **response**, not from the refetch that follows (part 24), and `load` uses
  `Promise.allSettled` so one failing endpoint can't blank the grid. Mobile is a
  one-day-at-a-time pager (prev/next day buttons), not a swipe gesture. Every slot renders
  **twice** (desktop grid + mobile pager, one hidden by CSS), so anything
  keying off a single DOM node must tolerate duplicates — the assign
  dropdown's outside-click check matches
  `closest('[data-assign-open="true"]')` rather than a ref for exactly this
  reason (part 23). Unavailable staff are **greyed but still assignable**
  (deliberate — a manager may need to roster them anyway); the picker is
  filtered to `role === 'STAFF'`.
- `src/components/staff/TimesheetsTab.tsx` — CSV export is client-side;
  `TODO:` connect to QuickBooks payroll export when that integration
  exists.

### `apps/api`
- `src/index.ts` — mount remaining module routers as each is rebuilt;
  replace manual env checks with a validated schema; replace
  `console.error` + generic 500 with structured logging.
- `src/config/seeded-bakery.ts` — now only used by `products`; migrate to
  `req.user.bakeryId` the same way `orders`/`clients`/`inventory` were.
- `src/modules/auth/auth.service.ts` — `logout()` is a documented no-op;
  invited users get an emailed temp password but there is still **no
  forced password change on first login** (same gap as the seed password).
  As of **part 23** `inviteUser` also **returns** that temp password
  (`InvitedUserResult.temporaryPassword` + `emailDelivered`) so the owner-only
  Settings UI can display it for WhatsApp hand-off — Resend's test sender can't
  reach arbitrary addresses. It is never logged, and the route is
  `requireOwner`. Revisit once a verified sending domain makes email delivery
  reliable, at which point the password need not leave the server.
- `src/modules/production/production.service.ts` — the part-7 per-day
  premix machinery (`recordPremix`, `RecordPremixDTO`,
  `InsufficientPremixError`, the `startAnyway` flag, the
  `PREMIX_RECORDED` day status, `ProductionDay.premixCount`/
  `premixRecordedBy*`) is now **dead code** superseded by bakery-level
  premix — left in place to avoid churn; remove in a cleanup pass.
- `src/modules/bakery/bakery.service.ts` — `defaultCurrency` is
  read/written against `ProductPrice` rows rather than a real
  bakery-level column; add a `Bakery.defaultCurrency` field if currency
  ever needs to be independent of product prices.
- `src/modules/products/products.service.ts` — `updatePrice()` still
  flags the missing `@@unique([productId, variant])` constraint.
- `src/modules/inventory/inventory.service.ts` — `updateStock()` logs to
  `console` and overwrites `notes`; promote to a real
  `StockAdjustment`/audit table once stock history needs to be queryable
  (see decision above). `unitCost` is now persisted by `create`/`update`
  (part 11); `update`'s type is an `Omit` override so `null` can clear it.
- `src/modules/orders/index.ts` — no `(bakeryId, portalVariant)` scoping
  check yet, same long-standing gap noted in earlier sessions; still
  relevant now that `inventory`/`reporting`/`production` are also real
  modules that will eventually need the same scoping discipline once
  retail exists.
- `src/modules/production/production.service.ts` — packaging deduction is
  now **clamped at zero** (part 10). The remaining modeling limitation:
  for a week with both standard and mini products, both bag types are
  deducted per mix (a run isn't tied to a specific product). Refine to
  deduct packaging against each product's own mix count when that data
  exists.
- `src/modules/reporting/reporting.service.ts` (part 29) — COGS source order is
  production run → fulfilled orders (`deliveredQuantity ?? quantity`) → confirmed
  orders, surfaced as `WeeklyPnL.cogsSource`. Order queries are scoped by
  **`createdAt`** to match `fulfilledOrdersForWeek`, which revenue uses — do not
  switch either to `updatedAt` without changing both, or gross profit compares
  different weeks. Loaves are aggregated per product *before* dividing into
  mixes; per-line `Math.ceil` over-counts. The AI prompt is now a fixed
  This week / Actions / Watch format under 200 words (`max_tokens` 600), and the
  Anthropic account has credits again as of this session, so the live path runs
  rather than the fallback.
- `src/modules/reporting/reporting.service.ts` — cost of goods is now
  **real** (part 11): `calculateCostOfGoods` sums completed-run mixes ×
  per-mix quantity × `Ingredient.unitCost`, and `computeReportData` builds
  a full P&L (revenue → COGS → gross → operating → net) plus
  `costOfGoodsLineItems`. Remaining: COGS only counts ingredients with a
  `unitCost` set (Mini Loaf Bags has none, so it's absent from COGS until
  priced); AI analysis + threshold suggestions require `ANTHROPIC_API_KEY`
  **with credits** (key is set but the account is out of credits today →
  graceful fallback / empty suggestions). The brief's `claude-sonnet-4-6`
  isn't a real model id — using `claude-sonnet-5` (override via
  `ANTHROPIC_MODEL`). Products-to-watch uses a simple "declining vs last
  week" heuristic (weeks hardcoded to 2); a real multi-week streak is a
  refinement.
- `src/modules/reporting/recurring.service.ts` — `autopopulateWeek` copies
  active recurring costs into a week via `createMany({ skipDuplicates: true })`
  (part 18) — atomic + concurrency-safe against the
  `@@unique([bakeryId, recurringCostId, weekOf])` index. This replaced the
  part-14 per-cost `findFirst`/`create` loop, whose check-then-act race
  duplicated lines under concurrent generates (React StrictMode double-fires
  `POST /generate` on every page load — see the part-18 root-cause entry).
  Trade-off unchanged: deleting a recurring line for one week is re-added on
  the next regenerate (no per-week tombstone). The labour line (null
  recurringCostId) still uses findFirst/create — not DB-constrained.
  `RecurringCost` also has `@@unique([bakeryId, description])`; `create`
  reactivates a soft-deleted same-description row or throws
  `DuplicateRecurringCostError`.
- `src/modules/staff/clock.service.ts` — `BAKERY_LAT`/`BAKERY_LNG` are now
  set to 900 Hanwell Road Unit 9C, Fredericton (45.9517003, -66.6857648,
  geocoded via OSM Nominatim). **The API must be restarted to load them**
  (`tsx watch` doesn't reload on `.env` changes / dotenv reads at
  startup); until the running process restarts, distance/range stay null
  and clock-in is unrestricted.
- `src/modules/staff/staff.service.ts` — availability requests now send
  over WhatsApp (part 12) to staff with a `whatsappNumber`; the send
  no-ops (logs) while creds are placeholders. Schedule `productionDates`
  are derived (ProductionWeek days else Wed/Thu) **merged with**
  `Schedule.additionalDates` (user-added days via `addScheduleDay`, part 14).
- `src/modules/whatsapp/whatsapp.routes.ts` — the webhook **signature
  check is not enforced** (creds are placeholders); enforcing it needs
  `express.raw()` on the webhook route before the global `express.json()`.
  The webhook also attributes inbound messages to `SEEDED_BAKERY_ID` —
  resolve `bakeryId` from the payload's `phone_number_id` when multi-tenant.
- `src/modules/whatsapp/whatsapp.service.ts` — AI parsing is **inline**
  (no job queue); model falls back to `claude-sonnet-5` (brief's
  `claude-sonnet-4-6` isn't real); parsing/sending require real Anthropic
  credits + Meta creds respectively (both absent today → REVIEW_REQUIRED /
  logged sends). `calculateLabourCost` lives in `recurring.service.ts` and
  is re-exported here-style via `reportingService` to avoid a circular
  import.
- `src/modules/reporting/recurring.service.ts` — `autopopulateWeek` adds
  the auto **labour** line once per week (when clocked hours > 0), separate
  from the recurring-cost copy; `calculateLabourCost` caps an open
  clock-in at week end (no runaway hours for past weeks).
- `src/modules/notifications/notifications.service.ts` (part 13) — web
  push no-ops (logs) without VAPID keys or subscriptions; WhatsApp alerts
  no-op with placeholder Meta creds; the `Notification` audit row is always
  written. Breaks the whatsapp↔notifications cycle by **dynamically
  importing** `whatsappService` inside `sendWhatsApp`. Triggers:
  `inventory.notifyIfLowStock` (from `updateStock` + `completeProductionRun`)
  and `whatsapp.flagForReview` (all 3 review paths). Push icons now exist
  (part 17, `public/icon-*.png`) and push handling lives in
  `public/sw-push.js` (imported by the Workbox SW).
- `apps/web/src/main.tsx` — registers the Workbox SW via `registerSW`
  (`virtual:pwa-register`, part 17, `autoUpdate`); push handlers are in
  `public/sw-push.js`. PWA is complete (manifest + offline shell).
- `src/lib/redis.ts` + `src/lib/queues.ts` (part 28) — TWO connections on
  purpose. Producer: `enableOfflineQueue: false` (reject, never buffer). Worker +
  QueueEvents: buffering enabled (a consumer should ride out blips). **Never put
  the producer on a buffering connection**: with `maxRetriesPerRequest: null`
  that makes `queue.add()` hang forever rather than fail, which took down the
  assign endpoint in production. `redisStatus()` feeds `/health`.
- `src/modules/staff/shiftNotifications.service.ts` (part 28) — checks
  `redis.status !== 'ready'` up front (BullMQ's `add()` awaits
  `waitUntilReady()`, so the offline-queue setting alone doesn't make it fail
  fast), and bounds every Redis call with `withTimeout`. `cancelForAssignment`
  always marks rows cancelled even when the queue can't be reached — the queued
  BullMQ jobs may then still fire, which is logged.
- `src/lib/shiftTime.ts` (part 26) — the ONLY place shift wall-clock → instant
  conversion should happen. Dependency-free on purpose: importing
  `staff.service.ts` pulls in Prisma/Redis/WhatsApp and hangs a test process.
  Reads the production date's calendar day with **UTC getters**, which is correct
  for zones at or west of UTC but **wrong east of it** (local midnight there is
  the previous UTC day) — revisit if a bakery outside the Americas is added.
- `src/modules/orders/orders.service.ts` (part 30) — `resolveOrderItems()` is the
  single place item name/price/currency are resolved; **create AND update both go
  through it**, so neither can accept caller-supplied pricing. `update()` carries
  delivered quantities across an item replacement keyed by product and recomputes
  `deliveredAmount`/`hasDeliveryVariance` — never leave a stale `deliveredAmount`,
  it feeds QuickBooks invoicing and weekly COGS. Editing is blocked on
  FULFILLED/CANCELLED and on invoiced orders; the client is not editable.
  `create()` auto-confirms `channel === 'manual'` only.
- `src/components/orders/NewOrderDrawer.tsx` (part 30) — doubles as the edit
  drawer via the optional `order` prop. It now always sends `channel: 'manual'`
  (an order typed here arrived manually); do not go back to copying the client's
  channel, or auto-confirm silently stops firing since no client uses 'manual'.
- `src/modules/orders/orders.service.ts` (part 26) — `sanitizeOrderForDriver` is
  an allow-list; `sanitizeOrderForRole` is the single entry point for all three
  read paths. The driver's today-only filter keys off `createdAt` as a stand-in
  for a real delivery date, so an order taken yesterday for today's run is
  missed — fix when orders gain a delivery date.
- `src/modules/staff/clock.service.ts` (part 26) — `manualClockOut` records the
  supplied time, not `now()`, writes the actor into `notes` (no actor column),
  and stores no geolocation. Successive manual corrections overwrite nothing —
  each creates a new CLOCK_OUT event, so a mistaken one must be removed in SQL.
- `src/modules/orders/orders.service.ts` (part 25) — the owner-only check for the
  FULFILLED → CONFIRMED reversal lives in `updateStatus`, **not** the route,
  because only it knows the current status; gating on the target status alone
  would break ordinary PENDING → CONFIRMED for admins/staff. Reversal clears the
  local QuickBooks link but **cannot** void the real invoice — and because the
  link is gone, the order then becomes deletable. `deleteOrder` refuses while
  `qbInvoiceId` is set; `DELETE /api/orders/:id` is now `requireOwner` (it
  previously had no role guard at all).
- `src/modules/products/products.routes.ts` (part 25) — `prices` is stripped for
  STAFF. `Product.prices` is still **required** in the shared type, so the type
  overstates what staff receive; any new price consumer must either be
  owner/admin-gated or handle `prices` being absent.
- `src/modules/orders/orders.service.ts` (part 24) — `updateDeliveredQuantities`
  recomputes `deliveredAmount`/`hasDeliveryVariance` across **all** items (not
  just the submitted subset) inside one `$transaction`; an item with nothing
  recorded counts as delivered-as-ordered. `sanitizeOrderForStaff` strips
  `deliveredAmount` + item `deliveredTotal` (money) but keeps `deliveredQuantity`
  + `hasDeliveryVariance`. **Any new money field added to Order/OrderItem must be
  added to that sanitizer** or it leaks to STAFF.
- `src/modules/quickbooks/quickbooks.service.ts` (part 24) — invoice lines now
  bill `deliveredQuantity ?? quantity` and note `(ordered: N)` on a variance.
  Unverified against real Intuit (creds are placeholders, so `createInvoice`
  throws before building lines) — confirm the delivered figure on a real sandbox
  invoice once connected. Re-invoicing after a delivered-quantity change is not
  supported: the drawer hides the editor once `qbInvoiceId` exists and shows a
  "verify with the client" warning instead.
- `src/modules/quickbooks/quickbooks.service.ts` (part 15) — real API calls
  need a connected Intuit app; with placeholder creds `qbIsConnected` stays
  false so invoice/sync throw `QuickBooksNotConnectedError` (→ 400). TODOs:
  map invoice line items to real QB item IDs (hardcoded `ItemRef '1'`);
  encrypt the stored OAuth tokens; verify the OAuth `state` nonce
  server-side (CSRF); `payroll` `shiftName` is generic; `QuickBooksLog`/
  `PayrollExport` grow unbounded (retention). Auto-invoice on FULFILLED is
  fire-and-forget (dynamic import from `orders.service`), never blocking.
- `src/modules/staff/shiftNotifications.service.ts` + `workers/…` (part 16) —
  reminders fire only via BullMQ; needs Redis running. A reminder isn't
  re-validated at fire time against the current schedule (if a shift is
  reassigned the old jobs are cancelled, but an edit that bypasses
  assign/remove could leave a stale reminder). `parseUnavailabilityWeek` needs
  AI credits. The schedule tab fetches per-assignment reminder counts (N small
  calls). `ShiftNotificationJob` grows unbounded (retention). Reseeding does
  not clear Redis-side BullMQ jobs.
- `.env.example` — Notifications keys still blank; WhatsApp + QuickBooks
  keys carry placeholder values. `.env` has real `WHATSAPP_VERIFY_TOKEN`,
  placeholder Meta/Twilio + QuickBooks creds, and the QuickBooks API URLs
  (auth/token/sandbox/production) filled in. `QUICKBOOKS_REDIRECT_URI` is
  now `http://localhost:4000/api/quickbooks/callback` (part 15).

### Schema
- **Bakery timezone (part 26)**: `Bakery.timezone` (String, default
  `America/Moncton`) — the IANA zone that shift templates' naive "HH:MM" strings
  mean. **Never rely on the server process timezone for this**: Railway runs in
  UTC and doing so stored every shift three hours early. Conversion lives in
  `lib/shiftTime.ts`; regression: `npm run check:shift-time --workspace apps/api`,
  which must pass under `TZ=UTC` as well as locally.
- **DRIVER role (part 26)**: no migration — `User.role` is already a String.
  Adding it silently widened two any-authenticated endpoints (`/api/products`
  prices, `/api/whatsapp`), both since converted to role allow-lists. Any future
  role must be checked against every `requireAuth`-only mount.
- **Order reversal (part 25)**: `Order.reversalReason`/`reversalAt`/`reversalById`
  (all nullable; `reversalById` is a plain string, not an FK). Only the most
  recent reversal survives — no history table, so repeated reversals overwrite.
  Migration `20260805145655_add_order_reversal` is additive only.
- **Delivered quantities (part 24)**: `OrderItem.deliveredQuantity` (Int?),
  `deliveredTotal` (Float?), `deliveredAt` (DateTime?), `deliveredById` (String?,
  **not** an FK); `Order.deliveredAmount` (Float?) + `hasDeliveryVariance`
  (Boolean, default false). `deliveredAmount IS NULL` is the "not recorded yet"
  marker the dashboard alert counts — semantically different from `0.00`. Ordered
  `quantity`/`totalPrice` are never mutated, so the original order is always
  recoverable. Migration `20260805142400_add_delivered_quantity` is additive
  only. Remaining gaps: no audit trail of *successive* delivered-quantity edits
  (only the latest `deliveredAt`/`deliveredById` survive — promote to a history
  table if "who changed this and when" ever matters), and nothing recomputes
  `deliveredAmount` if an order's items are ever edited after the fact.
- **Shift notifications (part 16)**: `StaffUnavailability` (`@@unique([userId,
  weekOf])`, `source` manual|whatsapp) and `ShiftNotificationJob` (tracks each
  BullMQ delayed job by `bullJobId`; status scheduled|sent|failed|cancelled).
  Both FK to `Bakery` (seed reset deletes them first). `userId`/`assignmentId`
  are plain strings, not FKs. **BullMQ jobs live in Redis, not Postgres — a DB
  reseed does not clear the queue** (clear `bull:shift-notifications:*` keys
  manually if needed).
- **QuickBooks (part 15)**: `Bakery` gained 6 `qb*` OAuth columns
  (access/refresh token, realm, expiry, connectedAt, `qbIsConnected`);
  `Client` gained `qbCustomerId`/`qbCustomerSyncedAt`; `Order` gained
  `qbInvoiceId`/`qbInvoiceNumber`/`qbInvoiceSyncedAt`/`qbPaymentStatus`
  (unpaid|paid|partial)/`qbPaymentSyncedAt`. New `QuickBooksLog` (audit,
  append-only, `request`/`response` `Json?`) and `PayrollExport` (saves the
  full CSV in `fileContent`). Tokens are stored **plaintext** — encrypt at
  rest before production. Both new tables FK to `Bakery`, so the seed reset
  deletes them first. QB item mapping is a placeholder (`ItemRef` '1'); the
  OAuth `state` nonce isn't verified server-side yet.
- `Bakery.labourRatePerHour` (part 12) is a `Float` default 15.65, no
  currency column (assumed CAD, like `Ingredient.unitCost`).
- `User.whatsappNumber` (part 12) is a nullable `String` (seeded with
  placeholder NB numbers) — used to send availability requests and match
  inbound YES/NO replies.
- `WhatsAppMessage` (part 12): `parsedOrderId` is a plain nullable
  `String`, **not** an FK to `Order` (records provenance, not joined);
  `status`/`direction` are plain strings (same convention as every other
  status column). No `@@index` yet — fine at this volume.
- `PushSubscription`/`Notification` (part 13): `endpoint` is `@unique`
  (one row per browser subscription); `userId` is a plain string, not an
  FK to `User` (same loose-provenance convention). `Notification` is an
  append-only audit log — no retention/pagination yet (add when it grows,
  like `PremixLog`). `Notification.data` is `Json?`; `type`/`channel`/
  `status` are plain strings.
- `Ingredient.unitCost` (part 11) is a nullable `Float` with **no
  currency column** — costs are assumed CAD (the bakery's only currency).
  If multi-currency costs ever matter, pair it with a per-ingredient
  currency the way `OperatingCost`/`RecurringCost` carry one.
- `RecurringCost` has `@@unique([bakeryId, description])` (part 14, prevents
  duplicate templates) but still no `@@index` on `bakeryId` alone — fine at
  this volume.
- `OperatingCost.recurringCostId` (part 11) is a plain nullable `String`,
  **not** a real FK relation to `RecurringCost` — it records provenance
  but isn't enforced/joined. As of **part 18** there IS a
  `@@unique([bakeryId, recurringCostId, weekOf])` index that makes duplicate
  recurring lines impossible at the DB level (NULL recurringCostId rows —
  manual + labour — are unaffected, treated as distinct). `autopopulateWeek`
  now uses `createMany({ skipDuplicates: true })` (ON CONFLICT DO NOTHING)
  against it — concurrency-safe. See the part-18 root-cause entry.
- `Schedule.additionalDates DateTime[]` (part 14) holds user-added
  production days, merged with the derived dates for the grid. A plain
  scalar array (no separate ScheduleDay table) — fine for a handful of days.
- `ProductPrice` — still no compound unique constraint on `(productId,
  variant)`.
- The 4 **packaging** ingredients' `packSize` (100/pack) are placeholders
  — flagged in `seed.ts` (`// TODO: Funmilola to confirm pack size`).
  Real ingredient pack sizes (Flour 10kg/bag, etc.) are confirmed.
- Sardine Bread / Coconut Bread prices in `prisma/seed.ts` are still
  placeholders pending Funmilola's confirmation.
- The 13 seeded ingredients' stock/threshold values are explicitly
  flagged in `seed.ts` as estimates — `// TODO: values are estimates —
  Funmilola to confirm and update via the UI.` — real values should be
  entered through the Inventory page, not by editing the seed again.
- The seeded ingredient **`unitCost`** figures (Flour 1.80, Milk 14.678,
  Yeast 17.78, …) and the 5 **recurring cost** amounts (rent 345,
  insurance 11.56, software 8, utilities 91.10, bank charges 10) are the
  real numbers Funmilola supplied, but **Mini Loaf Bags has no `unitCost`
  yet** (null in the seed) — so it's correctly omitted from COGS until a
  supplier price is entered via the ingredient edit drawer's new unit-cost
  field. Confirm/adjust all cost figures via the UI (Inventory drawer for
  unit costs, Settings → Costs for recurring costs), not the seed.
- The per-mix recipe (`MixIngredient`) quantities are the exact
  gram-derived figures Funmilola gave for the 9 core ingredients, but the
  **packaging** per-mix quantities (Bread Bags 24, Twist Ties 25, Mini
  Loaf Bags 24, Mini Stickers 24) are flagged in `seed.ts` as estimates —
  `// TODO: packaging quantities per mix are estimates — confirm with
  Funmilola`. Same for each product's `loavesPerMix` (all 24 today; three
  marked `// TODO: confirm`) and `bagType`.
- All 8 seeded clients' `phone`/`email`/`whatsappNumber` and now
  `address`/`city`/`deliveryNotes` are still `null` — this session's
  browser verification temporarily filled in a WhatsApp number and
  location fields for Afro Latino to prove the new fields round-trip
  correctly, but the end-of-session reseed reset all of it back to
  `null` per this project's standing convention (see "Reseeded at the
  end" above). Real data for all of these would let several existing
  fallback code paths finally exercise real values instead of their
  empty-state branches.
- No forced password change on first login — for the shared seed password
  *or* for invited users' emailed temp passwords.
- `PremixLog` grows unbounded (one row per add/set + one per completed
  run); fine at this volume, but add retention/pagination if it ever gets
  large. `Bakery.premixCount` is the live value; the log is history only.

### Not yet started
- **Every domain module is now built.** `staff` (incl. **BullMQ shift
  notifications**, part 16), `production`, `bakery`, `inventory`, `reporting`,
  `whatsapp` (part 12), `notifications` (part 13), and `quickbooks` (part 15)
  are all real. `reporting` covers weekly revenue/AI analysis, threshold
  suggestions, cost of goods (actual + projected), recurring costs, and a full
  P&L with auto-calculated labour; QuickBooks handles invoicing + payroll
  export.
- **`whatsapp`, `notifications`, `quickbooks` are working scaffolds** on
  **placeholder credentials**: WhatsApp outbound sends + webhook signature
  enforcement are gated off until real Meta creds; QuickBooks stays
  "not connected" (real API calls 400 gracefully) until a real Intuit
  sandbox app is connected via OAuth; web push is wired end-to-end (Workbox
  SW + `sw-push.js` + subscribe + VAPID keys + icons, part 17) but delivery
  needs real device subscriptions. Audit rows (`Notification`,
  `QuickBooksLog`) are always written regardless of delivery.
- **PWA is done (part 17)**: manifest + Workbox SW + brand icons + install
  prompts + offline shell + safe-area insets. Not yet: a real Lighthouse
  audit (needs a browser over HTTPS), and the JS bundle is one ~760 KiB
  chunk (code-split later). **Deployment is the last remaining step.**
- Retail portal (page or API scoping) — schema/types support `retail`
  throughout, but no retail data is seeded and no retail page exists.
- A real 404 page (`NotFoundPage` is still a one-line placeholder).

## Environment variables

- **Filled in and working** (`apps/api/.env`): `PORT`, `NODE_ENV`,
  `WEB_APP_ORIGIN`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_REQUESTS`,
  `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`,
  `JWT_REMEMBER_ME_EXPIRES_IN`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`,
  `APP_URL`. (`apps/web/.env`): `VITE_API_URL`.
- **Present as empty keys in `.env.example`, not yet needed**:
  `SESSION_SECRET`, and everything under Notifications/QuickBooks.
- **WhatsApp** (`apps/api/.env`, part 12): `WHATSAPP_VERIFY_TOKEN=bakeryops_webhook_verify_2026`
  (real — the webhook handshake uses it), and **placeholder** creds
  (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
  `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_FROM_NUMBER`, `TWILIO_ACCOUNT_SID`,
  `TWILIO_AUTH_TOKEN`) that keep outbound sends + signature enforcement off
  while inbound parsing still runs. Swap in real Meta creds to go live.
- **Geolocation** (`apps/api/.env`): `BAKERY_LAT=45.9517003`,
  `BAKERY_LNG=-66.6857648`, `BAKERY_RADIUS_METRES=200`. (`apps/web/.env`):
  `VITE_BAKERY_RADIUS_METRES=200`.
- **AI reporting** (`apps/api/.env`): `ANTHROPIC_API_KEY` is **set** and
  `ANTHROPIC_MODEL=claude-opus-4-8` (a valid id — the earlier invalid
  `claude-sonnet-4-6` was corrected by Funmilola). Last known blocker was
  the account being **out of credits** (part 10 diagnosis), so AI analysis +
  threshold suggestions + WhatsApp parsing still hit the graceful fallback;
  top up at console.anthropic.com to enable them.
- **Web push** (`apps/api/.env`, part 13): `VAPID_PUBLIC_KEY`/
  `VAPID_PRIVATE_KEY` (generated via web-push), `VAPID_EMAIL`; public key
  mirrored to `apps/web/.env` as `VITE_VAPID_PUBLIC_KEY`. Owners' personal
  WhatsApp numbers: `FUNMILOLA_EMAIL`/`FUNMILOLA_WHATSAPP`,
  `MOLOLUWA_EMAIL`/`MOLOLUWA_WHATSAPP` (numbers are placeholders).
- **QuickBooks** (`apps/api/.env`, part 15): `QUICKBOOKS_CLIENT_ID`/`SECRET`
  are **placeholders** (→ connection stays "not connected"),
  `QUICKBOOKS_REDIRECT_URI=http://localhost:4000/api/quickbooks/callback`,
  `QUICKBOOKS_ENVIRONMENT=sandbox`, plus the auth/token/sandbox/production
  API URLs. Connect a real Intuit sandbox app to go live.
- **Redis / BullMQ** (`apps/api/.env`, part 16): `REDIS_URL=redis://localhost:6379`.
  Redis must be running for shift-notification scheduling; if it's down the
  API still boots and assignments still work — scheduling just fails silently
  (logged). Start Redis with `redis-server` (installed via Homebrew here).
- **Geolocation** (`apps/api/.env`): `BAKERY_LAT=45.9517003`,
  `BAKERY_LNG=-66.6857648` (900 Hanwell Road Unit 9C, Fredericton NB),
  `BAKERY_RADIUS_METRES=200`. Restart the API to load them.
  (`apps/web/.env`): `VITE_BAKERY_RADIUS_METRES=200`.

## What to tackle next, in priority order

**Deployment config is done (part 20)** — all Railway/Vercel config files, the
production-hardened server, ENVIRONMENT.md, and DEPLOY.md are committed; both
apps build clean and typecheck. The remaining deploy work is **manual** (in the
Railway/Vercel dashboards, per DEPLOY.md) plus:

0a. **Confirm where this app is actually deployed.** `bakeryops.vercel.app` (the
   URL in DEPLOY.md/ENVIRONMENT.md) now serves a **different** application — a
   Next.js "BakeryOps Platform" that redirects to `/admin` — not this Vite app.
   Until that's resolved, front-end production behaviour can't be verified, and
   `VITE_API_URL` must be confirmed on whatever host does serve this build (if it
   is unset at build time the bundle falls back to `http://localhost:4000`, which
   would break session restore on every refresh).
0. **Set `NODE_ENV=production` in the Railway service variables** — the deployed
   API currently reports `"environment":"development"` on `/health` (found in
   part 23), so the part-20 production CORS hardening never engages and the
   localhost dev origins stay allow-listed in production. One dashboard change.
   Also note the production DB is reachable locally via the **commented**
   `DATABASE_URL` in `apps/api/.env` (Railway public proxy) — that's how part 23
   created the real staff accounts without the Railway CLI.
1. **Perform the actual deploy + first-owner bootstrap** — follow DEPLOY.md
   (Railway API first, then Vercel web, then reconcile `WEB_APP_ORIGIN` /
   `VITE_API_URL`). **Blocker for real use**: a fresh prod DB has no login (no
   public sign-up; users are owner-invited) and production must not be seeded
   with test data — so **build a minimal first-owner/bakery bootstrap** (a
   dedicated `scripts/bootstrap-owner.ts` prompting for name/email/password, or
   a documented SQL insert) instead of the hand-insert stopgap in DEPLOY.md §4.
   Then run a real **Lighthouse PWA audit** on the HTTPS deployment and record
   the score. Optionally replace the manual env checks with a validated schema
   (zod) and swap in real VAPID/Anthropic/Meta/Intuit credentials.
2. **Finish the WhatsApp integration for production** (scaffold has
   placeholder creds): (a) real Meta credentials so outbound `sendMessage`
   fires and the webhook **signature check** is enforced — needs
   `express.raw()` on the webhook route **before** the global
   `express.json()` (TODO in `whatsapp.routes.ts`); (b) resolve `bakeryId`
   from the payload's `phone_number_id` when multi-tenant; (c) move inline
   AI parsing to a job queue if volume grows.
3. **Enable AI (verify credits)** — reporting narrative/suggestions and
   WhatsApp parsing (incl. staff unavailability week-parsing) fall back
   gracefully; last confirmed cause was the Anthropic account being **out of
   credits**. The key is set and `ANTHROPIC_MODEL=claude-opus-4-8` (valid).
   Top up credits and confirm they run for real.
4. **Browser-verify parts 8–17** — Chrome extension still disconnected;
   Settings (Costs, labour rate, notifications toggle, Integrations, Team
   WhatsApp field), Staff (schedule add-day, unavailability + reminder
   indicators), pack Inventory, Reporting, the Orders Needs-review merge
   (+ QB invoice section), the Production premix-first layout, and the
   **PWA install/offline flows** were verified via curl + typecheck + build
   but **not eyeballed**.
5. **Refine production packaging deduction** — deduct packaging against
   each product's own mix count for mixed-product weeks (clamp is done).
6. **Remove the dead per-day premix code** superseded by bakery-level
   premix — a low-risk cleanup.
7. **`req.user.bakeryId` for `products`** — the one remaining module on
    `SEEDED_BAKERY_ID`.
8. **Forced password change on first login** — the shared seed password
    *and* invited users' emailed temp passwords.
9. **Owner-only route guards** on `/wholesale/settings`, `/wholesale/staff`,
    `/wholesale/reporting` — nav entries gate, routes don't (mutations
    403 / reporting API is owner/admin but the page shell loads).
10. **Server-side order/client filtering + search**; the New Order drawer
    takes optional prefill props but still has no dedicated customer-contact
    field — both still open, still premature.
11. **`@@unique([productId, variant])`** on `ProductPrice`.
12. **Confirm estimates with Funmilola** — ingredient stock/thresholds,
    per-mix packaging quantities, the three `loavesPerMix` TODOs +
    `bagType`s, the two placeholder product prices, real client
    contact/location details, the shift-template times/durations, the
    **labour rate** ($15.65), the **delivery amounts** (Fredericton 70 /
    Saint John 175 / Moncton 40), real staff/client **WhatsApp numbers**,
    and the owners' **personal WhatsApp numbers** (`FUNMILOLA_WHATSAPP`/
    `MOLOLUWA_WHATSAPP` — placeholders).
13. **Audit/history table retention** — stock-history for
    `inventory.updateStock()`, a persisted per-run deduction ledger, and
    unbounded logs (`PremixLog`, `Notification`, `QuickBooksLog`,
    `ShiftNotificationJob`, `PayrollExport`) — add retention/pagination once
    queryable history matters. **BullMQ** is now live (part 16) for shift
    notifications — reuse it for other deferred work.
    **Drag-to-reorder SOPs** (endpoint ready) when a drag UI is worth it.
