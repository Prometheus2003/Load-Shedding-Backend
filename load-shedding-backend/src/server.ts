import type { Server } from "node:http";
import app from "./app.js";
import { config } from "./config/index.js";
import { startCronJobs } from "./lib/cron.js";
import { connectMailer } from "./lib/mailer.js";
import { prisma } from "./lib/prisma.js";
import { connectRedis } from "./lib/redis.js";
import { seedSuperAdmin } from "./utils/seed.js";

let server: Server;

const bootstrap = async () => {
  // Order matters: everything the routes depend on must be ready before we accept traffic.
  await prisma.$connect();
  console.log("✅ Database connected");
  await connectRedis();
  await connectMailer().catch((e) => console.error("Mailer not ready:", e.message));
  await seedSuperAdmin();
  await startCronJobs();

  server = app.listen(config.port, () => {
    console.log(`🚀 Server running on http://localhost:${config.port}`);
  });
};

// Close the HTTP server and DB pool cleanly instead of dropping in-flight requests
const shutdown = async (reason: string, err?: unknown, exitCode = 1) => {
  if (exitCode === 0) console.log(`🛑 ${reason}`);
  else console.error(`❌ ${reason}`, err ?? "");
  server?.close();
  await prisma.$disconnect();
  process.exit(exitCode);
};

process.on("unhandledRejection", (err) => shutdown("Unhandled rejection", err, 1));
process.on("uncaughtException", (err) => shutdown("Uncaught exception", err, 1));
process.on("SIGTERM", () => shutdown("SIGTERM received", undefined, 0));
process.on("SIGINT", () => shutdown("SIGINT received", undefined, 0));

bootstrap().catch((err) => shutdown("Failed to start", err));
