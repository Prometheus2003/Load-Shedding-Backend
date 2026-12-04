import { seedSuperAdmin } from "../utils/seed.js";
import { connectMailer } from "./mailer.js";
import { prisma } from "./prisma.js";
import { connectRedis } from "./redis.js";

let ready: Promise<void> | null = null;

/**
 * Connects the external services once per process (DB, Redis, mailer) and seeds the admin.
 * - Long-running server (local / Render): called by server.ts before app.listen().
 * - Vercel serverless: there is no listen(), so app.ts calls it lazily on the first request of a
 *   cold start; warm invocations reuse the same promise.
 */
export const initServices = () => {
  ready ??= (async () => {
    await prisma.$connect();
    await connectRedis();
    await connectMailer().catch((e) => console.error("Mailer not ready:", e.message));
    await seedSuperAdmin().catch((e) => console.error("Seed failed:", e.message));
  })().catch((err) => {
    ready = null; // let the next request retry instead of caching the failure
    throw err;
  });
  return ready;
};
