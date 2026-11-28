# ⚡ Load Shedding & Power Management — Backend API

A REST API for a power distribution company. It manages its grid (zones → substations → feeders → areas),
publishes **load-shedding schedules** (by hand or **auto-generated fairly**), takes **outage reports**
from customers and routes them to **technicians**, and lets customers **pay electricity bills with bKash** (Stripe cards optional).

> B7A6 · Student ID `L2B7-0473` · Assignment #3 *Load Shedding & Power Management*

| | |
|---|---|
| **Live API** | `https://<your-project>.vercel.app/api/v1` *(fill in after deploying)* |
| **API docs** | [`docs/postman_collection.json`](docs/postman_collection.json) — import into Postman *(publish it and paste the link here)* |
| **How it was built** | [`docs/LEARNING_GUIDE.md`](docs/LEARNING_GUIDE.md) — step-by-step explanation of every design decision |

### Demo credentials (created by the seed)

| Role | Email | Password |
|---|---|---|
| ADMIN | `admin@loadshedding.com` | `Admin@12345` |
| TECHNICIAN | `technician@loadshedding.com` | `Tech@12345` |
| CUSTOMER | `customer@loadshedding.com` | `Customer@123` |

---

## The problem

When generation falls short, a utility must switch feeders off on a rota. Today customers rarely know
*when* their power will go, can't tell planned load shedding from a real fault, and have no way to
follow a repair. This API gives:

- **Customers** — their area's upcoming load shedding, outage reporting with photo, repair tracking,
  bills with tariff breakdown, online payment.
- **Technicians** — a job queue for their zone, status updates, availability toggle.
- **Admins** — grid management, schedule creation/generation with conflict detection, technician
  assignment (manual or automatic), billing, user management, statistics and audit logs.

## Roles & permissions

| Capability | ADMIN | TECHNICIAN | CUSTOMER |
|---|:-:|:-:|:-:|
| Browse zones / areas, area schedule | ✅ | ✅ | ✅ (public) |
| Substations / feeders (read) | ✅ | ✅ | ❌ |
| Grid create / update / delete | ✅ | ❌ | ❌ |
| Create / generate / reschedule / cancel schedules | ✅ | ❌ | ❌ |
| View my area's schedule | — | — | ✅ |
| Report / cancel outage | ❌ | ❌ | ✅ (own) |
| Assign / reject outage | ✅ | ❌ | ❌ |
| Start / resolve outage | ❌ | ✅ (assigned) | ❌ |
| List outages | all | assigned to me | mine |
| Create bills | ✅ | ❌ | ❌ |
| View bills / pay | all | ❌ | own / ✅ |
| Users, technicians, stats, audit logs | ✅ | ❌ | ❌ |

## Tech stack

TypeScript (ESM) · Express 5 · PostgreSQL · Prisma 7 (`@prisma/adapter-pg`) · Zod 4 · JWT + bcrypt ·
Google OAuth (google-auth-library) · **bKash Tokenized Checkout** · Stripe Checkout (optional) · Redis (with in-memory fallback) ·
Nodemailer + EJS · Multer + Cloudinary · node-cron · helmet · express-rate-limit · Biome · tsx / tsup · Vercel

## Architecture

```
Route → auth(...roles) → validateRequest(zod) → Controller (catchAsync) → Service (Prisma) → sendResponse
                                         ↘ any thrown error → globalErrorHandler → { success:false, errors:[] }
```

```
src/
├── app.ts  server.ts          # express setup / boot (DB → Redis → mailer → seed → cron → listen)
├── config/index.ts            # all env values
├── lib/                       # prisma, redis, mailer, cloudinary, multer, bkash, stripe, cron
├── middleware/                # auth, validateRequest, globalErrorHandler, notFound, rateLimiter
├── module/<name>/             # .route .controller .service .validation .interface
│   auth user zone substation feeder area schedule outage notification bill payment admin
├── templates/                 # EJS emails
└── utils/                     # AppError, catchAsync, sendResponse, jwtUtils, pagination, audit, seed…
prisma/schema/*.prisma         # one file per model + enums.prisma
api/index.ts                   # Vercel serverless entry
```

## Database (14 tables)

`users`, `customers`, `technicians` (role profiles 1:1 with users) · `zones` → `substations` → `feeders` → `areas` ·
`load_shedding_schedules` · `outage_reports` + `outage_status_histories` · `bills` + `payments` ·
`notifications` · `audit_logs`. Soft delete (`isDeleted`/`deletedAt`), uuid ids, indexes on every
filter/lookup path, unique constraints for business rules (one bill per customer per month, one
payment per gateway reference). ERD in [`docs/LEARNING_GUIDE.md`](docs/LEARNING_GUIDE.md#step-2--database-design-prisma-schema).

## Highlights (beyond CRUD)

- **Schedule conflict detection** with a `SELECT … FOR UPDATE` row lock → no double-booking under concurrency.
- **Fair automatic schedule generation**: covers a MW deficit per time slot, rotating feeders,
  LOW → NORMAL → HIGH priority, 7-day history, never CRITICAL (hospital) feeders. `dryRun` preview.
- **Outage state machine** (`REPORTED → ASSIGNED → IN_PROGRESS → RESOLVED`, plus CANCELLED/REJECTED)
  with optimistic concurrency, full status history and restoration time.
- **Auto-assignment** to the least-busy available technician in the outage's zone.
- **Slab tariff** bill calculation with VAT and a line-by-line breakdown.
- **bKash** (default gateway): token grant/refresh cached in Redis, create → callback → **execute** with a
  **query fallback** when execute is unclear, manual re-verify endpoint, amount check.
- **Stripe** (optional): signed webhook (raw body), verify-on-return.
- Both gateways share one **idempotent `settle()`** — a payment can never be counted twice.
- **Redis caching** of grid hierarchy, public area list, per-feeder schedules and dashboard stats,
  invalidated on writes.
- **Audit log** for every critical action; **notifications** to affected customers/technicians.
- Rate limiting (stricter on auth), helmet, CORS, httpOnly cookies + Bearer tokens.

## API endpoints (75)

Base URL: `/api/v1` · 🔓 public · 🔐 any logged-in user · 👑 admin · 🔧 technician · 👤 customer

<details><summary><b>Auth (12)</b></summary>

| Method | Path | Access |
|---|---|---|
| POST | `/auth/register` | 🔓 |
| POST | `/auth/verify-email` | 🔓 |
| POST | `/auth/resend-otp` | 🔓 |
| POST | `/auth/login` | 🔓 |
| POST | `/auth/refresh-token` | 🔓 (refresh token) |
| POST | `/auth/logout` | 🔓 |
| PATCH | `/auth/change-password` | 🔐 |
| POST | `/auth/forgot-password` | 🔓 |
| POST | `/auth/reset-password` | 🔓 |
| GET | `/auth/google` | 🔓 (browser redirect) |
| GET | `/auth/google/callback` | 🔓 (Google redirect) |
| POST | `/auth/google` | 🔓 (`idToken`) |
</details>

<details><summary><b>Users (4)</b></summary>

| Method | Path | Access |
|---|---|---|
| GET | `/users/me` | 🔐 |
| PATCH | `/users/me` (multipart, `avatar`) | 🔐 |
| POST | `/users/me/customer-profile` | 👤 |
| PATCH | `/users/me/availability` | 🔧 |
</details>

<details><summary><b>Grid: zones (6), substations (5), feeders (5), areas (5)</b></summary>

| Method | Path | Access |
|---|---|---|
| GET | `/zones` · `/zones/hierarchy` · `/zones/:id` | 🔓 |
| POST / PATCH / DELETE | `/zones` · `/zones/:id` | 👑 |
| GET | `/substations` · `/substations/:id` | 👑 🔧 |
| POST / PATCH / DELETE | `/substations` · `/substations/:id` | 👑 |
| GET | `/feeders` · `/feeders/:id` | 👑 🔧 |
| POST / PATCH / DELETE | `/feeders` · `/feeders/:id` | 👑 |
| GET | `/areas` · `/areas/:id` | 🔓 |
| POST / PATCH / DELETE | `/areas` · `/areas/:id` | 👑 |

List query params: `searchTerm`, `page`, `limit`, `sortBy`, `sortOrder`, plus filters
(`zoneId`, `substationId`, `feederId`, `priority`).
</details>

<details><summary><b>Schedules (8)</b></summary>

| Method | Path | Access |
|---|---|---|
| POST | `/schedules` | 👑 |
| POST | `/schedules/generate` | 👑 |
| GET | `/schedules?status&feederId&substationId&zoneId&from&to&searchTerm` | 👑 🔧 |
| GET | `/schedules/my-area` | 👤 |
| GET | `/schedules/area/:areaId` | 🔓 |
| GET | `/schedules/:id` | 🔐 |
| PATCH | `/schedules/:id` (reschedule) | 👑 |
| PATCH | `/schedules/:id/cancel` | 👑 |
</details>

<details><summary><b>Outages (8)</b></summary>

| Method | Path | Access |
|---|---|---|
| POST | `/outages` (multipart, `image`) | 👤 |
| GET | `/outages?status&severity&areaId&zoneId&searchTerm` | 🔐 (role-scoped) |
| GET | `/outages/:id` | 🔐 (role-scoped) |
| PATCH | `/outages/:id/assign` | 👑 |
| PATCH | `/outages/:id/status` | 🔧 |
| PATCH | `/outages/:id/cancel` | 👤 |
| PATCH | `/outages/:id/reject` | 👑 |
| DELETE | `/outages/:id` | 👑 |
</details>

<details><summary><b>Bills (4), Payments (8), Notifications (3), Admin (7)</b></summary>

| Method | Path | Access |
|---|---|---|
| POST | `/bills` | 👑 |
| GET | `/bills` · `/bills/:id` | 👑 👤 (own) |
| DELETE | `/bills/:id` | 👑 |
| POST | `/payments/initiate` `{ billId, provider: BKASH|STRIPE }` | 👤 |
| GET | `/payments/bkash/callback?paymentID=&status=` | bKash redirect |
| POST | `/payments/:id/verify` (re-check with gateway) | 👑 👤 (own) |
| POST | `/payments/webhook` | Stripe (signed) |
| GET | `/payments/verify?session_id=` | Stripe redirect |
| GET | `/payments/cancel?session_id=` | Stripe redirect |
| GET | `/payments` · `/payments/:id` | 👑 👤 (own) |
| GET | `/notifications` | 🔐 |
| PATCH | `/notifications/:id/read` · `/notifications/read-all` | 🔐 |
| GET | `/admin/dashboard-stats` | 👑 |
| GET | `/admin/audit-logs` | 👑 |
| POST | `/admin/technicians` | 👑 |
| GET | `/admin/users` · `/admin/users/:id` | 👑 |
| PATCH | `/admin/users/:id/status` | 👑 |
| DELETE | `/admin/users/:id` | 👑 |
</details>

### Response format

```json
{ "success": true, "statusCode": 200, "message": "Feeders retrieved", "data": [], "meta": { "page": 1, "limit": 10, "total": 0, "totalPages": 0 } }
{ "success": false, "statusCode": 400, "message": "Validation failed", "errors": [{ "path": "email", "message": "Invalid email address" }] }
```

---

## Run locally

Requirements: Node 20+, PostgreSQL. Redis/SMTP/Cloudinary/Stripe/Google are optional locally.
bKash needs sandbox credentials (see below).

```bash
cd load-shedding-backend
npm install                 # also runs prisma generate
cp .env.example .env        # set DATABASE_URL
npm run db:migrate          # create tables
npm run db:seed             # demo grid, 3 roles, bills
npm run dev                 # http://localhost:5000
```

Without SMTP, OTP emails are **printed in the server console** (`📧 [dev email] … "otp":"123456"`).
Without `REDIS_URL`, an in-memory cache is used.

Scripts: `dev`, `build`, `start`, `typecheck`, `lint`, `format`, `db:migrate`, `db:generate`, `db:seed`.

### bKash setup (sandbox → live)
1. Get **sandbox merchant credentials** (username, password, app key, app secret) from bKash:
   register at the bKash developer portal (https://developer.bka.sh) or request them from bKash merchant support.
2. Put them in `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET`.
   `BKASH_BASE_URL` stays `https://tokenized.sandbox.bka.sh/v1.2.0-beta` until you go live.
3. bKash only redirects to a **callback URL it accepts** for your merchant. Set `BACKEND_URL` to your
   deployed URL (e.g. `https://<project>.vercel.app`); the callback is `$BACKEND_URL/api/v1/payments/bkash/callback`.
4. `POST /payments/initiate` → open `checkoutUrl` → pay with the sandbox test wallet bKash gives you →
   the browser returns to the callback → the API executes the payment → bill PAID.

> ⚠️ The shared public sandbox account (`sandboxTokenizedUser02`) in `.env.example` issues tokens but
> currently rejects every callback URL (`2049 Invalid Merchant Callback URL`), so you need your own sandbox credentials.

### Stripe setup (optional — card payments, test mode)
1. Create a Stripe account → Developers → API keys → copy the **test** secret key into `STRIPE_SECRET_KEY`.
2. Local webhooks: install the Stripe CLI and run
   `stripe listen --forward-to localhost:5000/api/v1/payments/webhook` → copy the `whsec_…` into `STRIPE_WEBHOOK_SECRET`.
3. Production: Dashboard → Webhooks → add endpoint `https://<api>/api/v1/payments/webhook` with events
   `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_failed`.
4. Pay with card `4242 4242 4242 4242`, any future date, any CVC.

### Google login setup (GCP)
1. Google Cloud Console → APIs & Services → OAuth consent screen (External) → Credentials →
   **OAuth client ID** (Web application).
2. Authorized redirect URI: `http://localhost:5000/api/v1/auth/google/callback`
   (and `https://<api>/api/v1/auth/google/callback` for production).
3. Put the client id/secret in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, set `BACKEND_URL`.
4. Open `http://localhost:5000/api/v1/auth/google` in a browser.

## Deploy to Vercel

1. Create a hosted Postgres (Neon / Supabase) and a Redis (Upstash). Run migrations against it:
   `DATABASE_URL=<prod url> npx prisma migrate deploy && DATABASE_URL=<prod url> npm run db:seed`
2. Import the GitHub repo in Vercel, set **Root Directory = `load-shedding-backend`**.
3. Add every variable from `.env.example` (with `NODE_ENV=production`, `BACKEND_URL=https://<project>.vercel.app`).
4. Deploy. `vercel.json` routes every request to `api/index.ts` (the Express app).

> On Vercel there is no long-running process, so `node-cron` doesn't run; schedule statuses are also
> synced on every schedule read, so the API stays correct.

---

## Submission

```text
Project Name    : Load Shedding & Power Management
Backend Repo    : https://github.com/Prometheus2003/Load-Shedding-Backend
Live API        : https://<your-project>.vercel.app
API Docs        : https://documenter.getpostman.com/view/<id>
Demo Video      : https://drive.google.com/file/d/<id>/view
Admin Email     : admin@loadshedding.com
Admin Password  : Admin@12345
```
