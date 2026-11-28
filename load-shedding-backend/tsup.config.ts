import { defineConfig } from "tsup";

// Production bundle for platforms that run a normal Node process (Render, Railway, a VPS):
// `npm run build && npm start`. Vercel doesn't use this; it builds api/index.ts itself.
export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  splitting: false,
});
