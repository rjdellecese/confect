import { fileURLToPath } from "node:url";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestConfig } from "effect/testing/runner";
import { makeLoader } from "./etest.shared.ts";
import { setup } from "./packages/server/test/mock-backend/setup.ts";

const loader = makeLoader(
  [],
  [
    {
      find: /^@confect\/core\/SchemaToValidator$/,
      replacement: fileURLToPath(
        new URL(
          "./packages/server/test/mock-backend/SchemaToValidator.ts",
          import.meta.url,
        ),
      ),
    },
  ],
);

export default TestConfig.make({
  loader: loader.pipe(
    Layer.provide(Layer.effectDiscard(Effect.promise(setup))),
  ),
  maxWorkers: 2,
  projects: [
    {
      name: "@confect/server",
      files: "packages/server/test/mock-backend/**/*.test.ts",
    },
  ],
});
