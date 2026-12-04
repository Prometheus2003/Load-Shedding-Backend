import type { Server } from "node:http";
import app from "./app.js";
import { config } from "./config/index.js";
import { initServices } from "./lib/bootstrap.js";
import { startCronJobs } from "./lib/cron.js";
import { prisma } from "./lib/prisma.js";

let server: Server;

/** Long-running mode (local dev, Render, a VPS): connect everything, start cron, listen. */
const bootstrap = async () => {
  await initServices();
  console.log("✅ Database, Redis and mailer ready");
  await startCronJobs();

  server = app.listen(config.port, () => {
    console.log(`🚀 Server running on http://localhost:${config.port}`);
  });
};

const shutdown = async (reason: string, err?: unknown, exitCode = 1) => {
  if (exitCode === 0) console.log(`🛑 ${reason}`);
  else console.error(`❌ ${reason}`, err ?? "");
  server?.close();
  await prisma.$disconnect();
  process.exit(exitCode);
};

/*
 * On Vercel this file is the serverless entry (vercel.json → dist/server.js): Vercel imports it
 * and calls the exported Express app per request. No listen(), no process handlers, no node-cron
 * (serverless instances sleep between requests) — scheduled work runs via Vercel Cron instead.
 */
if (!process.env.VERCEL) {
  process.on("unhandledRejection", (err) => shutdown("Unhandled rejection", err, 1));
  process.on("uncaughtException", (err) => shutdown("Uncaught exception", err, 1));
  process.on("SIGTERM", () => shutdown("SIGTERM received", undefined, 0));
  process.on("SIGINT", () => shutdown("SIGINT received", undefined, 0));

  bootstrap().catch((err) => shutdown("Failed to start", err));
}

export default app;
