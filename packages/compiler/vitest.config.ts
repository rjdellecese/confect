import * as Vitest from "vitest/config";
import sharedConfiguration from "../../vitest.shared";

export default Vitest.mergeConfig(
  sharedConfiguration,
  Vitest.defineProject({
    test: {
      root: import.meta.dirname,
      execArgv: ["--conditions=compiler-test", "-C", "linked-source"],
    },
  }),
);
