import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { FunctionSpec, Ref } from "@confect/core";
import { MutationTransactionContext as BarrelControls } from "@confect/server";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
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
import { vi } from "vitest";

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

describe("MutationTransactionContext", () => {
  it("exports the same service through the barrel and native option types", () => {
    expect(BarrelControls.MutationTransactionContext).toBe(
      MutationTransactionContext.MutationTransactionContext,
    );
    expectTypeOf<MutationTransactionContext.TransactionLimits>().toEqualTypeOf<TransactionLimits>();
    expectTypeOf<MutationTransactionContext.QueryOptions>().toEqualTypeOf<AdvancedRunQueryOptions>();
  });

  it.effect(
    "runs queries and mutations lazily with codecs and the original receiver and options",
    () => {
      const runQuery = vi.fn<NativeCall>().mockResolvedValue("2");
      const runMutation = vi.fn<NativeCall>().mockResolvedValue("3");
      const commitTs = new CommitTsPlaceholder();
      const ctx = { runQuery, runMutation, db: { vars: { commitTs } } };
      const layer = MutationTransactionContext.layer(ctx);
      expect(runQuery).not.toHaveBeenCalled();
      expect(runMutation).not.toHaveBeenCalled();
      return Effect.gen(function* () {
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
        const mutation = controls.runMutation(
          mutationRef,
          args,
          mutationOptions,
        );
        expectTypeOf(query).toEqualTypeOf<
          Effect.Effect<number, NotFound | Schema.SchemaError>
        >();
        expectTypeOf(mutation).toEqualTypeOf<
          Effect.Effect<number, NotFound | Schema.SchemaError>
        >();
        expect(runQuery).not.toHaveBeenCalled();
        expect(runMutation).not.toHaveBeenCalled();
        const queryResult = yield* query;
        expect(queryResult).toBe(2);
        const mutationResult = yield* mutation;
        expect(mutationResult).toBe(3);
        const queryResult2 = yield* query;
        expect(queryResult2).toBe(2);
        const mutationResult2 = yield* mutation;
        expect(mutationResult2).toBe(3);
        expect(runQuery).toHaveBeenCalledWith(
          Ref.getFunctionReference(queryRef),
          { count: "1" },
          queryOptions,
        );
        expect(runMutation).toHaveBeenCalledWith(
          Ref.getFunctionReference(mutationRef),
          { count: "1" },
          mutationOptions,
        );
        expect(runQuery.mock.calls[0]?.[2]).toBe(queryOptions);
        expect(runMutation.mock.calls[0]?.[2]).toBe(mutationOptions);
        expect(runQuery.mock.contexts).toEqual([ctx, ctx]);
        expect(runMutation.mock.contexts).toEqual([ctx, ctx]);
        expect(args).toEqual({ count: 1 });
        expect(queryOptions).toEqual({
          transactionLimits: {},
          useStaleSnapshot: false,
        });
        expect(mutationOptions).toEqual({ transactionLimits: {} });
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
    },
  );

  it.effect(
    "reads the invocation's commit timestamp placeholder lazily on every execution",
    () => {
      const commitTs = new CommitTsPlaceholder();
      const read = vi.fn<() => CommitTsPlaceholder>(() => commitTs);
      const vars = {
        get commitTs() {
          return read();
        },
      };
      const layer = MutationTransactionContext.layer({
        runQuery: () => expect.unreachable("Unexpected runQuery call"),
        runMutation: () => expect.unreachable("Unexpected runMutation call"),
        db: { vars },
      });
      expect(read).not.toHaveBeenCalled();
      return Effect.gen(function* () {
        const services = yield* Layer.build(layer);
        const controls = Context.get(
          services,
          MutationTransactionContext.MutationTransactionContext,
        );
        const getCommitTs = controls.getCommitTs();
        expectTypeOf(getCommitTs).toEqualTypeOf<
          Effect.Effect<CommitTsPlaceholder>
        >();
        expect(read).not.toHaveBeenCalled();
        const first = yield* getCommitTs;
        expect(first).toBe(commitTs);
        const second = yield* getCommitTs;
        expect(second).toBe(commitTs);
        expect(read).toHaveBeenCalledTimes(2);
      });
    },
  );

  it.effect.each(["query", "mutation"] as const)(
    "preserves declared errors, codec failures, and defects for %s",
    (kind) => {
      const defect = new Error("offline");
      const native = vi
        .fn<NativeCall>()
        .mockRejectedValueOnce(new ConvexError({ _tag: "NotFound", id: "abc" }))
        .mockResolvedValueOnce("invalid")
        .mockRejectedValueOnce(defect);
      return Effect.gen(function* () {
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
        expect(flipResult).toEqual(NotFound.make({ id: "abc" }));
        const flipResult2 = yield* Effect.flip(run(1));
        expect(flipResult2).toBeInstanceOf(Schema.SchemaError);
        const pipeResult = yield* run(1).pipe(
          Effect.catchDefect(Effect.succeed),
        );
        expect(pipeResult).toBe(defect);
        const flipResult3 = yield* Effect.flip(run(Number.NaN));
        expect(flipResult3).toBeInstanceOf(Schema.SchemaError);
        expect(native).toHaveBeenCalledTimes(3);
      });
    },
  );
});
