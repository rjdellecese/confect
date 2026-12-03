import { defineProject, mergeConfig } from "vitest/config";
import sharedConfig from "../vitest.shared";

export default mergeConfig(
  sharedConfig,
  defineProject({
    test: {
      root: import.meta.dirname,
      name: "scripts",
      include: ["*.test.ts"],
      typecheck: { include: ["*.test.ts"], tsconfig: "./tsconfig.json" },
    },
  }),
);
