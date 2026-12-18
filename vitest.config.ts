import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["test/setup.ts"],
    // Never let a test inherit a real Mercury credential from the developer's shell.
    env: {
      MERCURY_API_KEY: "",
      MERCURY_MCP_READ_TOKEN: "",
      MERCURY_MCP_WRITE_TOKEN: "",
    },
  },
});
