import * as assert from "node:assert/strict";
import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";
import * as String from "effect/String";
import * as Cursor from "@confect/core/Cursor";
import type * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import * as QueryStreamKey from "@confect/server/QueryStreamKey";
import { identity } from "effect/Function";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import type * as QueryStreamOrderDirection from "@confect/server/QueryStreamOrderDirection";
import * as QueryStreamReadBudget from "@confect/server/QueryStreamReadBudget";
import * as QueryStreamCursor from "@confect/server/QueryStreamCursor";
import { QueryStream } from "@confect/server";
import type { Document } from "@confect/server";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import { getDocumentSize } from "convex/values";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import notesTable from "./fixtures/confect/_generated/tables/notes";
import parcelsTable from "./fixtures/confect/_generated/tables/parcels";
import {
  DatabaseReader,
  DatabaseWriter,
  MutationCtx,
} from "./fixtures/confect/_generated/services";
import * as TestConfect from "./TestConfect";

const tagsOf = (page: ReadonlyArray<{ tag?: string }>) =>
  Array.map(page, (doc) => doc.tag);

const initials = (page: ReadonlyArray<{ text: string }>) =>
  Array.map(page, (note) => note.text[0]);

const collectTags = <E, R>(
  stream: Stream.Stream<{ tag?: string }, E, R>,
): Effect.Effect<ReadonlyArray<string | undefined>, E, R> =>
  Stream.runCollect(stream).pipe(Effect.map(tagsOf));

const pageTags = (pages: ReadonlyArray<ReadonlyArray<{ tag?: string }>>) =>
  Array.flatMap(pages, tagsOf);

const collectTexts = <E, R>(
  stream: Stream.Stream<{ text: string }, E, R>,
): Effect.Effect<ReadonlyArray<string>, E, R> =>
  Stream.runCollect(stream).pipe(
    Effect.map((docs) => Array.map(docs, (doc) => doc.text)),
  );

/**
 * Walk a stream page by page until exhausted, returning the pages.
 */
const paginateAll = <
  Doc,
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
  numItems: number,
): Effect.Effect<
  ReadonlyArray<ReadonlyArray<Doc>>,
  E | QueryStream.ReadBudgetExceededError,
  R
> => {
  const go = (
    cursor: Cursor.Cursor | null,
    pages: ReadonlyArray<ReadonlyArray<Doc>>,
  ): Effect.Effect<
    ReadonlyArray<ReadonlyArray<Doc>>,
    E | QueryStream.ReadBudgetExceededError,
    R
  > =>
    QueryStream.paginate(stream, { numItems, cursor }).pipe(
      Effect.flatMap((result) => {
        const collected =
          result.page.length === 0 ? pages : [...pages, result.page];
        return result.isDone
          ? Effect.succeed(collected)
          : go(result.continueCursor, collected);
      }),
    );
  return go(null, []);
};

const insertNotes = Effect.fnUntraced(function* (texts: ReadonlyArray<string>) {
  const writer = yield* DatabaseWriter;

  yield* Effect.forEach(
    texts,
    (text) => writer.table(notesTable).insert({ text }),
    {
      concurrency: 1,
    },
  );
});

export default Test.root("queryStream")(function* () {
  yield* Test.suite({ label: "QueryStream", layer: TestConfect.layer })(
    function* () {
      yield* Test.test("emits documents in index order")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["banana", "apple", "cherry"]);

            const reader = yield* DatabaseReader;

            const ascending = yield* collectTexts(
              reader.table(notesTable).stream("by_text"),
            );
            Assert.equals(ascending, ["apple", "banana", "cherry"]);

            const descending = yield* collectTexts(
              reader.table(notesTable).stream("by_text", "desc"),
            );
            Assert.equals(descending, ["cherry", "banana", "apple"]);
          }),
        );
      });

      yield* Test.test("is a reusable description backed by leaf reflection")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["banana", "apple"]);

              const reader = yield* DatabaseReader;

              const stream = reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "a"));

              // The leaf stores the query recipe, not a (one-shot) Convex
              // query object…
              Assert.strictEquals(stream.reflection?.table.tableName, "notes");
              Assert.strictEquals(stream.reflection?.indexName, "by_text");
              Assert.equals(stream.reflection?.indexFieldPaths, [
                "text",
                "_creationTime",
              ]);

              // …so one stream value can be run any number of times.
              const first = yield* collectTexts(stream);
              const second = yield* collectTexts(stream);
              Assert.equals(first, ["apple", "banana"]);
              Assert.equals(second, first);
            }),
          );
        },
      );

      yield* Test.test("supports plain Stream combinators")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["banana", "apple", "cherry"]);

            const reader = yield* DatabaseReader;

            const noteStream = reader.table(notesTable).stream("by_text");
            const texts = noteStream.pipe(Stream.map((note) => note.text));
            const firstTwo = yield* texts.pipe(
              Stream.take(2),
              Stream.runCollect,
            );
            Assert.equals(firstTwo, ["apple", "banana"]);

            // A generic combinator yields a plain `Stream`, no longer a
            // query stream.
            Assert.strictEquals(QueryStream.isQueryStream(noteStream), true);
            Assert.strictEquals(QueryStream.isQueryStream(texts), false);
          }),
        );
      });

      yield* Test.test("applies typed index range bounds")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["banana", "apple", "cherry"]);

            const reader = yield* DatabaseReader;

            const fromB = yield* collectTexts(
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "b")),
            );
            Assert.equals(fromB, ["banana", "cherry"]);

            const bOnly = yield* collectTexts(
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "b").lt("text", "c")),
            );
            Assert.equals(bOnly, ["banana"]);

            const exactly = yield* collectTexts(
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.eq("text", "apple")),
            );
            Assert.equals(exactly, ["apple"]);
          }),
        );
      });

      yield* Test.test(
        "empty merges with, and paginates like, streams of its key",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["a", "b"]);

            const reader = yield* DatabaseReader;
            const noteStream = reader.table(notesTable).stream("by_text");
            type Note = Stream.Success<typeof noteStream>;
            const nothing = QueryStream.empty<Note>()(
              Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
                identity,
              ),
            );

            const collectTextsResult = yield* collectTexts(
              QueryStream.merge([nothing, noteStream]),
            );
            Assert.equals(collectTextsResult, ["a", "b"]);
            const page = yield* QueryStream.paginate(nothing, {
              numItems: 5,
              cursor: null,
            });
            Assert.equals(page.page, []);
            Assert.equals(page.isDone, true);

            // The case it exists for: a merge over a list that may be empty.
            const only = (texts: ReadonlyArray<string>) =>
              Array.match(texts, {
                onEmpty: () => nothing,
                onNonEmpty: (some) =>
                  QueryStream.merge(
                    Array.map(some, (text) =>
                      reader
                        .table(notesTable)
                        .stream("by_text", (q) =>
                          q.gte("text", text).lte("text", text),
                        ),
                    ),
                  ),
              });
            const collectTextsResult2 = yield* collectTexts(only([]));
            Assert.equals(collectTextsResult2, []);
            const collectTextsResult3 = yield* collectTexts(only(["b", "a"]));
            Assert.equals(collectTextsResult3, ["a", "b"]);
          }),
        );
      });

      yield* Test.test("merge rejects differing directions when combined")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const reader = yield* DatabaseReader;

              // Directions the types can't see: both typed as the union, so
              // the runtime check is what catches the mismatch.
              const directions: readonly [
                QueryStreamOrderDirection.QueryStreamOrderDirection,
                QueryStreamOrderDirection.QueryStreamOrderDirection,
              ] = ["asc", "desc"];
              assert.throws(
                () =>
                  QueryStream.merge([
                    reader.table(notesTable).stream("by_text", directions[0]),
                    reader.table(notesTable).stream("by_text", directions[1]),
                  ]),
                /must share an order/,
              );
            }),
          );
        },
      );

      yield* Test.test("merge interleaves streams in key order")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            // Insertion order fixes `_creationTime` order (convex-test bumps
            // the clock on collisions), so the merged sequence is exactly the
            // alternating insertion order.
            for (const [text, tag] of [
              ["a", "1"],
              ["b", "2"],
              ["a", "3"],
              ["b", "4"],
            ] as const) {
              yield* writer.table(notesTable).insert({ text, tag });
            }

            const streamFor = (text: string, order: "asc" | "desc") =>
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.eq("text", text), order);

            const merged = QueryStream.merge([
              streamFor("a", "asc"),
              streamFor("b", "asc"),
            ]);
            const tags = yield* Stream.runCollect(merged).pipe(
              Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
            );
            Assert.equals(tags, ["1", "2", "3", "4"]);

            const mergedDesc = QueryStream.merge([
              streamFor("a", "desc"),
              streamFor("b", "desc"),
            ]);
            const tagsDesc = yield* Stream.runCollect(mergedDesc).pipe(
              Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
            );
            Assert.equals(tagsDesc, ["4", "3", "2", "1"]);
          }),
        );
      });

      yield* Test.test("filterEffect filters with an effectful predicate")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["banana", "apple", "cherry"]);

              const reader = yield* DatabaseReader;

              const filtered = yield* collectTexts(
                reader
                  .table(notesTable)
                  .stream("by_text")
                  .pipe(
                    QueryStream.filterEffect((note) =>
                      Effect.succeed(note.text !== "banana"),
                    ),
                  ),
              );
              Assert.equals(filtered, ["apple", "cherry"]);
            }),
          );
        },
      );

      yield* Test.test("paginates a merged, filtered stream with cursors")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;
              const reader = yield* DatabaseReader;

              for (const [text, tag] of [
                ["a", "1"],
                ["b", "2"],
                ["a", "3"],
                ["b", "4"],
                ["a", "5"],
                ["b", "6"],
              ] as const) {
                yield* writer.table(notesTable).insert({ text, tag });
              }

              // One stream value serves every page: a QueryStream is a
              // description, and leaves rebuild their (one-shot) Convex query
              // from stored reflection data on each run.
              const composed = QueryStream.merge([
                reader
                  .table(notesTable)
                  .stream("by_text", (q) => q.eq("text", "a")),
                reader
                  .table(notesTable)
                  .stream("by_text", (q) => q.eq("text", "b")),
              ]).pipe(
                QueryStream.filterEffect((note) =>
                  Effect.succeed(note.tag !== "3"),
                ),
              );

              const page1 = yield* QueryStream.paginate(composed, {
                numItems: 2,
                cursor: null,
              });
              Assert.equals(tagsOf(page1.page), ["1", "2"]);
              Assert.equals(page1.isDone, false);

              // The second page starts after the first page's cursor and skips
              // the filtered-out element (which still advanced the cursor).
              const page2 = yield* QueryStream.paginate(composed, {
                numItems: 2,
                cursor: page1.continueCursor,
              });
              Assert.equals(tagsOf(page2.page), ["4", "5"]);
              Assert.equals(page2.isDone, false);

              const page3 = yield* QueryStream.paginate(composed, {
                numItems: 2,
                cursor: page2.continueCursor,
              });
              Assert.equals(tagsOf(page3.page), ["6"]);
              Assert.equals(page3.isDone, true);
              Assert.equals(page3.continueCursor, QueryStreamCursor.END_CURSOR);
            }),
          );
        },
      );

      yield* Test.test("paginate honors endCursor for gap-free adjacent pages")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["a", "b", "c", "d"]);

              const reader = yield* DatabaseReader;
              const stream = reader.table(notesTable).stream("by_text");

              const page1 = yield* QueryStream.paginate(stream, {
                numItems: 2,
                cursor: null,
              });
              Assert.equals(
                Array.map(page1.page, (doc) => doc.text),
                ["a", "b"],
              );

              // Re-request the same page pinned to its end cursor: `numItems`
              // is ignored and the page runs exactly to the pinned endpoint—the range-defined page the reactive pagination articles call
              // for.
              const pinned = yield* QueryStream.paginate(stream, {
                numItems: 1,
                cursor: null,
                endCursor: page1.continueCursor,
              });
              Assert.equals(
                Array.map(pinned.page, (doc) => doc.text),
                ["a", "b"],
              );
              Assert.equals(pinned.isDone, false);
              Assert.equals(pinned.continueCursor, page1.continueCursor);
            }),
          );
        },
      );

      yield* Test.test(
        "paginate reports SplitRequired when maximumRowsRead is hit",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["a", "b", "c", "d"]);

            const reader = yield* DatabaseReader;

            const result = yield* QueryStream.paginate(
              reader
                .table(notesTable)
                .stream("by_text")
                .pipe(QueryStream.filterEffect(() => Effect.succeed(false))),
              { numItems: 3, cursor: null, maximumRowsRead: 2 },
            );

            Assert.equals(result.page.length, 0);
            Assert.equals(result.isDone, false);
            Assert.equals(result.pageStatus, "SplitRequired");
            Assert.defined(result.splitCursor);
          }),
        );
      });

      yield* Test.test(
        "rejects a non-interior split even when the end cursor is reformatted",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["a", "b"]);
            const reader = yield* DatabaseReader;
            const source = reader.table(notesTable).stream("by_text");
            const first = yield* QueryStream.paginate(source, {
              cursor: null,
              numItems: 1,
            });
            const result = yield* QueryStream.paginate(source, {
              cursor: null,
              endCursor: Cursor.Cursor.make(` \n${first.continueCursor}\n `),
              numItems: 1,
              maximumRowsRead: 1,
            }).pipe(Effect.result);

            const isFailure2 = Result.isFailure(result);
            Assert.ok(isFailure2);
            Assert.instanceOf(
              result.failure,
              QueryStream.ReadBudgetExceededError,
            );
          }),
        );
      });

      yield* Test.test(
        "paginate reports SplitRequired when maximumBytesRead is hit",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            // Equal-sized documents, and a budget of two and a half of them,
            // so a page admits exactly three.
            yield* insertNotes(
              Array.map(["a", "b", "c", "d", "e"], (text) =>
                String.padEnd(100, ".")(text),
              ),
            );

            const reader = yield* DatabaseReader;
            const noteStream = reader.table(notesTable).stream("by_text");

            const ctx = yield* MutationCtx;
            const first = yield* Effect.promise(() =>
              ctx.db.query("notes").withIndex("by_text").first(),
            );
            Assert.ok(first !== null);
            const maximumBytesRead = 2.5 * getDocumentSize(first);

            const page = yield* QueryStream.paginate(noteStream, {
              numItems: 10,
              cursor: null,
              maximumBytesRead,
            });
            Assert.equals(initials(page.page), ["a", "b", "c"]);
            Assert.equals(page.pageStatus, "SplitRequired");
            Assert.equals(page.isDone, false);

            // The budget is per call: resuming reads the rest.
            const rest = yield* QueryStream.paginate(noteStream, {
              numItems: 10,
              cursor: page.continueCursor,
              maximumBytesRead,
            });
            Assert.equals(initials(rest.page), ["d", "e"]);
            Assert.equals(rest.isDone, true);

            // Without a budget nothing is measured.
            const whole = yield* QueryStream.paginate(noteStream, {
              numItems: 10,
              cursor: null,
            });
            Assert.strictEquals(whole.page.length, 5);

            // The budget reaches the leaves through combinators: a merge of
            // two ranges (which pre-fetches from both) still stops early and
            // covers every document across its pages.
            const merged = QueryStream.merge([
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.lt("text", "c")),
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "c")),
            ]);
            const budgeted = (
              cursor: Cursor.Cursor | null,
              pages: ReadonlyArray<ReadonlyArray<string>>,
            ): Effect.Effect<
              ReadonlyArray<ReadonlyArray<string>>,
              Document.DocumentDecodeError | QueryStream.ReadBudgetExceededError
            > =>
              QueryStream.paginate(merged, {
                numItems: 10,
                cursor,
                maximumBytesRead,
              }).pipe(
                Effect.flatMap((result) =>
                  result.isDone
                    ? Effect.succeed([...pages, initials(result.page)])
                    : budgeted(result.continueCursor, [
                        ...pages,
                        initials(result.page),
                      ]),
                ),
              );
            const pages = yield* budgeted(null, []);
            Assert.greaterThan(pages.length, 1);
            Assert.equals(pages.flat(), ["a", "b", "c", "d", "e"]);
          }),
        );
      });

      yield* Test.test("narrow pushes cursor bounds into the leaf query")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["a", "b", "c", "b"]);

              const reader = yield* DatabaseReader;
              const leaf = reader
                .table(notesTable)
                .stream("by_text", (q) => q.eq("text", "b"));

              const page1 = yield* QueryStream.paginate(leaf, {
                numItems: 1,
                cursor: null,
              });
              const afterKeyValues = (yield* Schema.decodeEffect(
                Schema.fromJsonString(QueryStreamCursor.QueryStreamCursor),
              )(page1.continueCursor)).keyValues;

              const narrowed = QueryStream.narrow(leaf, {
                start: { keyValues: afterKeyValues, inclusive: false },
              });

              // The narrowed stream is a rebuilt *leaf*—not an in-memory
              // fallback—whose lower bound is the pinned prefix plus the
              // cursor key, exclusive.
              Assert.equals(narrowed.reflection?.indexBounds?.lower, {
                keyValues: ["b", ...afterKeyValues],
                inclusive: false,
              });
              Assert.equals(narrowed.reflection?.indexBounds?.upper, {
                keyValues: ["b"],
                inclusive: true,
              });

              const rest = yield* collectTexts(narrowed);
              Assert.equals(rest, ["b"]);
            }),
          );
        },
      );

      yield* Test.test("narrow pushes bounds through filter and map")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["a", "b", "c", "d"]);

              const reader = yield* DatabaseReader;
              const derived = reader
                .table(notesTable)
                .stream("by_text")
                .pipe(
                  QueryStream.filter((note) => note.text !== "c"),
                  QueryStream.map((note) => ({
                    text: String.toUpperCase(note.text),
                  })),
                );

              const page1 = yield* QueryStream.paginate(derived, {
                numItems: 1,
                cursor: null,
              });
              const afterKeyValues = (yield* Schema.decodeEffect(
                Schema.fromJsonString(QueryStreamCursor.QueryStreamCursor),
              )(page1.continueCursor)).keyValues;

              // Pure transforms narrow by narrowing their input, so the bounds
              // still reach the leaf rather than falling back to in-memory
              // key filtering.
              Assert.defined(derived.narrowWith);
              const narrowed = QueryStream.narrow(derived, {
                start: { keyValues: afterKeyValues, inclusive: false },
              });

              const collectTextsResult4 = yield* collectTexts(narrowed);
              Assert.equals(collectTextsResult4, ["B", "D"]);
            }),
          );
        },
      );

      for (const order of ["asc", "desc"] as const) {
        yield* Test.suite(`narrow (${order})`)(function* () {
          const cases = [
            { startInclusive: false, endInclusive: true },
            { startInclusive: true, endInclusive: false },
            { startInclusive: true, endInclusive: true },
            { startInclusive: false, endInclusive: false },
          ];

          for (const { startInclusive, endInclusive } of cases) {
            yield* Test.test(
              `includes start=${startInclusive} and end=${endInclusive} for keys and prefixes`,
            )(function* () {
              const c = yield* TestConfect.TestConfect;
              yield* c.run(
                Effect.gen(function* () {
                  yield* insertNotes(["a", "b", "b", "c", "d", "d", "e"]);
                  const reader = yield* DatabaseReader;
                  const leaf = reader
                    .table(notesTable)
                    .stream("by_text", order);
                  const elements = yield* Stream.runCollect(
                    leaf.annotated,
                  ).pipe(
                    Effect.provideServiceEffect(
                      QueryStreamReadBudget.QueryStreamReadBudget,
                      QueryStreamReadBudget.make({
                        maximumRowsRead: Option.none(),
                        maximumBytesRead: Option.none(),
                      }),
                    ),
                  );
                  const texts = yield* collectTexts(leaf);
                  const start = {
                    keyValues: Array.getUnsafe(elements, 1).keyValues,
                    inclusive: startInclusive,
                  };
                  const end = {
                    keyValues: Array.getUnsafe(elements, 5).keyValues,
                    inclusive: endInclusive,
                  };
                  const bounds = { start, end };
                  const prefixBounds = {
                    start: { ...start, keyValues: [Array.getUnsafe(texts, 1)] },
                    end: { ...end, keyValues: [Array.getUnsafe(texts, 5)] },
                  };
                  const expected = texts.slice(
                    startInclusive ? 1 : 2,
                    endInclusive ? 6 : 5,
                  );
                  const expectedPrefixes = texts.slice(
                    startInclusive ? 1 : 3,
                    endInclusive ? 6 : 4,
                  );
                  const narrowed = QueryStream.narrow(leaf, bounds);
                  Assert.equals(narrowed.reflection?.indexBounds, {
                    lower: order === "asc" ? start : end,
                    upper: order === "asc" ? end : start,
                  });

                  const fallback: typeof leaf = new QueryStream.QueryStream<
                    Stream.Success<typeof leaf>,
                    QueryStreamKeyLabels.QueryStreamKeyLabels<
                      ["text", "_creationTime"]
                    >,
                    typeof order,
                    Stream.Error<typeof leaf>
                  >(leaf.orderDirection, leaf.keyLayout, leaf.annotated);
                  const composed = QueryStream.merge([
                    reader
                      .table(notesTable)
                      .stream("by_text", (q) => q.lt("text", "c"), order),
                    reader
                      .table(notesTable)
                      .stream("by_text", (q) => q.gte("text", "c"), order),
                  ]).pipe(
                    QueryStream.filter(
                      (note) => note.text !== "a" && note.text !== "e",
                    ),
                    QueryStream.map((note) => ({ ...note })),
                  );
                  for (const stream of [leaf, fallback, composed]) {
                    const collectTextsResult5 = yield* collectTexts(
                      stream.pipe(QueryStream.narrow(bounds)),
                    );
                    Assert.equals(collectTextsResult5, expected);
                    const collectTextsResult6 = yield* collectTexts(
                      QueryStream.narrow(stream, prefixBounds),
                    );
                    Assert.equals(collectTextsResult6, expectedPrefixes);
                    const collectTextsResult7 = yield* collectTexts(
                      QueryStream.narrow(stream, {
                        start,
                        end: {
                          keyValues: start.keyValues,
                          inclusive: endInclusive,
                        },
                      }),
                    );
                    Assert.equals(
                      collectTextsResult7,
                      startInclusive && endInclusive ? [texts[1]] : [],
                    );
                    const collectTextsResult8 = yield* collectTexts(
                      QueryStream.narrow(stream, {
                        start: prefixBounds.start,
                        end: { ...prefixBounds.start, inclusive: endInclusive },
                      }),
                    );
                    Assert.equals(
                      collectTextsResult8,
                      startInclusive && endInclusive ? texts.slice(1, 3) : [],
                    );
                  }

                  const distinct = leaf.pipe(QueryStream.distinct(["text"]));
                  const collectTextsResult9 = yield* collectTexts(
                    QueryStream.narrow(distinct, bounds),
                  );
                  Assert.equals(
                    collectTextsResult9,
                    Array.filter(
                      texts,
                      (text, index) =>
                        texts.indexOf(text) === index &&
                        index >= (startInclusive ? 1 : 2) &&
                        index <= (endInclusive ? 5 : 4),
                    ),
                  );
                  const collectTextsResult10 = yield* collectTexts(
                    QueryStream.narrow(distinct, prefixBounds),
                  );
                  Assert.equals(collectTextsResult10, [
                    ...new Set(expectedPrefixes),
                  ]);
                  const collectTextsResult12 = yield* collectTexts(
                    QueryStream.narrow(QueryStream.reverse(leaf), {
                      start: end,
                      end: start,
                    }),
                  );
                  const collectTextsResult11 = yield* narrowed.pipe(
                    QueryStream.reverse,
                    collectTexts,
                  );
                  Assert.equals(collectTextsResult11, collectTextsResult12);
                }),
              );
            });
          }

          yield* Test.test(
            "keeps omitted sides unbounded and intersects repeated bounds",
          )(function* () {
            const c = yield* TestConfect.TestConfect;
            yield* c.run(
              Effect.gen(function* () {
                yield* insertNotes(["a", "b", "c", "d", "e"]);
                const reader = yield* DatabaseReader;
                const leaf = reader.table(notesTable).stream("by_text", order);
                const texts = yield* collectTexts(leaf);
                const start = {
                  keyValues: [Array.getUnsafe(texts, 1)],
                  inclusive: true,
                };
                const end = {
                  keyValues: [Array.getUnsafe(texts, 3)],
                  inclusive: false,
                };
                const collectTextsResult13 = yield* collectTexts(
                  QueryStream.narrow(leaf, { start }),
                );
                Assert.equals(collectTextsResult13, texts.slice(1));
                const collectTextsResult14 = yield* collectTexts(
                  QueryStream.narrow(leaf, { end }),
                );
                Assert.equals(collectTextsResult14, texts.slice(0, 3));
                const bounded = leaf.pipe(
                  QueryStream.narrow({ start }),
                  QueryStream.narrow({ end }),
                );
                const collectTextsResult15 = yield* collectTexts(bounded);
                Assert.equals(collectTextsResult15, texts.slice(1, 3));
                const collectTextsResult16 = yield* collectTexts(
                  QueryStream.narrow(bounded, {
                    start: {
                      keyValues: [Array.getUnsafe(texts, 0)],
                      inclusive: true,
                    },
                    end: {
                      keyValues: [Array.getUnsafe(texts, 4)],
                      inclusive: true,
                    },
                  }),
                );
                Assert.equals(collectTextsResult16, texts.slice(1, 3));
                const collectTextsResult17 = yield* collectTexts(
                  QueryStream.narrow(bounded, {
                    start: { ...start, inclusive: false },
                  }),
                );
                Assert.equals(collectTextsResult17, texts.slice(2, 3));
                const collectTextsResult18 = yield* collectTexts(
                  QueryStream.narrow(leaf, {
                    start: end,
                    end: start,
                  }),
                );
                Assert.equals(collectTextsResult18, []);
              }),
            );
          });

          for (const { startInclusive, endInclusive } of cases) {
            yield* Test.test(
              `narrows joined boundary rows with start=${startInclusive} and end=${endInclusive}`,
            )(function* () {
              const c = yield* TestConfect.TestConfect;
              yield* c.run(
                Effect.gen(function* () {
                  const writer = yield* DatabaseWriter;
                  const reader = yield* DatabaseReader;
                  for (const [text, tag] of [
                    ["b", "b1"],
                    ["b", "b2"],
                    ["a", "a1"],
                    ["a", "a2"],
                    ["x1", "a"],
                    ["x2", "b"],
                  ] as const) {
                    yield* writer.table(notesTable).insert({ text, tag });
                  }
                  const joined = reader
                    .table(notesTable)
                    .stream("by_text", (q) => q.gte("text", "x"), order)
                    .pipe(
                      QueryStream.flatMap(
                        (note) =>
                          reader
                            .table(notesTable)
                            .stream(
                              "by_text",
                              (q) => q.eq("text", note.tag ?? ""),
                              order,
                            ),
                        {
                          innerKeyLayout: Result.getOrThrowWith(
                            QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                            identity,
                          ),
                        },
                      ),
                    );
                  const elements = yield* Stream.runCollect(
                    joined.annotated,
                  ).pipe(
                    Effect.provideServiceEffect(
                      QueryStreamReadBudget.QueryStreamReadBudget,
                      QueryStreamReadBudget.make({
                        maximumRowsRead: Option.none(),
                        maximumBytesRead: Option.none(),
                      }),
                    ),
                  );
                  // Exercise endpoints within one outer row and across two rows.
                  for (const endIndex of [1, 3]) {
                    const result = yield* Stream.runCollect(
                      QueryStream.narrow(joined, {
                        start: {
                          keyValues: Array.getUnsafe(elements, 0).keyValues,
                          inclusive: startInclusive,
                        },
                        end: {
                          keyValues: Array.getUnsafe(elements, endIndex)
                            .keyValues,
                          inclusive: endInclusive,
                        },
                      }).annotated,
                    ).pipe(
                      Effect.provideServiceEffect(
                        QueryStreamReadBudget.QueryStreamReadBudget,
                        QueryStreamReadBudget.make({
                          maximumRowsRead: Option.none(),
                          maximumBytesRead: Option.none(),
                        }),
                      ),
                    );
                    Assert.equals(
                      result,
                      elements.slice(
                        startInclusive ? 0 : 1,
                        endIndex + (endInclusive ? 1 : 0),
                      ),
                    );
                  }
                }),
              );
            });
          }
        });
      }

      yield* Test.test("paginates through duplicate index values")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              // Duplicate "banana"s make cursors land *between* rows that share
              // the first key position, so resuming exercises the
              // composite-key range decomposition (text, then `_creationTime`,
              // then `_id`).
              yield* insertNotes(["banana", "apple", "banana"]);

              const reader = yield* DatabaseReader;
              const stream = reader.table(notesTable).stream("by_text");

              const pages = yield* paginateAll(stream, 1);
              Assert.equals(
                Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
                [["apple"], ["banana"], ["banana"]],
              );
            }),
          );
        },
      );

      yield* Test.test(
        "paginates an index on a field of a string parent as a missing field",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            yield* Effect.forEach(
              [
                { label: "string", dimensions: "abc" },
                { label: "long", dimensions: { length: 5 } },
                { label: "missing", dimensions: {} },
                { label: "short", dimensions: { length: 1 } },
              ],
              (parcel) => writer.table(parcelsTable).insert(parcel),
              { concurrency: 1 },
            );

            const reader = yield* DatabaseReader;
            const stream = reader.table(parcelsTable).stream("by_length");

            const pages = yield* paginateAll(stream, 1);
            Assert.equals(
              Array.map(pages, (page) =>
                Array.map(page, (parcel) => parcel.label),
              ),
              [["string"], ["missing"], ["short"], ["long"]],
            );
          }),
        );
      });

      yield* Test.test("paginates descending streams with pushed-down cursors")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["a", "b", "c"]);

              const reader = yield* DatabaseReader;
              const stream = reader.table(notesTable).stream("by_text", "desc");

              const pages = yield* paginateAll(stream, 1);
              Assert.equals(
                Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
                [["c"], ["b"], ["a"]],
              );
            }),
          );
        },
      );

      yield* Test.test("cursors compose with range bounds from the query spec")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["banana", "apple", "cherry"]);

              const reader = yield* DatabaseReader;
              const stream = reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "b"));

              const pages = yield* paginateAll(stream, 1);
              Assert.equals(
                Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
                [["banana"], ["cherry"]],
              );
            }),
          );
        },
      );

      yield* Test.test("flatMap joins each outer document to an inner stream")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;
              const reader = yield* DatabaseReader;

              // Inner rows, keyed by text; outer rows reference them via `tag`.
              for (const [text, tag] of [
                ["a", "a1"],
                ["a", "a2"],
                ["b", "b1"],
                ["x1", "a"],
                ["x2", "b"],
                ["x3", "none"],
              ] as const) {
                yield* writer.table(notesTable).insert({ text, tag });
              }

              const outer = reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "x"));
              const joined = outer.pipe(
                QueryStream.flatMap(
                  (note) =>
                    reader
                      .table(notesTable)
                      .stream("by_text", (q) => q.eq("text", note.tag ?? "")),
                  {
                    innerKeyLayout: Result.getOrThrowWith(
                      QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                      identity,
                    ),
                  },
                ),
              );

              const tags = yield* Stream.runCollect(joined).pipe(
                Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
              );
              // x1 → the "a" rows in creation order, x2 → the "b" row, and
              // x3's empty inner stream contributes nothing visible.
              Assert.equals(tags, ["a1", "a2", "b1"]);

              // Filtered-out outer documents contribute nothing visible either.
              const filteredJoin = outer.pipe(
                QueryStream.filterEffect((note) =>
                  Effect.succeed(note.text !== "x2"),
                ),
                QueryStream.flatMap(
                  (note) =>
                    reader
                      .table(notesTable)
                      .stream("by_text", (q) => q.eq("text", note.tag ?? "")),
                  {
                    innerKeyLayout: Result.getOrThrowWith(
                      QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                      identity,
                    ),
                  },
                ),
              );
              const filteredTags = yield* Stream.runCollect(filteredJoin).pipe(
                Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
              );
              Assert.equals(filteredTags, ["a1", "a2"]);
            }),
          );
        },
      );

      yield* Test.test("flatMap paginates across inner-stream boundaries")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;
              const reader = yield* DatabaseReader;

              // The "b" row is inserted *first*, so its creation time is the
              // smallest: if resuming wrongly applied the boundary row's inner
              // bound to every row (as `convex-helpers` does), the "b" row
              // would be skipped on the page after a mid-"a" cursor.
              for (const [text, tag] of [
                ["b", "b1"],
                ["a", "a1"],
                ["a", "a2"],
                ["x0", "none"],
                ["x1", "a"],
                ["x2", "b"],
              ] as const) {
                yield* writer.table(notesTable).insert({ text, tag });
              }

              const joined = reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "x"))
                .pipe(
                  QueryStream.flatMap(
                    (note) =>
                      reader
                        .table(notesTable)
                        .stream("by_text", (q) => q.eq("text", note.tag ?? "")),
                    {
                      innerKeyLayout: Result.getOrThrowWith(
                        QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                        identity,
                      ),
                    },
                  ),
                );

              const pages = yield* paginateAll(joined, 1);
              Assert.equals(
                Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
                [["a1"], ["a2"], ["b1"]],
              );
            }),
          );
        },
      );

      yield* Test.test(
        "flatMap with onEmpty keeps outer documents that have no inner rows",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            for (const [text, tag] of [
              ["b", "b1"],
              ["a", "a1"],
              ["a", "a2"],
              ["x0", "none"],
              ["x1", "a"],
              ["x2", "b"],
            ] as const) {
              yield* writer.table(notesTable).insert({ text, tag });
            }

            const outer = reader
              .table(notesTable)
              .stream("by_text", (q) => q.gte("text", "x"));
            type Note = Stream.Success<typeof outer>;
            const inner = (note: Note) =>
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.eq("text", note.tag ?? ""));

            // "x0" has no inner rows: the placeholder stands in for them, in
            // the position its inner rows would have had, and pagination
            // steps past it like any element.
            const joined = outer.pipe(
              QueryStream.flatMap(inner, {
                innerKeyLayout: Result.getOrThrowWith(
                  QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                  identity,
                ),
                onEmpty: (note) => ({ tag: `none for ${note.text}` }),
              }),
            );
            const pages = yield* paginateAll(joined, 1);
            Assert.equals(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
              [["none for x0"], ["a1"], ["a2"], ["b1"]],
            );

            // An outer document filtered out upstream contributes no
            // placeholder.
            const withoutX0 = outer.pipe(
              QueryStream.filter((note) => note.text !== "x0"),
              QueryStream.flatMap(inner, {
                innerKeyLayout: Result.getOrThrowWith(
                  QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                  identity,
                ),
                onEmpty: (note) => ({ tag: `none for ${note.text}` }),
              }),
            );
            const pipeResult2 = yield* Stream.runCollect(withoutX0).pipe(
              Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
            );
            Assert.equals(pipeResult2, ["a1", "a2", "b1"]);
          }),
        );
      });

      yield* Test.test(
        "effectful transforms keep stream order at any concurrency",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["c", "a", "b"]);

            const reader = yield* DatabaseReader;
            const noteStream = reader.table(notesTable).stream("by_text");
            const makeTransform = Effect.fnUntraced(function* (
              predecessors: number,
            ) {
              const releaseA = yield* Deferred.make<void>();
              const completionOrder: Array<string> = [];
              const transform = Effect.fnUntraced(function* (text: string) {
                if (text === "a") {
                  yield* Deferred.await(releaseA);
                }
                completionOrder.push(text);
                if (text !== "a" && completionOrder.length === predecessors) {
                  yield* Deferred.succeed(releaseA, undefined);
                }
                return String.toUpperCase(text);
              });
              return { transform, completionOrder };
            });

            // The first element's effect finishes last.
            const mapped = yield* makeTransform(2);

            const shouted = noteStream.pipe(
              QueryStream.mapEffect((note) => mapped.transform(note.text), {
                concurrency: "unbounded",
              }),
            );
            const runCollectResult = yield* Stream.runCollect(shouted);
            Assert.equals(runCollectResult, ["A", "B", "C"]);
            Assert.equals(Array.takeRight(mapped.completionOrder, 1), ["a"]);

            const filtered = yield* makeTransform(1);
            const withoutB = QueryStream.filterEffect(
              noteStream,
              (note) =>
                Effect.map(
                  filtered.transform(note.text),
                  (text) => text !== "B",
                ),
              { concurrency: 2 },
            );
            const collectTextsResult19 = yield* collectTexts(withoutB);
            Assert.equals(collectTextsResult19, ["a", "c"]);
            Assert.equals(
              Array.filter(filtered.completionOrder, (text) => text !== "c"),
              ["b", "a"],
            );

            // Still a query stream: it paginates.
            const paginated = yield* makeTransform(1);
            const page = yield* QueryStream.paginate(
              noteStream.pipe(
                QueryStream.mapEffect(
                  (note) => paginated.transform(note.text),
                  {
                    concurrency: "unbounded",
                  },
                ),
              ),
              {
                numItems: 2,
                cursor: null,
              },
            );
            Assert.equals(page.page, ["A", "B"]);
            Assert.equals(
              Array.filter(paginated.completionOrder, (text) => text !== "c"),
              ["b", "a"],
            );
          }),
        );
      });

      yield* Test.test("reverse runs a composition in the opposite direction")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;
              const reader = yield* DatabaseReader;

              for (const [text, tag] of [
                ["b", "b1"],
                ["a", "a1"],
                ["a", "a2"],
                ["x0", "none"],
                ["x1", "a"],
                ["x2", "b"],
              ] as const) {
                yield* writer.table(notesTable).insert({ text, tag });
              }

              const noteStream = reader.table(notesTable).stream("by_text");
              const collectTextsResult20 = yield* noteStream.pipe(
                QueryStream.reverse,
                collectTexts,
              );
              Assert.equals(collectTextsResult20, [
                "x2",
                "x1",
                "x0",
                "b",
                "a",
                "a",
              ]);
              // Reversing twice is the original direction.
              const collectTextsResult21 = yield* noteStream.pipe(
                QueryStream.reverse,
                QueryStream.reverse,
                collectTexts,
              );
              Assert.equals(collectTextsResult21, [
                "a",
                "a",
                "b",
                "x0",
                "x1",
                "x2",
              ]);

              // Through a merge and the transforms.
              const feed = QueryStream.merge([
                reader
                  .table(notesTable)
                  .stream("by_text", (q) => q.lt("text", "b")),
                reader
                  .table(notesTable)
                  .stream("by_text", (q) => q.gte("text", "b")),
              ]).pipe(
                QueryStream.filter((note) => note.text !== "x1"),
                QueryStream.map((note) => note.text),
              );
              const runCollectResult2 = yield* feed.pipe(
                QueryStream.reverse,
                Stream.runCollect,
              );
              Assert.equals(runCollectResult2, ["x2", "x0", "b", "a", "a"]);

              // Through a join—the inner streams reverse with the outer—and
              // on to pagination, with cursors still pushed down.
              const joined = reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "x"))
                .pipe(
                  QueryStream.flatMap(
                    (note) =>
                      reader
                        .table(notesTable)
                        .stream("by_text", (q) => q.eq("text", note.tag ?? "")),
                    {
                      innerKeyLayout: Result.getOrThrowWith(
                        QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                        identity,
                      ),
                    },
                  ),
                );
              const pages = yield* paginateAll(QueryStream.reverse(joined), 1);
              Assert.equals(
                Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
                [["b1"], ["a2"], ["a1"]],
              );

              const firstPerText = noteStream.pipe(
                QueryStream.distinct(["text"]),
              );
              const runCollectResult4 = yield* Stream.runCollect(firstPerText);
              const runCollectResult3 = yield* firstPerText.pipe(
                QueryStream.reverse,
                Stream.runCollect,
              );
              Assert.equals(
                runCollectResult3,
                Array.reverse(runCollectResult4),
              );
            }),
          );
        },
      );

      yield* Test.test("distinct keeps the first document per group")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              const writer = yield* DatabaseWriter;
              const reader = yield* DatabaseReader;

              for (const [text, tag] of [
                ["a", "a1"],
                ["a", "a2"],
                ["b", "b1"],
                ["b", "b2"],
                ["c", "c1"],
              ] as const) {
                yield* writer.table(notesTable).insert({ text, tag });
              }

              const firstPerText = yield* collectTags(
                reader
                  .table(notesTable)
                  .stream("by_text")
                  .pipe(QueryStream.distinct(["text"])),
              );
              Assert.equals(firstPerText, ["a1", "b1", "c1"]);

              // In descending order, the first document of each group is the
              // group's last in ascending order.
              const firstPerTextDesc = yield* collectTags(
                reader
                  .table(notesTable)
                  .stream("by_text", "desc")
                  .pipe(QueryStream.distinct(["text"])),
              );
              Assert.equals(firstPerTextDesc, ["c1", "b2", "a2"]);
            }),
          );
        },
      );

      yield* Test.test("distinct paginates group by group")(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            for (const [text, tag] of [
              ["a", "a1"],
              ["a", "a2"],
              ["b", "b1"],
              ["b", "b2"],
              ["c", "c1"],
            ] as const) {
              yield* writer.table(notesTable).insert({ text, tag });
            }

            const distinctTexts = reader
              .table(notesTable)
              .stream("by_text")
              .pipe(QueryStream.distinct(["text"]));

            const pages = yield* paginateAll(distinctTexts, 1);
            Assert.equals(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
              [["a1"], ["b1"], ["c1"]],
            );

            // Filtering *after* distinct filters the kept documents.
            const filtered = distinctTexts.pipe(
              QueryStream.filterEffect((note) =>
                Effect.succeed(note.tag !== "b1"),
              ),
            );
            const filteredPages = yield* paginateAll(filtered, 1);
            Assert.equals(
              Array.map(filteredPages, (page) =>
                Array.map(page, (doc) => doc.tag),
              ),
              [["a1"], ["c1"]],
            );
          }),
        );
      });

      yield* Test.test(
        "renameKey relabels ordering positions so foreign streams merge",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            yield* writer.table(notesTable).insert({ text: "a", tag: "ta1" });
            yield* writer.table(notesTable).insert({
              author: { name: "A", role: "admin" },
              tag: "tr1",
              text: "x1",
            });
            yield* writer.table(notesTable).insert({ text: "m", tag: "ta2" });
            yield* writer.table(notesTable).insert({
              author: { name: "U", role: "user" },
              tag: "tr2",
              text: "x2",
            });

            // Two different indexes over the same table: the range bounds
            // keep their document sets disjoint.
            const byText = reader
              .table(notesTable)
              .stream("by_text", (q) => q.lt("text", "x"));
            const byRole = reader
              .table(notesTable)
              .stream("by_role", (q) => q.gte("author.role", "admin"));

            // `by_role`'s key is ["author.role", "_creationTime"]; relabel
            // it to merge positionally with `by_text`. Convex's string order
            // interleaves the values: "a" < "admin" < "m" < "user".
            const merged = QueryStream.merge([
              byText,
              byRole.pipe(QueryStream.renameKey(["text", "_creationTime"])),
            ]);

            const tags = yield* Stream.runCollect(merged).pipe(
              Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
            );
            Assert.equals(tags, ["ta1", "tr1", "ta2", "tr2"]);

            // Pagination narrows through the relabeling into both leaves:
            // bounds are positional values, so the relabeled branch's leaf
            // receives them against its own fields.
            const pages = yield* paginateAll(merged, 1);
            Assert.equals(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
              [["ta1"], ["tr1"], ["ta2"], ["tr2"]],
            );
          }),
        );
      });

      yield* Test.test(
        "renameKey and distinct see through flatMap tiebreakers",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            for (const [text, tag] of [
              ["b", "b1"],
              ["a", "a1"],
              ["a", "a2"],
              ["x0", "none"],
              ["x1", "a"],
              ["x2", "b"],
            ] as const) {
              yield* writer.table(notesTable).insert({ text, tag });
            }

            // Type-level key ["text", "_creationTime", "_creationTime"]; the
            // runtime key also carries the outer row's `_id` in the middle.
            const joined = reader
              .table(notesTable)
              .stream("by_text", (q) => q.gte("text", "x"))
              .pipe(
                QueryStream.flatMap(
                  (note) =>
                    reader
                      .table(notesTable)
                      .stream("by_text", (q) => q.eq("text", note.tag ?? "")),
                  {
                    innerKeyLayout: Result.getOrThrowWith(
                      QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                      identity,
                    ),
                  },
                ),
              );
            Assert.equals(QueryStreamKeyLayout.positions(joined.keyLayout), [
              { _tag: "Visible", label: "text" },
              { _tag: "Visible", label: "_creationTime" },
              { _tag: "ImplicitId" },
              { _tag: "Visible", label: "_creationTime" },
              { _tag: "ImplicitId" },
            ]);

            // Relabeling names only the type-visible positions.
            const relabeled = joined.pipe(
              QueryStream.renameKey([
                "outerText",
                "outerCreated",
                "innerCreated",
              ]),
            );
            Assert.equals(QueryStreamKeyLayout.positions(relabeled.keyLayout), [
              { _tag: "Visible", label: "outerText" },
              { _tag: "Visible", label: "outerCreated" },
              { _tag: "ImplicitId" },
              { _tag: "Visible", label: "innerCreated" },
              { _tag: "ImplicitId" },
            ]);
            const pages = yield* paginateAll(relabeled, 1);
            Assert.equals(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
              [["a1"], ["a2"], ["b1"]],
            );

            // Distinct over the outer key keeps each outer row's first inner
            // document; the "x0" row has none.
            const tagsOfResult = yield* collectTags(
              joined.pipe(QueryStream.distinct(["text"])),
            );
            Assert.equals(tagsOfResult, ["a1", "b1"]);

            // A prefix reaching into the inner key spans the outer `_id`.
            const tagsOfResult2 = yield* collectTags(
              joined.pipe(
                QueryStream.distinct([
                  "text",
                  "_creationTime",
                  "_creationTime",
                ]),
              ),
            );
            Assert.equals(tagsOfResult2, ["a1", "a2", "b1"]);
          }),
        );
      });

      yield* Test.test(
        "paginates nested inner joins with their complete layouts",
      )(function* () {
        const c = yield* TestConfect.TestConfect;
        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;
            for (const text of ["outer", "outer", "middle", "middle"]) {
              yield* writer.table(notesTable).insert({ text });
            }
            for (const tag of ["l1", "l2"]) {
              yield* writer.table(notesTable).insert({ text: "leaf", tag });
            }
            const scan = (text: string) =>
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.eq("text", text));
            const leaf = scan("leaf");
            const inner = QueryStream.flatMap(scan("middle"), () => leaf, {
              innerKeyLayout: leaf.keyLayout,
            });
            const joined = QueryStream.flatMap(scan("outer"), () => inner, {
              innerKeyLayout: inner.keyLayout,
            });
            Assert.equals(QueryStreamKeyLayout.positions(joined.keyLayout), [
              { _tag: "Visible", label: "_creationTime" },
              { _tag: "ImplicitId" },
              { _tag: "Visible", label: "_creationTime" },
              { _tag: "ImplicitId" },
              { _tag: "Visible", label: "_creationTime" },
              { _tag: "ImplicitId" },
            ]);
            const renamed = QueryStream.renameKey(joined, [
              "outer",
              "middle",
              "leaf",
            ]);
            const merged = QueryStream.merge([
              renamed,
              QueryStream.empty<Stream.Success<typeof renamed>>()(
                renamed.keyLayout,
              ),
            ]);
            const expected = ["l1", "l2", "l1", "l2", "l1", "l2", "l1", "l2"];

            const paginateAllResult = yield* paginateAll(merged, 1);
            Assert.equals(pageTags(paginateAllResult), expected);
            const paginateAllResult2 = yield* paginateAll(
              QueryStream.reverse(merged),
              2,
            );
            Assert.equals(
              pageTags(paginateAllResult2),
              Array.reverse(expected),
            );
          }),
        );
      });

      yield* Test.test(
        "joins zero-width by_id keys and pads composite empty layouts",
      )(function* () {
        const c = yield* TestConfect.TestConfect;
        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;
            const id = yield* writer.table(notesTable).insert({ text: "only" });
            const pinned = reader
              .table(notesTable)
              .stream("by_id", (q) => q.eq("_id", id));
            const outer = reader.table(notesTable).stream("by_creation_time");
            const joined = QueryStream.flatMap(outer, () => pinned, {
              innerKeyLayout: pinned.keyLayout,
            });
            Assert.equals(
              QueryStreamKeyLayout.positions(joined.keyLayout),
              QueryStreamKeyLayout.positions(outer.keyLayout),
            );
            Assert.equals(
              Array.map(
                (yield* paginateAll(joined, 1)).flat(),
                (doc) => doc.text,
              ),
              ["only"],
            );
            const zeroEmpty = QueryStream.empty<
              Stream.Success<typeof pinned>
            >()(pinned.keyLayout);
            Assert.equals(
              QueryStreamKeyLayout.positions(
                QueryStream.merge([pinned, zeroEmpty]).keyLayout,
              ),
              [],
            );
            const innerKeyLayout = QueryStreamKeyLayout.concat(
              outer.keyLayout,
              outer.keyLayout,
            );
            const compositeEmpty =
              QueryStream.empty<Stream.Success<typeof outer>>()(innerKeyLayout);
            const placeholders = QueryStream.flatMap(
              outer,
              () => compositeEmpty,
              { innerKeyLayout, onEmpty: (doc) => doc },
            );
            const annotated = yield* Stream.runCollect(
              placeholders.annotated,
            ).pipe(
              Effect.provideServiceEffect(
                QueryStreamReadBudget.QueryStreamReadBudget,
                QueryStreamReadBudget.make({
                  maximumRowsRead: Option.none(),
                  maximumBytesRead: Option.none(),
                }),
              ),
            );
            Assert.equals(annotated[0].keyValues.slice(-4), [
              null,
              null,
              null,
              null,
            ]);
            Assert.equals(
              Array.map(
                (yield* paginateAll(placeholders, 1)).flat(),
                (doc) => doc.text,
              ),
              ["only"],
            );
          }),
        );
      });

      yield* Test.test(
        "resumes a fully eq-pinned by_id stream from its cursor",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const noteId = yield* writer
              .table(notesTable)
              .insert({ text: "only" });
            yield* writer.table(notesTable).insert({ text: "other" });

            const reader = yield* DatabaseReader;
            // Pinning the whole `by_id` key leaves an *empty* key; the
            // cursor round-trip must not rebuild ranges past the index's
            // fields.
            const pinned = reader
              .table(notesTable)
              .stream("by_id", (q) => q.eq("_id", noteId));

            const page1 = yield* QueryStream.paginate(pinned, {
              numItems: 1,
              cursor: null,
            });
            Assert.equals(
              Array.map(page1.page, (doc) => doc.text),
              ["only"],
            );

            const page2 = yield* QueryStream.paginate(pinned, {
              numItems: 1,
              cursor: page1.continueCursor,
            });
            Assert.equals(page2.page, []);
            Assert.equals(page2.isDone, true);
          }),
        );
      });

      yield* Test.test(
        "treats an exclusive-inclusive bound at the same key as empty",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["a", "b", "c"]);

            const reader = yield* DatabaseReader;
            const stream = reader.table(notesTable).stream("by_text");

            const page1 = yield* QueryStream.paginate(stream, {
              numItems: 2,
              cursor: null,
            });
            // A page pinned as (cursor, cursor] is the empty range—the
            // boundary row must not be re-emitted by the pushed-down ranges.
            const emptyPinned = yield* QueryStream.paginate(stream, {
              numItems: 5,
              cursor: page1.continueCursor,
              endCursor: page1.continueCursor,
            });
            Assert.equals(emptyPinned.page, []);
          }),
        );
      });

      yield* Test.test(
        "fails with the InvalidCursor signal on a malformed cursor",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["a"]);

            const reader = yield* DatabaseReader;
            const stream = reader.table(notesTable).stream("by_text");

            const fromCursor = (cursor: string) =>
              QueryStream.paginate(stream, {
                numItems: 1,
                cursor: Cursor.Cursor.make(cursor),
              }).pipe(Effect.catchDefect((defect) => Effect.succeed(defect)));

            // Malformed JSON, and a stale cursor with the wrong key arity
            // (`by_text` keys have three components: text, _creationTime,
            // _id).
            for (const cursor of ["_notjson", "[1, 2]"]) {
              const defect = yield* fromCursor(cursor);
              Assert.hasProperty(defect, "data");
              Assert.propertyEquals(
                defect.data,
                "paginationError",
                "InvalidCursor",
              );
            }
          }),
        );
      });

      yield* Test.test(
        "binds continuation and split cursors to the composed key layout",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            yield* insertNotes(["a", "b", "c"]);
            const reader = yield* DatabaseReader;
            const source = reader.table(notesTable).stream("by_text");
            const page = yield* QueryStream.paginate(source, {
              cursor: null,
              numItems: 10,
              maximumRowsRead: 2,
            });
            Assert.ok(Predicate.isString(page.splitCursor));
            const relabeled = source.pipe(
              QueryStream.renameKey(["body", "_creationTime"]),
            );

            for (const cursor of [page.continueCursor, page.splitCursor]) {
              const key = yield* Schema.decodeEffect(
                QueryStreamCursor.fromKeyLayout(source.keyLayout),
              )(cursor);
              Assert.strictEquals(QueryStreamKey.values(key).length, 3);

              for (const bound of ["cursor", "endCursor"] as const) {
                const result = yield* QueryStream.paginate(relabeled, {
                  cursor: null,
                  numItems: 10,
                  [bound]: cursor,
                }).pipe(Effect.catchDefect(Effect.succeed));
                Assert.hasProperty(result, "data");
                Assert.propertyEquals(
                  result.data,
                  "paginationError",
                  "InvalidCursor",
                );
              }
            }

            const rest = yield* QueryStream.paginate(
              source.pipe(QueryStream.map((note) => note.text)),
              {
                cursor: page.continueCursor,
                numItems: 10,
              },
            );
            Assert.equals(rest.page, ["c"]);
            const previous = yield* source.pipe(
              QueryStream.reverse,
              QueryStream.paginate({
                cursor: page.continueCursor,
                numItems: 10,
              }),
            );
            Assert.equals(
              Array.map(previous.page, (note) => note.text),
              ["a"],
            );
          }),
        );
      });

      yield* Test.test("filter and map keep the stream paginable")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["a", "b", "c", "d"]);

              const reader = yield* DatabaseReader;

              const shouted = reader
                .table(notesTable)
                .stream("by_text")
                .pipe(
                  QueryStream.filter((note) => note.text !== "b"),
                  QueryStream.map((note) => String.toUpperCase(note.text)),
                );

              const page1 = yield* QueryStream.paginate(shouted, {
                numItems: 2,
                cursor: null,
              });
              Assert.equals(page1.page, ["A", "C"]);

              // The filtered-out "b" still advanced the cursor.
              const page2 = yield* QueryStream.paginate(shouted, {
                numItems: 2,
                cursor: page1.continueCursor,
              });
              Assert.equals(page2.page, ["D"]);
              Assert.equals(page2.isDone, true);
            }),
          );
        },
      );

      yield* Test.test("unique succeeds on zero or one and fails on two")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["apple", "banana", "banana"]);

              const reader = yield* DatabaseReader;
              const byText = (text: string) =>
                reader
                  .table(notesTable)
                  .stream("by_text", (q) => q.eq("text", text));

              const none = yield* QueryStream.unique(byText("missing"));
              Assert.equals(Option.isNone(none), true);

              const one = yield* QueryStream.unique(byText("apple"));
              Assert.equals(
                Option.map(one, (doc) => doc.text),
                Option.some("apple"),
              );

              const two = yield* byText("banana").pipe(
                QueryStream.unique,
                Effect.result,
              );
              Assert.equals(
                Result.match(two, {
                  onFailure: (error) => error._tag,
                  onSuccess: () => "unexpected success",
                }),
                "NotUniqueError",
              );
            }),
          );
        },
      );
    },
  );

  yield* Test.suite("QueryStream types")(function* () {
    // Read off the stream's phantom markers, so these need no updating when
    // the class gains a parameter.
    type LabelsOf<S extends QueryStream.Any> = Types.Invariant.Type<
      S["~labels"]
    >;
    type DirectionOf<S extends QueryStream.Any> = Types.Covariant.Type<
      S["~direction"]
    >;

    class SomeService extends Context.Service<
      SomeService,
      { readonly check: (text: string) => Effect.Effect<boolean> }
    >()("@confect/server/test/mock-backend/queryStream.test/SomeService") {}

    yield* Test.fn("infers the remaining visible labels from eq pinning")(
      () => {
        void Effect.gen(function* () {
          const reader = yield* DatabaseReader;

          const full = reader.table(notesTable).stream("by_text");
          expectTypeOf<LabelsOf<typeof full>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime"]
            >
          >();

          const pinned = reader
            .table(notesTable)
            .stream("by_text", (q) => q.eq("text", "x"));
          expectTypeOf<LabelsOf<typeof pinned>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["_creationTime"]
            >
          >();

          // Bounded fields still vary, so they are not consumed.
          const bounded = reader
            .table(notesTable)
            .stream("by_text", (q) => q.gte("text", "a"));
          expectTypeOf<LabelsOf<typeof bounded>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime"]
            >
          >();

          const byCreationTime = reader
            .table(notesTable)
            .stream("by_creation_time");
          expectTypeOf<LabelsOf<typeof byCreationTime>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["_creationTime"]
            >
          >();

          // A QueryStream is a genuine Stream…
          expectTypeOf(pinned).toExtend<
            Stream.Stream<{ text: string }, Document.DocumentDecodeError>
          >();

          // …and generic Stream combinators degrade it to a plain Stream.
          const degraded = Stream.map(pinned, (note) => note.text);
          expectTypeOf<typeof degraded>().toEqualTypeOf<
            Stream.Stream<string, Document.DocumentDecodeError>
          >();

          // Narrowing requires at least one defined endpoint in either call form.
          const start = { keyValues: ["a"], inclusive: true };
          const end = { keyValues: ["z"], inclusive: false };
          const startOnly = QueryStream.narrow(full, { start });
          const endOnly = full.pipe(QueryStream.narrow({ end }));
          const between = QueryStream.narrow(full, { start, end });
          expectTypeOf<typeof startOnly>().toEqualTypeOf<typeof full>();
          expectTypeOf<typeof endOnly>().toEqualTypeOf<typeof full>();
          expectTypeOf<typeof between>().toEqualTypeOf<typeof full>();

          // @ts-expect-error—empty bounds do not narrow a stream.
          void QueryStream.narrow(full, {});
          // @ts-expect-error—the data-last form also requires an endpoint.
          QueryStream.narrow({});
          // @ts-expect-error—explicitly undefined endpoints are still absent.
          void QueryStream.narrow(full, {
            start: undefined,
            end: undefined,
          });
          // @ts-expect-error—an undefined start alone is not a bound.
          QueryStream.narrow({ start: undefined });
          // @ts-expect-error—an undefined end alone is not a bound.
          QueryStream.narrow({ end: undefined });

          // Streams pinned the same way merge; the pinned values may differ.
          void QueryStream.merge([pinned, pinned]);
          // Streams over the same index remain mergeable with
          // `by_creation_time` streams: both are ordered by the same remaining
          // key.
          void QueryStream.merge([pinned, byCreationTime]);

          // @ts-expect-error—visible labels differ: ["text", "_creationTime"]
          void QueryStream.merge([pinned, full]);

          void reader
            .table(notesTable)
            // @ts-expect-error—`eq` must target the next index field.
            .stream("by_text", (q) => q.eq("tag", "x"));

          void reader
            .table(notesTable)
            // @ts-expect-error—the value must match the field's type.
            .stream("by_text", (q) => q.eq("text", 42));

          void reader.table(notesTable).stream("by_text", (q) => {
            const lowerBounded = q.gte("text", "a");
            // After a lower bound, `eq` is gone.
            expectTypeOf(lowerBounded).not.toHaveProperty("eq");
            return lowerBounded;
          });

          // Pure `filter`/`map` keep the visible labels and leave E/R untouched.
          const pureFiltered = QueryStream.filter(
            pinned,
            (note) => note.text !== "",
          );
          expectTypeOf<LabelsOf<typeof pureFiltered>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["_creationTime"]
            >
          >();
          const pureMapped = QueryStream.map(pinned, (note) => note.text);
          expectTypeOf<typeof pureMapped>().toEqualTypeOf<
            QueryStream.QueryStream<
              string,
              QueryStreamKeyLabels.QueryStreamKeyLabels<["_creationTime"]>,
              "asc",
              Document.DocumentDecodeError,
              never
            >
          >();

          // The predicate's error and requirement channels surface in the
          // stream's channels.
          const filtered = QueryStream.filterEffect(pinned, (note) =>
            Effect.flatMap(SomeService, (service) => service.check(note.text)),
          );
          expectTypeOf<
            Stream.Services<typeof filtered>
          >().toEqualTypeOf<SomeService>();

          // flatMap concatenates visible labels at the type level.
          const joined = QueryStream.flatMap(bounded, (_note) => pinned, {
            innerKeyLayout: Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["_creationTime"]),
              identity,
            ),
          });
          expectTypeOf<LabelsOf<typeof joined>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime", "_creationTime"]
            >
          >();
          // Without onEmpty, the elements are exactly the inner documents.
          expectTypeOf<Stream.Success<typeof joined>>().toEqualTypeOf<
            Stream.Success<typeof pinned>
          >();

          void QueryStream.flatMap(bounded, (_note) => pinned, {
            // @ts-expect-error—innerKeyLayout must match the inner stream's visible labels.
            innerKeyLayout: Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
              identity,
            ),
          });

          // distinct preserves the visible labels and requires a prefix of them.
          const distinctTexts = QueryStream.distinct(full, ["text"]);
          expectTypeOf<LabelsOf<typeof distinctTexts>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime"]
            >
          >();

          // @ts-expect-error—labels must be a prefix of the visible labels.
          void QueryStream.distinct(full, ["_creationTime"]);

          // @ts-expect-error—"text" is pinned away on this stream's key.
          void QueryStream.distinct(pinned, ["text"]);

          // renameKey relabels visible positions one-for-one.
          const relabeled = QueryStream.renameKey(full, [
            "renamed",
            "_creationTime",
          ]);
          expectTypeOf<LabelsOf<typeof relabeled>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["renamed", "_creationTime"]
            >
          >();

          // @ts-expect-error—the new key must have as many fields as the old.
          void QueryStream.renameKey(full, ["_creationTime"]);

          // empty takes its document type explicitly and its key literally.
          const nothing = QueryStream.empty<{ readonly text: string }>()(
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
              identity,
            ),
          );
          expectTypeOf<LabelsOf<typeof nothing>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime"]
            >
          >();
          expectTypeOf<DirectionOf<typeof nothing>>().toEqualTypeOf<"asc">();
          const nothingDescending = QueryStream.empty<{
            readonly text: string;
          }>()(
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
              identity,
            ),
            "desc",
          );
          expectTypeOf<
            DirectionOf<typeof nothingDescending>
          >().toEqualTypeOf<"desc">();

          // With onEmpty, the elements are the inner documents or the placeholder.
          const withPlaceholder = QueryStream.flatMap(
            bounded,
            (_note) => pinned,
            {
              innerKeyLayout: Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex(["_creationTime"]),
                identity,
              ),
              onEmpty: (note) => ({ missingFor: note.text }),
            },
          );
          expectTypeOf<LabelsOf<typeof withPlaceholder>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime", "_creationTime"]
            >
          >();
          expectTypeOf<Stream.Success<typeof withPlaceholder>>().toEqualTypeOf<
            Stream.Success<typeof pinned> | { missingFor: string }
          >();

          // A flatMap result relabels by its type-level (tiebreaker-free) key.
          const relabeledJoin = QueryStream.renameKey(joined, ["a", "b", "c"]);
          expectTypeOf<LabelsOf<typeof relabeledJoin>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["a", "b", "c"]>
          >();

          // The order direction is tracked in the type: "asc" when omitted, a
          // literal when given one, the union when only known at runtime.
          expectTypeOf<DirectionOf<typeof full>>().toEqualTypeOf<"asc">();
          const descending = reader.table(notesTable).stream("by_text", "desc");
          expectTypeOf<
            DirectionOf<typeof descending>
          >().toEqualTypeOf<"desc">();
          const descendingBounded = reader
            .table(notesTable)
            .stream("by_text", (q) => q.gte("text", "a"), "desc");
          expectTypeOf<
            DirectionOf<typeof descendingBounded>
          >().toEqualTypeOf<"desc">();
          const runtimeOrder =
            "asc" as QueryStreamOrderDirection.QueryStreamOrderDirection;
          const dynamic = reader
            .table(notesTable)
            .stream("by_text", runtimeOrder);
          expectTypeOf<
            DirectionOf<typeof dynamic>
          >().toEqualTypeOf<QueryStreamOrderDirection.QueryStreamOrderDirection>();

          // The direction is covariant: a known direction is also "either".
          expectTypeOf(full).toExtend<
            QueryStream.QueryStream<
              unknown,
              QueryStreamKeyLabels.QueryStreamKeyLabels<
                ["text", "_creationTime"]
              >,
              QueryStreamOrderDirection.QueryStreamOrderDirection,
              unknown,
              unknown
            >
          >();

          // Combinators preserve it, and merging different directions is a
          // type error, as is a join whose inner streams run the other way.
          const descendingFiltered = QueryStream.filter(descending, () => true);
          expectTypeOf<
            DirectionOf<typeof descendingFiltered>
          >().toEqualTypeOf<"desc">();
          expectTypeOf<DirectionOf<typeof joined>>().toEqualTypeOf<"asc">();
          const sameDirection = QueryStream.merge([
            descending,
            descendingBounded,
          ]);
          expectTypeOf<
            DirectionOf<typeof sameDirection>
          >().toEqualTypeOf<"desc">();
          // The first input fixes the direction, and the argument is checked
          // against it (the message names the direction the rest must have).
          // @ts-expect-error—inputs must share an order direction.
          void QueryStream.merge([full, descending]);
          // A runtime-chosen direction can lead a merge (a known direction is
          // assignable to it), but a known direction can't be followed by one.
          const dynamicLed = QueryStream.merge([dynamic, full]);
          expectTypeOf<
            DirectionOf<typeof dynamicLed>
          >().toEqualTypeOf<QueryStreamOrderDirection.QueryStreamOrderDirection>();
          void QueryStream.flatMap(
            bounded,
            // @ts-expect-error—inner streams must run in the outer direction.
            (_note) => descending,
            {
              innerKeyLayout: Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
                identity,
              ),
            },
          );
          // In the data-last form the inner streams fix the direction, so a
          // runtime-chosen inner direction widens the join's.
          const dynamicInnerJoin = bounded.pipe(
            QueryStream.flatMap((_note) => dynamic, {
              innerKeyLayout: Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
                identity,
              ),
            }),
          );
          expectTypeOf<
            DirectionOf<typeof dynamicInnerJoin>
          >().toEqualTypeOf<QueryStreamOrderDirection.QueryStreamOrderDirection>();

          // reverse flips a known direction and keeps a runtime one as the
          // union, leaving the key alone.
          const reversed = QueryStream.reverse(full);
          expectTypeOf<DirectionOf<typeof reversed>>().toEqualTypeOf<"desc">();
          expectTypeOf<LabelsOf<typeof reversed>>().toEqualTypeOf<
            QueryStreamKeyLabels.QueryStreamKeyLabels<
              readonly ["text", "_creationTime"]
            >
          >();
          const reversedDynamic = QueryStream.reverse(dynamic);
          expectTypeOf<
            DirectionOf<typeof reversedDynamic>
          >().toEqualTypeOf<QueryStreamOrderDirection.QueryStreamOrderDirection>();
        });
      },
    );
  });
});
