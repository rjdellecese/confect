import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { Greeting } from "./Greeting";
import { Platform } from "./Platform";
import rootDependenciesNodeSpec from "./rootDependenciesNode.spec";

export default GroupImpl.make(rootDependenciesNodeSpec).pipe(
  Layer.provide(
    FunctionImpl.make(rootDependenciesNodeSpec, "greet", ({ name }) =>
      Greeting.pipe(
        Effect.service,
        Effect.map((greeting) => `${greeting}, ${name}`),
      ),
    ),
  ),
  Layer.provide(
    FunctionImpl.make(
      rootDependenciesNodeSpec,
      "greetFromPlatform",
      ({ name }) =>
        Effect.gen(function* () {
          const greeting = yield* Greeting;
          const platform = yield* Platform;
          return `${greeting}, ${name} on ${platform}`;
        }),
    ),
  ),
  GroupImpl.finalize,
);
