# Learning Guide — How this backend was built

This file explains **what** was built in each step and **why**, in the order it was built.
Read it alongside the git history (`git log --oneline`) — each step maps to one or more commits.

---

## Step 1 — Project setup

**What:** `package.json` scripts, `tsconfig.json`, `biome.json`, `prisma.config.ts`, `.env.example`.

**Why each piece exists**

| File | Purpose |
|---|---|
| `"type": "module"` in package.json | We write modern `import/export` (ES modules) instead of `require`. |
| `tsconfig.json` | Type-checking only (`noEmit`). `tsx` runs TS directly in dev, `tsup` bundles it for production — so `tsc` is just our safety net (`npm run typecheck`). |
| `biome.json` | One tool for formatting **and** linting (replaces ESLint + Prettier). `npm run format` fixes files. |
| `prisma.config.ts` | Prisma 7 moved CLI settings here. `schema: "prisma/schema"` means *every* `.prisma` file in that folder is merged — so we keep one model per file. |
| `.env.example` | Documents every environment variable. The real `.env` is git-ignored so secrets are never committed. |

**Scripts**

```bash
npm run dev          # tsx watch src/server.ts  (auto-restart on save)
npm run db:migrate   # create + apply a migration from the schema
npm run db:seed      # run src/utils/seed.ts
npm run typecheck    # tsc, no output, only errors
npm run lint         # biome check
npm run build        # prisma generate && tsup -> dist/
```

> 💡 **Lesson:** Set up the tooling *before* writing features. A typechecker and linter catch bugs while you type, which is much cheaper than finding them in Postman.

---

## Step 2 — Database design (Prisma schema)

**The problem we model:** a power company runs a grid. When supply is short it *sheds load*
(switches off feeders on a rota). Customers want to know when their power goes off, report
unexpected outages, and pay their bills. Technicians fix outages.

### The 3 roles

| Role | Can do |
|---|---|
| **ADMIN** | Manage the grid (zones, substations, feeders, areas), create/generate schedules, assign technicians, issue bills, manage users, see stats + audit logs |
| **TECHNICIAN** | See outages assigned to them, move them IN_PROGRESS → RESOLVED, toggle availability |
| **CUSTOMER** | See their area's schedule, report outages, cancel their own report, view + pay bills |

### ERD

```mermaid
erDiagram
  Zone ||--o{ Substation : has
  Substation ||--o{ Feeder : has
  Feeder ||--o{ Area : supplies
  Feeder ||--o{ LoadSheddingSchedule : "is shed by"
  Zone ||--o{ Technician : employs
  User ||--o| Customer : "profile"
  User ||--o| Technician : "profile"
  Area ||--o{ Customer : "lives in"
  Customer ||--o{ OutageReport : reports
  Technician ||--o{ OutageReport : "assigned"
  OutageReport ||--o{ OutageStatusHistory : "tracked by"
  Customer ||--o{ Bill : owes
  Bill ||--o{ Payment : "paid by"
  User ||--o{ Notification : receives
  User ||--o{ AuditLog : performs
```

### Design decisions worth explaining in your video

1. **Grid hierarchy** `Zone → Substation → Feeder → Area`. Schedules attach to a **Feeder**
   because that is the physical switch an operator flips — every Area on it goes dark together.
2. **Role profiles** (`Customer`, `Technician`) are separate tables linked 1:1 to `User`.
   Login data lives in one place; role-specific data (meter number, employee id) lives in its profile.
3. **Soft delete**: `isDeleted` + `deletedAt` instead of `DELETE`. History (old bills, old outages)
   still points at real rows, and an admin mistake can be undone.
4. **Constraints do business rules for free**:
   - `@@unique([customerId, billingMonth])` → a customer can never be billed twice for a month.
   - `Payment.stripeSessionId @unique` → a Stripe webhook delivered twice cannot create two payments.
   - `Area @@unique([feederId, name])` → no duplicate area names on one feeder.
5. **Indexes** match the queries we will run, e.g. `@@index([feederId, startTime, endTime])` is exactly
   the lookup used by schedule *conflict detection*.
6. **Money is `Decimal`**, never `Float` (floats can't represent 0.1 exactly).
7. **`OutageStatusHistory`** is an append-only log of every status change → restoration tracking.
8. **`@@map("snake_case_plural")`** keeps TypeScript names (`OutageReport`) and SQL names
   (`outage_reports`) each idiomatic.

### Prisma 7 notes
- `generator client { provider = "prisma-client"; output = "../../src/generated/prisma" }` generates
  the client *into our source tree* (git-ignored), and we import it from there.
- The datasource has no `url` — it is in `prisma.config.ts`. At runtime we pass a **driver adapter**
  (`@prisma/adapter-pg`) to `new PrismaClient({ adapter })`.
- `prisma migrate dev` no longer runs `generate` automatically — run `npm run db:generate`.

---

## Step 3 — The core layer (used by every module)

```
src/
├── server.ts          # boot order: DB → Redis → mailer → seed admin → listen
├── app.ts             # helmet, cors, parsers, /api/v1 router, notFound, error handler
├── config/index.ts    # the ONLY place that reads process.env
├── lib/               # one shared instance of each external client
│   ├── prisma.ts  redis.ts  mailer.ts  cloudinary.ts  multer.ts  stripe.ts
├── middleware/
│   ├── auth.ts  validateRequest.ts  globalErrorHandler.ts  notFound.ts  rateLimiter.ts
├── utils/
│   ├── AppError.ts  catchAsync.ts  sendResponse.ts  jwtUtils.ts  pagination.ts
│   ├── auditLog.ts  notify.ts  compact.ts  seed.ts
└── templates/         # EJS email templates
```

### How one request flows

```
Request
  → helmet / cors / json parser / rate limiter        (app.ts)
  → router: /api/v1/<module>                          (routes/index.ts)
  → auth("ADMIN")        401 no token · 403 wrong role · 403 blocked
  → validateRequest(zod) 400 with a list of field errors
  → controller (catchAsync)  reads req, calls service, calls sendResponse
  → service              business rules + Prisma; throws AppError on purpose
  → globalErrorHandler   turns ANY thrown error into { success:false, message, errors:[] }
```

### Key ideas

- **One error funnel.** Services just `throw new AppError(404, "Feeder not found")`. They never
  touch `res`. The global handler also translates library errors:
  Zod → 400 field list, Prisma `P2002` → 409 "already exists", `P2025` → 404, JWT expired → 401.
- **Re-check the user in `auth()`.** A JWT is valid until it expires, even if the admin blocked the
  user 5 minutes ago. Loading the user from the DB on each request closes that hole.
- **Bearer token first, cookie second.** The assignment requires `Authorization: Bearer`;
  the cookie lets a browser client work too.
- **Redis with a fallback.** `lib/redis.ts` exposes a tiny `cache` interface. With `REDIS_URL` it is
  real Redis; without it, an in-memory Map with TTLs — so the project runs on any laptop.
  `remember(key, ttl, fn)` = "return cached value, or compute + cache it" (read-through cache).
- **Rate limiting**: 300 req / 15 min for the API, 20 / 15 min for login/register/OTP endpoints.
- **Graceful shutdown**: on a crash we close the server and the DB pool instead of dying mid-request.

---

## Step 5 — Grid modules (zone, substation, feeder, area)

Each module has the same 5 files. Learn one, you know them all:

| File | Responsibility | Knows about HTTP? |
|---|---|---|
| `x.route.ts` | URL + method → middleware chain → controller | yes |
| `x.validation.ts` | Zod schemas for the request body | no |
| `x.interface.ts` | TS types *inferred* from the Zod schemas (`z.infer`) | no |
| `x.controller.ts` | read `req`, call service, `sendResponse` | yes |
| `x.service.ts` | business rules + Prisma | **no** — reusable from cron jobs, seed, other services |

### The list-endpoint recipe (used everywhere)

```ts
const { page, limit, skip, orderBy } = getPagination(query, ["name", "createdAt"]); // sort whitelist
const andConditions: Prisma.FeederWhereInput[] = [{ isDeleted: false }];          // always hide deleted
if (query.searchTerm) andConditions.push({ OR: [{ name: { contains, mode: "insensitive" } }, ...] });
if (query.priority)   andConditions.push({ priority: query.priority });           // exact filters
const [data, total] = await prisma.$transaction([findMany({ where, skip, take, orderBy }), count({ where })]);
return { data, meta: { page, limit, total, totalPages } };
```

Try: `GET /api/v1/feeders?searchTerm=uttara&priority=LOW&sortBy=loadMw&sortOrder=asc&page=1&limit=5`

### Business rules beyond CRUD
- **Capacity check**: a feeder can't be added/enlarged if the substation's total feeder load would
  exceed `capacityMw` (`assertCapacity` uses `prisma.feeder.aggregate({ _sum: { loadMw } })`).
- **Safe soft delete**: a zone with live substations, a feeder with areas or upcoming schedules,
  or an area with customers returns **409 Conflict** instead of leaving orphans.
- **Audit log** on every create/update/delete.

### Redis caching
- `GET /zones/hierarchy` (4 nested levels) is cached 10 min; `GET /areas` (public, hit by every
  registration form) is cached 5 min *per query string*.
- Every grid write calls `invalidateGridCache()` → deletes every `grid:*` key. This is
  **cache-aside with invalidation on write**: reads are fast, and data is never stale after a change.

### Gotcha we hit: Prisma 7 unique errors
With driver adapters, `P2002` no longer has `meta.target`. The field is inside
`meta.driverAdapterError.cause.constraint.index` (e.g. `zones_name_key`). The error handler
now parses that, so a duplicate returns `409 "A record with this name already exists"`.

---

## Step 6 — Business logic: schedules, outages, notifications, admin

### 6.1 Load-shedding schedules (`module/schedule`)

**Conflict detection without race conditions**

Two windows overlap when `existing.start < new.end AND existing.end > new.start`.
Checking that and then inserting is *two* steps — two admins could both pass the check before
either inserts (a classic race → double booking). We fix it with a **row lock**:

```ts
await prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM feeders WHERE id = ${feederId} FOR UPDATE`; // 🔒 queue up here
  const conflict = await findConflict(tx, feederId, start, end);               // now safe
  if (conflict) throw new AppError(409, "...");
  await tx.loadSheddingSchedule.create(...);
});                                                                              // 🔓 lock released
```

**Other rules**: CRITICAL feeders can never be scheduled, max 4 h per slot, start must be in the
future, only SCHEDULED items can be rescheduled, cancelling an ACTIVE one = "power restored early".

**Automatic generation** — `POST /schedules/generate` `{ substationId, date, deficitMw, fromHour, toHour, slotHours, dryRun }`

For every slot, pick feeders until their load ≥ deficit, sorted by:
1. how many slots the feeder was already shed **today** (rotation → fairness)
2. priority LOW → NORMAL → HIGH (CRITICAL excluded)
3. total shed minutes in the **last 7 days** (long-term fairness)

`dryRun: true` returns the plan without saving. Saving is one transaction (all slots or none).
Example output for a 40 MW deficit, 17:00–23:00, 2 h slots:

```
17:00  50MW  UTR-F07(LOW), UTR-F03(NORMAL)
19:00  55MW  UTR-F11(HIGH), UTR-F07(LOW)
21:00  45MW  UTR-F03(NORMAL), UTR-F11(HIGH)     ← every feeder off exactly twice; hospital never
```

**Status lifecycle by the clock**: `syncStatuses()` moves SCHEDULED → ACTIVE → COMPLETED.
It runs every minute via `node-cron` *and* at the start of schedule reads — because on Vercel
(serverless) there is no long-running process to run cron.

**Caching**: a customer's `GET /schedules/my-area` is cached per feeder and invalidated whenever a
schedule on that feeder changes.

### 6.2 Outage reports (`module/outage`) — a state machine

```
REPORTED ──assign──▶ ASSIGNED ──start──▶ IN_PROGRESS ──resolve──▶ RESOLVED
   ├──reject──▶ REJECTED     └─(re-assign)─┘
   └──cancel──▶ CANCELLED ◀── (from REPORTED or ASSIGNED only)
```

The allowed moves live in ONE table (`OUTAGE_TRANSITIONS` in `outage.interface.ts`).
Every change goes through `moveStatus()` which:
1. checks the transition is allowed (400 otherwise),
2. updates **only if the status is still what we read** (`updateMany where { id, status: from }`) —
   *optimistic concurrency*: if two people act at once, the second gets 409 instead of overwriting,
3. appends a row to `OutageStatusHistory` (restoration tracking timeline),
all inside the same transaction as the notification + audit log.

Other rules: a customer can't report while their area is in *planned* load shedding (it's not a fault)
and can only have one open report. **Auto-assign** picks the available technician in the outage's
zone with the fewest open jobs. Same `GET /outages` URL for all roles — the service adds a
role-based `where` (admin: all, technician: their jobs, customer: their reports). Someone else's
report returns **404, not 403**, so its existence isn't leaked.

### 6.3 Notifications
Created by services (`notifyUsers` uses one `createMany` for many users). Users list theirs with
`unread` count in `meta`, mark one or all as read. The `where: { id, userId }` ensures you can only
touch your own.

### 6.4 Admin
`router.use(auth("ADMIN"))` guards the whole router at once. Blocking a user takes effect on their
very next request (auth re-checks the DB). Dashboard stats run ~9 aggregate queries in parallel
(`Promise.all`), two of them raw SQL (`AVG(resolvedAt - createdAt)`), and are cached 60 s.

---

## Step 7 — Bills and Stripe payments

### Bills (`module/bill`)
- **Tariff calculation** (business logic): residential uses progressive slabs
  (first 75 kWh at ৳5.26, next 125 at ৳7.20, …), commercial/industrial a flat rate, then +5 % VAT.
  `250 kWh → 394.50 + 900.00 + 379.50 = 1674.00 + 83.70 VAT = ৳1757.70`.
  The breakdown is returned so a customer can check the maths.
- `@@unique([customerId, billingMonth])` → billing the same month twice returns 409.
- Customers only see their own bills (role-scoped `where`). Cron marks unpaid bills OVERDUE daily.

### Payment flow (Stripe Checkout)

```
Customer                    Our API                                  Stripe
   │ POST /payments/initiate   │                                        │
   │ { billId } ──────────────▶│ amount read from DB (never the client) │
   │                           │── checkout.sessions.create ───────────▶│
   │                           │◀─────────────── session { id, url } ───│
   │                           │ Payment row: PENDING, stripeSessionId  │
   │◀── { checkoutUrl } ───────│                                        │
   │── opens checkoutUrl, pays with test card 4242 4242 4242 4242 ─────▶│
   │                           │◀── POST /payments/webhook (signed) ────│  (server → server)
   │                           │ verify signature → markPaid()          │
   │◀── redirect to /payments/verify?session_id=cs_… ───────────────────│  (browser)
   │                           │── sessions.retrieve(id) ──────────────▶│ ask Stripe, don't trust URL
   │                           │ markPaid() again → already processed   │
```

**Security & correctness decisions**
1. **Amount comes from our DB.** A client could edit any amount it sends.
2. **Webhook signature.** Stripe signs the raw bytes with `STRIPE_WEBHOOK_SECRET`. That's why the
   webhook route is mounted with `express.raw()` *before* `express.json()` in `app.ts`.
   A forged request → 400.
3. **Idempotency.** The webhook and the redirect both call `markPaid()`, and Stripe may deliver the
   same webhook more than once. `updateMany where { status: "PENDING" }` lets only the first caller
   flip PENDING → PAID; later calls see `count = 0` and do nothing. `stripeSessionId @unique`
   backs this up at the DB level.
4. **Amount check.** `session.amount_total` must equal our stored amount, otherwise FAILED.
5. **One live checkout per bill.** Initiating again expires the previous session.
6. Bill + payment + notification + audit log are updated in **one transaction**.

**How we tested without real keys:** we inserted a PENDING payment, then signed fake
`checkout.session.completed` events with `stripe.webhooks.generateTestHeaderString()`:
wrong secret → 400; valid → PAID; same event again → still one payment, bill PAID once.

**To use real Stripe test mode** see the README "Stripe setup" section
(`stripe listen --forward-to localhost:5000/api/v1/payments/webhook`).

---

## Step 8 — Seed data, build and deployment

- `src/utils/seedDemo.ts` (`npm run db:seed`) creates 3 zones' worth of grid, 3 technicians, 3 customers
  and 2 months of bills. Every insert is an **upsert by a unique key**, so the seed is safe to re-run
  (we ran it twice — same row counts). Demo records use `DEMO-` meter/employee ids so they can never
  clash with real data (our first run hit a `P2002` on `technicians_employeeId_key` for exactly this reason).
- `seedSuperAdmin()` also runs on every boot, so the admin login always exists on a fresh database.
- **Two ways to run in production**
  - Render / VPS: `npm run build` (tsup bundles `src/server.ts` → `dist/server.js`) then `npm start`.
  - Vercel: `api/index.ts` exports the Express app as a serverless function; `vercel.json` rewrites
    every path to it and ships `src/templates/**` with it. Top-level `await` connects Redis/mailer once per cold start.

## Step 9 — Documentation & delivery

- `docs/postman_collection.json` — 84 requests in folders. The 3 login requests store
  `adminToken / technicianToken / customerToken`; create requests store the new ids for later requests.
  Includes deliberate failure demos (validation 400, 401, 403, 404, 409 overlap, capacity exceeded).
- `README.md` — problem, roles matrix, architecture, endpoint table, setup, Stripe/Google/Vercel guides,
  submission block.

---

## Your checklist (things only you can do)

1. **Stripe test keys** → `.env` (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`), then run a real test payment.
2. **Google OAuth client** in GCP → `GOOGLE_CLIENT_ID/SECRET`, try `/api/v1/auth/google` in a browser.
3. Optional but recommended: **Cloudinary** keys (avatar/outage images), **SMTP** (Gmail app password) so
   OTPs arrive by email in production, **Upstash Redis** URL.
4. **Deploy**: Neon Postgres + Vercel (see README). Run `prisma migrate deploy` + seed against prod.
5. **Postman**: import the collection, set `baseUrl` to the live URL, *Publish* the docs → paste the link.
6. **Record the 5–10 min video** (suggested order):
   1. Problem + architecture (Route → auth → validate → controller → service → Prisma) — 1 min
   2. Login as each role; show a 403 (customer → `/admin/users`) — 1.5 min
   3. CRUD on feeders/areas with search + pagination, soft delete 409 rule — 1.5 min
   4. Validation error (register with bad email) + 404 + 401 — 1 min
   5. Schedule overlap 409 → `generate` with `dryRun` (explain the fairness algorithm) — 1.5 min
   6. Outage flow customer → admin auto-assign → technician resolve → history — 1.5 min
   7. Payment: initiate → checkout page → 4242 card → verify → bill PAID — 1.5 min
   8. Technical challenge: the `FOR UPDATE` lock for double-booking, or idempotent Stripe settlement — 1 min

## Questions an examiner may ask you (and short answers)

- *Why a refresh token?* Short-lived access tokens limit damage if stolen; the refresh token (httpOnly
  cookie) gets a new one without re-login.
- *Why re-load the user in `auth()`?* So blocking or deleting a user takes effect immediately, not when their JWT expires.
- *How do you stop double-booking a feeder?* Row lock (`SELECT … FOR UPDATE`) inside a transaction, then the overlap check.
- *How do you stop double-charging?* Amount from DB, signed webhook, `updateMany where status = PENDING`
  (only first caller wins), `stripeSessionId` unique.
- *Why soft delete?* Bills/outages/history keep valid references; mistakes are recoverable; audit trail survives.
- *What is cached and how is it invalidated?* Grid tree, area list, per-feeder schedules, dashboard stats;
  deleted on the corresponding write (cache-aside).

---

## Step 10 — bKash payment (Tokenized Checkout)

bKash became the **default** gateway (`provider: "BKASH"`); Stripe stays as an optional card gateway.

### 10.1 Making the database gateway-neutral
`stripeSessionId` / `stripePaymentId` became `gatewayRef` / `transactionId`, plus a `provider` enum and a
`gatewayResponse` JSON column (raw bKash/Stripe payload, kept for disputes).
`prisma migrate dev` would have **dropped and re-added** the renamed columns (data loss), so the migration
was written by hand with `ALTER TABLE … RENAME COLUMN` and applied with `prisma migrate deploy`;
`prisma migrate diff` then reported an empty diff (schema and DB in sync), and the old payment row survived.

> 💡 **Lesson:** always read a generated migration before applying it. Renames look like drop + create to Prisma.

### 10.2 The bKash client (`src/lib/bkash.ts`)

| Call | Purpose |
|---|---|
| `token/grant` | app key/secret + username/password → `id_token` (1 h) + `refresh_token` |
| `token/refresh` | new `id_token` without the password |
| `create` | amount, invoice, `callbackURL` → `paymentID` + `bkashURL` (customer pays there) |
| `execute` | after the callback: actually moves the money → `trxID`, `transactionStatus: "Completed"` |
| `payment/status` | "what happened to this payment?" — used when execute is unclear |

- The `id_token` is **cached in Redis for 55 minutes**: one grant per hour instead of one per payment.
- bKash's `Authorization` header is the **raw token**, not `Bearer <token>` (a classic integration bug).
- Every response has `statusCode`; only `"0000"` is success. Anything else → 502 with bKash's message.

### 10.3 The flow

```
Customer            Our API                                   bKash
  │ POST /payments/initiate {billId}                              │
  │ ───────────────▶ amount from DB ── create ──────────────────▶ │
  │                  Payment PENDING (gatewayRef = paymentID) ◀── │ paymentID, bkashURL
  │ ◀── checkoutUrl ─┤                                            │
  │ ── opens bkashURL, enters wallet + OTP + PIN ───────────────▶ │
  │ ◀──── redirect: /payments/bkash/callback?paymentID&status=success
  │ ───────────────▶ status in URL is only a HINT                 │
  │                  execute(paymentID) ────────────────────────▶ │
  │                  unclear? → query(paymentID) ───────────────▶ │
  │                  transactionStatus === "Completed"            │
  │                  → settle(): payment PAID + bill PAID + notify + audit (1 transaction)
```

**Why the URL can't be trusted:** anyone can type `/callback?paymentID=…&status=success`. We tested exactly
that: the bill stayed UNPAID because bKash's own answer said the payment didn't exist.

**Why the query fallback:** execute can time out *after* the money moved, or return "already executed"
when the callback is refreshed. bKash's rule is: when unsure, query and trust `transactionStatus`.

**Manual re-check:** `POST /payments/:id/verify` queries the gateway for a PENDING payment — rescues
payments whose callback never arrived (customer closed the tab).

**One `settle()` for every gateway** — webhook, redirect, callback or manual verify all end there.
`updateMany where { status: "PENDING" }` lets only the first caller win, so no payment is counted twice.

### What we verified
- Sandbox token grant ✅ · validation (`provider` must be BKASH/STRIPE) ✅
- Callback `cancel` → CANCELLED, `failure` → FAILED, repeat callback → status unchanged ✅
- Forged `success` → bill stays UNPAID ✅ · Stripe webhook still settles after the refactor ✅
- ⚠️ **Not yet verified:** a complete sandbox payment. The shared public sandbox account rejects every
  callback URL (`2049 Invalid Merchant Callback URL`), so you need your own sandbox credentials from bKash.
