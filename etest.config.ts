import { WorkerEntry } from "@effect/testing";
import { TestConfig } from "effect/testing/runner";
import { loader, makeLoader } from "./etest.shared.ts";
import { aliases } from "./packages/cli/test/aliases.ts";
import { serverSpies } from "./packages/server/test/serverSpies.ts";

export default TestConfig.make({
  loader,
  maxWorkers: 2,
  projects: [
    { name: "scripts", files: "scripts/*.test.ts" },
    {
      name: "confect-oxlint-rules",
      files: "tools/oxlint-rules/test/*.test.ts",
    },
    { name: "@confect/core", files: "packages/core/test/*.test.ts" },
    { name: "@confect/js", files: "packages/js/test/*.test.ts" },
    { name: "@confect/ui", files: "packages/ui/test/*.test.ts" },
    {
      name: "@confect/server",
      loader: makeLoader([serverSpies]),
      files: [
        "packages/server/test/*.test.ts",
        "packages/server/test/internal/**/*.test.ts",
      ],
    },
    {
      name: "@confect/cli",
      loader: makeLoader([aliases]),
      files: [
        "packages/cli/test/*.test.ts",
        "packages/cli/test/integration/*.test.ts",
      ],
    },
    {
      name: "@confect/react",
      files: [
        "packages/react/test/*.test.ts",
        "packages/react/test/integration/*.test.ts",
      ],
      workers: WorkerEntry.layer({
        environment: "@effect/testing/environments/happy-dom",
      }),
    },
  ],
});
