import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { Cache } from "./Cache";
import cacheSpec from "./cache.spec";

export default GroupImpl.make(cacheSpec).pipe(
  Layer.provide(
    FunctionImpl.make(cacheSpec, "roundTrip", ({ key, value }) =>
      Effect.gen(function* () {
        const cache = yield* Cache;
        return yield* cache.roundTrip(key, value);
      }),
    ),
  ),
  GroupImpl.finalize,
);
