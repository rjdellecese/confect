import { FunctionSpec, Ref } from "@confect/core";
import * as QueryRunner from "@confect/server/QueryRunner";
import * as QueryTransactionContext from "@confect/server/QueryTransactionContext";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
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
import { vi } from "vitest";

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

describe("QueryRunner", () => {
  it.effect(
    "encodes arguments and decodes results lazily on each execution",
    () =>
      Effect.gen(function* () {
        const native = vi.fn<NativeCall>().mockResolvedValue("2");
        const services = yield* Layer.build(QueryRunner.layer(native));
        const runner = Context.get(services, QueryRunner.QueryRunner);
        const args = { count: 1 };
        const operation = runner.runQuery(ref, args);
        expectTypeOf(operation).toEqualTypeOf<
          Effect.Effect<number, NotFound | Schema.SchemaError>
        >();
        expect(native).not.toHaveBeenCalled();
        const first = yield* operation;
        expect(first).toBe(2);
        const second = yield* operation;
        expect(second).toBe(2);
        expect(native).toHaveBeenCalledTimes(2);
        expect(native).toHaveBeenCalledWith(Ref.getFunctionReference(ref), {
          count: "1",
        });
        expect(args).toEqual({ count: 1 });
      }),
  );

  it.effect(
    "uses the basic runner for omitted and explicitly undefined options",
    () =>
      Effect.gen(function* () {
        const native = vi.fn<NativeCall>().mockResolvedValue("ok");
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
        expect(omittedResult).toBe("ok");
        const explicitResult = yield* explicit;
        expect(explicitResult).toBe("ok");
        expect(native).toHaveBeenNthCalledWith(
          1,
          Ref.getFunctionReference(emptyRef),
          {},
        );
        expect(native).toHaveBeenNthCalledWith(
          2,
          Ref.getFunctionReference(emptyRef),
          {},
        );
      }),
  );

  it.effect(
    "dispatches widened options by value without copying them or losing the native receiver",
    () => {
      const native = vi.fn<NativeCall>().mockResolvedValue("basic");
      const queryNative = vi.fn<NativeCall>().mockResolvedValue("query");
      const mutationNative = vi.fn<NativeCall>().mockResolvedValue("mutation");
      const queryCtx = { runQuery: queryNative };
      const mutationCtx = {
        runQuery: mutationNative,
        runMutation: () => expect.unreachable("Unexpected runMutation call"),
        db: { vars: { commitTs: new CommitTsPlaceholder() } },
      };
      return Effect.gen(function* () {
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
          expect(result).toBe(expected);
          if (expected !== "basic") {
            const ctx = expected === "query" ? queryCtx : mutationCtx;
            expect(ctx.runQuery.mock.calls.at(-1)?.[2]).toBe(options);
            expect(ctx.runQuery.mock.contexts.at(-1)).toBe(ctx);
          }
        }
        expect(native).toHaveBeenCalledTimes(1);
        expect(queryNative).toHaveBeenCalledTimes(2);
        expect(mutationNative).toHaveBeenCalledTimes(2);
      }).pipe(
        Effect.provide([
          QueryRunner.layer(native),
          QueryTransactionContext.layer(queryCtx),
          MutationTransactionContext.layer(mutationCtx),
        ]),
      );
    },
  );

  it.effect(
    "preserves declared errors, schema failures, and unknown defects",
    () =>
      Effect.gen(function* () {
        const failure = new Error("offline");
        const native = vi
          .fn<NativeCall>()
          .mockRejectedValueOnce(
            new ConvexError({ _tag: "NotFound", id: "abc" }),
          )
          .mockResolvedValueOnce("not a number")
          .mockRejectedValueOnce(failure);
        const services = yield* Layer.build(QueryRunner.layer(native));
        const runner = Context.get(services, QueryRunner.QueryRunner);
        const declared = yield* Effect.flip(runner.runQuery(ref, { count: 1 }));
        expect(declared).toEqual(NotFound.make({ id: "abc" }));
        const invalidResult = yield* Effect.flip(
          runner.runQuery(ref, { count: 1 }),
        );
        expect(invalidResult).toBeInstanceOf(Schema.SchemaError);
        const unexpected = yield* runner
          .runQuery(ref, { count: 1 })
          .pipe(Effect.catchDefect(Effect.succeed));
        expect(unexpected).toBe(failure);
        const invalidArgs = yield* Effect.flip(
          runner.runQuery(ref, { count: Number.NaN }),
        );
        expect(invalidArgs).toBeInstanceOf(Schema.SchemaError);
        expect(native).toHaveBeenCalledTimes(3);
      }),
  );

  it("tracks options variables and unions conservatively without weakening ref types", () => {
    expectTypeOf(checkOptions).toBeFunction();
  });
});
