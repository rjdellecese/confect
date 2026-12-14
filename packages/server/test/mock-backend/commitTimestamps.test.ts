import { CommitTimestamp, FunctionSpec, GroupSpec } from "@confect/core";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { CommitTsPlaceholder } from "convex/values";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import refs from "./fixtures/confect/_generated/refs";
import { FunctionImpl } from "./fixtures/confect/_generated/server";
import { TransactionMetadata } from "./fixtures/confect/_generated/services";
import * as TestConfect from "./TestConfect";

const functions = refs.public.groups.commitTimestamps;

const readCommitTimestamp = () =>
  Effect.flatMap(
    TransactionMetadata,
    (transaction) => transaction.commitTimestamp,
  );

describe("commit timestamps", () => {
  it("lets mutation handlers, but not query handlers, read the placeholder", () => {
    const spec = GroupSpec.make()
      .addFunction(
        FunctionSpec.publicMutation({
          name: "write",
          returns: () => CommitTimestamp.CommitTimestamp,
        }),
      )
      .addFunction(
        FunctionSpec.publicQuery({
          name: "read",
          returns: () => CommitTimestamp.CommitTimestamp,
        }),
      );

    const write = FunctionImpl.make(spec, "write", readCommitTimestamp);
    const read = FunctionImpl.make(
      spec,
      "read",
      // @ts-expect-error Queries cannot provide the mutation-only requirement of commitTimestamp.
      // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
      readCommitTimestamp,
    );

    expect(Layer.isLayer(write)).toBe(true);
    expect(Layer.isLayer(read)).toBe(true);
  });
});

it.layer(TestConfect.layer, { buildPerTest: true })(
  "commit timestamps across a transaction",
  (test) => {
    test.effect(
      "keeps the placeholder through writes, read-backs, and nested calls, then resolves it at commit",
      () =>
        Effect.gen(function* () {
          const c = yield* TestConfect.TestConfect;

          const first = yield* c.mutation(functions.record, { label: "first" });
          const second = yield* c.mutation(functions.record, {
            label: "second",
          });
          const documents = yield* c.query(functions.list, {});

          expectTypeOf(first.committedAt).toEqualTypeOf<
            bigint | CommitTsPlaceholder
          >();
          expectTypeOf(first.nested).toEqualTypeOf<
            bigint | CommitTsPlaceholder
          >();
          expect(first.pendingWhileRunning).toBe(true);
          expect(first.committedAt).toBeTypeOf("bigint");
          expect(first.nested).toBe(first.committedAt);
          expect(second.pendingWhileRunning).toBe(true);
          expect(second.committedAt).toBeTypeOf("bigint");
          expect(second.committedAt > first.committedAt).toBe(true);
          expect(
            Array.map(documents, ({ label, committedAt }) => ({
              label,
              committedAt,
            })),
          ).toEqual([
            { label: "first (patched)", committedAt: first.committedAt },
            { label: "first (nested)", committedAt: first.committedAt },
            { label: "second (patched)", committedAt: second.committedAt },
            { label: "second (nested)", committedAt: second.committedAt },
          ]);
        }),
    );
  },
);
