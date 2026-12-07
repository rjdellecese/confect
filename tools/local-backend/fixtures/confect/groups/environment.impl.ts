import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import environmentSpec from "./environment.spec";

const read = FunctionImpl.make(environmentSpec, "read", ({ name }) =>
  Effect.gen(function* () {
    const value = yield* Config.option(Config.String(name));
    return Option.getOrNull(value);
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(environmentSpec).pipe(
  Layer.provide(read),
  GroupImpl.finalize,
);
