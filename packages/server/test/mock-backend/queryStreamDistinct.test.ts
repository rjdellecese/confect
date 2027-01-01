import { Assert, Test } from "effect/testing";
import * as Option from "effect/Option";
import type * as Cursor from "@confect/core/Cursor";
import * as Array from "effect/Array";
import type * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import { identity } from "effect/Function";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import type * as QueryStreamOrderDirection from "@confect/server/QueryStreamOrderDirection";
import { QueryStream } from "@confect/server";
import { getDocumentSize } from "convex/values";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import notesTable from "./fixtures/confect/_generated/tables/notes";
import {
  DatabaseReader,
  DatabaseWriter,
} from "./fixtures/confect/_generated/services";
import * as TestConfect from "./TestConfect";

const run = <E>(
  body: Effect.Effect<void, E, DatabaseReader | DatabaseWriter>,
) =>
  Effect.gen(function* () {
    const c = yield* TestConfect.TestConfect;
    yield* c.run(body);
  });

const insert = Effect.fnUntraced(function* (
  rows: ReadonlyArray<readonly [text: string, tag: string]>,
) {
  const writer = yield* DatabaseWriter;
  for (const [text, tag] of rows) {
    yield* writer.table(notesTable).insert({ text, tag });
  }
});

const fixture = Effect.gen(function* () {
  yield* insert([
    ["a", "a1"],
    ["a", "a2"],
    ["a", "a3"],
    ["b", "b1"],
    ["b", "b2"],
    ["c", "c1"],
  ]);
  const reader = yield* DatabaseReader;
  const source = reader.table(notesTable).stream("by_text");
  const rows = yield* Stream.runCollect(source);
  return { reader, source, rows };
});

const tags = <E, R>(stream: Stream.Stream<{ tag?: string }, E, R>) =>
  Stream.runCollect(stream).pipe(
    Effect.map((rows) => Array.map(rows, (row) => row.tag)),
  );

const observeUpstreamEnd = <
  Doc,
  Labels extends QueryStreamKeyLabels.QueryStreamKeyLabels,
  E,
  R,
  Direction extends QueryStreamOrderDirection.QueryStreamOrderDirection,
>(
  stream: QueryStream.QueryStream<Doc, Labels, Direction, E, R>,
  onEnd: Effect.Effect<void>,
): QueryStream.QueryStream<Doc, Labels, Direction, E, R> =>
  new QueryStream.QueryStream(
    stream.orderDirection,
    stream.keyLayout,
    stream.annotated.pipe(
      Stream.concat(Stream.fromEffect(onEnd).pipe(Stream.drain)),
    ),
    stream.reflection,
    stream.narrowWith,
    stream.reverseWith,
  );

const pageTags = Effect.fnUntraced(function* <
  Doc extends { tag?: string },
  Labels extends QueryStreamKeyLabels.QueryStreamKeyLabels,
  E,
  R,
>(
  stream: QueryStream.QueryStream<
    Doc,
    Labels,
    QueryStreamOrderDirection.QueryStreamOrderDirection,
    E,
    R
  >,
  numItems = 1,
) {
  const pages: Array<Array<string | undefined>> = [];
  let cursor: Cursor.Cursor | null = null;
  for (let index = 0; index < 20; index++) {
    const result: QueryStream.PaginationResult<Doc> =
      yield* QueryStream.paginate(stream, { numItems, cursor });
    if (result.page.length > 0) {
      pages.push(Array.map(result.page, (row) => row.tag));
    }
    if (result.isDone) {
      return pages;
    }
    Assert.notStrictEquals(result.continueCursor, cursor);
    cursor = result.continueCursor;
  }
  return Assert.fail("Pagination did not finish within 20 pages");
});

export default Test.root("queryStreamDistinct")(function* () {
  yield* Test.suite({
    label: "QueryStream distinct representatives",
    layer: TestConfect.layer,
  })(function* () {
    yield* Test.test(
      "treats an empty prefix as one group and preserves its representative",
    )(
      Effect.gen(function* () {
        const { reader, source, rows } = yield* fixture;
        const distinct = source.pipe(QueryStream.distinct([]));
        const tagsResult = yield* tags(distinct);
        Assert.equals(tagsResult, ["a1"]);
        const tagsResult2 = yield* distinct.pipe(QueryStream.reverse, tags);
        Assert.equals(tagsResult2, ["a1"]);
        const tagsResult3 = yield* tags(
          distinct.pipe(QueryStream.reverse, QueryStream.reverse),
        );
        Assert.equals(tagsResult3, ["a1"]);
        const tagsResult4 = yield* tags(
          source.pipe(QueryStream.reverse, QueryStream.distinct([])),
        );
        Assert.equals(tagsResult4, ["c1"]);
        const pageTagsResult = yield* pageTags(distinct);
        Assert.equals(pageTagsResult, [["a1"]]);
        const pageTagsResult2 = yield* distinct.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult2, [["a1"]]);

        const a2 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "a2"),
        );
        Assert.ok(a2 !== undefined);
        const keyValues = [a2.text, a2._creationTime, a2._id];
        const tagsResult5 = yield* tags(
          QueryStream.narrow(distinct, {
            start: { keyValues, inclusive: true },
          }),
        );
        Assert.equals(tagsResult5, []);
        const tagsResult6 = yield* tags(
          QueryStream.narrow(distinct, {
            end: { keyValues, inclusive: true },
          }),
        );
        Assert.equals(tagsResult6, ["a1"]);

        const empty = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gt("text", "z"))
          .pipe(QueryStream.distinct([]));
        const tagsResult7 = yield* tags(empty);
        Assert.equals(tagsResult7, []);
        const pageTagsResult3 = yield* empty.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult3, []);
      }).pipe(run),
    );

    yield* Test.test(
      "reverses representatives without changing their IDs or tags",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const distinct = source.pipe(QueryStream.distinct(["text"]));
        const forward = yield* Stream.runCollect(distinct);
        const backward = yield* distinct.pipe(
          QueryStream.reverse,
          Stream.runCollect,
        );
        const twice = yield* Stream.runCollect(
          distinct.pipe(QueryStream.reverse, QueryStream.reverse),
        );

        Assert.equals(
          Array.map(forward, (row) => row.tag),
          ["a1", "b1", "c1"],
        );
        Assert.equals(
          Array.map(backward, (row) => row.tag),
          ["c1", "b1", "a1"],
        );
        Assert.equals(
          Array.map(backward, (row) => row._id),
          Array.reverse(Array.map(forward, (row) => row._id)),
        );
        Assert.equals(twice, forward);
      }).pipe(run),
    );

    yield* Test.test(
      "selects last representatives only when its input is reversed",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const last = source.pipe(
          QueryStream.reverse,
          QueryStream.distinct(["text"]),
        );
        const tagsResult8 = yield* tags(last);
        Assert.equals(tagsResult8, ["c1", "b2", "a3"]);
        const tagsResult9 = yield* last.pipe(QueryStream.reverse, tags);
        Assert.equals(tagsResult9, ["a3", "b2", "c1"]);
      }).pipe(run),
    );

    yield* Test.test("paginates the same representatives forward and backward")(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const distinct = source.pipe(QueryStream.distinct(["text"]));
        const pageTagsResult4 = yield* pageTags(distinct);
        Assert.equals(pageTagsResult4, [["a1"], ["b1"], ["c1"]]);
        const pageTagsResult5 = yield* distinct.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult5, [["c1"], ["b1"], ["a1"]]);
        const pageTagsResult6 = yield* pageTags(distinct, 2);
        Assert.equals(pageTagsResult6, [["a1", "b1"], ["c1"]]);
      }).pipe(run),
    );

    yield* Test.test(
      "keeps a distinct representative after another merge branch ends inside its group",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const plain = source.pipe(
          QueryStream.filter((row) => row.tag === "a1"),
        );
        const distinct = source.pipe(
          QueryStream.filter((row) => row.tag !== "a1"),
          QueryStream.distinct(["text"]),
        );
        const merged = QueryStream.merge([plain, distinct]);

        const pageTagsResult7 = yield* pageTags(merged);
        Assert.equals(pageTagsResult7, [["a1"], ["a2"], ["b1"], ["c1"]]);
        const pageTagsResult8 = yield* merged.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult8, [["c1"], ["b1"], ["a2"], ["a1"]]);
      }).pipe(run),
    );

    yield* Test.test(
      "narrow filters original representatives rather than selecting a new one",
    )(
      Effect.gen(function* () {
        const { source, rows } = yield* fixture;
        const a2 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "a2"),
        );
        const a3 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "a3"),
        );
        Assert.ok(a2 !== undefined && a3 !== undefined);
        const key2 = [a2.text, a2._creationTime, a2._id];
        const key3 = [a3.text, a3._creationTime, a3._id];
        const distinct = source.pipe(QueryStream.distinct(["text"]));

        for (const inclusive of [false, true]) {
          const tagsResult10 = yield* tags(
            QueryStream.narrow(distinct, {
              start: { keyValues: key2, inclusive },
            }),
          );
          Assert.equals(tagsResult10, ["b1", "c1"]);
          const tagsResult11 = yield* tags(
            QueryStream.narrow(distinct, {
              end: { keyValues: key2, inclusive },
            }),
          );
          Assert.equals(tagsResult11, ["a1"]);
          const tagsResult12 = yield* tags(
            QueryStream.narrow(distinct, {
              start: { keyValues: key2, inclusive },
              end: { keyValues: key3, inclusive },
            }),
          );
          Assert.equals(tagsResult12, []);
          const tagsResult13 = yield* tags(
            QueryStream.narrow(QueryStream.reverse(distinct), {
              start: { keyValues: key3, inclusive },
              end: { keyValues: key2, inclusive },
            }),
          );
          Assert.equals(tagsResult13, []);
        }
      }).pipe(run),
    );

    yield* Test.test(
      "honors inclusive and exclusive bounds on the representative itself",
    )(
      Effect.gen(function* () {
        const { source, rows } = yield* fixture;
        const a1 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "a1"),
        );
        Assert.ok(a1 !== undefined);
        const keyValues = [a1.text, a1._creationTime, a1._id];
        const distinct = source.pipe(QueryStream.distinct(["text"]));

        const tagsResult14 = yield* tags(
          QueryStream.narrow(distinct, {
            start: { keyValues, inclusive: true },
          }),
        );
        Assert.equals(tagsResult14, ["a1", "b1", "c1"]);
        const tagsResult15 = yield* tags(
          QueryStream.narrow(distinct, {
            start: { keyValues, inclusive: false },
          }),
        );
        Assert.equals(tagsResult15, ["b1", "c1"]);
        const tagsResult16 = yield* tags(
          QueryStream.narrow(distinct, {
            end: { keyValues, inclusive: true },
          }),
        );
        Assert.equals(tagsResult16, ["a1"]);
        const tagsResult17 = yield* tags(
          QueryStream.narrow(distinct, {
            end: { keyValues, inclusive: false },
          }),
        );
        Assert.equals(tagsResult17, []);
      }).pipe(run),
    );

    yield* Test.test(
      "preserves original index bounds and bounds applied before distinct",
    )(
      Effect.gen(function* () {
        const { reader, rows } = yield* fixture;
        const a2 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "a2"),
        );
        Assert.ok(a2 !== undefined);
        const distinct = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "a").lte("text", "b"))
          .pipe(
            QueryStream.narrow({
              start: {
                keyValues: [a2.text, a2._creationTime, a2._id],
                inclusive: true,
              },
            }),
            QueryStream.distinct(["text"]),
          );

        const tagsResult18 = yield* tags(distinct);
        Assert.equals(tagsResult18, ["a2", "b1"]);
        const tagsResult19 = yield* distinct.pipe(QueryStream.reverse, tags);
        Assert.equals(tagsResult19, ["b1", "a2"]);
        const pageTagsResult9 = yield* distinct.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult9, [["b1"], ["a2"]]);
      }).pipe(run),
    );

    yield* Test.test(
      "preserves pre-filter selection and post-filter exclusion when reversed",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const selected = source.pipe(
          QueryStream.filterEffect((row) => Effect.succeed(row.tag !== "a1")),
          QueryStream.distinct(["text"]),
        );
        const filtered = selected.pipe(
          QueryStream.filter((row) => row.tag !== "b1"),
        );

        const tagsResult20 = yield* selected.pipe(QueryStream.reverse, tags);
        Assert.equals(tagsResult20, ["c1", "b1", "a2"]);
        const tagsResult21 = yield* tags(filtered);
        Assert.equals(tagsResult21, ["a2", "c1"]);
        const pageTagsResult10 = yield* filtered.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult10, [["c1"], ["a2"]]);
      }).pipe(run),
    );

    yield* Test.test(
      "preserves representatives through nested distinct and renamed keys",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const nested = source.pipe(
          QueryStream.distinct(["text", "_creationTime"]),
          QueryStream.distinct(["text"]),
          QueryStream.renameKey(["label", "created"]),
          QueryStream.distinct(["label"]),
        );
        const tagsResult22 = yield* tags(nested);
        Assert.equals(tagsResult22, ["a1", "b1", "c1"]);
        const pageTagsResult11 = yield* nested.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult11, [["c1"], ["b1"], ["a1"]]);
      }).pipe(run),
    );

    yield* Test.test(
      "preserves distinct outer and inner representatives with onEmpty",
    )(
      Effect.gen(function* () {
        const { reader } = yield* fixture;
        yield* insert([
          ["x1", "a"],
          ["x1", "b"],
          ["x2", "none"],
          ["x2", "b"],
        ]);
        const joined = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "x"))
          .pipe(
            QueryStream.distinct(["text"]),
            QueryStream.flatMap(
              (row) =>
                reader
                  .table(notesTable)
                  .stream("by_text", (q) =>
                    q.gte("text", row.tag ?? "").lte("text", row.tag ?? ""),
                  )
                  .pipe(QueryStream.distinct(["text"])),
              {
                innerKeyLayout: Result.getOrThrowWith(
                  QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
                  identity,
                ),
                onEmpty: (row) => ({ tag: `none for ${row.text}` }),
              },
            ),
          );

        const tagsResult23 = yield* tags(joined);
        Assert.equals(tagsResult23, ["a1", "none for x2"]);
        const pageTagsResult12 = yield* joined.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult12, [["none for x2"], ["a1"]]);
        const tagsResult24 = yield* tags(
          joined.pipe(QueryStream.reverse, QueryStream.reverse),
        );
        Assert.equals(tagsResult24, ["a1", "none for x2"]);
      }).pipe(run),
    );

    yield* Test.test(
      "reverses distinct over flatMap without selecting the last inner row",
    )(
      Effect.gen(function* () {
        const { reader } = yield* fixture;
        yield* insert([
          ["x1", "a"],
          ["x2", "b"],
          ["x3", "none"],
        ]);
        const joined = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "x"))
          .pipe(
            QueryStream.flatMap(
              (row) =>
                reader
                  .table(notesTable)
                  .stream("by_text", (q) => q.eq("text", row.tag ?? "")),
              {
                innerKeyLayout: Result.getOrThrowWith(
                  QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                  identity,
                ),
                onEmpty: (row) => ({ tag: `none for ${row.text}` }),
              },
            ),
            QueryStream.distinct(["text"]),
            QueryStream.renameKey(["outer", "outerCreated", "innerCreated"]),
          );

        const tagsResult25 = yield* tags(joined);
        Assert.equals(tagsResult25, ["a1", "b1", "none for x3"]);
        const pageTagsResult13 = yield* joined.pipe(
          QueryStream.reverse,
          pageTags,
        );
        Assert.equals(pageTagsResult13, [["none for x3"], ["b1"], ["a1"]]);
      }).pipe(run),
    );

    yield* Test.test(
      "replays adjacent pinned pages after deleting an original representative",
    )(
      Effect.gen(function* () {
        const { source, rows } = yield* fixture;
        const writer = yield* DatabaseWriter;
        const distinct = source.pipe(QueryStream.distinct(["text"]));
        const first = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
        });
        const second = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: first.continueCursor,
        });
        const a1 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "a1"),
        );
        Assert.ok(a1 !== undefined);
        yield* writer.table(notesTable).delete(a1._id);

        const firstReplay = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          endCursor: first.continueCursor,
        });
        const secondReplay = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: first.continueCursor,
          endCursor: second.continueCursor,
        });
        Assert.equals(
          Array.map(firstReplay.page, (row) => row.tag),
          [],
        );
        Assert.equals(
          Array.map(secondReplay.page, (row) => row.tag),
          ["a2", "b1"],
        );
        Assert.strictEquals(firstReplay.continueCursor, first.continueCursor);
        Assert.strictEquals(secondReplay.continueCursor, second.continueCursor);
      }).pipe(run),
    );

    yield* Test.test(
      "replays pinned pages when an earlier indexed row becomes the representative",
    )(
      Effect.gen(function* () {
        const writer = yield* DatabaseWriter;
        const earlier = yield* writer
          .table(notesTable)
          .insert({ text: "0", tag: "earlier" });
        const { reader } = yield* fixture;
        const distinct = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "a"))
          .pipe(QueryStream.distinct(["text"]));
        const first = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
        });
        const second = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: first.continueCursor,
        });
        yield* writer.table(notesTable).patch(earlier, { text: "a" });

        const firstReplay = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          endCursor: first.continueCursor,
        });
        const secondReplay = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: first.continueCursor,
          endCursor: second.continueCursor,
        });
        Assert.equals(
          Array.map(firstReplay.page, (row) => row.tag),
          ["earlier"],
        );
        Assert.equals(
          Array.map(secondReplay.page, (row) => row.tag),
          ["b1"],
        );
        Assert.strictEquals(firstReplay.continueCursor, first.continueCursor);
        Assert.strictEquals(secondReplay.continueCursor, second.continueCursor);
      }).pipe(run),
    );

    yield* Test.test(
      "replays descending pinned pages after inserting an earlier representative",
    )(
      Effect.gen(function* () {
        const { reader } = yield* fixture;
        const writer = yield* DatabaseWriter;
        const distinct = reader
          .table(notesTable)
          .stream("by_text", "desc")
          .pipe(QueryStream.distinct(["text"]));
        const first = yield* QueryStream.paginate(distinct, {
          numItems: 2,
          cursor: null,
        });
        const second = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: first.continueCursor,
        });
        Assert.equals(
          Array.map(first.page, (row) => row.tag),
          ["c1", "b2"],
        );
        Assert.equals(
          Array.map(second.page, (row) => row.tag),
          ["a3"],
        );
        yield* writer.table(notesTable).insert({ text: "b", tag: "b3" });

        const firstReplay = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          endCursor: first.continueCursor,
        });
        const secondReplay = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: first.continueCursor,
          endCursor: second.continueCursor,
        });
        Assert.equals(
          Array.map(firstReplay.page, (row) => row.tag),
          ["c1", "b3"],
        );
        Assert.equals(
          Array.map(secondReplay.page, (row) => row.tag),
          ["a3"],
        );
        Assert.strictEquals(firstReplay.continueCursor, first.continueCursor);
        Assert.strictEquals(secondReplay.continueCursor, second.continueCursor);
      }).pipe(run),
    );
  });

  yield* Test.suite({
    label: "QueryStream distinct read budgets",
    layer: TestConfect.layer,
  })(function* () {
    yield* Test.test(
      "rejects a pinned budget stop when its only split boundary equals the endpoint",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const distinct = source.pipe(
          QueryStream.distinct(["text"]),
          QueryStream.reverse,
        );
        const first = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
        });
        Assert.equals(
          Array.map(first.page, (row) => row.tag),
          ["c1"],
        );

        const exhausted = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          endCursor: first.continueCursor,
          maximumRowsRead: 2,
        }).pipe(Effect.result);
        const isFailure2 = Result.isFailure(exhausted);
        Assert.ok(isFailure2);
        const matchesSchema = Schema.is(QueryStream.ReadBudgetExceededError)(
          exhausted.failure,
        );
        Assert.ok(matchesSchema);
        Assert.strictEquals(exhausted.failure.rowsRead, 2);

        const enough = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          endCursor: first.continueCursor,
          maximumRowsRead: 3,
        });
        Assert.equals(
          Array.map(enough.page, (row) => row.tag),
          ["c1"],
        );
        Assert.strictEquals(enough.continueCursor, first.continueCursor);
        Assert.strictEquals(enough.isDone, false);
        Assert.notStrictEquals(enough.pageStatus, "SplitRequired");
        Assert.isUndefined(enough.splitCursor);
      }).pipe(run),
    );

    for (const concurrency of [2, "unbounded"] as const) {
      yield* Test.suite(`mapEffect concurrency ${concurrency}`)(function* () {
        yield* Test.test(
          "keeps completed first outputs when concurrent prefetch exhausts the budget",
        )(
          Effect.gen(function* () {
            const { source, rows } = yield* fixture;
            Assert.greaterThan(rows.length, 1);
            for (const placement of [
              "mapped",
              "mappedThenDistinct",
              "distinctThenMapped",
            ] as const) {
              const mapperStarted = yield* Deferred.make<void>();
              const releaseMapper = yield* Deferred.make<void>();
              const upstreamDone = yield* Deferred.make<void>();
              const observations = yield* Ref.make<ReadonlyArray<string>>([]);
              const upstream = observeUpstreamEnd(
                placement === "distinctThenMapped"
                  ? source.pipe(QueryStream.distinct(["text"]))
                  : source,
                Effect.gen(function* () {
                  yield* Ref.update(observations, (events) => [
                    ...events,
                    "source-limit",
                  ]);
                  yield* Deferred.succeed(upstreamDone, undefined);
                }),
              );
              const mapped = upstream.pipe(
                QueryStream.mapEffect(
                  (row) =>
                    Effect.gen(function* () {
                      yield* Deferred.succeed(mapperStarted, undefined);
                      yield* Deferred.await(releaseMapper);
                      yield* Ref.update(observations, (events) => [
                        ...events,
                        "mapped-complete",
                      ]);
                      return row;
                    }),
                  { concurrency },
                ),
              );
              const stream =
                placement === "mappedThenDistinct"
                  ? mapped.pipe(QueryStream.distinct(["text"]))
                  : mapped;
              const pagination = yield* QueryStream.paginate(stream, {
                numItems: 1,
                cursor: null,
                maximumRowsRead: 1,
              }).pipe(Effect.forkScoped);
              yield* Deferred.await(mapperStarted);
              yield* Deferred.await(upstreamDone);
              const getResult = yield* Ref.get(observations);
              Assert.equals(getResult, ["source-limit"]);
              yield* Deferred.succeed(releaseMapper, undefined);
              const result = yield* Fiber.join(pagination);
              const getResult2 = yield* Ref.get(observations);
              Assert.equals(getResult2, ["source-limit", "mapped-complete"]);
              Assert.equals(
                Array.map(result.page, (row) => row.tag),
                ["a1"],
              );
              Assert.strictEquals(result.isDone, false);
              Assert.strictEquals(result.pageStatus, "SplitRequired");
            }
          }).pipe(Effect.scoped, run),
        );

        yield* Test.test(
          "retains the first reversed representative while later work is prefetched",
        )(
          Effect.gen(function* () {
            const { source, rows } = yield* fixture;
            Assert.greaterThan(rows.length, 2);
            const mapperStarted = yield* Deferred.make<void>();
            const releaseMapper = yield* Deferred.make<void>();
            const upstreamDone = yield* Deferred.make<void>();
            const observations = yield* Ref.make<ReadonlyArray<string>>([]);
            const upstream = source.pipe(
              QueryStream.distinct(["text"]),
              QueryStream.reverse,
            );
            const stream = observeUpstreamEnd(
              upstream,
              Effect.gen(function* () {
                yield* Ref.update(observations, (events) => [
                  ...events,
                  "source-limit",
                ]);
                yield* Deferred.succeed(upstreamDone, undefined);
              }),
            ).pipe(
              QueryStream.mapEffect(
                (row) =>
                  Effect.gen(function* () {
                    yield* Deferred.succeed(mapperStarted, undefined);
                    yield* Deferred.await(releaseMapper);
                    yield* Ref.update(observations, (events) => [
                      ...events,
                      "mapped-complete",
                    ]);
                    return row;
                  }),
                { concurrency },
              ),
            );
            const pagination = yield* QueryStream.paginate(stream, {
              numItems: 1,
              cursor: null,
              maximumRowsRead: 2,
            }).pipe(Effect.forkScoped);
            yield* Deferred.await(mapperStarted);
            yield* Deferred.await(upstreamDone);
            const getResult3 = yield* Ref.get(observations);
            Assert.equals(getResult3, ["source-limit"]);
            yield* Deferred.succeed(releaseMapper, undefined);
            const result = yield* Fiber.join(pagination);
            const getResult4 = yield* Ref.get(observations);
            Assert.equals(getResult4, ["source-limit", "mapped-complete"]);
            Assert.equals(
              Array.map(result.page, (row) => row.tag),
              ["c1"],
            );
            Assert.strictEquals(result.isDone, false);
            Assert.strictEquals(result.pageStatus, "SplitRequired");
          }).pipe(Effect.scoped, run),
        );
      });
    }

    yield* Test.test(
      "counts reverse group discovery and representative seeks as physical reads",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const distinct = source.pipe(
          QueryStream.distinct(["text"]),
          QueryStream.reverse,
        );
        const result = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          maximumRowsRead: 1,
        }).pipe(Effect.result);
        const isFailure3 = Result.isFailure(result);
        Assert.ok(isFailure3);
        Assert.instanceOf(result.failure, QueryStream.ReadBudgetExceededError);
        const matchesSchema2 = Schema.is(QueryStream.ReadBudgetExceededError)(
          result.failure,
        );
        Assert.ok(matchesSchema2);
        Assert.strictEquals(result.failure.rowsRead, 1);
      }).pipe(run),
    );

    yield* Test.test(
      "charges encoded bytes for a reverse discovery before a representative is known",
    )(
      Effect.gen(function* () {
        const { source, rows } = yield* fixture;
        const c1 = Option.getOrUndefined(
          Array.findFirst(rows, (row) => row.tag === "c1"),
        );
        Assert.ok(c1 !== undefined && c1.tag !== undefined);
        const result = yield* QueryStream.paginate(
          source.pipe(QueryStream.distinct(["text"]), QueryStream.reverse),
          { numItems: 1, cursor: null, maximumBytesRead: 1 },
        ).pipe(Effect.result);
        const isFailure4 = Result.isFailure(result);
        Assert.ok(isFailure4);
        const matchesSchema3 = Schema.is(QueryStream.ReadBudgetExceededError)(
          result.failure,
        );
        Assert.ok(matchesSchema3);
        Assert.strictEquals(result.failure.rowsRead, 1);
        Assert.strictEquals(
          result.failure.bytesRead,
          getDocumentSize({
            _id: c1._id,
            _creationTime: c1._creationTime,
            text: c1.text,
            tag: c1.tag,
          }),
        );
      }).pipe(run),
    );

    yield* Test.test(
      "counts rejected rows while seeking the original representative",
    )(
      Effect.gen(function* () {
        const { reader } = yield* fixture;
        const distinct = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "a").lte("text", "a"))
          .pipe(
            QueryStream.filter((row) => row.tag === "a3"),
            QueryStream.distinct(["text"]),
            QueryStream.reverse,
          );
        const result = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          maximumRowsRead: 3,
        }).pipe(Effect.result);
        const isFailure5 = Result.isFailure(result);
        Assert.ok(isFailure5);
        const matchesSchema4 = Schema.is(QueryStream.ReadBudgetExceededError)(
          result.failure,
        );
        Assert.ok(matchesSchema4);
        Assert.strictEquals(result.failure.rowsRead, 3);

        const enough = yield* QueryStream.paginate(distinct, {
          numItems: 1,
          cursor: null,
          maximumRowsRead: 4,
        });
        Assert.equals(
          Array.map(enough.page, (row) => row.tag),
          ["a3"],
        );
      }).pipe(run),
    );

    yield* Test.test(
      "returns only a safe partial page when the next representative exceeds the budget",
    )(
      Effect.gen(function* () {
        const { source } = yield* fixture;
        const distinct = source.pipe(
          QueryStream.distinct(["text"]),
          QueryStream.reverse,
        );
        const partial = yield* QueryStream.paginate(distinct, {
          numItems: 3,
          cursor: null,
          maximumRowsRead: 3,
        });
        Assert.equals(
          Array.map(partial.page, (row) => row.tag),
          ["c1"],
        );
        Assert.strictEquals(partial.isDone, false);
        Assert.strictEquals(partial.pageStatus, "SplitRequired");
        Assert.defined(partial.splitCursor);
        const rest = yield* QueryStream.paginate(distinct, {
          numItems: 3,
          cursor: partial.continueCursor,
        });
        Assert.equals(
          Array.map(rest.page, (row) => row.tag),
          ["b1", "a1"],
        );
        Assert.strictEquals(rest.isDone, true);
      }).pipe(run),
    );

    yield* Test.test("shares a physical read budget across merge branches")(
      Effect.gen(function* () {
        const { reader } = yield* fixture;
        const first = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "a").lte("text", "a"))
          .pipe(QueryStream.distinct(["text"]));
        const second = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "b").lte("text", "b"))
          .pipe(QueryStream.distinct(["text"]));
        const result = yield* QueryStream.paginate(
          QueryStream.merge([first, second]),
          {
            numItems: 1,
            cursor: null,
            maximumRowsRead: 1,
          },
        ).pipe(Effect.result);
        const isFailure6 = Result.isFailure(result);
        Assert.ok(isFailure6);
        const matchesSchema5 = Schema.is(QueryStream.ReadBudgetExceededError)(
          result.failure,
        );
        Assert.ok(matchesSchema5);
        Assert.strictEquals(result.failure.rowsRead, 1);
      }).pipe(run),
    );

    yield* Test.test(
      "shares the budget with inner distinct without treating exhaustion as onEmpty",
    )(
      Effect.gen(function* () {
        const { reader } = yield* fixture;
        yield* insert([["x", "a"]]);
        const joined = reader
          .table(notesTable)
          .stream("by_text", (q) => q.gte("text", "x"))
          .pipe(
            QueryStream.distinct(["text"]),
            QueryStream.flatMap(
              (row) =>
                reader
                  .table(notesTable)
                  .stream("by_text", (q) =>
                    q.gte("text", row.tag ?? "").lte("text", row.tag ?? ""),
                  )
                  .pipe(QueryStream.distinct(["text"])),
              {
                innerKeyLayout: Result.getOrThrowWith(
                  QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
                  identity,
                ),
                onEmpty: () => ({ tag: "missing" }),
              },
            ),
          );
        const result = yield* QueryStream.paginate(joined, {
          numItems: 1,
          cursor: null,
          maximumRowsRead: 1,
        }).pipe(Effect.result);
        const isFailure7 = Result.isFailure(result);
        Assert.ok(isFailure7);
        const matchesSchema6 = Schema.is(QueryStream.ReadBudgetExceededError)(
          result.failure,
        );
        Assert.ok(matchesSchema6);
        Assert.strictEquals(result.failure.rowsRead, 1);

        const enough = yield* QueryStream.paginate(joined, {
          numItems: 1,
          cursor: null,
          maximumRowsRead: 2,
        });
        Assert.equals(
          Array.map(enough.page, (row) => row.tag),
          ["a1"],
        );
      }).pipe(run),
    );
  });
});
