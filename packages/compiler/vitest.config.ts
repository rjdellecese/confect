import { defineProject, mergeConfig } from "vitest/config";
import sharedConfig from "../../vitest.shared";

export default mergeConfig(
  sharedConfig,
  defineProject({
    test: {
      root: import.meta.dirname,
      execArgv: ["--conditions=compiler-test", "-C", "linked-source"],
    },
  }),
);
