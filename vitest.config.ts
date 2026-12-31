import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/tables.ts"],
    setupFiles: ["tests/setup.ts"],
    // Only there to end a test that hangs. A busy computer needs its time.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
