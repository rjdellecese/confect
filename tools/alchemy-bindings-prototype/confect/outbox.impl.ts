import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AlchemyBindings from "../src/AlchemyBindings";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { Greeter, GreeterLive } from "./greeter";
import outboxSpec, { Bindings } from "./outbox.spec";

const publish = FunctionImpl.make(outboxSpec, "publish", ({ name }) =>
  Effect.gen(function* () {
    const greeter = yield* Greeter;
    return yield* greeter.greet(name);
  }),
);

const peek = FunctionImpl.make(outboxSpec, "peek", ({ name }) =>
  Effect.gen(function* () {
    const greeter = yield* Greeter;
    return yield* greeter.greet(name);
  }),
);

export default GroupImpl.make(outboxSpec).pipe(
  Layer.provide(publish),
  Layer.provide(peek),
  Layer.provide(AlchemyBindings.provides(Bindings, Greeter, GreeterLive)),
  GroupImpl.finalize,
);
