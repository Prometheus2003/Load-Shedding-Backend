import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma 7 reads its CLI settings from this file instead of package.json.
// `schema` points at a folder, so every *.prisma file inside it is merged into one schema.
export default defineConfig({
  schema: "prisma/schema",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx src/utils/seedDemo.ts",
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
