import { availableParallelism } from "node:os";
import { defineConfig, mergeConfig } from "vitest/config";
import sharedConfig from "../../vitest.shared";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    test: {
      root: import.meta.dirname,
      pool: "forks",
      include: ["test/integration/*.test.ts"],
      ...(availableParallelism() > 2 && {
        maxWorkers: 2,
        sequence: { groupOrder: 1 },
      }),
    },
  }),
);
