import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import { Greeting } from "../Greeting";
import { Punctuation } from "../Punctuation";
import rootDependenciesSpec from "./rootDependencies.spec";

const greet = ({ name }: { readonly name: string }) =>
  Greeting.pipe(
    Effect.service,
    Effect.map((greeting) => `${greeting}, ${name}`),
  );

const ask = FunctionImpl.make(rootDependenciesSpec, "ask", ({ name }) =>
  Effect.gen(function* () {
    const greeting = yield* Greeting;
    const punctuation = yield* Punctuation;
    return `${greeting}, ${name}${punctuation}`;
  }),
);

export default GroupImpl.make(rootDependenciesSpec).pipe(
  Layer.provide(ask),
  Layer.provide(FunctionImpl.make(rootDependenciesSpec, "greet", greet)),
  Layer.provide(FunctionImpl.make(rootDependenciesSpec, "greetAgain", greet)),
  GroupImpl.finalize,
);
