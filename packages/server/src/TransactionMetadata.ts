import type { QueryMeta, TransactionMetrics } from "convex/server";
import type { CommitTsPlaceholder } from "convex/values";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutationTransactionContext from "./MutationTransactionContext";

/**
 * Native Convex transaction metrics that report the used and remaining amounts
 * for each resource, such as documents read or bytes written.
 *
 * @category Models
 */
export type { TransactionMetric, TransactionMetrics } from "convex/server";

type CommitTimestamp = Effect.Effect<
  CommitTsPlaceholder,
  never,
  MutationTransactionContext.MutationTransactionContext
>;

const mutationCommitTimestamp: CommitTimestamp = Effect.flatMap(
  MutationTransactionContext.MutationTransactionContext,
  (mutation) => mutation.commitTimestamp,
).pipe(Effect.withSpan("TransactionMetadata.commitTimestamp"));

const fromMembers = ({
  metrics,
  snapshotTimestamp,
  commitTimestamp,
}: {
  readonly metrics: Effect.Effect<TransactionMetrics>;
  readonly snapshotTimestamp: Effect.Effect<bigint>;
  readonly commitTimestamp: CommitTimestamp;
}) => ({
  /**
   * Reads how much of each transaction limit has been used and how much remains
   * as native `TransactionMetrics`. Each execution reads fresh metrics, so
   * successive reads may differ. A Convex rejection is a defect.
   *
   * @category Getters
   */
  metrics,
  /**
   * Reads the database snapshot timestamp of the current transaction in
   * nanoseconds as a `bigint`. A native exception is a defect.
   *
   * **Gotchas**
   *
   * Reading the timestamp in a query limits result caching. It is a database
   * timestamp, not a wall-clock time to compare with `Date.now()`.
   *
   * @category Getters
   */
  snapshotTimestamp,
  /**
   * Reads the placeholder for the current mutation's commit timestamp, as
   * Convex's `CommitTsPlaceholder`. Write it to a field declared with
   * `CommitTimestamp.CommitTimestamp` from `@confect/core`, and Convex replaces
   * it with the timestamp in nanoseconds when the mutation commits.
   *
   * **When to use**
   *
   * Use to order records by when their mutation committed, such as queue
   * entries that consumers read in commit order or an indexed `updatedAt`
   * field.
   *
   * **Gotchas**
   *
   * - Only mutations and middleware restricted to mutations can run this Effect.
   *   Elsewhere it does not typecheck, because its requirement is not
   *   provided.
   * - The placeholder is not a timestamp. It throws when coerced to a number or
   *   passed to `JSON.stringify`, and a document read back in the same mutation
   *   still holds it.
   *
   * @category Getters
   *
   * @see `snapshotTimestamp` for the timestamp of the snapshot the transaction
   *   reads from, which is known while the function runs.
   */
  commitTimestamp,
  /**
   * Returns `metrics`, the Effect that reads native `TransactionMetrics`.
   *
   * @deprecated Yield `metrics` instead; it reads the same value without a
   *   call.
   *
   * @category Getters
   */
  getMetrics: Effect.fn("TransactionMetadata.getMetrics")(() => metrics),
  /**
   * Returns `snapshotTimestamp`, the Effect that reads the snapshot timestamp
   * as a `bigint`.
   *
   * @deprecated Yield `snapshotTimestamp` instead; it reads the same value
   *   without a call.
   *
   * @category Getters
   */
  getSnapshotTs: Effect.fn("TransactionMetadata.getSnapshotTs")(
    () => snapshotTimestamp,
  ),
});

/**
 * Tag for the service that reports resource usage, snapshot time, and the
 * commit timestamp placeholder for the current transaction. Yield the generated
 * `TransactionMetadata` tag in a query or mutation.
 *
 * @category Tags
 */
export class TransactionMetadata extends Context.Service<
  TransactionMetadata,
  ReturnType<typeof fromMembers>
>()("@confect/server/TransactionMetadata") {
  /**
   * Creates a `TransactionMetadata` service from the Effects that read its
   * values.
   *
   * **When to use**
   *
   * Use to provide `TransactionMetadata` yourself, such as in a test or a
   * script that runs a handler outside Convex.
   *
   * **Details**
   *
   * Provide `metrics` and `snapshotTimestamp`, and the service derives the
   * deprecated `getMetrics` and `getSnapshotTs` from them. A service written
   * before the rename, which provides `getMetrics` and `getSnapshotTs`, is
   * still accepted, and the new members are derived from those. A service that
   * provides both names keeps both, and a name set to `undefined` counts as
   * missing. Without `commitTimestamp`, the service reads the placeholder of
   * the mutation it runs in.
   *
   * **Gotchas**
   *
   * A service built without `of`, such as a plain record passed to
   * `Layer.succeed` or a `Layer.mock(TransactionMetadata)` double, derives
   * nothing. List both names, or at least every name its callers read.
   *
   * **Example** (Providing a fixed snapshot timestamp)
   *
   * ```ts
   * import * as Effect from "effect/Effect";
   * import * as Layer from "effect/Layer";
   * import { TransactionMetadata } from "confect/_generated/services";
   *
   * const FixedSnapshot = Layer.succeed(
   *   TransactionMetadata,
   *   TransactionMetadata.of({
   *     metrics: Effect.die("Metrics are not available in this test"),
   *     snapshotTimestamp: Effect.succeed(1_800_000_000_000_000_000n),
   *   }),
   * );
   * ```
   *
   * @category Constructors
   */
  static override of(
    this: void,
    service: (
      | { readonly metrics: Effect.Effect<TransactionMetrics> }
      | {
          /**
           * @deprecated Provide `metrics` instead.
           */
          readonly getMetrics: () => Effect.Effect<TransactionMetrics>;
        }
    ) &
      (
        | { readonly snapshotTimestamp: Effect.Effect<bigint> }
        | {
            /**
             * @deprecated Provide `snapshotTimestamp` instead.
             */
            readonly getSnapshotTs: () => Effect.Effect<bigint>;
          }
      ) & { readonly commitTimestamp?: CommitTimestamp },
  ): TransactionMetadata["Service"] {
    const names: {
      readonly metrics?: Effect.Effect<TransactionMetrics> | undefined;
      readonly getMetrics?:
        | (() => Effect.Effect<TransactionMetrics>)
        | undefined;
      readonly snapshotTimestamp?: Effect.Effect<bigint> | undefined;
      readonly getSnapshotTs?: (() => Effect.Effect<bigint>) | undefined;
    } = service;
    const derived = fromMembers({
      metrics:
        names.metrics ??
        ("getMetrics" in service
          ? Effect.suspend(() => service.getMetrics())
          : service.metrics),
      snapshotTimestamp:
        names.snapshotTimestamp ??
        ("getSnapshotTs" in service
          ? Effect.suspend(() => service.getSnapshotTs())
          : service.snapshotTimestamp),
      commitTimestamp: service.commitTimestamp ?? mutationCommitTimestamp,
    });
    return {
      ...derived,
      getMetrics: names.getMetrics ?? derived.getMetrics,
      getSnapshotTs: names.getSnapshotTs ?? derived.getSnapshotTs,
    };
  }
}

/**
 * @internal
 */
export const layer = (
  meta: Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">,
) =>
  Layer.succeed(
    TransactionMetadata,
    TransactionMetadata.of({
      metrics: Effect.promise(() => meta.getTransactionMetrics()).pipe(
        Effect.withSpan("TransactionMetadata.metrics"),
      ),
      snapshotTimestamp: Effect.sync(() => meta.getSnapshotTs()).pipe(
        Effect.withSpan("TransactionMetadata.snapshotTimestamp"),
      ),
    }),
  );
