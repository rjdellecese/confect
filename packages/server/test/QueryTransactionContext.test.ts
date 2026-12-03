import type {
  DefaultFunctionArgs,
  GenericDataModel,
  GenericQueryCtx,
} from "convex/server";
import { FunctionSpec, Ref } from "@confect/core";
import { QueryTransactionContext as BarrelControls } from "@confect/server";
import * as QueryTransactionContext from "@confect/server/QueryTransactionContext";
import type { MutationTransactionContext } from "@confect/server/MutationTransactionContext";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { TransactionLimits } from "convex/server";
import { ConvexError } from "convex/values";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { vi } from "vitest";

type NativeCall = (
  ref: Parameters<GenericQueryCtx<GenericDataModel>["runQuery"]>[0],
  args?: DefaultFunctionArgs,
  options?: QueryTransactionContext.Options,
) => Promise<string>;

class NotFound extends Schema.TaggedError<
  NotFound,
  { readonly brand: unique symbol }
>()("NotFound", {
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

describe("QueryTransactionContext", () => {
  it("exports a distinct nominal service and native limit types", () => {
    expect(BarrelControls.QueryTransactionContext).toBe(
      QueryTransactionContext.QueryTransactionContext,
    );
    expectTypeOf<QueryTransactionContext.TransactionLimits>().toEqualTypeOf<TransactionLimits>();
    expectTypeOf<QueryTransactionContext.QueryTransactionContext>().not.toExtend<MutationTransactionContext>();
    expectTypeOf<MutationTransactionContext>().not.toExtend<QueryTransactionContext.QueryTransactionContext>();
  });

  it.effect(
    "invokes lazily with codecs, unchanged options, and the original context receiver",
    () =>
      Effect.gen(function* () {
        const runQuery = vi.fn<NativeCall>().mockResolvedValue("2");
        const ctx = { runQuery };
        const layer = QueryTransactionContext.layer(ctx);
        expect(runQuery).not.toHaveBeenCalled();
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
        expect(runQuery).not.toHaveBeenCalled();
        const first = yield* operation;
        expect(first).toBe(2);
        const second = yield* operation;
        expect(second).toBe(2);
        expect(runQuery).toHaveBeenCalledTimes(2);
        expect(runQuery).toHaveBeenCalledWith(
          Ref.getFunctionReference(ref),
          { count: "1" },
          options,
        );
        for (const [i, call] of runQuery.mock.calls.entries()) {
          expect(call[2]).toBe(options);
          expect(runQuery.mock.contexts[i]).toBe(ctx);
        }
        expect(args).toEqual({ count: 1 });
        expect(options).toEqual({ transactionLimits: {} });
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
      }),
  );

  it.effect(
    "preserves declared failures and schema errors without converting unknown defects",
    () =>
      Effect.gen(function* () {
        const defect = new Error("offline");
        const runQuery = vi
          .fn<NativeCall>()
          .mockRejectedValueOnce(
            new ConvexError({ _tag: "NotFound", id: "abc" }),
          )
          .mockResolvedValueOnce("invalid")
          .mockRejectedValueOnce(defect);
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
        expect(declared).toEqual(NotFound.make({ id: "abc" }));
        const invalidResult = yield* Effect.flip(
          controls.runQuery(ref, { count: 1 }, {}),
        );
        expect(invalidResult).toBeInstanceOf(Schema.SchemaError);
        const unexpected = yield* controls
          .runQuery(ref, { count: 1 }, {})
          .pipe(Effect.catchDefect(Effect.succeed));
        expect(unexpected).toBe(defect);
        const invalidArgs = yield* Effect.flip(
          controls.runQuery(ref, { count: Number.NaN }, {}),
        );
        expect(invalidArgs).toBeInstanceOf(Schema.SchemaError);
        expect(runQuery).toHaveBeenCalledTimes(3);
      }),
  );
});
