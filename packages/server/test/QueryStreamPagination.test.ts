import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { partialDeepStrictEqual } from "node:assert/strict";
import * as RuntimeMarker from "./RuntimeMarker";
import * as Pagination from "@confect/server/QueryStreamPagination";
import * as Key from "@confect/server/QueryStreamKey";
import * as Layout from "@confect/server/QueryStreamKeyLayout";
import * as Array from "effect/Array";
import type * as Chunk from "effect/Chunk";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

const layout = Result.getOrThrow(Layout.fromIndex(["_id"]));
const key = (value: number) => Result.getOrThrow(Key.complete(layout, [value]));
const request = (
  numItems = 2,
  range: Pagination.Range = Pagination.Range.Unpinned(),
): Pagination.ScanRequest => {
  const parsed = Result.getOrThrow(
    Pagination.parseRequest(numItems, Pagination.Start.Beginning(), range),
  );
  Assert.ok(parsed._tag === "Scan");
  return parsed;
};
const scan = (
  req: Pagination.ScanRequest,
  values: ReadonlyArray<number>,
  filtered = false,
) =>
  Array.reduce(values, Pagination.initial<number>(), (state, value) =>
    Pagination.record(
      req,
      state,
      filtered ? Option.none() : Option.some(value),
      key(value),
      false,
    ),
  );

export default Test.root("QueryStreamPagination")(function* () {
  yield* Test.suite("QueryStreamPagination")(function* () {
    yield* Test.fn("requires progress in each stopped variant")(() => {
      type Stopped = Extract<
        Pagination.QueryStreamPagination<number>,
        { readonly _tag: "ItemLimit" | "ReadLimit" }
      >;
      expectTypeOf<Stopped["progress"]>().toEqualTypeOf<
        Chunk.NonEmptyChunk<Key.Complete>
      >();
      expectTypeOf<{
        readonly _tag: "After";
        readonly cursor: string;
      }>().not.toExtend<Pagination.Start>();
      expectTypeOf<{
        readonly _tag: "After";
        readonly key: Key.Complete;
      }>().not.toExtend<Pagination.Start>();
    });

    for (const numItems of [-1, 1.5, Number.NaN, Infinity]) {
      yield* Test.fn(`rejects invalid page size ${numItems}`)(() => {
        const parsed = Pagination.parseRequest(
          numItems,
          Pagination.Start.Beginning(),
          Pagination.Range.Unpinned(),
        );
        Assert.instanceOf(
          parsed.pipe(Result.flip, Result.getOrThrow),
          Pagination.InvalidPageSizeError,
        );
      });
    }

    yield* Test.fn(
      "parses zero-sized continuation requests without manufacturing an initial cursor",
    )(() => {
      Assert.equals(
        Result.getOrThrow(
          Pagination.parseRequest(
            0,
            Pagination.Start.After({ cursor: "original", key: key(1) }),
            Pagination.Range.Unpinned(),
          ),
        ),
        { _tag: "Unchanged", cursor: "original" },
      );
      const initial = Pagination.parseRequest(
        0,
        Pagination.Start.Beginning(),
        Pagination.Range.Unpinned(),
      );
      Assert.instanceOf(
        initial.pipe(Result.flip, Result.getOrThrow),
        Pagination.EmptyInitialPageError,
      );
    });

    yield* Test.fn("distinguishes item-limit progress from exhaustion")(() => {
      const req = request();
      partialDeepStrictEqual(
        Result.getOrThrow(Pagination.finish(req, scan(req, [1]), false)),
        { _tag: "Done", page: [1] },
      );
      const stopped = scan(req, [1, 2, 3, 4, 5]);
      Assert.strictEquals(stopped._tag, "ItemLimit");
      Assert.equals(Result.getOrThrow(Pagination.finish(req, stopped, false)), {
        _tag: "Continue",
        page: [1, 2],
        key: key(2),
      });
    });

    yield* Test.fn("reads pinned ranges past the requested item count")(() => {
      for (const range of [
        Pagination.Range.ThroughKey({ key: key(9) }),
        Pagination.Range.ThroughEnd(),
      ]) {
        const req = request(2, range);
        const state = scan(req, [1, 2, 3, 4]);
        Assert.strictEquals(state._tag, "Reading");
        Assert.equals(Result.getOrThrow(Pagination.finish(req, state, false)), {
          _tag: "SplitRecommended",
          page: [1, 2, 3, 4],
          splitKey: key(2),
          continuation:
            range._tag === "ThroughKey"
              ? { _tag: "Key", key: key(9) }
              : { _tag: "End" },
        });
      }
    });

    yield* Test.fn(
      "requires safe progress and an interior split when a budget stops a page",
    )(() => {
      const req = request();
      const empty = Pagination.finish(req, Pagination.initial(), true);
      Assert.strictEquals(
        empty.pipe(Result.flip, Result.getOrThrow).reason,
        "NoProgress",
      );
      const pinned = request(2, Pagination.Range.ThroughKey({ key: key(1) }));
      const boundary = Pagination.finish(pinned, scan(pinned, [1]), true);
      Assert.strictEquals(
        boundary.pipe(Result.flip, Result.getOrThrow).reason,
        "NoInteriorSplit",
      );
      Assert.equals(
        Result.getOrThrow(Pagination.finish(req, scan(req, [1], true), true)),
        {
          _tag: "SplitRequired",
          page: [],
          continuation: { _tag: "Key", key: key(1) },
          splitKey: key(1),
        },
      );
    });

    yield* Test.fn("gives read limits precedence over item limits")(() => {
      const req = request(1);
      const state = Pagination.record(
        req,
        Pagination.initial(),
        Option.some(1),
        key(1),
        true,
      );
      Assert.strictEquals(state._tag, "ReadLimit");
      Assert.strictEquals(
        Result.getOrThrow(Pagination.finish(req, state, false))._tag,
        "SplitRequired",
      );
    });
  });

  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof Pagination>(
      "QueryStreamPagination",
    );
    yield* RuntimeMarker.verify({
      original: Pagination.InvalidPageSizeError,
      copy: copy.InvalidPageSizeError,
      typeId: "~@confect/server/QueryStreamPagination/InvalidPageSizeError",
      fields: { numItems: -1 },
      wire: { _tag: "InvalidPageSizeError", numItems: -1 },
    });
    yield* RuntimeMarker.verify({
      original: Pagination.EmptyInitialPageError,
      copy: copy.EmptyInitialPageError,
      typeId: "~@confect/server/QueryStreamPagination/EmptyInitialPageError",
      fields: {},
      wire: { _tag: "EmptyInitialPageError" },
    });
    yield* RuntimeMarker.verify({
      original: Pagination.UnsafePageBoundaryError,
      copy: copy.UnsafePageBoundaryError,
      typeId: "~@confect/server/QueryStreamPagination/UnsafePageBoundaryError",
      fields: { reason: "NoProgress" },
      wire: { _tag: "UnsafePageBoundaryError", reason: "NoProgress" },
    });
  });
});
