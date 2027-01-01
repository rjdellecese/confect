import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestConfig } from "effect/testing/runner";
import { loader } from "./etest.shared.ts";
import { serverLayer } from "./tools/local-backend/src/LocalBackend.ts";
import { setupForFixture } from "./tools/local-backend/src/setupForFixture.ts";

const generate = setupForFixture(
  import.meta.dirname,
  "tools/local-backend/fixtures",
);
const backend = serverLayer.pipe(
  Layer.provide(Layer.effectDiscard(Effect.promise(generate))),
);

export default TestConfig.make({
  projects: Array.map(["js", "ui", "server"], (name) => ({
    name: `@confect/${name}`,
    files: `packages/${name}/test/local-backend/**/*.test.ts`,
  })),
  loader: loader.pipe(Layer.provide(backend)),
  maxWorkers: 1,
  settings: { timeout: "60 seconds" },
});
