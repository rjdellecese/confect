import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as RuntimeMarker from "./RuntimeMarker";
import * as QueryStreamIndexPrefix from "@confect/server/QueryStreamIndexPrefix";
import * as QueryStreamKey from "@confect/server/QueryStreamKey";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import * as Array from "effect/Array";
import * as Result from "effect/Result";

const fieldPaths = ["category", "score", "_id"] as const;
const layout = Result.getOrThrow(QueryStreamKeyLayout.fromIndex(["score"]));

export default Test.root("QueryStreamIndexPrefix")(function* () {
  yield* Test.suite("QueryStreamIndexPrefix")(function* () {
    yield* Test.fn("distinguishes index coordinates from stream keys")(() => {
      expectTypeOf<QueryStreamIndexPrefix.QueryStreamIndexPrefix>().not.toExtend<QueryStreamKey.QueryStreamKey>();
      expectTypeOf<QueryStreamKey.Prefix>().not.toExtend<QueryStreamIndexPrefix.QueryStreamIndexPrefix>();
      expectTypeOf<QueryStreamKey.Complete>().not.toExtend<QueryStreamIndexPrefix.QueryStreamIndexPrefix>();
    });

    yield* Test.fn("pairs values with the supplied field paths in order")(
      () => {
        for (const [keyValues, indexEntries] of [
          [[], []],
          [["a"], [["category", "a"]]],
          [
            ["a", undefined],
            [
              ["category", "a"],
              ["score", undefined],
            ],
          ],
          [
            ["a", 3, "id"],
            [
              ["category", "a"],
              ["score", 3],
              ["_id", "id"],
            ],
          ],
        ] as const) {
          const prefix = Result.getOrThrow(
            QueryStreamIndexPrefix.make(fieldPaths, keyValues),
          );
          Assert.equals(QueryStreamIndexPrefix.entries(prefix), indexEntries);
          Assert.equals(QueryStreamIndexPrefix.keyValues(prefix), keyValues);
        }
        Assert.equals(
          QueryStreamIndexPrefix.make([], []).pipe(
            Result.getOrThrow,
            QueryStreamIndexPrefix.entries,
          ),
          [],
        );
      },
    );

    yield* Test.fn("rejects excess values instead of dropping them")(() => {
      Assert.equals(
        QueryStreamIndexPrefix.make(["score"], [3, "id"]),
        Result.fail(
          QueryStreamIndexPrefix.IndexPrefixWidthMismatchError.make({
            width: 1,
            actual: 2,
          }),
        ),
      );
      Assert.equals(
        QueryStreamIndexPrefix.make([], [undefined]),
        Result.fail(
          QueryStreamIndexPrefix.IndexPrefixWidthMismatchError.make({
            width: 0,
            actual: 1,
          }),
        ),
      );
    });

    yield* Test.fn("restores pinned values for either stream-key variant")(
      () => {
        const keys: ReadonlyArray<QueryStreamKey.QueryStreamKey> = [
          Result.getOrThrow(QueryStreamKey.complete(layout, [3, "id"])),
          Result.getOrThrow(QueryStreamKey.prefix(layout, [3])),
        ];
        const prefixes = Array.map(keys, (key) =>
          Result.getOrThrow(
            QueryStreamIndexPrefix.fromStreamKey(fieldPaths, ["a"], key),
          ),
        );
        Assert.equals(Array.map(prefixes, QueryStreamIndexPrefix.entries), [
          [
            ["category", "a"],
            ["score", 3],
            ["_id", "id"],
          ],
          [
            ["category", "a"],
            ["score", 3],
          ],
        ]);
        Assert.equals(Array.map(prefixes, QueryStreamIndexPrefix.keyValues), [
          ["a", 3, "id"],
          ["a", 3],
        ]);
      },
    );

    yield* Test.fn("checks the combined width after restoring equality values")(
      () => {
        const prefix = Result.getOrThrow(QueryStreamKey.prefix(layout, [3]));
        Assert.equals(
          QueryStreamIndexPrefix.fromStreamKey(["category"], ["a"], prefix),
          Result.fail(
            QueryStreamIndexPrefix.IndexPrefixWidthMismatchError.make({
              width: 1,
              actual: 2,
            }),
          ),
        );
      },
    );
  });

  yield* Test.test(
    "recognizes IndexPrefixWidthMismatchError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof QueryStreamIndexPrefix>(
      "QueryStreamIndexPrefix",
    );
    yield* RuntimeMarker.verify({
      original: QueryStreamIndexPrefix.IndexPrefixWidthMismatchError,
      copy: copy.IndexPrefixWidthMismatchError,
      typeId:
        "~@confect/server/QueryStreamIndexPrefix/IndexPrefixWidthMismatchError",
      fields: { width: 1, actual: 2 },
      wire: { _tag: "IndexPrefixWidthMismatchError", width: 1, actual: 2 },
    });
  });
});
