import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // The production guard (#96, #223): aborts the whole run, before any
    // test file loads, when the environment names a hosted database.
    globalSetup: ["./src/test/vitest-global-setup.ts"],
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  // Matches Next's own compiler default (the automatic JSX runtime), so a
  // .tsx component can be imported and rendered from a .test.ts file with
  // react-dom/server, the same way it runs under Next, without every
  // component needing its own `import React from "react"` just to satisfy
  // esbuild's classic transform.
  esbuild: { jsx: "automatic" },
});
