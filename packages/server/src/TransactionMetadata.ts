import type { QueryMeta } from "convex/server";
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

const make = (
  meta: Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">,
) => {
  const metrics = Effect.promise(() => meta.getTransactionMetrics()).pipe(
    Effect.withSpan("TransactionMetadata.metrics"),
  );
  const snapshotTimestamp = Effect.sync(() => meta.getSnapshotTs()).pipe(
    Effect.withSpan("TransactionMetadata.snapshotTimestamp"),
  );

  return {
    /**
     * Reads how much of each transaction limit has been used and how much
     * remains as native `TransactionMetrics`. Each execution reads fresh
     * metrics, so successive reads may differ. A Convex rejection is a defect.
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
     * `CommitTimestamp.CommitTimestamp` from `@confect/core`, and Convex
     * replaces it with the timestamp in nanoseconds when the mutation commits.
     *
     * **When to use**
     *
     * Use to order records by when their mutation committed, such as queue
     * entries that consumers read in commit order or an indexed `updatedAt`
     * field.
     *
     * **Gotchas**
     *
     * - Only mutations and middleware restricted to mutations can run this
     *   Effect. Elsewhere it does not typecheck, because its requirement is not
     *   provided.
     * - The placeholder is not a timestamp. It throws when coerced to a number or
     *   passed to `JSON.stringify`, and a document read back in the same
     *   mutation still holds it.
     *
     * @category Getters
     *
     * @see `snapshotTimestamp` for the timestamp of the snapshot the
     *   transaction reads from, which is known while the function runs.
     */
    commitTimestamp: Effect.flatMap(
      MutationTransactionContext.MutationTransactionContext,
      (mutation) => mutation.commitTimestamp,
    ).pipe(Effect.withSpan("TransactionMetadata.commitTimestamp")),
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
  };
};

/**
 * Tag for the service that reports resource usage, snapshot time, and the
 * commit timestamp placeholder for the current transaction. Yield the generated
 * `TransactionMetadata` tag in a query or mutation.
 *
 * @category Tags
 */
export class TransactionMetadata extends Context.Service<
  TransactionMetadata,
  ReturnType<typeof make>
>()("@confect/server/TransactionMetadata") {}

/**
 * @internal
 */
export const layer = (
  meta: Pick<QueryMeta, "getTransactionMetrics" | "getSnapshotTs">,
) => Layer.succeed(TransactionMetadata, make(meta));
