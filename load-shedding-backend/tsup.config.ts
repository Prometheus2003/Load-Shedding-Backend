import { defineConfig } from "tsup";

/**
 * Production bundle (PDF guide §3). One self-contained dist/server.js that Vercel serves as a
 * serverless function (vercel.json → builds) and that `npm start` / `bun start` runs locally.
 */
export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm", "cjs"],
  target: "esnext",
  outDir: "dist",
  clean: true,
  bundle: true,
  splitting: false,
  sourcemap: true,
  // Shim require() for CommonJS dependencies inside the ESM bundle. Only for the ESM output:
  // the CJS build already has a real require (and no import.meta).
  banner: ({ format }) =>
    format === "esm"
      ? {
          js: "import { createRequire } from 'module';\nconst require = createRequire(import.meta.url);",
        }
      : {},
});
