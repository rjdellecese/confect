import { availableParallelism } from "node:os";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig, mergeConfig } from "vitest/config";
import sharedConfig from "../../vitest.shared";

export default mergeConfig(
  sharedConfig,
  defineConfig({
    plugins: [tsconfigPaths()],
    test: {
      root: import.meta.dirname,
      include: ["test/*.test.ts", "test/integration/*.test.ts"],
      globalSetup: ["./test/integration/Installation.ts"],
      ...(availableParallelism() > 2 && {
        maxWorkers: 2,
        sequence: { groupOrder: 1 },
      }),
    },
  }),
);
