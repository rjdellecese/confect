import { defineProject, mergeConfig } from "vitest/config";
import sharedConfig from "../vitest.shared";

export default mergeConfig(
  sharedConfig,
  defineProject({
    test: {
      root: import.meta.dirname,
      name: "scripts",
      include: ["*.test.ts"],
      pool: "forks",
      typecheck: { include: ["*.test.ts"], tsconfig: "./tsconfig.json" },
    },
  }),
);
