import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{backend,frontend}/**/*.test.{ts,tsx}", "contracts/**/*.test.ts"] },
});
