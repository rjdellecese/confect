import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { FunctionSpec, Ref } from "@confect/core";
import * as QueryRunner from "@confect/server/QueryRunner";
import * as QueryTransactionContext from "@confect/server/QueryTransactionContext";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import type {
  GenericDataModel,
  GenericActionCtx,
  DefaultFunctionArgs,
  AdvancedRunQueryOptions,
  TransactionLimits,
} from "convex/server";
import { CommitTsPlaceholder, ConvexError } from "convex/values";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

type NativeCall = (
  ref: Parameters<GenericActionCtx<GenericDataModel>["runQuery"]>[0],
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
const ref = Ref.make("notes", FunctionSpec.publicQuery(definition));
const emptyRef = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "empty",
    returns: () => Schema.String,
  }),
);

const checkOptions = (
  runner: QueryRunner.QueryRunner,
  broad: AdvancedRunQueryOptions,
  maybe: AdvancedRunQueryOptions | undefined,
  limits: {
    transactionLimits?: TransactionLimits;
    useStaleSnapshot?: never;
  },
  maybeLimits: { transactionLimits?: TransactionLimits } | undefined,
  stale: { useStaleSnapshot: boolean },
  optionalFalse: { useStaleSnapshot?: false },
  maybeStale: { useStaleSnapshot: boolean } | undefined,
  union:
    | { transactionLimits: TransactionLimits }
    | { useStaleSnapshot: boolean },
) => {
  expectTypeOf(runner.runQuery(ref, { count: 1 }, broad)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      | QueryTransactionContext.QueryTransactionContext
      | MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, maybe)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      | QueryTransactionContext.QueryTransactionContext
      | MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, limits)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      QueryTransactionContext.QueryTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, maybeLimits)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      QueryTransactionContext.QueryTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, stale)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, union)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      | QueryTransactionContext.QueryTransactionContext
      | MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, optionalFalse)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      | QueryTransactionContext.QueryTransactionContext
      | MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(runner.runQuery(ref, { count: 1 }, maybeStale)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      | QueryTransactionContext.QueryTransactionContext
      | MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(
    runner.runQuery(ref, { count: 1 }, { useStaleSnapshot: false }),
  ).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(
    Ref.make("notes", FunctionSpec.publicMutation(definition)),
  ).not.toExtend<Parameters<typeof runner.runQuery>[0]>();
  expectTypeOf(
    // @ts-expect-error Required arguments cannot be omitted.
    runner.runQuery(ref),
  ).toBeObject();
  expectTypeOf(
    // @ts-expect-error Arguments use decoded rather than encoded values.
    runner.runQuery(ref, { count: "1" }, broad),
  ).toBeObject();
};

export default Test.root("QueryRunner")(function* () {
  yield* Test.suite("QueryRunner")(function* () {
    yield* Test.test(
      "encodes arguments and decodes results lazily on each execution",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("2"));
      const services = yield* Layer.build(QueryRunner.layer(native));
      const runner = Context.get(services, QueryRunner.QueryRunner);
      const args = { count: 1 };
      const operation = runner.runQuery(ref, args);
      expectTypeOf(operation).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      Assert.strictEquals(Spy.calls(native).length, 0);
      const first = yield* operation;
      Assert.strictEquals(first, 2);
      const second = yield* operation;
      Assert.strictEquals(second, 2);
      Assert.strictEquals(Spy.calls(native).length, 2);
      Assert.contains(Spy.args(native), [
        Ref.getFunctionReference(ref),
        {
          count: "1",
        },
      ]);
      Assert.equals(args, { count: 1 });
    });

    yield* Test.test(
      "uses the basic runner for omitted and explicitly undefined options",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("ok"));
      const services = yield* Layer.build(QueryRunner.layer(native));
      const runner = Context.get(services, QueryRunner.QueryRunner);
      const omitted = runner.runQuery(emptyRef);
      const explicit = runner.runQuery(emptyRef, undefined, undefined);
      expectTypeOf(omitted).toEqualTypeOf<
        Effect.Effect<string, Schema.SchemaError>
      >();
      expectTypeOf(explicit).toEqualTypeOf<
        Effect.Effect<string, Schema.SchemaError>
      >();
      const omittedResult = yield* omitted;
      Assert.strictEquals(omittedResult, "ok");
      const explicitResult = yield* explicit;
      Assert.strictEquals(explicitResult, "ok");
      Assert.equals(Spy.args(native)[0], [
        Ref.getFunctionReference(emptyRef),
        {},
      ]);
      Assert.equals(Spy.args(native)[1], [
        Ref.getFunctionReference(emptyRef),
        {},
      ]);
    });

    yield* Test.test(
      "dispatches widened options by value without copying them or losing the native receiver",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("basic"));
      const queryNative = Spy.make<NativeCall>(function (this: unknown) {
        Assert.strictEquals(this, queryCtx);
        return Promise.resolve("query");
      });
      const mutationNative = Spy.make<NativeCall>(function (this: unknown) {
        Assert.strictEquals(this, mutationCtx);
        return Promise.resolve("mutation");
      });
      const queryCtx = { runQuery: queryNative };
      const mutationCtx = {
        runQuery: mutationNative,
        runMutation: () => Assert.fail("Unexpected runMutation call"),
        db: { vars: { commitTs: new CommitTsPlaceholder() } },
      };
      yield* Effect.gen(function* () {
        const runner = yield* QueryRunner.QueryRunner;
        const cases: ReadonlyArray<
          readonly [
            AdvancedRunQueryOptions | undefined,
            "basic" | "query" | "mutation",
          ]
        > = [
          [undefined, "basic"],
          [{}, "query"],
          [{ transactionLimits: {} }, "query"],
          [{ useStaleSnapshot: false }, "mutation"],
          [{ useStaleSnapshot: true }, "mutation"],
        ];
        for (const [options, expected] of cases) {
          const result = yield* runner.runQuery(emptyRef, {}, options);
          Assert.strictEquals(result, expected);
          if (expected !== "basic") {
            const ctx = expected === "query" ? queryCtx : mutationCtx;
            Assert.strictEquals(Spy.args(ctx.runQuery).at(-1)?.[2], options);
          }
        }
        Assert.strictEquals(Spy.calls(native).length, 1);
        Assert.strictEquals(Spy.calls(queryNative).length, 2);
        Assert.strictEquals(Spy.calls(mutationNative).length, 2);
      }).pipe(
        Effect.provide([
          QueryRunner.layer(native),
          QueryTransactionContext.layer(queryCtx),
          MutationTransactionContext.layer(mutationCtx),
        ]),
      );
    });

    yield* Test.test(
      "preserves declared errors, schema failures, and unknown defects",
    )(function* () {
      const failure = new Error("offline");
      let calls = 0;
      const native = Spy.make<NativeCall>(() => {
        switch (++calls) {
          case 1:
            return Promise.reject(
              new ConvexError({ _tag: "NotFound", id: "abc" }),
            );
          case 2:
            return Promise.resolve("not a number");
          default:
            return Promise.reject(failure);
        }
      });
      const services = yield* Layer.build(QueryRunner.layer(native));
      const runner = Context.get(services, QueryRunner.QueryRunner);
      const declared = yield* Effect.flip(runner.runQuery(ref, { count: 1 }));
      Assert.equals(declared, NotFound.make({ id: "abc" }));
      const invalidResult = yield* Effect.flip(
        runner.runQuery(ref, { count: 1 }),
      );
      Assert.instanceOf(invalidResult, Schema.SchemaError);
      const unexpected = yield* runner
        .runQuery(ref, { count: 1 })
        .pipe(Effect.catchDefect(Effect.succeed));
      Assert.strictEquals(unexpected, failure);
      const invalidArgs = yield* Effect.flip(
        runner.runQuery(ref, { count: Number.NaN }),
      );
      Assert.instanceOf(invalidArgs, Schema.SchemaError);
      Assert.strictEquals(Spy.calls(native).length, 3);
    });

    yield* Test.fn(
      "tracks options variables and unions conservatively without weakening ref types",
    )(() => {
      expectTypeOf(checkOptions).toBeFunction();
    });
  });
});
