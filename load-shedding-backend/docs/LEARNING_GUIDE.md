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
