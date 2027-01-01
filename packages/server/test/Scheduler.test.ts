import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Scheduler from "@confect/server/Scheduler";
import type { Scheduler as ConvexScheduler } from "convex/server";
import { GenericId } from "@confect/core/GenericId";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

const scheduledFunctionId = GenericId("_scheduled_functions").make(
  "scheduled-function-id",
);

export default Test.root("Scheduler")(function* () {
  yield* Test.suite("Scheduler")(function* () {
    yield* Test.test("cancel delegates lazily with the scheduled function ID")(
      function* () {
        const cancel = Spy.make<ConvexScheduler["cancel"]>(function (
          this: unknown,
        ) {
          Assert.strictEquals(this, convexScheduler);
          return Promise.resolve();
        });
        const convexScheduler = {
          runAfter: () => Promise.resolve(scheduledFunctionId),
          runAt: () => Promise.resolve(scheduledFunctionId),
          cancel,
        } satisfies ConvexScheduler;

        const services = yield* Layer.build(Scheduler.layer(convexScheduler));
        const scheduler = Context.get(services, Scheduler.Scheduler);
        const cancellation = scheduler.cancel(scheduledFunctionId);

        expectTypeOf(scheduler.cancel)
          .parameter(0)
          .toEqualTypeOf<GenericId<"_scheduled_functions">>();
        expectTypeOf(cancellation).toEqualTypeOf<Effect.Effect<void>>();
        Assert.strictEquals(Spy.calls(cancel).length, 0);

        const cancellationResult = yield* cancellation;
        Assert.isUndefined(cancellationResult);
        Assert.equals(Spy.args(cancel), [[scheduledFunctionId]]);
      },
    );

    yield* Test.test("cancel preserves unexpected Convex failures as defects")(
      function* () {
        const failure = new Error("Convex cancellation failed");
        const convexScheduler = {
          runAfter: () => Promise.resolve(scheduledFunctionId),
          runAt: () => Promise.resolve(scheduledFunctionId),
          cancel: () => Promise.reject(failure),
        } satisfies ConvexScheduler;

        const services = yield* Layer.build(Scheduler.layer(convexScheduler));
        const scheduler = Context.get(services, Scheduler.Scheduler);
        const exit = yield* Effect.exit(scheduler.cancel(scheduledFunctionId));

        Assert.equals(exit, Exit.die(failure));
      },
    );
  });
});
