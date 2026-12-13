import { FunctionSpec, Ref } from "@confect/core";
import * as QueryPatch from "@confect/js/QueryPatch";
import { expect, test } from "@effect/vitest";
import type { OptimisticLocalStore } from "convex/browser";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { vi } from "vitest";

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
  getAllQueries: vi
    .fn<OptimisticLocalStore["getAllQueries"]>()
    .mockReturnValue([
      { args: { limit: "10", revision: 1n }, value: "3" },
      { args: { limit: "10", revision: "1" }, value: "7" },
      { args: { limit: "20", revision: 1n }, value: undefined },
    ]),
  setQuery: vi.fn<OptimisticLocalStore["setQuery"]>(),
});

test("composes decoded changes in order without conflating keys or creating entries", () => {
  const local = store();
  const patch = QueryPatch.make(
    query,
    { revision: 1n, limit: 10 },
    (n) => n + 1,
  );
  const all = QueryPatch.forAllArgs(query, (n, { limit }) => n * limit);
  const result = QueryPatch.apply(local, () => [patch, all]);
  expect(Result.isSuccess(result)).toBe(true);
  const ref = Ref.getFunctionReference(query);
  expect(local.setQuery.mock.calls).toEqual([
    [ref, { limit: "10", revision: 1n }, "40"],
    [ref, { limit: "10", revision: "1" }, "70"],
  ]);
});

test("skips the entire prediction when a later entry fails to encode", () => {
  const local = store();
  const result = QueryPatch.apply(local, () => [
    QueryPatch.forAllArgs(query, (n, { revision }) =>
      revision === 1n ? n + 1 : Number.NaN,
    ),
  ]);
  expect(Result.isFailure(result)).toBe(true);
  expect(local.setQuery).not.toHaveBeenCalled();
});

test("contains callback exceptions on both initial application and replay", () => {
  const local = store();
  const broken = QueryPatch.forAllArgs(query, () => {
    throw new RangeError("Missing item");
  });
  const fail = QueryPatch.apply(local, () => [broken]);
  const replay = QueryPatch.apply(local, () => [broken]);
  expect(Result.isFailure(fail)).toBe(true);
  expect(Result.isFailure(replay)).toBe(true);
  expect(local.setQuery).not.toHaveBeenCalled();
});
