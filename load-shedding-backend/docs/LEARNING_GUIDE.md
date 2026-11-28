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
