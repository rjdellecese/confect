import * as Ref from "@confect/core/Ref";
import type {
  AdvancedRunQueryOptions,
  GenericDatabaseWriter,
  GenericDataModel,
  GenericMutationCtx,
} from "convex/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Options as MutationOptions } from "./QueryTransactionContext";

/**
 * Convex resource limits for one nested transaction call, such as the maximum
 * number of documents read.
 *
 * @category Configuration
 */
export type { TransactionLimits } from "convex/server";
/**
 * Options that let a mutation limit a nested mutation's resource use without
 * changing the enclosing transaction's limits.
 *
 * @category Configuration
 */
export type { Options as MutationOptions } from "./QueryTransactionContext";
/**
 * Options that let a mutation limit a nested query's resource use or request a
 * stale snapshot.
 *
 * **Gotchas**
 *
 * Specifying `useStaleSnapshot` requires a mutation even when the value is
 * `false`.
 *
 * @category Configuration
 */
export type QueryOptions = AdvancedRunQueryOptions;

type NativeMutationCtx = Pick<
  GenericMutationCtx<GenericDataModel>,
  "runQuery" | "runMutation"
> & {
  readonly db: Pick<GenericDatabaseWriter<GenericDataModel>, "vars">;
};

const make = (ctx: NativeMutationCtx) => ({
  runQuery: Effect.fn("MutationTransactionContext.runQuery")(
    <Query extends Ref.AnyQuery>(
      query: Query,
      args: Ref.Args<Query>,
      options: QueryOptions,
    ) =>
      Ref.runWithCodec(query, args, (ref, encodedArgs) =>
        ctx.runQuery(ref, encodedArgs, options),
      ),
  ),
  runMutation: Effect.fn("MutationTransactionContext.runMutation")(
    <Mutation extends Ref.AnyMutation>(
      mutation: Mutation,
      args: Ref.Args<Mutation>,
      options: MutationOptions,
    ) =>
      Ref.runWithCodec(mutation, args, (ref, encodedArgs) =>
        ctx.runMutation(ref, encodedArgs, options),
      ),
  ),
  commitTimestamp: Effect.sync(() => ctx.db.vars.commitTs).pipe(
    Effect.withSpan("MutationTransactionContext.commitTimestamp"),
  ),
});

/**
 * Backs mutation-only capabilities of services that queries also receive. In a
 * mutation, pass `useStaleSnapshot` to the yielded `QueryRunner`'s `runQuery`,
 * pass `transactionLimits` to the yielded `MutationRunner`'s `runMutation`, or
 * yield `commitTimestamp` from the yielded `TransactionMetadata`, using the
 * tags from `confect/_generated/services` instead.
 *
 * @internal
 */
export class MutationTransactionContext extends Context.Service<
  MutationTransactionContext,
  ReturnType<typeof make>
>()("@confect/server/MutationTransactionContext") {}

/**
 * @internal
 */
export const layer = (ctx: NativeMutationCtx) =>
  Layer.succeed(MutationTransactionContext, make(ctx));
