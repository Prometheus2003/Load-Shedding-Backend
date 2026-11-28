import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "../config/index.js";
import { PrismaClient } from "../generated/prisma/client.js";

// Prisma 7 talks to Postgres through a "driver adapter" (node-postgres here).
const adapter = new PrismaPg({ connectionString: config.database_url });

// One shared client for the whole app. Creating a client per request would open
// a new connection pool every time and exhaust the database.
export const prisma = new PrismaClient({ adapter });
