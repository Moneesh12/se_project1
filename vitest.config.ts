import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["artifacts/**/src/**/*.test.ts", "scripts/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
