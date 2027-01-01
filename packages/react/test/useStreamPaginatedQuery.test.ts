import { FunctionSpec, Ref } from "@confect/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { useQueries } from "convex/react";
import { ConvexError } from "convex/values";
import * as Schema from "effect/Schema";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type * as StreamPagination from "@confect/react/StreamPagination";
import { createRequire } from "node:module";
import * as Effect from "effect/Effect";
import { Assert, Test, Spy } from "effect/testing";
import assert from "node:assert/strict";
import type * as ConvexMocks from "./convexMocks";

const Item = Schema.Struct({ value: Schema.FiniteFromString });

const list = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "list",
    item: () => Item,
  }),
);

const listWithArgs = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "listWithArgs",
    args: () => ({ count: Schema.FiniteFromString }),
    item: () => Item,
  }),
);

class Boom extends Schema.TaggedError<Boom>()("Boom", {
  reason: Schema.String,
}) {}

const listOrFail = Ref.make(
  "notes",
  FunctionSpec.publicPaginatedQuery({
    name: "listOrFail",
    item: () => Item,
    error: () => Boom,
  }),
);

/**
 * The mock serves each subscribed page from `responses`, keyed by the page's
 * `paginationOpts`—so tests observe exactly which page ranges the hook
 * subscribes, and control when each loads.
 */
const responses = new Map<string, unknown>();

const encodeJson = Schema.Unknown.pipe(
  Schema.fromJsonString,
  Schema.encodeResult,
);

const respond = (
  paginationOpts: StreamPagination.PageRequest,
  result: StreamPagination.PageResult | Error,
) => {
  responses.set(encodeJson(paginationOpts).pipe(Result.getOrThrow), result);
};

const subscribedOpts = () =>
  Array.map(
    Record.values(Assert.present(Spy.args(useQueriesMock).at(-1))[0]),
    (request) => request.args.paginationOpts,
  );

/**
 * Snapshot `result.current` without TypeScript carrying narrowing from an
 * earlier `assert` across an `act`/`rerender` (the property access itself stays
 * narrowed otherwise).
 */
const current = <A>(result: { readonly current: A }): A => result.current;

/**
 * Respond to the initial growing page and its pinned twin so the hook settles
 * at one pinned first page (the state every loaded page reaches).
 */
const respondFirstPage = (result: StreamPagination.PageResult) => {
  respond({ numItems: 2, cursor: null }, result);
  respond({ numItems: 2, cursor: null, endCursor: "c0" }, result);
};

const useQueriesMock = Spy.make<typeof useQueries>((queries) =>
  Record.map(queries, (request) =>
    responses.get(
      encodeJson(request.args.paginationOpts).pipe(Result.getOrThrow),
    ),
  ),
);
const { mockConvexReact } = createRequire(import.meta.url)(
  "./convexMocks.ts",
) as typeof ConvexMocks;
mockConvexReact({ useQueries: useQueriesMock });
const { useStreamPaginatedQuery } = await import("@confect/react");

export default Test.root("useStreamPaginatedQuery")(function* () {
  yield* Test.beforeEach(
    Effect.sync(() => {
      responses.clear();
      Spy.clear(useQueriesMock);
    }),
  );
  yield* Test.afterEach(Effect.sync(cleanup));
  yield* Test.suite("useStreamPaginatedQuery")(function* () {
    yield* Test.fn(
      "pins the first page to its range once loaded, decoding its items",
    )(() => {
      respond(
        { numItems: 2, cursor: null },
        {
          page: [{ value: "1" }, { value: "2" }],
          isDone: false,
          continueCursor: "c0",
        },
      );

      const { result, rerender } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
      );

      // The loaded growing page pins itself to the range it just served, so
      // it stops being a sliding window; it keeps rendering while the pinned
      // twin loads.
      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null },
        { numItems: 2, cursor: null, endCursor: "c0" },
      ]);
      const whilePinning = current(result);
      Assert.ok(whilePinning._tag === "LoadingMore");
      Assert.equals(whilePinning.results, [{ value: 1 }, { value: 2 }]);

      respond(
        { numItems: 2, cursor: null, endCursor: "c0" },
        {
          page: [{ value: "1" }, { value: "2" }],
          isDone: false,
          continueCursor: "c0",
        },
      );
      rerender();

      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null, endCursor: "c0" },
      ]);
      const pinned = current(result);
      Assert.ok(pinned._tag === "CanLoadMore");
      Assert.equals(pinned.results, [{ value: 1 }, { value: 2 }]);
    });

    yield* Test.fn("encodes user args into every page subscription")(() => {
      renderHook(() =>
        useStreamPaginatedQuery(
          listWithArgs,
          { count: 42 },
          { initialNumItems: 2 },
        ),
      );

      const request = Record.values(
        Assert.present(Spy.args(useQueriesMock).at(-1))[0],
      )[0];
      Assert.equals(request.args, {
        count: "42",
        paginationOpts: { numItems: 2, cursor: null },
      });
    });

    yield* Test.fn(
      "is LoadingFirstPage until the first page loads, and when skipped",
    )(() => {
      const { result } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
      );
      Assert.ok(result.current._tag === "LoadingFirstPage");
      Assert.isFalse(result.current.skipped);

      const { result: skipped } = renderHook(() =>
        useStreamPaginatedQuery(list, "skip", { initialNumItems: 2 }),
      );
      Assert.ok(skipped.current._tag === "LoadingFirstPage");
      Assert.isTrue(skipped.current.skipped);
      Assert.equals(subscribedOpts(), []);
    });

    yield* Test.fn(
      "loadMore appends a growing page after the pinned last page",
    )(() => {
      respondFirstPage({
        page: [{ value: "1" }, { value: "2" }],
        isDone: false,
        continueCursor: "c0",
      });

      const { result, rerender } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
      );
      rerender();
      Assert.ok(current(result)._tag === "CanLoadMore");
      act(() => {
        const canLoadMore = current(result);
        Assert.ok(canLoadMore._tag === "CanLoadMore");
        canLoadMore.loadMore(2);
      });

      // The last page is already pinned, so loading more just appends a new
      // growing page after it.
      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null, endCursor: "c0" },
        { numItems: 2, cursor: "c0" },
      ]);
      const whileLoading = current(result);
      Assert.ok(whileLoading._tag === "LoadingMore");
      Assert.equals(whileLoading.results, [{ value: 1 }, { value: 2 }]);

      respond(
        { numItems: 2, cursor: "c0" },
        { page: [{ value: "3" }], isDone: true, continueCursor: "c1" },
      );
      rerender();
      // The exhausted page pins itself too; once its twin loads, the list
      // settles.
      respond(
        { numItems: 2, cursor: "c0", endCursor: "c1" },
        { page: [{ value: "3" }], isDone: true, continueCursor: "c1" },
      );
      rerender();

      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null, endCursor: "c0" },
        { numItems: 2, cursor: "c0", endCursor: "c1" },
      ]);
      const afterSwap = current(result);
      Assert.ok(afterSwap._tag === "Exhausted");
      Assert.equals(afterSwap.results, [
        { value: 1 },
        { value: 2 },
        { value: 3 },
      ]);
    });

    yield* Test.fn("splits a page the server recommends splitting")(() => {
      respond(
        { numItems: 2, cursor: null },
        {
          page: [{ value: "1" }, { value: "2" }, { value: "3" }],
          isDone: false,
          continueCursor: "c0",
          pageStatus: "SplitRecommended",
          splitCursor: "s",
        },
      );

      const { result, rerender } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
      );

      // The overgrown page keeps rendering while its two halves load; the
      // second half keeps the page's growing tail (no endCursor).
      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null },
        { numItems: 2, cursor: null, endCursor: "s" },
        { numItems: 2, cursor: "s" },
      ]);
      const whileSplitting = current(result);
      Assert.ok(whileSplitting._tag === "LoadingMore");
      Assert.equals(whileSplitting.results, [
        { value: 1 },
        { value: 2 },
        { value: 3 },
      ]);

      respond(
        { numItems: 2, cursor: null, endCursor: "s" },
        { page: [{ value: "1" }], isDone: false, continueCursor: "s" },
      );
      respond(
        { numItems: 2, cursor: "s" },
        {
          page: [{ value: "2" }, { value: "3" }],
          isDone: false,
          continueCursor: "c0",
        },
      );
      rerender();
      // The swapped-in growing half pins itself like any loaded page.
      respond(
        { numItems: 2, cursor: "s", endCursor: "c0" },
        {
          page: [{ value: "2" }, { value: "3" }],
          isDone: false,
          continueCursor: "c0",
        },
      );
      rerender();

      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null, endCursor: "s" },
        { numItems: 2, cursor: "s", endCursor: "c0" },
      ]);
      const afterSplit = current(result);
      Assert.ok(afterSplit._tag === "CanLoadMore");
      Assert.equals(afterSplit.results, [
        { value: 1 },
        { value: 2 },
        { value: 3 },
      ]);
    });

    yield* Test.fn("forwards read budgets to every growing page")(() => {
      const budget = { maximumRowsRead: 50, maximumBytesRead: 4096 };
      respond(
        { numItems: 2, cursor: null, ...budget },
        {
          page: [{ value: "1" }, { value: "2" }],
          isDone: false,
          continueCursor: "c0",
        },
      );
      respond(
        { numItems: 2, cursor: null, ...budget, endCursor: "c0" },
        {
          page: [{ value: "1" }, { value: "2" }],
          isDone: false,
          continueCursor: "c0",
        },
      );

      const { result, rerender } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2, ...budget }),
      );
      rerender();

      // Every page carries the budgets: the first page, the pinned twin it
      // is replaced by (a pinned range can still grow past a budget), and
      // each page `loadMore` appends.
      const canLoadMore = current(result);
      Assert.ok(canLoadMore._tag === "CanLoadMore");
      act(() => {
        canLoadMore.loadMore(2);
      });
      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null, ...budget, endCursor: "c0" },
        { numItems: 2, cursor: "c0", ...budget },
      ]);
    });

    yield* Test.fn(
      "truncates before a page the server could not fetch in full",
    )(() => {
      respond(
        { numItems: 2, cursor: null },
        {
          page: [{ value: "1" }],
          isDone: false,
          continueCursor: "c0",
          pageStatus: "SplitRequired",
          splitCursor: "s",
        },
      );

      const { result } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
      );

      // The incomplete page's items are withheld while its halves load; the
      // second half keeps the growing tail rather than pinning at the
      // truncation point, so no range is orphaned.
      Assert.ok(result.current._tag === "LoadingFirstPage");
      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null },
        { numItems: 2, cursor: null, endCursor: "s" },
        { numItems: 2, cursor: "s" },
      ]);
    });

    yield* Test.fn(
      "returns a decoded typed error as Failure with the loaded pages",
    )(() => {
      respondFirstPage({
        page: [{ value: "1" }],
        isDone: false,
        continueCursor: "c0",
      });

      const { result, rerender } = renderHook(() =>
        useStreamPaginatedQuery(listOrFail, {}, { initialNumItems: 2 }),
      );
      rerender();
      act(() => {
        const canLoadMore = current(result);
        Assert.ok(canLoadMore._tag === "CanLoadMore");
        canLoadMore.loadMore(2);
      });
      respond(
        { numItems: 2, cursor: "c0" },
        new ConvexError({ _tag: "Boom", reason: "nope" }),
      );
      rerender();

      Assert.ok(result.current._tag === "Failure");
      Assert.instanceOf(result.current.error, Boom);
      Assert.strictEquals(result.current.error.reason, "nope");
      Assert.equals(result.current.results, [{ value: 1 }]);
    });

    yield* Test.fn("throws unknown errors")(() => {
      respond({ numItems: 2, cursor: null }, new Error("boom"));

      assert.throws(
        () =>
          renderHook(() =>
            useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
          ),
        /boom/,
      );
    });

    yield* Test.fn("resets pagination when a cursor becomes invalid")(() => {
      respondFirstPage({
        page: [{ value: "1" }, { value: "2" }],
        isDone: false,
        continueCursor: "c0",
      });

      const { result, rerender } = renderHook(() =>
        useStreamPaginatedQuery(list, {}, { initialNumItems: 2 }),
      );
      rerender();
      act(() => {
        const canLoadMore = current(result);
        Assert.ok(canLoadMore._tag === "CanLoadMore");
        canLoadMore.loadMore(2);
      });
      respond(
        { numItems: 2, cursor: "c0" },
        new ConvexError({ paginationError: "InvalidCursor" }),
      );
      rerender();

      // Back to a first page reloading from the start; both its cached
      // results arrive immediately, so it settles pinned within the render.
      Assert.equals(subscribedOpts(), [
        { numItems: 2, cursor: null, endCursor: "c0" },
      ]);
      Assert.ok(current(result)._tag === "CanLoadMore");
      Assert.equals(current(result).results, [{ value: 1 }, { value: 2 }]);
    });
  });
});
