import * as Str from "effect/String";
import type * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import * as QueryStreamKey from "@confect/server/QueryStreamKey";
import { identity } from "effect/Function";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import type * as QueryStreamOrderDirection from "@confect/server/QueryStreamOrderDirection";
import * as QueryStreamReadBudget from "@confect/server/QueryStreamReadBudget";
import * as QueryStreamCursor from "@confect/server/QueryStreamCursor";
import { QueryStream } from "@confect/server";
import type { Document } from "@confect/server";
import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { assertEquals } from "@effect/vitest/utils";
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
import usersTable from "./fixtures/confect/_generated/tables/users";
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
    cursor: string | null,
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

const pairLabels = (
  pairs: ReadonlyArray<readonly [{ text: string }, { tag?: string }]>,
) => Array.map(pairs, ([note, match]) => [note.text, match.tag]);

const optionalPairLabels = (
  pairs: ReadonlyArray<
    readonly [{ text: string }, Option.Option<{ tag?: string }>]
  >,
) =>
  Array.map(pairs, ([note, match]) => [
    note.text,
    Option.getOrNull(Option.map(match, (inner) => inner.tag)),
  ]);

const sideNames = (
  elements: ReadonlyArray<
    QueryStream.OneOrBoth<
      { author?: { name: string } },
      { author?: { name: string } }
    >
  >,
) =>
  Array.map(elements, (element) => [
    element._tag,
    (element._tag === "Right" ? element.right : element.left).author?.name,
  ]);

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

it.layer(TestConfect.layer, { buildPerTest: true })("QueryStream", (test) => {
  test.effect("emits documents in index order", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          yield* insertNotes(["banana", "apple", "cherry"]);

          const reader = yield* DatabaseReader;

          const ascending = yield* collectTexts(
            reader.table(notesTable).stream("by_text"),
          );
          expect(ascending).toEqual(["apple", "banana", "cherry"]);

          const descending = yield* collectTexts(
            reader.table(notesTable).stream("by_text", "desc"),
          );
          expect(descending).toEqual(["cherry", "banana", "apple"]);
        }),
      );
    }),
  );

  test.effect("is a reusable description backed by leaf reflection", () =>
    Effect.gen(function* () {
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
          expect(stream.reflection?.table.tableName).toBe("notes");
          expect(stream.reflection?.indexName).toBe("by_text");
          expect(stream.reflection?.indexFieldPaths).toEqual([
            "text",
            "_creationTime",
          ]);

          // …so one stream value can be run any number of times.
          const first = yield* collectTexts(stream);
          const second = yield* collectTexts(stream);
          expect(first).toEqual(["apple", "banana"]);
          expect(second).toEqual(first);
        }),
      );
    }),
  );

  test.effect("supports plain Stream combinators", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          yield* insertNotes(["banana", "apple", "cherry"]);

          const reader = yield* DatabaseReader;

          const noteStream = reader.table(notesTable).stream("by_text");
          const texts = noteStream.pipe(Stream.map((note) => note.text));
          const firstTwo = yield* texts.pipe(Stream.take(2), Stream.runCollect);
          expect(firstTwo).toEqual(["apple", "banana"]);

          // A generic combinator yields a plain `Stream`, no longer a
          // query stream.
          expect(QueryStream.isQueryStream(noteStream)).toBe(true);
          expect(QueryStream.isQueryStream(texts)).toBe(false);
        }),
      );
    }),
  );

  test.effect("applies typed index range bounds", () =>
    Effect.gen(function* () {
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
          expect(fromB).toEqual(["banana", "cherry"]);

          const bOnly = yield* collectTexts(
            reader
              .table(notesTable)
              .stream("by_text", (q) => q.gte("text", "b").lt("text", "c")),
          );
          expect(bOnly).toEqual(["banana"]);

          const exactly = yield* collectTexts(
            reader
              .table(notesTable)
              .stream("by_text", (q) => q.eq("text", "apple")),
          );
          expect(exactly).toEqual(["apple"]);
        }),
      );
    }),
  );

  test.effect("empty merges with, and paginates like, streams of its key", () =>
    Effect.gen(function* () {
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
          expect(collectTextsResult).toEqual(["a", "b"]);
          const page = yield* QueryStream.paginate(nothing, {
            numItems: 5,
            cursor: null,
          });
          expect(page.page).toEqual([]);
          assertEquals(page.isDone, true);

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
          expect(collectTextsResult2).toEqual([]);
          const collectTextsResult3 = yield* collectTexts(only(["b", "a"]));
          expect(collectTextsResult3).toEqual(["a", "b"]);
        }),
      );
    }),
  );

  test.effect("merge rejects differing directions when combined", () =>
    Effect.gen(function* () {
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
          expect(() =>
            QueryStream.merge([
              reader.table(notesTable).stream("by_text", directions[0]),
              reader.table(notesTable).stream("by_text", directions[1]),
            ]),
          ).toThrow(/must share an order/);
        }),
      );
    }),
  );

  test.effect("merge interleaves streams in key order", () =>
    Effect.gen(function* () {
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
          expect(tags).toEqual(["1", "2", "3", "4"]);

          const mergedDesc = QueryStream.merge([
            streamFor("a", "desc"),
            streamFor("b", "desc"),
          ]);
          const tagsDesc = yield* Stream.runCollect(mergedDesc).pipe(
            Effect.map((docs) => Array.map(docs, (doc) => doc.tag)),
          );
          expect(tagsDesc).toEqual(["4", "3", "2", "1"]);
        }),
      );
    }),
  );

  test.effect("filterEffect filters with an effectful predicate", () =>
    Effect.gen(function* () {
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
          expect(filtered).toEqual(["apple", "cherry"]);
        }),
      );
    }),
  );

  test.effect("paginates a merged, filtered stream with cursors", () =>
    Effect.gen(function* () {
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
          expect(tagsOf(page1.page)).toEqual(["1", "2"]);
          assertEquals(page1.isDone, false);

          // The second page starts after the first page's cursor and skips
          // the filtered-out element (which still advanced the cursor).
          const page2 = yield* QueryStream.paginate(composed, {
            numItems: 2,
            cursor: page1.continueCursor,
          });
          expect(tagsOf(page2.page)).toEqual(["4", "5"]);
          assertEquals(page2.isDone, false);

          const page3 = yield* QueryStream.paginate(composed, {
            numItems: 2,
            cursor: page2.continueCursor,
          });
          expect(tagsOf(page3.page)).toEqual(["6"]);
          assertEquals(page3.isDone, true);
          assertEquals(page3.continueCursor, QueryStreamCursor.END_CURSOR);
        }),
      );
    }),
  );

  test.effect("paginate honors endCursor for gap-free adjacent pages", () =>
    Effect.gen(function* () {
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
          expect(Array.map(page1.page, (doc) => doc.text)).toEqual(["a", "b"]);

          // Re-request the same page pinned to its end cursor: `numItems`
          // is ignored and the page runs exactly to the pinned endpoint—the range-defined page the reactive pagination articles call
          // for.
          const pinned = yield* QueryStream.paginate(stream, {
            numItems: 1,
            cursor: null,
            endCursor: page1.continueCursor,
          });
          expect(Array.map(pinned.page, (doc) => doc.text)).toEqual(["a", "b"]);
          assertEquals(pinned.isDone, false);
          assertEquals(pinned.continueCursor, page1.continueCursor);
        }),
      );
    }),
  );

  test.effect(
    "paginate reports SplitRequired when maximumRowsRead is hit",
    () =>
      Effect.gen(function* () {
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

            assertEquals(result.page.length, 0);
            assertEquals(result.isDone, false);
            assertEquals(result.pageStatus, "SplitRequired");
            expect(result.splitCursor).toBeDefined();
          }),
        );
      }),
  );

  test.effect(
    "rejects a non-interior split even when the end cursor is reformatted",
    () =>
      Effect.gen(function* () {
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
              endCursor: ` \n${first.continueCursor}\n `,
              numItems: 1,
              maximumRowsRead: 1,
            }).pipe(Effect.result);

            const isFailure2 = Result.isFailure(result);
            assert(isFailure2);
            expect(result.failure).toBeInstanceOf(
              QueryStream.ReadBudgetExceededError,
            );
          }),
        );
      }),
  );

  test.effect(
    "paginate reports SplitRequired when maximumBytesRead is hit",
    () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            // Equal-sized documents, and a budget of two and a half of them,
            // so a page admits exactly three.
            yield* insertNotes(
              Array.map(["a", "b", "c", "d", "e"], (text) =>
                Str.padEnd(100, ".")(text),
              ),
            );

            const reader = yield* DatabaseReader;
            const noteStream = reader.table(notesTable).stream("by_text");

            const ctx = yield* MutationCtx;
            const first = yield* Effect.promise(() =>
              ctx.db.query("notes").withIndex("by_text").first(),
            );
            assert(first !== null);
            const maximumBytesRead = 2.5 * getDocumentSize(first);

            const page = yield* QueryStream.paginate(noteStream, {
              numItems: 10,
              cursor: null,
              maximumBytesRead,
            });
            expect(initials(page.page)).toEqual(["a", "b", "c"]);
            expect(page.pageStatus).toEqual("SplitRequired");
            assertEquals(page.isDone, false);

            // The budget is per call: resuming reads the rest.
            const rest = yield* QueryStream.paginate(noteStream, {
              numItems: 10,
              cursor: page.continueCursor,
              maximumBytesRead,
            });
            expect(initials(rest.page)).toEqual(["d", "e"]);
            assertEquals(rest.isDone, true);

            // Without a budget nothing is measured.
            const whole = yield* QueryStream.paginate(noteStream, {
              numItems: 10,
              cursor: null,
            });
            expect(whole.page).toHaveLength(5);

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
              cursor: string | null,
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
            expect(pages.length).toBeGreaterThan(1);
            expect(pages.flat()).toEqual(["a", "b", "c", "d", "e"]);
          }),
        );
      }),
  );

  test.effect("narrow pushes cursor bounds into the leaf query", () =>
    Effect.gen(function* () {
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
          expect(narrowed.reflection?.indexBounds?.lower).toEqual({
            keyValues: ["b", ...afterKeyValues],
            inclusive: false,
          });
          expect(narrowed.reflection?.indexBounds?.upper).toEqual({
            keyValues: ["b"],
            inclusive: true,
          });

          const rest = yield* collectTexts(narrowed);
          expect(rest).toEqual(["b"]);
        }),
      );
    }),
  );

  test.effect("narrow pushes bounds through filter and map", () =>
    Effect.gen(function* () {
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
              QueryStream.map((note) => ({ text: Str.toUpperCase(note.text) })),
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
          expect(derived.narrowWith).toBeDefined();
          const narrowed = QueryStream.narrow(derived, {
            start: { keyValues: afterKeyValues, inclusive: false },
          });

          const collectTextsResult4 = yield* collectTexts(narrowed);
          expect(collectTextsResult4).toEqual(["B", "D"]);
        }),
      );
    }),
  );

  describe.each(["asc", "desc"] as const)("narrow (%s)", (order) => {
    const cases = [
      { startInclusive: false, endInclusive: true },
      { startInclusive: true, endInclusive: false },
      { startInclusive: true, endInclusive: true },
      { startInclusive: false, endInclusive: false },
    ];

    test.effect.each(cases)(
      "includes start=$startInclusive and end=$endInclusive for keys and prefixes",
      ({ startInclusive, endInclusive }) =>
        Effect.gen(function* () {
          const c = yield* TestConfect.TestConfect;
          yield* c.run(
            Effect.gen(function* () {
              yield* insertNotes(["a", "b", "b", "c", "d", "d", "e"]);
              const reader = yield* DatabaseReader;
              const leaf = reader.table(notesTable).stream("by_text", order);
              const elements = yield* Stream.runCollect(leaf.annotated).pipe(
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
              expect(narrowed.reflection?.indexBounds).toEqual({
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
                expect(collectTextsResult5).toEqual(expected);
                const collectTextsResult6 = yield* collectTexts(
                  QueryStream.narrow(stream, prefixBounds),
                );
                expect(collectTextsResult6).toEqual(expectedPrefixes);
                const collectTextsResult7 = yield* collectTexts(
                  QueryStream.narrow(stream, {
                    start,
                    end: {
                      keyValues: start.keyValues,
                      inclusive: endInclusive,
                    },
                  }),
                );
                expect(collectTextsResult7).toEqual(
                  startInclusive && endInclusive ? [texts[1]] : [],
                );
                const collectTextsResult8 = yield* collectTexts(
                  QueryStream.narrow(stream, {
                    start: prefixBounds.start,
                    end: { ...prefixBounds.start, inclusive: endInclusive },
                  }),
                );
                expect(collectTextsResult8).toEqual(
                  startInclusive && endInclusive ? texts.slice(1, 3) : [],
                );
              }

              const distinct = leaf.pipe(QueryStream.distinct(["text"]));
              const collectTextsResult9 = yield* collectTexts(
                QueryStream.narrow(distinct, bounds),
              );
              expect(collectTextsResult9).toEqual(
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
              expect(collectTextsResult10).toEqual([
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
              expect(collectTextsResult11).toEqual(collectTextsResult12);
            }),
          );
        }),
    );

    test.effect(
      "keeps omitted sides unbounded and intersects repeated bounds",
      () =>
        Effect.gen(function* () {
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
              expect(collectTextsResult13).toEqual(texts.slice(1));
              const collectTextsResult14 = yield* collectTexts(
                QueryStream.narrow(leaf, { end }),
              );
              expect(collectTextsResult14).toEqual(texts.slice(0, 3));
              const bounded = leaf.pipe(
                QueryStream.narrow({ start }),
                QueryStream.narrow({ end }),
              );
              const collectTextsResult15 = yield* collectTexts(bounded);
              expect(collectTextsResult15).toEqual(texts.slice(1, 3));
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
              expect(collectTextsResult16).toEqual(texts.slice(1, 3));
              const collectTextsResult17 = yield* collectTexts(
                QueryStream.narrow(bounded, {
                  start: { ...start, inclusive: false },
                }),
              );
              expect(collectTextsResult17).toEqual(texts.slice(2, 3));
              const collectTextsResult18 = yield* collectTexts(
                QueryStream.narrow(leaf, {
                  start: end,
                  end: start,
                }),
              );
              expect(collectTextsResult18).toEqual([]);
            }),
          );
        }),
    );

    test.effect.each(cases)(
      "narrows joined boundary rows with start=$startInclusive and end=$endInclusive",
      ({ startInclusive, endInclusive }) =>
        Effect.gen(function* () {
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
              const elements = yield* Stream.runCollect(joined.annotated).pipe(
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
                      keyValues: Array.getUnsafe(elements, endIndex).keyValues,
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
                expect(result).toEqual(
                  elements.slice(
                    startInclusive ? 0 : 1,
                    endIndex + (endInclusive ? 1 : 0),
                  ),
                );
              }
            }),
          );
        }),
    );
  });

  test.effect("paginates through duplicate index values", () =>
    Effect.gen(function* () {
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
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
          ).toEqual([["apple"], ["banana"], ["banana"]]);
        }),
      );
    }),
  );

  test.effect("paginates descending streams with pushed-down cursors", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          yield* insertNotes(["a", "b", "c"]);

          const reader = yield* DatabaseReader;
          const stream = reader.table(notesTable).stream("by_text", "desc");

          const pages = yield* paginateAll(stream, 1);
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
          ).toEqual([["c"], ["b"], ["a"]]);
        }),
      );
    }),
  );

  test.effect("cursors compose with range bounds from the query spec", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          yield* insertNotes(["banana", "apple", "cherry"]);

          const reader = yield* DatabaseReader;
          const stream = reader
            .table(notesTable)
            .stream("by_text", (q) => q.gte("text", "b"));

          const pages = yield* paginateAll(stream, 1);
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
          ).toEqual([["banana"], ["cherry"]]);
        }),
      );
    }),
  );

  test.effect("flatMap joins each outer document to an inner stream", () =>
    Effect.gen(function* () {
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
          expect(tags).toEqual(["a1", "a2", "b1"]);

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
          expect(filteredTags).toEqual(["a1", "a2"]);
        }),
      );
    }),
  );

  test.effect("flatMap paginates across inner-stream boundaries", () =>
    Effect.gen(function* () {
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
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
          ).toEqual([["a1"], ["a2"], ["b1"]]);
        }),
      );
    }),
  );

  test.effect(
    "flatMap with onEmpty keeps outer documents that have no inner rows",
    () =>
      Effect.gen(function* () {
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
            expect(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
            ).toEqual([["none for x0"], ["a1"], ["a2"], ["b1"]]);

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
            expect(pipeResult2).toEqual(["a1", "a2", "b1"]);
          }),
        );
      }),
  );

  test.effect(
    "intersect pairs each outer document with the documents at its key",
    () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            // Inner rows, keyed by text; outer rows reference them via `tag`.
            // The "b" row is inserted first, so a resumed page that applied
            // the boundary row's inner bound to every row would skip it.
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

            const byText = reader.table(notesTable).keyed("by_text", ["text"]);
            const outer = reader
              .table(notesTable)
              .stream("by_text", (q) => q.gte("text", "x"));
            const joined = outer.pipe(
              QueryStream.intersect((note) => [note.tag ?? ""], byText),
            );
            // "x0" has no match and contributes nothing visible.
            const forwards = yield* Stream.runCollect(joined);
            expect(pairLabels(forwards)).toEqual([
              ["x1", "a1"],
              ["x1", "a2"],
              ["x2", "b1"],
            ]);
            const pages = yield* paginateAll(joined, 1);
            expect(Array.map(pages, pairLabels)).toEqual([
              [["x1", "a1"]],
              [["x1", "a2"]],
              [["x2", "b1"]],
            ]);

            // The keyed stream is read in the outer stream's direction,
            // whichever way the join is built or turned around.
            const descending = QueryStream.intersect(
              reader
                .table(notesTable)
                .stream("by_text", (q) => q.gte("text", "x"), "desc"),
              (note) => [note.tag ?? ""],
              byText,
            );
            const backwards = [
              ["x2", "b1"],
              ["x1", "a2"],
              ["x1", "a1"],
            ];
            const built = yield* Stream.runCollect(descending);
            expect(pairLabels(built)).toEqual(backwards);
            const turned = yield* joined.pipe(
              QueryStream.reverse,
              Stream.runCollect,
            );
            expect(pairLabels(turned)).toEqual(backwards);
          }),
        );
      }),
  );

  test.effect("intersect follows a document ID through by_id", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;
          const reader = yield* DatabaseReader;

          const ada = yield* writer
            .table(usersTable)
            .insert({ username: "ada" });
          const grace = yield* writer
            .table(usersTable)
            .insert({ username: "grace" });
          for (const [text, userId] of [
            ["a", grace],
            ["b", ada],
            ["c", grace],
          ] as const) {
            yield* writer.table(notesTable).insert({ text, userId });
          }

          // Pinning `_id` leaves no inner key, so the pairs keep the outer
          // stream's order and one page boundary per note.
          const authored = reader
            .table(notesTable)
            .stream("by_text")
            .pipe(
              QueryStream.filter((note) => note.userId !== undefined),
              QueryStream.intersect(
                (note) => [note.userId ?? ada],
                reader.table(usersTable).keyed("by_id", ["_id"]),
              ),
            );
          const pages = yield* paginateAll(authored, 2);
          expect(
            Array.map(pages, (page) =>
              Array.map(page, ([note, user]) => [note.text, user.username]),
            ),
          ).toEqual([
            [
              ["a", "grace"],
              ["b", "ada"],
            ],
            [["c", "grace"]],
          ]);
        }),
      );
    }),
  );

  test.effect("diff keeps outer documents that have no match", () =>
    Effect.gen(function* () {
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
          const joined = outer.pipe(
            QueryStream.diff(
              (note) => [note.tag ?? ""],
              reader.table(notesTable).keyed("by_text", ["text"]),
            ),
          );
          // "x0" has no match: it appears once, unmatched, where its matches
          // would have been, and pagination steps past it like any element.
          const pages = yield* paginateAll(joined, 1);
          expect(Array.map(pages, optionalPairLabels)).toEqual([
            [["x0", null]],
            [["x1", "a1"]],
            [["x1", "a2"]],
            [["x2", "b1"]],
          ]);
          const turned = yield* joined.pipe(
            QueryStream.reverse,
            Stream.runCollect,
          );
          expect(optionalPairLabels(turned)).toEqual([
            ["x2", "b1"],
            ["x1", "a2"],
            ["x1", "a1"],
            ["x0", null],
          ]);

          // An outer document filtered out upstream stays absent.
          const withoutX0 = yield* Stream.runCollect(
            QueryStream.diff(
              QueryStream.filter(outer, (note) => note.text !== "x0"),
              (note) => [note.tag ?? ""],
              reader.table(notesTable).keyed("by_text", ["text"]),
            ),
          );
          expect(optionalPairLabels(withoutX0)).toEqual([
            ["x1", "a1"],
            ["x1", "a2"],
            ["x2", "b1"],
          ]);
        }),
      );
    }),
  );

  test.effect("exclude keeps outer documents whose key is absent", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;
          const reader = yield* DatabaseReader;

          for (const [text, tag] of [
            ["a", "a1"],
            ["b", "b1"],
            ["x0", "none"],
            ["x1", "a"],
            ["x2", "b"],
            ["x3", "nothing"],
          ] as const) {
            yield* writer.table(notesTable).insert({ text, tag });
          }

          const unmatched = reader
            .table(notesTable)
            .stream("by_text", (q) => q.gte("text", "x"))
            .pipe(
              QueryStream.exclude(
                (note) => [note.tag ?? ""],
                reader.table(notesTable).keyed("by_text", ["text"]),
              ),
            );

          const texts = yield* collectTexts(unmatched);
          expect(texts).toEqual(["x0", "x3"]);
          const turned = yield* unmatched.pipe(
            QueryStream.reverse,
            collectTexts,
          );
          expect(turned).toEqual(["x3", "x0"]);
          const pages = yield* paginateAll(unmatched, 1);
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
          ).toEqual([["x0"], ["x3"]]);

          // The budget runs out while looking up "x1". An unfinished lookup
          // must not pass for a missing key, so the page ends before "x1"
          // and the next one decides it.
          const limited = yield* QueryStream.paginate(unmatched, {
            cursor: null,
            numItems: 3,
            maximumRowsRead: 2,
          });
          expect(Array.map(limited.page, (doc) => doc.text)).toEqual(["x0"]);
          assertEquals(limited.isDone, false);
          const rest = yield* QueryStream.paginate(unmatched, {
            cursor: limited.continueCursor,
            numItems: 3,
          });
          expect(Array.map(rest.page, (doc) => doc.text)).toEqual(["x3"]);
          assertEquals(rest.isDone, true);
        }),
      );
    }),
  );

  test.effect("union emits each key once and says which stream held it", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const writer = yield* DatabaseWriter;
          const reader = yield* DatabaseReader;

          for (const [name, text, role] of [
            ["one", "a", "admin"],
            ["two", "a", "user"],
            ["three", "b", "admin"],
            ["four", "b", "user"],
            ["five", "a", "admin"],
          ] as const) {
            yield* writer
              .table(notesTable)
              .insert({ text, author: { name, role } });
          }

          const textA = reader
            .table(notesTable)
            .stream("by_text", (q) => q.eq("text", "a"));
          const admins = reader
            .table(notesTable)
            .stream("by_role", (q) => q.eq("author.role", "admin"));
          // "one" and "five" are in both ranges and are emitted once each.
          const either = QueryStream.union(textA, admins);
          const collected = yield* Stream.runCollect(either);
          expect(sideNames(collected)).toEqual([
            ["Both", "one"],
            ["Left", "two"],
            ["Right", "three"],
            ["Both", "five"],
          ]);
          expect(collected[0]).toEqual({
            _tag: "Both",
            left: collected[0]?._tag === "Both" ? collected[0].right : null,
            right: collected[0]?._tag === "Both" ? collected[0].left : null,
          });

          // A page never ends between the two halves of a shared key.
          const pages = yield* paginateAll(either, 1);
          expect(Array.map(pages, sideNames)).toEqual([
            [["Both", "one"]],
            [["Left", "two"]],
            [["Right", "three"]],
            [["Both", "five"]],
          ]);
          const turned = yield* either.pipe(
            QueryStream.reverse,
            Stream.runCollect,
          );
          expect(sideNames(turned)).toEqual([
            ["Both", "five"],
            ["Right", "three"],
            ["Left", "two"],
            ["Both", "one"],
          ]);

          // A document filtered out of one side counts as absent from it.
          const filtered = yield* Stream.runCollect(
            textA.pipe(
              QueryStream.filter((note) => note.author?.name !== "one"),
              QueryStream.union(admins),
            ),
          );
          expect(sideNames(filtered)).toEqual([
            ["Right", "one"],
            ["Left", "two"],
            ["Right", "three"],
            ["Both", "five"],
          ]);

          expect(() =>
            QueryStream.union(
              textA,
              // @ts-expect-error—both sides run in the same direction.
              QueryStream.reverse(admins),
            ),
          ).toThrow(QueryStream.IncompatibleStreamsError);
        }),
      );
    }),
  );

  test.effect(
    "mergeAt reads the documents at any of its keys as one ordered stream",
    () =>
      Effect.gen(function* () {
        const c = yield* TestConfect.TestConfect;

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;
            const reader = yield* DatabaseReader;

            for (const [text, role] of [
              ["one", "admin"],
              ["two", "user"],
              ["three", "user"],
              ["four", "admin"],
            ] as const) {
              yield* writer
                .table(notesTable)
                .insert({ text, author: { name: text, role } });
            }
            yield* writer.table(notesTable).insert({ text: "anonymous" });

            const byRole = reader
              .table(notesTable)
              .keyed("by_role", ["author.role"]);
            const at = (roles: ReadonlyArray<"admin" | "user">) =>
              QueryStream.mergeAt(
                byRole,
                Array.map(roles, (role) => [role]),
              );

            const either = yield* collectTexts(at(["admin", "user"]));
            expect(either).toEqual(["one", "two", "three", "four"]);
            const users = yield* collectTexts(at(["user"]));
            expect(users).toEqual(["two", "three"]);
            // A repeated key is read once.
            const repeated = yield* collectTexts(at(["admin", "admin"]));
            expect(repeated).toEqual(["one", "four"]);
            const descending = yield* collectTexts(
              QueryStream.mergeAt(byRole, [["user"], ["admin"]], "desc"),
            );
            expect(descending).toEqual(["four", "three", "two", "one"]);

            // No keys is an empty stream that still merges and paginates.
            const none = at([]);
            const nothing = yield* collectTexts(none);
            expect(nothing).toEqual([]);
            const emptyPage = yield* QueryStream.paginate(none, {
              cursor: null,
              numItems: 2,
            });
            expect(emptyPage).toEqual({
              page: [],
              isDone: true,
              continueCursor: QueryStreamCursor.END_CURSOR,
            });
            const merged = yield* collectTexts(
              QueryStream.merge([none, at(["admin"])]),
            );
            expect(merged).toEqual(["one", "four"]);

            const pages = yield* paginateAll(at(["admin", "user"]), 3);
            expect(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.text)),
            ).toEqual([["one", "two", "three"], ["four"]]);
          }),
        );
      }),
  );

  test.effect("keyed rejects misplaced field paths and misshapen keys", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          const reader = yield* DatabaseReader;
          const notes = reader.table(notesTable);

          expect(() =>
            // @ts-expect-error—key fields start at the index's first field.
            notes.keyed("by_text", ["_creationTime"]),
          ).toThrow(
            QueryStream.InvalidKeyFieldPathsError.make({
              indexName: "by_text",
              indexFieldPaths: ["text", "_creationTime"],
              fieldPaths: ["_creationTime"],
            }),
          );
          expect(() =>
            // @ts-expect-error—the index has no field after its tiebreaker.
            notes.keyed("by_text", ["text", "_creationTime", "_id"]),
          ).toThrow(QueryStream.InvalidKeyFieldPathsError);

          // A key must hold one value for each open field.
          const byText = notes.keyed("by_text", ["text"]);
          expect(() =>
            // @ts-expect-error—the key is too narrow.
            QueryStream.mergeAt(byText, [[]]),
          ).toThrow(
            QueryStream.InvalidKeyWidthError.make({ expected: 1, actual: 0 }),
          );
          expect(() =>
            // @ts-expect-error—the key is too wide.
            QueryStream.mergeAt(byText, [["one", "two"]]),
          ).toThrow(
            QueryStream.InvalidKeyWidthError.make({ expected: 1, actual: 2 }),
          );
        }),
      );
    }),
  );

  test.effect("effectful transforms keep stream order at any concurrency", () =>
    Effect.gen(function* () {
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
              return Str.toUpperCase(text);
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
          expect(runCollectResult).toEqual(["A", "B", "C"]);
          expect(Array.takeRight(mapped.completionOrder, 1)).toEqual(["a"]);

          const filtered = yield* makeTransform(1);
          const withoutB = QueryStream.filterEffect(
            noteStream,
            (note) =>
              Effect.map(filtered.transform(note.text), (text) => text !== "B"),
            { concurrency: 2 },
          );
          const collectTextsResult19 = yield* collectTexts(withoutB);
          expect(collectTextsResult19).toEqual(["a", "c"]);
          expect(
            Array.filter(filtered.completionOrder, (text) => text !== "c"),
          ).toEqual(["b", "a"]);

          // Still a query stream: it paginates.
          const paginated = yield* makeTransform(1);
          const page = yield* QueryStream.paginate(
            noteStream.pipe(
              QueryStream.mapEffect((note) => paginated.transform(note.text), {
                concurrency: "unbounded",
              }),
            ),
            {
              numItems: 2,
              cursor: null,
            },
          );
          expect(page.page).toEqual(["A", "B"]);
          expect(
            Array.filter(paginated.completionOrder, (text) => text !== "c"),
          ).toEqual(["b", "a"]);
        }),
      );
    }),
  );

  test.effect("reverse runs a composition in the opposite direction", () =>
    Effect.gen(function* () {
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
          expect(collectTextsResult20).toEqual([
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
          expect(collectTextsResult21).toEqual([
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
          expect(runCollectResult2).toEqual(["x2", "x0", "b", "a", "a"]);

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
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
          ).toEqual([["b1"], ["a2"], ["a1"]]);

          const firstPerText = noteStream.pipe(QueryStream.distinct(["text"]));
          const runCollectResult4 = yield* Stream.runCollect(firstPerText);
          const runCollectResult3 = yield* firstPerText.pipe(
            QueryStream.reverse,
            Stream.runCollect,
          );
          expect(runCollectResult3).toEqual(Array.reverse(runCollectResult4));
        }),
      );
    }),
  );

  test.effect("distinct keeps the first document per group", () =>
    Effect.gen(function* () {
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
          expect(firstPerText).toEqual(["a1", "b1", "c1"]);

          // In descending order, the first document of each group is the
          // group's last in ascending order.
          const firstPerTextDesc = yield* collectTags(
            reader
              .table(notesTable)
              .stream("by_text", "desc")
              .pipe(QueryStream.distinct(["text"])),
          );
          expect(firstPerTextDesc).toEqual(["c1", "b2", "a2"]);
        }),
      );
    }),
  );

  test.effect("distinct paginates group by group", () =>
    Effect.gen(function* () {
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
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
          ).toEqual([["a1"], ["b1"], ["c1"]]);

          // Filtering *after* distinct filters the kept documents.
          const filtered = distinctTexts.pipe(
            QueryStream.filterEffect((note) =>
              Effect.succeed(note.tag !== "b1"),
            ),
          );
          const filteredPages = yield* paginateAll(filtered, 1);
          expect(
            Array.map(filteredPages, (page) =>
              Array.map(page, (doc) => doc.tag),
            ),
          ).toEqual([["a1"], ["c1"]]);
        }),
      );
    }),
  );

  test.effect(
    "renameKey relabels ordering positions so foreign streams merge",
    () =>
      Effect.gen(function* () {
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
            expect(tags).toEqual(["ta1", "tr1", "ta2", "tr2"]);

            // Pagination narrows through the relabeling into both leaves:
            // bounds are positional values, so the relabeled branch's leaf
            // receives them against its own fields.
            const pages = yield* paginateAll(merged, 1);
            expect(
              Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
            ).toEqual([["ta1"], ["tr1"], ["ta2"], ["tr2"]]);
          }),
        );
      }),
  );

  test.effect("renameKey and distinct see through flatMap tiebreakers", () =>
    Effect.gen(function* () {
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
          expect(QueryStreamKeyLayout.positions(joined.keyLayout)).toEqual([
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
          expect(QueryStreamKeyLayout.positions(relabeled.keyLayout)).toEqual([
            { _tag: "Visible", label: "outerText" },
            { _tag: "Visible", label: "outerCreated" },
            { _tag: "ImplicitId" },
            { _tag: "Visible", label: "innerCreated" },
            { _tag: "ImplicitId" },
          ]);
          const pages = yield* paginateAll(relabeled, 1);
          expect(
            Array.map(pages, (page) => Array.map(page, (doc) => doc.tag)),
          ).toEqual([["a1"], ["a2"], ["b1"]]);

          // Distinct over the outer key keeps each outer row's first inner
          // document; the "x0" row has none.
          const tagsOfResult = yield* collectTags(
            joined.pipe(QueryStream.distinct(["text"])),
          );
          expect(tagsOfResult).toEqual(["a1", "b1"]);

          // A prefix reaching into the inner key spans the outer `_id`.
          const tagsOfResult2 = yield* collectTags(
            joined.pipe(
              QueryStream.distinct(["text", "_creationTime", "_creationTime"]),
            ),
          );
          expect(tagsOfResult2).toEqual(["a1", "a2", "b1"]);
        }),
      );
    }),
  );

  test.effect("paginates nested inner joins with their complete layouts", () =>
    Effect.gen(function* () {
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
          expect(QueryStreamKeyLayout.positions(joined.keyLayout)).toEqual([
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
          expect(pageTags(paginateAllResult)).toEqual(expected);
          const paginateAllResult2 = yield* paginateAll(
            QueryStream.reverse(merged),
            2,
          );
          expect(pageTags(paginateAllResult2)).toEqual(Array.reverse(expected));
        }),
      );
    }),
  );

  test.effect(
    "joins zero-width by_id keys and pads composite empty layouts",
    () =>
      Effect.gen(function* () {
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
            expect(QueryStreamKeyLayout.positions(joined.keyLayout)).toEqual(
              QueryStreamKeyLayout.positions(outer.keyLayout),
            );
            expect(
              Array.map(
                (yield* paginateAll(joined, 1)).flat(),
                (doc) => doc.text,
              ),
            ).toEqual(["only"]);
            const zeroEmpty = QueryStream.empty<
              Stream.Success<typeof pinned>
            >()(pinned.keyLayout);
            expect(
              QueryStreamKeyLayout.positions(
                QueryStream.merge([pinned, zeroEmpty]).keyLayout,
              ),
            ).toEqual([]);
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
            expect(annotated[0].keyValues.slice(-4)).toEqual([
              null,
              null,
              null,
              null,
            ]);
            expect(
              Array.map(
                (yield* paginateAll(placeholders, 1)).flat(),
                (doc) => doc.text,
              ),
            ).toEqual(["only"]);
          }),
        );
      }),
  );

  test.effect("resumes a fully eq-pinned by_id stream from its cursor", () =>
    Effect.gen(function* () {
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
          expect(Array.map(page1.page, (doc) => doc.text)).toEqual(["only"]);

          const page2 = yield* QueryStream.paginate(pinned, {
            numItems: 1,
            cursor: page1.continueCursor,
          });
          expect(page2.page).toEqual([]);
          assertEquals(page2.isDone, true);
        }),
      );
    }),
  );

  test.effect(
    "treats an exclusive-inclusive bound at the same key as empty",
    () =>
      Effect.gen(function* () {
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
            expect(emptyPinned.page).toEqual([]);
          }),
        );
      }),
  );

  test.effect("fails with the InvalidCursor signal on a malformed cursor", () =>
    Effect.gen(function* () {
      const c = yield* TestConfect.TestConfect;

      yield* c.run(
        Effect.gen(function* () {
          yield* insertNotes(["a"]);

          const reader = yield* DatabaseReader;
          const stream = reader.table(notesTable).stream("by_text");

          const fromCursor = (cursor: string) =>
            QueryStream.paginate(stream, { numItems: 1, cursor }).pipe(
              Effect.catchDefect((defect) => Effect.succeed(defect)),
            );

          // Malformed JSON, and a stale cursor with the wrong key arity
          // (`by_text` keys have three components: text, _creationTime,
          // _id).
          for (const cursor of ["_notjson", "[1, 2]"]) {
            const defect = yield* fromCursor(cursor);
            assert(Predicate.hasProperty(defect, "data"));
            expect(defect.data).toMatchObject({
              paginationError: "InvalidCursor",
            });
          }
        }),
      );
    }),
  );

  test.effect(
    "binds continuation and split cursors to the composed key layout",
    () =>
      Effect.gen(function* () {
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
            assert(Predicate.isString(page.splitCursor));
            const relabeled = source.pipe(
              QueryStream.renameKey(["body", "_creationTime"]),
            );

            for (const cursor of [page.continueCursor, page.splitCursor]) {
              const key = yield* Schema.decodeEffect(
                QueryStreamCursor.fromKeyLayout(source.keyLayout),
              )(cursor);
              expect(QueryStreamKey.values(key)).toHaveLength(3);

              for (const bound of ["cursor", "endCursor"] as const) {
                const result = yield* QueryStream.paginate(relabeled, {
                  cursor: null,
                  numItems: 10,
                  [bound]: cursor,
                }).pipe(Effect.catchDefect(Effect.succeed));
                expect(result).toMatchObject({
                  data: { paginationError: "InvalidCursor" },
                });
              }
            }

            const rest = yield* QueryStream.paginate(
              source.pipe(QueryStream.map((note) => note.text)),
              {
                cursor: page.continueCursor,
                numItems: 10,
              },
            );
            expect(rest.page).toEqual(["c"]);
            const previous = yield* QueryStream.paginate(
              QueryStream.reverse(source),
              {
                cursor: page.continueCursor,
                numItems: 10,
              },
            );
            expect(Array.map(previous.page, (note) => note.text)).toEqual([
              "a",
            ]);
          }),
        );
      }),
  );

  test.effect("filter and map keep the stream paginable", () =>
    Effect.gen(function* () {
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
              QueryStream.map((note) => Str.toUpperCase(note.text)),
            );

          const page1 = yield* QueryStream.paginate(shouted, {
            numItems: 2,
            cursor: null,
          });
          expect(page1.page).toEqual(["A", "C"]);

          // The filtered-out "b" still advanced the cursor.
          const page2 = yield* QueryStream.paginate(shouted, {
            numItems: 2,
            cursor: page1.continueCursor,
          });
          expect(page2.page).toEqual(["D"]);
          assertEquals(page2.isDone, true);
        }),
      );
    }),
  );

  test.effect("unique succeeds on zero or one and fails on two", () =>
    Effect.gen(function* () {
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
          assertEquals(Option.isNone(none), true);

          const one = yield* QueryStream.unique(byText("apple"));
          assertEquals(
            Option.map(one, (doc) => doc.text),
            Option.some("apple"),
          );

          const two = yield* byText("banana").pipe(
            QueryStream.unique,
            Effect.result,
          );
          assertEquals(
            Result.match(two, {
              onFailure: (error) => error._tag,
              onSuccess: () => "unexpected success",
            }),
            "NotUniqueError",
          );
        }),
      );
    }),
  );
});

describe("QueryStream types", () => {
  // Read off the stream's phantom markers, so these need no updating when
  // the class gains a parameter.
  type LabelsOf<S extends QueryStream.Any> = Types.Invariant.Type<S["~labels"]>;
  type DirectionOf<S extends QueryStream.Any> = Types.Covariant.Type<
    S["~direction"]
  >;

  class SomeService extends Context.Service<
    SomeService,
    { readonly check: (text: string) => Effect.Effect<boolean> }
  >()("@confect/server/test/mock-backend/queryStream.test/SomeService") {}

  it("infers the remaining visible labels from eq pinning", () => {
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
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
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
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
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
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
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
      const nothingDescending = QueryStream.empty<{ readonly text: string }>()(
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
      const withPlaceholder = QueryStream.flatMap(bounded, (_note) => pinned, {
        innerKeyLayout: Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["_creationTime"]),
          identity,
        ),
        onEmpty: (note) => ({ missingFor: note.text }),
      });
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
      expectTypeOf<DirectionOf<typeof descending>>().toEqualTypeOf<"desc">();
      const descendingBounded = reader
        .table(notesTable)
        .stream("by_text", (q) => q.gte("text", "a"), "desc");
      expectTypeOf<
        DirectionOf<typeof descendingBounded>
      >().toEqualTypeOf<"desc">();
      const runtimeOrder =
        "asc" as QueryStreamOrderDirection.QueryStreamOrderDirection;
      const dynamic = reader.table(notesTable).stream("by_text", runtimeOrder);
      expectTypeOf<
        DirectionOf<typeof dynamic>
      >().toEqualTypeOf<QueryStreamOrderDirection.QueryStreamOrderDirection>();

      // The direction is covariant: a known direction is also "either".
      expectTypeOf(full).toExtend<
        QueryStream.QueryStream<
          unknown,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["text", "_creationTime"]>,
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
      const sameDirection = QueryStream.merge([descending, descendingBounded]);
      expectTypeOf<DirectionOf<typeof sameDirection>>().toEqualTypeOf<"desc">();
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
  });

  it("infers a keyed stream's key tuple and remaining labels", () => {
    void Effect.gen(function* () {
      const reader = yield* DatabaseReader;
      const notes = reader.table(notesTable).stream("by_text", "desc");
      type Note = Stream.Success<typeof notes>;
      type KeyOf<K> =
        K extends QueryStream.Keyed<infer Key, any, any, any, any>
          ? Key
          : never;
      type KeyedLabelsOf<K> =
        K extends QueryStream.Keyed<any, any, infer Labels, any, any>
          ? Labels
          : never;

      const byText = reader.table(notesTable).keyed("by_text", ["text"]);
      expectTypeOf<KeyOf<typeof byText>>().toEqualTypeOf<readonly [string]>();
      expectTypeOf<KeyedLabelsOf<typeof byText>>().toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
      >();
      expectTypeOf(QueryStream.mergeAt(byText, [["x"]], "desc")).toEqualTypeOf<
        QueryStream.QueryStream<
          Note,
          QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>,
          "desc",
          Document.DocumentDecodeError
        >
      >();

      // Pinning every field leaves only the implicit ID to order by.
      const byTextAndTime = reader
        .table(notesTable)
        .keyed("by_text", ["text", "_creationTime"]);
      expectTypeOf<KeyOf<typeof byTextAndTime>>().toEqualTypeOf<
        readonly [string, number]
      >();
      expectTypeOf<KeyedLabelsOf<typeof byTextAndTime>>().toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly []>
      >();

      // A key holds stored values, so an optional field admits `undefined`.
      const byRole = reader.table(notesTable).keyed("by_role", ["author.role"]);
      expectTypeOf<KeyOf<typeof byRole>>().toEqualTypeOf<
        readonly ["admin" | "user" | undefined]
      >();

      // @ts-expect-error—key fields start at the index's first field.
      reader.table(notesTable).keyed("by_text", ["_creationTime"]);
      // @ts-expect-error—a key names at least one field.
      reader.table(notesTable).keyed("by_text", []);
      // @ts-expect-error—the index must exist on the table.
      reader.table(notesTable).keyed("by_missing", ["text"]);

      // mergeAt takes its direction from the call, ascending by default.
      const ascending = QueryStream.mergeAt(byRole, [["admin"], ["user"]]);
      expectTypeOf<DirectionOf<typeof ascending>>().toEqualTypeOf<"asc">();
      expectTypeOf<LabelsOf<typeof ascending>>().toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
      >();
      const descending = QueryStream.mergeAt(byRole, [], "desc");
      expectTypeOf<DirectionOf<typeof descending>>().toEqualTypeOf<"desc">();
      // @ts-expect-error—a key supplies a value of each open field's type.
      void QueryStream.mergeAt(byRole, [["owner"]]);
      // @ts-expect-error—a key is as wide as the open fields.
      void QueryStream.mergeAt(byRole, [["admin", 1]]);

      // intersect pairs both documents, concatenates the labels, and keeps
      // the outer direction in either call form.
      const users = reader.table(usersTable).keyed("by_id", ["_id"]);
      const sameText = QueryStream.intersect(
        notes,
        (note) => [note.text],
        byText,
      );
      expectTypeOf<Stream.Success<typeof sameText>>().toEqualTypeOf<
        readonly [Note, Note]
      >();
      expectTypeOf<LabelsOf<typeof sameText>>().toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<
          readonly ["text", "_creationTime", "_creationTime"]
        >
      >();
      expectTypeOf<DirectionOf<typeof sameText>>().toEqualTypeOf<"desc">();
      const allUsers = reader.table(usersTable).stream("by_creation_time");
      type User = Stream.Success<typeof allUsers>;
      const withSelf = allUsers.pipe(
        QueryStream.intersect((user) => [user._id], users),
      );
      expectTypeOf<Stream.Success<typeof withSelf>>().toEqualTypeOf<
        readonly [User, User]
      >();
      expectTypeOf<LabelsOf<typeof withSelf>>().toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
      >();
      // @ts-expect-error—the key must match the keyed stream's open fields.
      void QueryStream.intersect(notes, (note) => [note._id], users);

      // diff has intersect's shape with an optional match.
      const withMatches = notes.pipe(
        QueryStream.diff((note) => [note.text], byText),
      );
      expectTypeOf<Stream.Success<typeof withMatches>>().toEqualTypeOf<
        readonly [Note, Option.Option<Note>]
      >();
      expectTypeOf<LabelsOf<typeof withMatches>>().toEqualTypeOf<
        LabelsOf<typeof sameText>
      >();
      expectTypeOf<DirectionOf<typeof withMatches>>().toEqualTypeOf<"desc">();

      // exclude keeps the outer stream's documents, labels, and direction.
      // @ts-expect-error—the key must match the keyed stream's open fields.
      void QueryStream.exclude(notes, (note) => [note._id], users);
      const withoutUser = notes.pipe(
        QueryStream.exclude((note) => [note.text], byText),
      );
      expectTypeOf(withoutUser).toEqualTypeOf(notes);

      // union tags each side's documents and requires one layout.
      const admins = reader
        .table(notesTable)
        .stream("by_role", (q) => q.eq("author.role", "admin"));
      const either = allUsers.pipe(QueryStream.union(admins));
      expectTypeOf<Stream.Success<typeof either>>().toEqualTypeOf<
        QueryStream.OneOrBoth<User, Note>
      >();
      expectTypeOf<LabelsOf<typeof either>>().toEqualTypeOf<
        QueryStreamKeyLabels.QueryStreamKeyLabels<readonly ["_creationTime"]>
      >();
      expectTypeOf<DirectionOf<typeof either>>().toEqualTypeOf<"asc">();
      const everyText = reader.table(notesTable).stream("by_text");
      // @ts-expect-error—the sides' key labels differ.
      void QueryStream.union(admins, everyText);
      // @ts-expect-error—the sides' directions differ.
      void QueryStream.union(admins, notes);
    });
  });
});
