import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import { Greeting } from "../Greeting";
import rootDependenciesSpec from "./rootDependencies.spec";

const greet = ({ name }: { readonly name: string }) =>
  Effect.map(Effect.service(Greeting), (greeting) => `${greeting}, ${name}`);

export default GroupImpl.make(rootDependenciesSpec).pipe(
  Layer.provide(FunctionImpl.make(rootDependenciesSpec, "greet", greet)),
  Layer.provide(FunctionImpl.make(rootDependenciesSpec, "greetAgain", greet)),
  GroupImpl.finalize,
);
