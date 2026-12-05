import { defineConfig, mergeConfig } from "vitest/config";
import sharedConfig from "../../vitest.shared";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      name: "@confect/alchemy (cloud)",
      root: import.meta.dirname,
      include: ["test/cloud/**/*.test.ts"],
      globalSetup: ["test/cloud/setup.ts"],
      maxWorkers: 4,
      testTimeout: 120_000,
      hookTimeout: 120_000,
      silent: "passed-only",
      typecheck: { enabled: false },
      coverage: { enabled: false },
    },
  }),
);
