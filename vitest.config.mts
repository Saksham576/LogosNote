import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": resolve(import.meta.dirname, "apps/web/src") } },
  test: {
    setupFiles: ["./vitest.setup.ts"],
    projects: [
      { extends: true, test: { name: "core", environment: "node", include: ["packages/core/test/**/*.test.ts"] } },
      { extends: true, test: { name: "web", environment: "jsdom", include: ["apps/web/test/**/*.test.{ts,tsx}"] } },
    ],
    coverage: {
      provider: "v8",
      include: ["packages/core/src/**/*.ts", "apps/web/src/**/*.{ts,tsx}", "apps/web/public/sw.js", "apps/web/scripts/precache.mjs"],
      reporter: ["text", "json-summary"],
      thresholds: {
        "packages/core/src/**": { lines: 90, branches: 85, functions: 90 },
        "apps/web/src/lib/**": { lines: 90, branches: 82, functions: 90 },
        "apps/web/src/{app,components}/**": { lines: 75, branches: 70 },
        "apps/web/public/sw.js": { lines: 85 },
      },
    },
  },
});
