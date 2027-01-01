import { Assert, Spy, Test } from "effect/testing";
import { FunctionSpec, Ref } from "@confect/core";
import * as QueryPatch from "@confect/js/QueryPatch";
import type { OptimisticLocalStore } from "convex/browser";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const query = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "count",
    args: () => ({
      revision: Schema.Union([Schema.BigInt, Schema.String]),
      limit: Schema.FiniteFromString,
    }),
    returns: () => Schema.FiniteFromString,
  }),
);

const store = () => ({
  getQuery: () => undefined,
  getAllQueries: () => [
    { args: { limit: "10", revision: 1n }, value: "3" },
    { args: { limit: "10", revision: "1" }, value: "7" },
    { args: { limit: "20", revision: 1n }, value: undefined },
  ],
  setQuery: Spy.make<Parameters<OptimisticLocalStore["setQuery"]>>(),
});
export default Test.root("QueryPatch")(function* () {
  yield* Test.fn(
    "composes decoded changes in order without conflating keys or creating entries",
  )(() => {
    const local = store();
    const patch = QueryPatch.make(
      query,
      { revision: 1n, limit: 10 },
      (n) => n + 1,
    );
    const all = QueryPatch.forAllArgs(query, (n, { limit }) => n * limit);
    const result = QueryPatch.apply(local, () => [patch, all]);
    Assert.strictEquals(Result.isSuccess(result), true);
    const ref = Ref.getFunctionReference(query);
    Assert.equals(Spy.args(local.setQuery), [
      [ref, { limit: "10", revision: 1n }, "40"],
      [ref, { limit: "10", revision: "1" }, "70"],
    ]);
  });

  yield* Test.fn(
    "skips the entire prediction when a later entry fails to encode",
  )(() => {
    const local = store();
    const result = QueryPatch.apply(local, () => [
      QueryPatch.forAllArgs(query, (n, { revision }) =>
        revision === 1n ? n + 1 : Number.NaN,
      ),
    ]);
    Assert.strictEquals(Result.isFailure(result), true);
    Assert.strictEquals(Spy.calls(local.setQuery).length, 0);
  });

  yield* Test.fn(
    "contains callback exceptions on both initial application and replay",
  )(() => {
    const local = store();
    const broken = QueryPatch.forAllArgs(query, () => {
      throw new RangeError("Missing item");
    });
    const fail = QueryPatch.apply(local, () => [broken]);
    const replay = QueryPatch.apply(local, () => [broken]);
    Assert.strictEquals(Result.isFailure(fail), true);
    Assert.strictEquals(Result.isFailure(replay), true);
    Assert.strictEquals(Spy.calls(local.setQuery).length, 0);
  });
});
