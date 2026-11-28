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
