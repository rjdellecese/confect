import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { FunctionSpec, Ref } from "@confect/core";
import { MutationTransactionContext as BarrelControls } from "@confect/server";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import type {
  GenericDataModel,
  GenericMutationCtx,
  DefaultFunctionArgs,
  AdvancedRunQueryOptions,
  TransactionLimits,
} from "convex/server";
import { CommitTsPlaceholder, ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type NativeCall = (
  ref: Parameters<
    GenericMutationCtx<GenericDataModel>["runQuery" | "runMutation"]
  >[0],
  args?: DefaultFunctionArgs,
  options?: AdvancedRunQueryOptions,
) => Promise<string>;

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const definition = {
  name: "count",
  args: () => ({ count: Schema.FiniteFromString }),
  returns: () => Schema.FiniteFromString,
  error: () => NotFound,
};
const queryRef = Ref.make("notes", FunctionSpec.publicQuery(definition));
const mutationRef = Ref.make("notes", FunctionSpec.publicMutation(definition));

export default Test.root("MutationTransactionContext")(function* () {
  yield* Test.suite("MutationTransactionContext")(function* () {
    yield* Test.fn(
      "exports the same service through the barrel and native option types",
    )(() => {
      Assert.strictEquals(
        BarrelControls.MutationTransactionContext,
        MutationTransactionContext.MutationTransactionContext,
      );
      expectTypeOf<MutationTransactionContext.TransactionLimits>().toEqualTypeOf<TransactionLimits>();
      expectTypeOf<MutationTransactionContext.QueryOptions>().toEqualTypeOf<AdvancedRunQueryOptions>();
    });

    yield* Test.test(
      "runs queries and mutations lazily with codecs and the original receiver and options",
    )(function* () {
      const runQuery = Spy.make<NativeCall>(function (this: unknown) {
        Assert.strictEquals(this, ctx);
        return Promise.resolve("2");
      });
      const runMutation = Spy.make<NativeCall>(function (this: unknown) {
        Assert.strictEquals(this, ctx);
        return Promise.resolve("3");
      });
      const commitTs = new CommitTsPlaceholder();
      const ctx = { runQuery, runMutation, db: { vars: { commitTs } } };
      const layer = MutationTransactionContext.layer(ctx);
      Assert.strictEquals(Spy.calls(runQuery).length, 0);
      Assert.strictEquals(Spy.calls(runMutation).length, 0);

      const services = yield* Layer.build(layer);
      const controls = Context.get(
        services,
        MutationTransactionContext.MutationTransactionContext,
      );
      const args = { count: 1 };
      const queryOptions = {
        transactionLimits: {},
        useStaleSnapshot: false,
      };
      const mutationOptions = { transactionLimits: {} };
      const query = controls.runQuery(queryRef, args, queryOptions);
      const mutation = controls.runMutation(mutationRef, args, mutationOptions);
      expectTypeOf(query).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      expectTypeOf(mutation).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      Assert.strictEquals(Spy.calls(runQuery).length, 0);
      Assert.strictEquals(Spy.calls(runMutation).length, 0);
      const queryResult = yield* query;
      Assert.strictEquals(queryResult, 2);
      const mutationResult = yield* mutation;
      Assert.strictEquals(mutationResult, 3);
      const queryResult2 = yield* query;
      Assert.strictEquals(queryResult2, 2);
      const mutationResult2 = yield* mutation;
      Assert.strictEquals(mutationResult2, 3);
      Assert.contains(Spy.args(runQuery), [
        Ref.getFunctionReference(queryRef),
        { count: "1" },
        queryOptions,
      ]);
      Assert.contains(Spy.args(runMutation), [
        Ref.getFunctionReference(mutationRef),
        { count: "1" },
        mutationOptions,
      ]);
      Assert.strictEquals(Spy.args(runQuery)[0]?.[2], queryOptions);
      Assert.strictEquals(Spy.args(runMutation)[0]?.[2], mutationOptions);
      Assert.strictEquals(Spy.calls(runQuery).length, 2);
      Assert.strictEquals(Spy.calls(runMutation).length, 2);
      Assert.equals(args, { count: 1 });
      Assert.equals(queryOptions, {
        transactionLimits: {},
        useStaleSnapshot: false,
      });
      Assert.equals(mutationOptions, { transactionLimits: {} });
      const check = () => {
        expectTypeOf(mutationRef).not.toExtend<
          Parameters<typeof controls.runQuery>[0]
        >();
        expectTypeOf(queryRef).not.toExtend<
          Parameters<typeof controls.runMutation>[0]
        >();
        expectTypeOf(
          controls.runMutation(mutationRef, args, {
            // @ts-expect-error Mutation controls do not accept stale-snapshot mutation options.
            useStaleSnapshot: false,
          }),
        ).toBeObject();
      };
      expectTypeOf(check).toBeFunction();
    });

    yield* Test.test(
      "reads the invocation's commit timestamp placeholder lazily on every execution",
    )(function* () {
      const commitTs = new CommitTsPlaceholder();
      const read = Spy.make<() => CommitTsPlaceholder>(() => commitTs);
      const vars = {
        get commitTs() {
          return read();
        },
      };
      const layer = MutationTransactionContext.layer({
        runQuery: () => Assert.fail("Unexpected runQuery call"),
        runMutation: () => Assert.fail("Unexpected runMutation call"),
        db: { vars },
      });
      Assert.strictEquals(Spy.calls(read).length, 0);

      const services = yield* Layer.build(layer);
      const controls = Context.get(
        services,
        MutationTransactionContext.MutationTransactionContext,
      );
      expectTypeOf(controls.commitTimestamp).toEqualTypeOf<
        Effect.Effect<CommitTsPlaceholder>
      >();
      Assert.strictEquals(Spy.calls(read).length, 0);
      const first = yield* controls.commitTimestamp;
      Assert.strictEquals(first, commitTs);
      const second = yield* controls.commitTimestamp;
      Assert.strictEquals(second, commitTs);
      Assert.strictEquals(Spy.calls(read).length, 2);
    });

    for (const kind of ["query", "mutation"] as const) {
      yield* Test.test(
        `preserves declared errors, codec failures, and defects for ${kind}`,
      )(function* () {
        const defect = new Error("offline");
        let calls = 0;
        const native = Spy.make<NativeCall>(() => {
          switch (++calls) {
            case 1:
              return Promise.reject(
                new ConvexError({ _tag: "NotFound", id: "abc" }),
              );
            case 2:
              return Promise.resolve("invalid");
            default:
              return Promise.reject(defect);
          }
        });

        const services = yield* Layer.build(
          MutationTransactionContext.layer({
            runQuery: native,
            runMutation: native,
            db: { vars: { commitTs: new CommitTsPlaceholder() } },
          }),
        );
        const controls = Context.get(
          services,
          MutationTransactionContext.MutationTransactionContext,
        );
        const run = (count: number) =>
          kind === "query"
            ? controls.runQuery(queryRef, { count }, { useStaleSnapshot: true })
            : controls.runMutation(mutationRef, { count }, {});
        const flipResult = yield* Effect.flip(run(1));
        Assert.equals(flipResult, NotFound.make({ id: "abc" }));
        const flipResult2 = yield* Effect.flip(run(1));
        Assert.instanceOf(flipResult2, Schema.SchemaError);
        const pipeResult = yield* run(1).pipe(
          Effect.catchDefect(Effect.succeed),
        );
        Assert.strictEquals(pipeResult, defect);
        const flipResult3 = yield* Effect.flip(run(Number.NaN));
        Assert.instanceOf(flipResult3, Schema.SchemaError);
        Assert.strictEquals(Spy.calls(native).length, 3);
      });
    }
  });
});
