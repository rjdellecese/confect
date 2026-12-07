import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { Greeting } from "./Greeting";
import rootDependenciesNodeSpec from "./rootDependenciesNode.spec";

export default GroupImpl.make(rootDependenciesNodeSpec).pipe(
  Layer.provide(
    FunctionImpl.make(rootDependenciesNodeSpec, "greet", ({ name }) =>
      Effect.map(
        Effect.service(Greeting),
        (greeting) => `${greeting}, ${name}`,
      ),
    ),
  ),
  GroupImpl.finalize,
);
