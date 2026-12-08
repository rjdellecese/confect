import { Ref } from "@confect/core";
import type { Scheduler as ConvexScheduler } from "convex/server";
import type { GenericId } from "convex/values";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const make = (scheduler: ConvexScheduler) => ({
  /**
   * Cancels a scheduled invocation by the scheduled-function `id` that
   * `runAfter` or `runAt` returned. Cancellation does not undo work that has
   * already run. A Convex rejection is a defect.
   *
   * @category Scheduling
   */
  cancel: (id: GenericId<"_scheduled_functions">) =>
    Effect.promise(() => scheduler.cancel(id)),
  /**
   * Schedules a generated mutation or action ref to run with decoded `args`
   * after `delay`, converted to milliseconds, and produces the
   * scheduled-function ID. Omit `args` for an argument-free ref. A Convex
   * rejection is a defect.
   *
   * @category Scheduling
   *
   * @throws If the arguments cannot be encoded, before the Effect is returned.
   */
  runAfter: <Ref_ extends Ref.AnyMutation | Ref.AnyAction>(
    delay: Duration.Duration,
    ref: Ref_,
    ...args: Ref.OptionalArgs<Ref_>
  ) => {
    const delayMs = Duration.toMillis(delay);
    const functionReference = Ref.getFunctionReference(ref);
    const encodedArgs = Ref.encodeArgsSync(ref, Ref.argsOrEmpty<Ref_>(args));

    return Effect.promise(() =>
      scheduler.runAfter(delayMs, functionReference, encodedArgs),
    );
  },
  /**
   * Schedules a generated mutation or action ref to run with decoded `args` at
   * `dateTime`, converted to epoch milliseconds, and produces the
   * scheduled-function ID. Omit `args` for an argument-free ref. A Convex
   * rejection is a defect.
   *
   * @category Scheduling
   *
   * @throws If the arguments cannot be encoded, before the Effect is returned.
   */
  runAt: <Ref_ extends Ref.AnyMutation | Ref.AnyAction>(
    dateTime: DateTime.DateTime,
    ref: Ref_,
    ...args: Ref.OptionalArgs<Ref_>
  ) => {
    const timestamp = DateTime.toEpochMillis(dateTime);
    const functionReference = Ref.getFunctionReference(ref);
    const encodedArgs = Ref.encodeArgsSync(ref, Ref.argsOrEmpty<Ref_>(args));

    return Effect.promise(() =>
      scheduler.runAt(timestamp, functionReference, encodedArgs),
    );
  },
});

/**
 * Tag for scheduling mutations and actions or canceling a scheduled invocation.
 * Yield the generated `Scheduler` tag in a mutation, action, or HTTP handler.
 *
 * @category Tags
 */
export const Scheduler =
  // oxlint-disable-next-line effecttsgo/service-not-as-class -- Preserve the public structural Identifier and Effect requirement types; class identifiers would change those contracts.
  Context.Service<ReturnType<typeof make>>("@confect/server/Scheduler");
/**
 * Effect environment requirement for an operation that schedules or cancels a
 * function through the generated `Scheduler` service.
 *
 * @category Context
 */
export type Scheduler = typeof Scheduler.Identifier;

/**
 * @internal
 */
export const layer = (scheduler: ConvexScheduler) =>
  Layer.succeed(Scheduler, make(scheduler));
