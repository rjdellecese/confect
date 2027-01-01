import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import { FunctionSpec, Ref } from "@confect/core";
import * as MutationRunner from "@confect/server/MutationRunner";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import type {
  GenericDataModel,
  GenericMutationCtx,
  DefaultFunctionArgs,
  TransactionLimits,
} from "convex/server";
import { CommitTsPlaceholder, ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

type NativeCall = (
  ref: Parameters<GenericMutationCtx<GenericDataModel>["runMutation"]>[0],
  args?: DefaultFunctionArgs,
  options?: MutationTransactionContext.MutationOptions,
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
const ref = Ref.make("notes", FunctionSpec.publicMutation(definition));
const emptyRef = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "empty",
    returns: () => Schema.String,
  }),
);

const checkOptions = (
  runner: MutationRunner.MutationRunner,
  options: { transactionLimits?: TransactionLimits },
  maybe: { transactionLimits?: TransactionLimits } | undefined,
) => {
  expectTypeOf(runner.runMutation(ref, { count: 1 }, options)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(runner.runMutation(ref, { count: 1 }, maybe)).toEqualTypeOf<
    Effect.Effect<
      number,
      NotFound | Schema.SchemaError,
      MutationTransactionContext.MutationTransactionContext
    >
  >();
  expectTypeOf(
    Ref.make("notes", FunctionSpec.publicQuery(definition)),
  ).not.toExtend<Parameters<typeof runner.runMutation>[0]>();
  expectTypeOf(
    // @ts-expect-error Required arguments cannot be omitted.
    runner.runMutation(ref),
  ).toBeObject();
  expectTypeOf(
    // @ts-expect-error Arguments use decoded rather than encoded values.
    runner.runMutation(ref, { count: "1" }, options),
  ).toBeObject();
  expectTypeOf(
    // @ts-expect-error Stale snapshots are query options, not mutation options.
    runner.runMutation(ref, { count: 1 }, { useStaleSnapshot: true }),
  ).toBeObject();
};

export default Test.root("MutationRunner")(function* () {
  yield* Test.suite("MutationRunner")(function* () {
    yield* Test.test(
      "encodes arguments and decodes results lazily on each execution",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("2"));

      const services = yield* Layer.build(MutationRunner.layer(native));
      const runner = Context.get(services, MutationRunner.MutationRunner);
      const args = { count: 1 };
      const operation = runner.runMutation(ref, args);
      expectTypeOf(operation).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      Assert.strictEquals(Spy.calls(native).length, 0);
      const operationResult = yield* operation;
      Assert.strictEquals(operationResult, 2);
      const operationResult2 = yield* operation;
      Assert.strictEquals(operationResult2, 2);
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

      const services = yield* Layer.build(MutationRunner.layer(native));
      const runner = Context.get(services, MutationRunner.MutationRunner);
      const omitted = runner.runMutation(emptyRef);
      const explicit = runner.runMutation(emptyRef, undefined, undefined);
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
      "routes defined options to mutation controls without changing their identity",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("basic"));
      const runMutation = Spy.make<NativeCall>(function (this: unknown) {
        Assert.strictEquals(this, ctx);
        return Promise.resolve("controlled");
      });
      const ctx = {
        runQuery: () => Assert.fail("Unexpected runQuery call"),
        runMutation,
        db: { vars: { commitTs: new CommitTsPlaceholder() } },
      };
      yield* Effect.gen(function* () {
        const runner = yield* MutationRunner.MutationRunner;
        for (const options of [{}, { transactionLimits: {} }]) {
          const runMutationResult = yield* runner.runMutation(
            emptyRef,
            {},
            options,
          );
          Assert.strictEquals(runMutationResult, "controlled");
          Assert.strictEquals(Spy.args(runMutation).at(-1)?.[2], options);
        }
        Assert.strictEquals(Spy.calls(native).length, 0);
      }).pipe(
        Effect.provide([
          MutationRunner.layer(native),
          MutationTransactionContext.layer(ctx),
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

      const services = yield* Layer.build(MutationRunner.layer(native));
      const runner = Context.get(services, MutationRunner.MutationRunner);
      const flipResult = yield* Effect.flip(
        runner.runMutation(ref, { count: 1 }),
      );
      Assert.equals(flipResult, NotFound.make({ id: "abc" }));
      const flipResult2 = yield* Effect.flip(
        runner.runMutation(ref, { count: 1 }),
      );
      Assert.instanceOf(flipResult2, Schema.SchemaError);
      const pipeResult = yield* runner
        .runMutation(ref, { count: 1 })
        .pipe(Effect.catchDefect(Effect.succeed));
      Assert.strictEquals(pipeResult, failure);
      const flipResult3 = yield* Effect.flip(
        runner.runMutation(ref, { count: Number.NaN }),
      );
      Assert.instanceOf(flipResult3, Schema.SchemaError);
      Assert.strictEquals(Spy.calls(native).length, 3);
    });

    yield* Test.test(
      "dispatches optional options variables by their runtime value",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("basic"));
      const runMutation = Spy.make<NativeCall>(() =>
        Promise.resolve("controlled"),
      );
      yield* Effect.gen(function* () {
        const runner = yield* MutationRunner.MutationRunner;
        const options: ReadonlyArray<
          { transactionLimits?: TransactionLimits } | undefined
        > = [undefined, {}, { transactionLimits: {} }];
        for (const value of options) {
          const runMutationResult2 = yield* runner.runMutation(
            emptyRef,
            {},
            value,
          );
          Assert.strictEquals(
            runMutationResult2,
            value === undefined ? "basic" : "controlled",
          );
        }
        Assert.strictEquals(Spy.calls(native).length, 1);
        Assert.strictEquals(Spy.calls(runMutation).length, 2);
      }).pipe(
        Effect.provide([
          MutationRunner.layer(native),
          MutationTransactionContext.layer({
            runQuery: () => Assert.fail("Unexpected runQuery call"),
            runMutation,
            db: { vars: { commitTs: new CommitTsPlaceholder() } },
          }),
        ]),
      );
    });

    yield* Test.fn(
      "requires mutation controls for options variables including optional ones",
    )(() => {
      expectTypeOf(checkOptions).toBeFunction();
    });
  });
});
