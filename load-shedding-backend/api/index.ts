import app from "../src/app.js";
import { connectMailer } from "../src/lib/mailer.js";
import { connectRedis } from "../src/lib/redis.js";
import { seedSuperAdmin } from "../src/utils/seed.js";

await connectRedis();
await connectMailer().catch((e) => console.error("Mailer not ready:", e.message));
await seedSuperAdmin().catch((e) => console.error("Seed failed:", e.message));

export default app;
