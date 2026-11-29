import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

export const runTest = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices | Scope.Scope>,
): Promise<A> =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(BunServices.layer),
    Effect.runPromise,
  );
