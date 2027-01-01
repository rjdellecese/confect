import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import type {
  DefaultFunctionArgs,
  GenericDataModel,
  GenericQueryCtx,
  TransactionLimits,
} from "convex/server";
import { FunctionSpec, Ref } from "@confect/core";
import { QueryTransactionContext as BarrelControls } from "@confect/server";
import * as QueryTransactionContext from "@confect/server/QueryTransactionContext";
import type { MutationTransactionContext } from "@confect/server/MutationTransactionContext";
import { ConvexError } from "convex/values";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

type NativeCall = (
  ref: Parameters<GenericQueryCtx<GenericDataModel>["runQuery"]>[0],
  args?: DefaultFunctionArgs,
  options?: QueryTransactionContext.Options,
) => Promise<string>;

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const ref = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "count",
    args: () => ({ count: Schema.FiniteFromString }),
    returns: () => Schema.FiniteFromString,
    error: () => NotFound,
  }),
);

export default Test.root("QueryTransactionContext")(function* () {
  yield* Test.suite("QueryTransactionContext")(function* () {
    yield* Test.fn("exports a distinct nominal service and native limit types")(
      () => {
        Assert.strictEquals(
          BarrelControls.QueryTransactionContext,
          QueryTransactionContext.QueryTransactionContext,
        );
        expectTypeOf<QueryTransactionContext.TransactionLimits>().toEqualTypeOf<TransactionLimits>();
        expectTypeOf<QueryTransactionContext.QueryTransactionContext>().not.toExtend<MutationTransactionContext>();
        expectTypeOf<MutationTransactionContext>().not.toExtend<QueryTransactionContext.QueryTransactionContext>();
      },
    );

    yield* Test.test(
      "invokes lazily with codecs, unchanged options, and the original context receiver",
    )(function* () {
      const runQuery = Spy.make<NativeCall>(function (this: unknown) {
        Assert.strictEquals(this, ctx);
        return Promise.resolve("2");
      });
      const ctx = { runQuery };
      const layer = QueryTransactionContext.layer(ctx);
      Assert.strictEquals(Spy.calls(runQuery).length, 0);
      const services = yield* Layer.build(layer);
      const controls = Context.get(
        services,
        QueryTransactionContext.QueryTransactionContext,
      );
      const args = { count: 1 };
      const options = { transactionLimits: {} };
      const operation = controls.runQuery(ref, args, options);
      expectTypeOf(operation).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      Assert.strictEquals(Spy.calls(runQuery).length, 0);
      const first = yield* operation;
      Assert.strictEquals(first, 2);
      const second = yield* operation;
      Assert.strictEquals(second, 2);
      Assert.strictEquals(Spy.calls(runQuery).length, 2);
      Assert.contains(Spy.args(runQuery), [
        Ref.getFunctionReference(ref),
        { count: "1" },
        options,
      ]);
      for (const call of Spy.args(runQuery)) {
        Assert.strictEquals(call[2], options);
      }
      Assert.equals(args, { count: 1 });
      Assert.equals(options, { transactionLimits: {} });
      const check = () => {
        expectTypeOf(
          // @ts-expect-error Query controls cannot request stale snapshots.
          controls.runQuery(ref, args, { useStaleSnapshot: false }),
        ).toBeObject();
        expectTypeOf(
          // @ts-expect-error The direct control operation requires options.
          controls.runQuery(ref, args),
        ).toBeObject();
        expectTypeOf(
          // @ts-expect-error Codec arguments must use decoded values.
          controls.runQuery(ref, { count: "1" }, options),
        ).toBeObject();
      };
      expectTypeOf(check).toBeFunction();
    });

    yield* Test.test(
      "preserves declared failures and schema errors without converting unknown defects",
    )(function* () {
      const defect = new Error("offline");
      let calls = 0;
      const runQuery = Spy.make<NativeCall>(() => {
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
        QueryTransactionContext.layer({ runQuery }),
      );
      const controls = Context.get(
        services,
        QueryTransactionContext.QueryTransactionContext,
      );
      const declared = yield* Effect.flip(
        controls.runQuery(ref, { count: 1 }, {}),
      );
      Assert.equals(declared, NotFound.make({ id: "abc" }));
      const invalidResult = yield* Effect.flip(
        controls.runQuery(ref, { count: 1 }, {}),
      );
      Assert.instanceOf(invalidResult, Schema.SchemaError);
      const unexpected = yield* controls
        .runQuery(ref, { count: 1 }, {})
        .pipe(Effect.catchDefect(Effect.succeed));
      Assert.strictEquals(unexpected, defect);
      const invalidArgs = yield* Effect.flip(
        controls.runQuery(ref, { count: Number.NaN }, {}),
      );
      Assert.instanceOf(invalidArgs, Schema.SchemaError);
      Assert.strictEquals(Spy.calls(runQuery).length, 3);
    });
  });
});
