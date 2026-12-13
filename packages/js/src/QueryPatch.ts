/**
 * Synchronous changes to loaded query results for a WebSocket mutation. Convex
 * replays pending changes over new server results and removes each change when
 * its own mutation settles.
 */
import * as Ref from "@confect/core/Ref";
import type { OptimisticLocalStore } from "convex/browser";
import type { DefaultFunctionArgs, FunctionReference } from "convex/server";
import { convexToJson } from "convex/values";
import type { Value } from "convex/values";
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Record from "effect/Record";
import * as Result from "effect/Result";

const TypeId = "~@confect/js/QueryPatch";

/**
 * A change to loaded query results, built with {@link make} or
 * {@link forAllArgs}. Return patches in application order from a mutation's
 * `optimisticUpdate`.
 *
 * @category Models
 */
export interface QueryPatch {
  /**
   * @internal
   */
  readonly [TypeId]: {
    readonly ref: Ref.AnyPublicQuery;
    readonly apply: (args: DefaultFunctionArgs, value: Value) => Value;
  };
}

class QueryPatchProto implements QueryPatch {
  constructor(private readonly operation: QueryPatch[typeof TypeId]) {}

  get [TypeId](): QueryPatch[typeof TypeId] {
    return this.operation;
  }
}

const key = (args: DefaultFunctionArgs) => convexToJson(args as Value);

/**
 * Describes a change to one loaded result. Pass decoded arguments, or `{}` for
 * an argument-free query. Return a new value without mutating the input.
 *
 * **Gotchas**
 *
 * Throws if the arguments cannot be encoded. Build patches inside
 * `optimisticUpdate` so the client can skip an invalid prediction.
 *
 * @category Constructors
 */
export const make = <Query extends Ref.AnyPublicQuery>(
  ref: Query,
  args: Ref.Args<Query>,
  update: (value: Ref.Returns<Query>) => Ref.Returns<Query>,
): QueryPatch => {
  const target = key(Ref.encodeArgsSync(ref, args));
  return new QueryPatchProto({
    ref,
    apply: (encodedArgs, value) =>
      Equal.equals(key(encodedArgs), target)
        ? replace(ref, value, update)
        : value,
  });
};

/**
 * Describes a change to every loaded result for a query. The callback gets the
 * decoded result and decoded arguments. Return the input unchanged to skip an
 * entry.
 *
 * @category Constructors
 */
export const forAllArgs = <Query extends Ref.AnyPublicQuery>(
  ref: Query,
  update: (
    value: Ref.Returns<Query>,
    args: Ref.Args<Query>,
  ) => Ref.Returns<Query>,
): QueryPatch =>
  new QueryPatchProto({
    ref,
    apply: (args, value) =>
      replace(ref, value, (decoded) =>
        update(decoded, Ref.decodeArgsSync(ref, args)),
      ),
  });

const replace = <Query extends Ref.AnyPublicQuery>(
  ref: Query,
  value: Value,
  update: (value: Ref.Returns<Query>) => Ref.Returns<Query>,
) => {
  const current = Ref.decodeReturnsSync(ref, value);
  const next = update(current);
  if (Object.is(current, next)) {
    return value;
  }
  const encoded = Ref.encodeReturnsSync(ref, next) as Value;
  convexToJson(encoded);
  Ref.decodeReturnsSync(ref, encoded);
  return encoded;
};

/**
 * Stages the entire prediction before publishing any changes to Convex.
 *
 * @internal
 */
export const apply = (
  store: OptimisticLocalStore,
  build: () => ReadonlyArray<QueryPatch>,
): Result.Result<
  void,
  { readonly _tag: "InvalidOptimisticUpdate"; readonly cause: unknown }
> =>
  Result.try({
    try: () => {
      const groups = Array.groupBy(build(), (change) =>
        Ref.getConvexFunctionName(change[TypeId].ref),
      );
      const staged = Array.flatMap(Record.values(groups), (patches) => {
        const query: FunctionReference<
          "query",
          "public",
          DefaultFunctionArgs,
          Value
        > = Ref.getFunctionReference(patches[0][TypeId].ref);
        return Array.flatMap(store.getAllQueries(query), ({ args, value }) => {
          if (value === undefined) {
            return [];
          }
          const next = Array.reduce(patches, value, (current, change) =>
            change[TypeId].apply(args, current),
          );
          return Object.is(next, value)
            ? []
            : [() => store.setQuery(query, args, next)];
        });
      });
      for (const write of staged) {
        write();
      }
    },
    catch: (cause) => ({ _tag: "InvalidOptimisticUpdate", cause }),
  });
