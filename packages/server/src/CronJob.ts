import type { Ref } from "@confect/core";
import type { Cron, Duration } from "effect";
import * as Predicate from "effect/Predicate";
import type * as CronWindow from "./CronWindow";

/**
 * @internal
 */
export const TypeId = "~@confect/server/CronJob";
/**
 * @internal
 */
export type TypeId = typeof TypeId;

/**
 * Description of a recurring mutation or action, created by {@link make}. Add it
 * to a `CronJobs` collection to register the schedule and arguments together.
 *
 * @category Models
 */
export interface CronJob {
  /**
   * @internal
   */
  readonly [TypeId]: TypeId;

  /**
   * Name that identifies this job within its cron collection.
   *
   * @category Models
   */
  readonly identifier: string;
  /**
   * UTC cron expression, fixed interval, or recurring window in which Convex
   * chooses the minute.
   *
   * @category Models
   */
  readonly schedule: Cron.Cron | Duration.Duration | CronWindow.CronWindow;
  /**
   * Reference to the mutation or action to invoke. Use an internal reference
   * when the function should not be callable by clients.
   *
   * @category Models
   */
  readonly ref: Ref.AnyMutation | Ref.AnyAction;
  /**
   * Arguments in the function's decoded form. Adding the job to a collection
   * encodes them for Convex.
   *
   * @category Models
   */
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- Jobs expose decoded arguments, which may contain arbitrary application types. Their own ref encodes them only when CronJobs.add registers the job.
  readonly args: Record<string, unknown>;
}

/**
 * @internal
 */
export const isCronJob = (u: unknown): u is CronJob =>
  Predicate.hasProperty(u, TypeId);

class CronJobProto {
  get [TypeId](): TypeId {
    return TypeId;
  }
}

/**
 * Creates a description of a recurring mutation or action, ready to add to a
 * cron collection, without registering it or evaluating its argument schema.
 * The `identifier` must be unique within the collection, and `schedule` is a
 * UTC cron expression, a positive interval in whole seconds, or a recurring UTC
 * hour window.
 *
 * **Details**
 *
 * Pass a generated mutation or action `ref`; use an internal reference for jobs
 * that need no public endpoint. Omit the decoded `args` only for a reference
 * with no argument keys. `CronJobs.add` encodes Confect function arguments and
 * checks the schedule when you add the description to a collection.
 *
 * @category Constructors
 */
export const make = <R extends Ref.AnyMutation | Ref.AnyAction>(
  identifier: string,
  schedule: Cron.Cron | Duration.Duration | CronWindow.CronWindow,
  ref: R,
  ...args: Ref.OptionalArgs<R>
): CronJob =>
  Object.assign(new CronJobProto(), {
    identifier,
    schedule,
    ref,
    args: args[0] ?? {},
  });
