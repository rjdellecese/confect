import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";
import { CommitTimestamp, FunctionSpec, GroupSpec } from "@confect/core";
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

export default Test.root("commitTimestamps")(function* () {
  yield* Test.suite("commit timestamps")(function* () {
    yield* Test.fn(
      "lets mutation handlers, but not query handlers, read the placeholder",
    )(() => {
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

      Assert.strictEquals(Layer.isLayer(write), true);
      Assert.strictEquals(Layer.isLayer(read), true);
    });
  });

  yield* Test.suite({
    label: "commit timestamps across a transaction",
    layer: TestConfect.layer,
  })(function* () {
    yield* Test.test(
      "keeps the placeholder through writes, read-backs, and nested calls, then resolves it at commit",
    )(function* () {
      const c = yield* TestConfect.TestConfect;

      const first = yield* c.mutation(functions.record, { label: "first" });
      const second = yield* c.mutation(functions.record, {
        label: "second",
      });
      const documents = yield* c.query(functions.list, {});

      expectTypeOf(first.committedAt).toEqualTypeOf<
        bigint | CommitTsPlaceholder
      >();
      expectTypeOf(first.nested).toEqualTypeOf<bigint | CommitTsPlaceholder>();
      Assert.strictEquals(first.pendingWhileRunning, true);
      Assert.strictEquals(typeof first.committedAt, "bigint");
      Assert.strictEquals(first.nested, first.committedAt);
      Assert.strictEquals(second.pendingWhileRunning, true);
      Assert.strictEquals(typeof second.committedAt, "bigint");
      Assert.strictEquals(second.committedAt > first.committedAt, true);
      Assert.equals(
        Array.map(documents, ({ label, committedAt }) => ({
          label,
          committedAt,
        })),
        [
          { label: "first (patched)", committedAt: first.committedAt },
          { label: "first (nested)", committedAt: first.committedAt },
          { label: "second (patched)", committedAt: second.committedAt },
          { label: "second (nested)", committedAt: second.committedAt },
        ],
      );
    });
  });
});
