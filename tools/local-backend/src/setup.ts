import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { serverLayer } from "./LocalBackend";
import { setupForFixture } from "./setupForFixture";

const generate = setupForFixture(import.meta.dirname, "../fixtures", [
  "archive/convex",
  "component/convex",
]);

export const setup = () =>
  Effect.gen(function* () {
    yield* Effect.promise(generate);
    const runtime = ManagedRuntime.make(serverLayer);
    yield* runtime.contextEffect.pipe(
      Effect.onError(() => runtime.disposeEffect),
    );
    return () => runtime.dispose();
  }).pipe(Effect.runPromise);
