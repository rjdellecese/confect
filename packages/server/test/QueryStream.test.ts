import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { partialDeepStrictEqual } from "node:assert/strict";
import * as Number from "effect/Number";
import * as RuntimeMarker from "./RuntimeMarker";
import * as Cursor from "@confect/core/Cursor";
import * as Array from "effect/Array";
import type * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import * as QueryStreamReadBudget from "@confect/server/QueryStreamReadBudget";
import { identity } from "effect/Function";
import * as Result from "effect/Result";
import * as QueryStreamKeyLayout from "@confect/server/QueryStreamKeyLayout";
import type * as QueryStreamOrderDirection from "@confect/server/QueryStreamOrderDirection";
import type * as QueryStreamKeyValues from "@confect/server/QueryStreamKeyValues";
import * as QueryStreamKey from "@confect/server/QueryStreamKey";
import * as QueryStreamKeyBounds from "@confect/server/QueryStreamKeyBounds";
import * as QueryStreamCursor from "@confect/server/QueryStreamCursor";
import * as QueryStream from "@confect/server/QueryStream";
import { ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const encodeCursor =
  (layout: QueryStreamKeyLayout.QueryStreamKeyLayout) =>
  (values: QueryStreamKeyValues.QueryStreamKeyValues) =>
    QueryStreamKey.complete(layout, values).pipe(
      Effect.fromResult,
      Effect.flatMap(
        Schema.encodeEffect(QueryStreamCursor.fromKeyLayout(layout)),
      ),
      Effect.map((cursor) => Cursor.Cursor.make(cursor)),
    );

export default Test.root("QueryStream")(function* () {
  yield* Test.suite("QueryStream type parameters")(function* () {
    yield* Test.fn(
      "accepts direction third and defaults errors and requirements to never",
    )(() => {
      const source = new QueryStream.QueryStream<
        number,
        QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>,
        "desc"
      >(
        "desc",
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(["_id"]),
          identity,
        ),
        Stream.empty,
      );

      Assert.strictEquals(source.orderDirection, "desc");
      expectTypeOf(source.toStream()).toEqualTypeOf<Stream.Stream<number>>();
      expectTypeOf(source.annotated).toEqualTypeOf<
        Stream.Stream<
          QueryStream.Element<number>,
          never,
          QueryStreamReadBudget.QueryStreamReadBudget
        >
      >();
      expectTypeOf<
        QueryStream.QueryStream<
          number,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>
        >
      >().toEqualTypeOf<
        QueryStream.QueryStream<
          number,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>,
          QueryStreamOrderDirection.QueryStreamOrderDirection
        >
      >();
      expectTypeOf<
        QueryStream.QueryStream<
          number,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>,
          "desc",
          Error
        >
      >().toEqualTypeOf<
        QueryStream.QueryStream<
          number,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>,
          "desc",
          Error,
          never
        >
      >();
    });

    yield* Test.fn(
      "carries the fourth and fifth parameters into the Effect stream channels",
    )(() => {
      type Source = QueryStream.QueryStream<
        number,
        QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>,
        "asc",
        Error,
        { readonly service: "query" }
      >;

      expectTypeOf<Source["orderDirection"]>().toEqualTypeOf<"asc">();
      expectTypeOf<ReturnType<Source["toStream"]>>().toEqualTypeOf<
        Stream.Stream<number, Error, { readonly service: "query" }>
      >();
    });
  });

  yield* Test.suite("QueryStream.merge")(function* () {
    for (const direction of ["asc", "desc"] as const) {
      yield* Test.test(`drains buffered chunks stably in ${direction} order`)(
        function* () {
          const source = (label: string, ranks: ReadonlyArray<number>) =>
            new QueryStream.QueryStream<
              string,
              QueryStreamKeyLabels.QueryStreamKeyLabels<[]>,
              typeof direction
            >(
              direction,
              Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex([]),
                identity,
              ),
              Stream.fromIterable(
                Array.map(
                  ranks,
                  (rank) =>
                    new QueryStream.Element({
                      doc: Option.some(`${label}:${rank}`),
                      keyValues: [rank],
                    }),
                ),
              ),
            );
          const ascending = direction === "asc";
          const result = yield* Stream.runCollect(
            QueryStream.merge([
              source("left", ascending ? [1, 2, 2, 5] : [5, 2, 2, 1]),
              source("right", ascending ? [0, 2, 3, 4, 6] : [6, 4, 3, 2, 0]),
              QueryStream.empty<string>()(
                Result.getOrThrowWith(
                  QueryStreamKeyLayout.fromIndex([]),
                  identity,
                ),
                direction,
              ),
            ]),
          );
          Assert.equals(
            result,
            ascending
              ? [
                  "right:0",
                  "left:1",
                  "left:2",
                  "left:2",
                  "right:2",
                  "right:3",
                  "right:4",
                  "left:5",
                  "right:6",
                ]
              : [
                  "right:6",
                  "left:5",
                  "right:4",
                  "right:3",
                  "left:2",
                  "left:2",
                  "right:2",
                  "left:1",
                  "right:0",
                ],
          );
        },
      );
    }
  });

  yield* Test.suite("QueryStream key layouts")(function* () {
    const explicitFirst = QueryStreamKeyLayout.concat(
      Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex(["_id"]), identity),
      Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
    );
    const implicitFirst = QueryStreamKeyLayout.concat(
      Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
      Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex(["_id"]), identity),
    );

    yield* Test.fn(
      "rejects merging equal names with different implicit positions in either order",
    )(() => {
      const left = QueryStream.empty<string>()(explicitFirst);
      const right = QueryStream.empty<string>()(implicitFirst);
      Assert.equals(
        QueryStreamKeyLayout.visibleLabels(left.keyLayout),
        QueryStreamKeyLayout.visibleLabels(right.keyLayout),
      );
      for (const streams of [
        [left, right],
        [right, left],
      ] as const) {
        Assert.throws(
          () => QueryStream.merge(streams),
          QueryStream.IncompatibleStreamsError,
        );
      }
    });

    yield* Test.test(
      "validates later inner streams even when their logical labels and runtime names agree",
    )(function* () {
      const outer = new QueryStream.QueryStream(
        "asc",
        Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
        Stream.make(
          new QueryStream.Element({ doc: Option.some(1), keyValues: [1] }),
          new QueryStream.Element({ doc: Option.some(2), keyValues: [2] }),
        ),
      );
      const joined = QueryStream.flatMap(
        outer,
        (row) =>
          QueryStream.empty<string>()(
            row === 1 ? explicitFirst : implicitFirst,
          ),
        { innerKeyLayout: explicitFirst },
      );
      const defect = yield* Stream.runCollect(joined).pipe(
        Effect.catchDefect(Effect.succeed),
      );
      Assert.instanceOf(defect, QueryStream.InnerStreamLayoutMismatchError);
      Assert.propertyEquals(defect, "_tag", "InnerStreamLayoutMismatchError");
      Assert.propertyEquals(defect, "expectedKeyLayout", explicitFirst);
      Assert.propertyEquals(defect, "actualKeyLayout", implicitFirst);
    });

    yield* Test.test("validates a new inner layout on subsequent runs")(
      function* () {
        const outer = new QueryStream.QueryStream(
          "asc",
          Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
          Stream.make(
            new QueryStream.Element({ doc: Option.some(1), keyValues: [1] }),
          ),
        );
        let layout = explicitFirst;
        const joined = QueryStream.flatMap(
          outer,
          () => QueryStream.empty<string>()(layout),
          { innerKeyLayout: explicitFirst },
        );
        const runCollectResult = yield* Stream.runCollect(joined);
        Assert.equals(runCollectResult, []);
        layout = implicitFirst;
        const defect = yield* Stream.runCollect(joined).pipe(
          Effect.catchDefect(Effect.succeed),
        );
        Assert.propertyEquals(defect, "_tag", "InnerStreamLayoutMismatchError");
        Assert.propertyEquals(defect, "expectedKeyLayout", explicitFirst);
        Assert.propertyEquals(defect, "actualKeyLayout", implicitFirst);
      },
    );

    yield* Test.test(
      "validates later inner directions when the type permits either direction",
    )(function* () {
      const outer = new QueryStream.QueryStream<
        string,
        QueryStreamKeyLabels.QueryStreamKeyLabels<[]>,
        QueryStreamOrderDirection.QueryStreamOrderDirection
      >(
        "asc",
        Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
        Stream.make(
          new QueryStream.Element({
            doc: Option.some("asc"),
            keyValues: [1],
          }),
          new QueryStream.Element({
            doc: Option.some("desc"),
            keyValues: [2],
          }),
        ),
      );
      const layout = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex(["_id"]),
        identity,
      );
      const joined = QueryStream.flatMap(
        outer,
        (row) =>
          QueryStream.empty<string>()(layout, row === "asc" ? "asc" : "desc"),
        { innerKeyLayout: layout },
      );
      const defect = yield* Stream.runCollect(joined).pipe(
        Effect.catchDefect(Effect.succeed),
      );
      Assert.propertyEquals(defect, "_tag", "InnerStreamOrderMismatchError");
      Assert.propertyEquals(defect, "expectedOrderDirection", "asc");
      Assert.propertyEquals(defect, "actualOrderDirection", "desc");
    });

    yield* Test.fn(
      "requires the constructor layout to witness its declared visible labels",
    )(() => {
      type RequiredLayout = ConstructorParameters<
        typeof QueryStream.QueryStream<
          string,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["_id"]>,
          "asc"
        >
      >[1];
      const implicitId = Result.getOrThrowWith(
        QueryStreamKeyLayout.fromIndex([]),
        identity,
      );
      expectTypeOf(implicitId).not.toExtend<RequiredLayout>();
    });
  });

  yield* Test.suite("QueryStream.Element")(function* () {
    yield* Test.fn(
      "constructs an element with an inferred document type and readonly fields",
    )(() => {
      const doc = Option.some({ text: "hello" });
      const keyValues: QueryStreamKeyValues.QueryStreamKeyValues = [
        "hello",
        1,
        "id",
      ];
      const element = new QueryStream.Element({ doc, keyValues });

      expectTypeOf(element).toEqualTypeOf<
        QueryStream.Element<{ text: string }>
      >();
      expectTypeOf(element).toExtend<{
        readonly doc: Option.Option<{ text: string }>;
        readonly keyValues: QueryStreamKeyValues.QueryStreamKeyValues;
      }>();
      Assert.strictEquals(element.doc, doc);
      Assert.strictEquals(element.keyValues, keyValues);
      Assert.strictEquals(
        element.pipe((value) => Option.isSome(value.doc)),
        true,
      );
    });

    yield* Test.fn(
      "constructs a filtered-out element without losing its key values",
    )(() => {
      const keyValues: QueryStreamKeyValues.QueryStreamKeyValues = [
        undefined,
        "id",
      ];
      const element = new QueryStream.Element({
        doc: Option.none(),
        keyValues,
      });

      expectTypeOf(element).toEqualTypeOf<QueryStream.Element<never>>();
      Assert.equals(element.doc, Option.none());
      Assert.strictEquals(element.keyValues, keyValues);
    });
  });

  for (const order of ["asc", "desc"] as const) {
    yield* Test.suite(`QueryStream.paginate (${order})`)(function* () {
      for (const { start, end } of [
        { start: false, end: false },
        { start: true, end: false },
        { start: false, end: true },
        { start: true, end: true },
      ]) {
        yield* Test.test(
          `preserves optional bounds with start=${start} and end=${end}`,
        )(function* () {
          const values = order === "asc" ? [1, 2, 3, 4, 5] : [5, 4, 3, 2, 1];
          const source = new QueryStream.QueryStream(
            order,
            Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
            Stream.fromIterable(
              Array.map(
                values,
                (value) =>
                  new QueryStream.Element({
                    doc: Option.some(value),
                    keyValues: [value],
                  }),
              ),
            ),
          );
          const cursor = start
            ? yield* encodeCursor(source.keyLayout)([values[1]])
            : null;
          const endCursor = end
            ? yield* encodeCursor(source.keyLayout)([values[3]])
            : undefined;
          const result = yield* QueryStream.paginate(source, {
            cursor,
            ...(endCursor !== undefined && { endCursor }),
            numItems: 10,
          });

          Assert.equals(result.page, values.slice(start ? 2 : 0, end ? 4 : 5));
          Assert.strictEquals(result.isDone, !end);
          Assert.strictEquals(
            result.continueCursor,
            endCursor ?? QueryStreamCursor.END_CURSOR,
          );
        });
      }

      for (const bound of ["cursor", "endCursor"] as const) {
        yield* Test.test(
          `rejects an incompatible ${bound} before reading documents`,
        )(function* () {
          let reads = 0;
          const source = new QueryStream.QueryStream(
            order,
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
              identity,
            ),
            Stream.fromEffect(
              Effect.sync(() => {
                reads++;
                return new QueryStream.Element({
                  doc: Option.some("apple"),
                  keyValues: ["apple", 1, "id"],
                });
              }),
            ),
          );

          const validCursor = yield* encodeCursor(source.keyLayout)([
            "apple",
            0,
            "before",
          ]);
          for (const cursor of [
            '["apple",1,"id"]',
            yield* encodeCursor(
              Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex([
                  "body",
                  "_creationTime",
                  "_id",
                ]),
                identity,
              ),
            )(["apple", 1, "id"]),
            yield* encodeCursor(
              Result.getOrThrowWith(
                QueryStreamKeyLayout.fromIndex([
                  "_creationTime",
                  "text",
                  "_id",
                ]),
                identity,
              ),
            )(["apple", 1, "id"]),
          ]) {
            for (const numItems of [0, 1]) {
              const result = yield* QueryStream.paginate(source, {
                cursor: validCursor,
                numItems,
                [bound]: cursor,
              }).pipe(Effect.catchDefect(Effect.succeed));

              Assert.instanceOf(result, ConvexError);
              partialDeepStrictEqual(result.data, {
                paginationError: "InvalidCursor",
              });
            }
          }
          Assert.strictEquals(reads, 0);
        });
      }

      yield* Test.test("paginates tied values using the implicit ID")(
        function* () {
          const ids = order === "asc" ? ["a", "b"] : ["b", "a"];
          const source = new QueryStream.QueryStream(
            order,
            Result.getOrThrowWith(
              QueryStreamKeyLayout.fromIndex(["text", "_creationTime"]),
              identity,
            ),
            Stream.fromIterable(
              Array.map(
                ids,
                (id) =>
                  new QueryStream.Element({
                    doc: Option.some(id),
                    keyValues: ["apple", 1, id],
                  }),
              ),
            ),
          );
          const first = yield* QueryStream.paginate(source, {
            cursor: null,
            numItems: 1,
          });
          const second = yield* QueryStream.paginate(source, {
            cursor: first.continueCursor,
            numItems: 1,
          });
          const end = yield* QueryStream.paginate(source, {
            cursor: second.continueCursor,
            numItems: 1,
          });

          Assert.equals([...first.page, ...second.page], ids);
          const value2 = yield* Schema.decodeEffect(
            QueryStreamCursor.fromKeyLayout(source.keyLayout),
          )(first.continueCursor);
          Assert.equals(QueryStreamKey.values(value2), ["apple", 1, ids[0]]);
          partialDeepStrictEqual(end, {
            page: [],
            isDone: true,
            continueCursor: Cursor.Cursor.make(QueryStreamCursor.END_CURSOR),
          });
        },
      );

      yield* Test.test("pins a page to the end sentinel")(function* () {
        const source = new QueryStream.QueryStream(
          order,
          Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
          Stream.make(
            new QueryStream.Element({ doc: Option.some(1), keyValues: [1] }),
          ),
        );
        const result = yield* QueryStream.paginate(source, {
          cursor: null,
          endCursor: Cursor.Cursor.make(QueryStreamCursor.END_CURSOR),
          numItems: 1,
        });
        Assert.equals(result, {
          page: [1],
          isDone: true,
          continueCursor: Cursor.Cursor.make(QueryStreamCursor.END_CURSOR),
        });
      });
    });
  }

  yield* Test.suite("QueryStream")(function* () {
    const elements = [
      new QueryStream.Element({ doc: Option.some(1), keyValues: [1] }),
      new QueryStream.Element({ doc: Option.none<number>(), keyValues: [2] }),
      new QueryStream.Element({ doc: Option.some(3), keyValues: [3] }),
    ];
    const source = new QueryStream.QueryStream(
      "asc",
      Result.getOrThrowWith(QueryStreamKeyLayout.fromIndex([]), identity),
      Stream.fromIterable(elements),
    );

    yield* Test.test("consumes constructed elements as present documents only")(
      function* () {
        const runCollectResult2 = yield* Stream.runCollect(source);
        Assert.equals(runCollectResult2, [1, 3]);
      },
    );

    yield* Test.test(
      "constructs mapped and filtered elements with their original keys",
    )(function* () {
      const transformed = source.pipe(
        QueryStream.filter((doc) => doc > 1),
        QueryStream.map((doc) => doc.toString()),
      );
      const result = yield* Stream.runCollect(transformed.annotated).pipe(
        Effect.provideServiceEffect(
          QueryStreamReadBudget.QueryStreamReadBudget,
          QueryStreamReadBudget.make({
            maximumRowsRead: Option.none(),
            maximumBytesRead: Option.none(),
          }),
        ),
      );

      Assert.equals(result, [
        new QueryStream.Element({ doc: Option.none(), keyValues: [1] }),
        new QueryStream.Element({ doc: Option.none(), keyValues: [2] }),
        new QueryStream.Element({ doc: Option.some("3"), keyValues: [3] }),
      ]);
      for (const element of result) {
        Assert.instanceOf(element, QueryStream.Element);
      }
    });

    yield* Test.test(
      "preserves filtered elements through effectful transformations",
    )(function* () {
      const visited: Array<number> = [];
      const transformed = source.pipe(
        QueryStream.mapEffect((doc) =>
          Effect.sync(() => {
            visited.push(doc);
            return doc.toString();
          }),
        ),
      );
      const result = yield* Stream.runCollect(transformed.annotated).pipe(
        Effect.provideServiceEffect(
          QueryStreamReadBudget.QueryStreamReadBudget,
          QueryStreamReadBudget.make({
            maximumRowsRead: Option.none(),
            maximumBytesRead: Option.none(),
          }),
        ),
      );

      Assert.equals(visited, [1, 3]);
      Assert.equals(result, [
        new QueryStream.Element({ doc: Option.some("1"), keyValues: [1] }),
        new QueryStream.Element({ doc: Option.none(), keyValues: [2] }),
        new QueryStream.Element({ doc: Option.some("3"), keyValues: [3] }),
      ]);
      for (const element of result) {
        Assert.instanceOf(element, QueryStream.Element);
      }
    });
  });

  yield* Test.suite("QueryStream.narrow")(function* () {
    yield* Test.fn(
      "checks layout compatibility before invoking a narrowing recipe",
    )(() => {
      const layout = Result.getOrThrow(
        QueryStreamKeyLayout.fromIndex(["score"]),
      );
      const other = Result.getOrThrow(QueryStreamKeyLayout.fromIndex(["rank"]));
      const received: Array<QueryStreamKeyBounds.ParsedBounds> = [];
      const source = new QueryStream.QueryStream<
        number,
        QueryStreamKeyLabels.QueryStreamKeyLabels<["score"]>,
        "asc"
      >("asc", layout, Stream.empty, undefined, (bounds) => {
        received.push(bounds);
        return QueryStream.empty<number>()(layout);
      });
      const narrow = Option.getOrThrow(
        Option.fromUndefinedOr(source.narrowWith),
      );
      for (const bounds of [
        QueryStreamKeyBounds.unbounded(other),
        Result.getOrThrow(
          QueryStreamKeyBounds.parse(other, {
            lower: Option.some({ keyValues: [3], inclusive: true }),
            upper: Option.none(),
          }),
        ),
      ]) {
        Assert.throws(
          () => narrow(bounds),
          QueryStreamKeyLayout.KeyLayoutMismatchError,
        );
      }
      Assert.equals(received, []);
      const equivalent = Result.getOrThrow(
        QueryStreamKeyLayout.fromIndex(["score"]),
      );
      const accepted = QueryStreamKeyBounds.unbounded(equivalent);
      const result = narrow(accepted);
      Assert.strictEquals(result.keyLayout, layout);
      Assert.equals(received, [accepted]);
      Assert.strictEquals(received[0], accepted);
    });

    for (const order of ["asc", "desc"] as const) {
      yield* Test.fn(
        `preserves parsed bounds through transforms and merge in ${order} order`,
      )(() => {
        const layout = Result.getOrThrow(
          QueryStreamKeyLayout.fromIndex(["score"]),
        );
        const received: Array<QueryStreamKeyBounds.ParsedBounds> = [];
        const source = () =>
          new QueryStream.QueryStream<
            number,
            QueryStreamKeyLabels.QueryStreamKeyLabels<["score"]>,
            typeof order
          >(order, layout, Stream.empty, undefined, (bounds) => {
            received.push(bounds);
            return QueryStream.empty<number>()(layout, order);
          });
        const transformed = source().pipe(
          QueryStream.map(Number.increment),
          QueryStream.filter((value) => value > 0),
          QueryStream.mapEffect(Effect.succeed),
          QueryStream.filterEffect(() => Effect.succeed(true)),
        );
        const merged = QueryStream.merge([transformed, source()]);
        const lower = { keyValues: [3], inclusive: false };
        const upper = { keyValues: [5, "id"], inclusive: true };
        const start = order === "asc" ? lower : upper;
        const end = order === "asc" ? upper : lower;
        const narrowed = QueryStream.narrow(merged, { start, end });

        Assert.strictEquals(narrowed.keyLayout, layout);
        Assert.strictEquals(narrowed.orderDirection, order);
        Assert.strictEquals(received.length, 2);
        const [first, second] = received;
        Assert.strictEquals(first, second);
        for (const bounds of received) {
          for (const [endpoint, raw] of [
            [bounds.lower, order === "asc" ? start : end],
            [bounds.upper, order === "asc" ? end : start],
          ] as const) {
            const bound = Option.getOrThrow(endpoint);
            Assert.strictEquals(bound.key._tag, "Prefix");
            Assert.strictEquals(QueryStreamKey.layout(bound.key), layout);
            Assert.strictEquals(
              QueryStreamKey.values(bound.key),
              raw.keyValues,
            );
            Assert.strictEquals(bound.inclusive, raw.inclusive);
          }
        }
        expectTypeOf<QueryStreamKeyBounds.KeyBounds>().not.toExtend<
          Parameters<NonNullable<typeof merged.narrowWith>>[0]
        >();
      });
    }

    yield* Test.fn("rebinds renamed bounds to the underlying stream's layout")(
      () => {
        const layout = Result.getOrThrow(
          QueryStreamKeyLayout.fromIndex(["score"]),
        );
        const received: Array<QueryStreamKeyBounds.ParsedBounds> = [];
        const source = new QueryStream.QueryStream<
          number,
          QueryStreamKeyLabels.QueryStreamKeyLabels<["score"]>,
          "asc"
        >("asc", layout, Stream.empty, undefined, (bounds) => {
          received.push(bounds);
          return QueryStream.empty<number>()(layout);
        });
        const values = [3];
        const renamed = QueryStream.renameKey(source, ["rank"]);
        const narrowed = QueryStream.narrow(renamed, {
          start: { keyValues: values, inclusive: true },
        });
        Assert.strictEquals(
          QueryStreamKeyLayout.Equivalence(
            narrowed.keyLayout,
            renamed.keyLayout,
          ),
          true,
        );
        Assert.strictEquals(received.length, 1);
        for (const bounds of received) {
          const bound = Option.getOrThrow(bounds.lower);
          Assert.strictEquals(QueryStreamKey.layout(bound.key), layout);
          Assert.strictEquals(QueryStreamKey.values(bound.key), values);
        }
      },
    );
  });

  yield* Test.suite("QueryStream boundary errors")(function* () {
    yield* Test.fn("rejects oversized bounds before constructing a scan")(
      () => {
        const layout = Result.getOrThrow(
          QueryStreamKeyLayout.fromIndex(["score"]),
        );
        const source = QueryStream.empty<never>()(layout);
        Assert.throws(
          () =>
            QueryStream.narrow(source, {
              start: { keyValues: [3, "id", 4], inclusive: true },
            }),
          QueryStreamKey.KeyWidthMismatchError,
        );
      },
    );

    const layout = Result.getOrThrowWith(
      QueryStreamKeyLayout.fromIndex([]),
      identity,
    );

    yield* Test.fn(
      "preserves the layout errors when stream arguments are invalid",
    )(() => {
      const fieldPaths: ReadonlyArray<string> = ["text"];
      const source = QueryStream.empty<string>()(
        Result.getOrThrowWith(
          QueryStreamKeyLayout.fromIndex(fieldPaths),
          identity,
        ),
      );
      const prefix: ReadonlyArray<string> = ["missing"];
      const replacement: ReadonlyArray<string> = [];
      Assert.throws(
        () => QueryStream.distinct(source, prefix),
        QueryStreamKeyLayout.InvalidLabelPrefixError,
      );
      Assert.throws(
        () => QueryStream.renameKey(source, replacement),
        QueryStreamKeyLayout.LabelCountMismatchError,
      );
    });

    yield* Test.fn("throws a named error when a reversal recipe is absent")(
      () => {
        const source = new QueryStream.QueryStream("asc", layout, Stream.empty);
        Assert.throws(
          () => QueryStream.reverse(source),
          QueryStream.MissingReversalRecipeError,
        );
      },
    );

    yield* Test.test(
      "preserves the named defect for a zero-sized initial page",
    )(function* () {
      const source = QueryStream.empty<string>()(layout);
      const defect = yield* QueryStream.paginate(source, {
        numItems: 0,
        cursor: null,
      }).pipe(Effect.catchDefect(Effect.succeed));
      Assert.instanceOf(defect, QueryStream.EmptyInitialPageError);
    });
  });

  yield* Test.suite("QueryStream.ReadBudgetExceededError")(function* () {
    for (const field of ["rowsRead", "bytesRead"] as const) {
      yield* Test.fn(`rejects invalid ${field} counts`)(() => {
        for (const value of [
          -1,
          0.5,
          globalThis.Number.NaN,
          globalThis.Number.POSITIVE_INFINITY,
          globalThis.Number.NEGATIVE_INFINITY,
        ]) {
          Assert.strictEquals(
            Option.isNone(
              QueryStream.ReadBudgetExceededError.makeOption({
                rowsRead: 0,
                bytesRead: 0,
                [field]: value,
              }),
            ),
            true,
          );
        }
      });
    }

    yield* Test.fn("accepts zero row and byte counts")(() => {
      const error = QueryStream.ReadBudgetExceededError.make({
        rowsRead: 0,
        bytesRead: 0,
      });
      Assert.strictEquals(error.rowsRead, 0);
      Assert.strictEquals(error.bytesRead, 0);
    });

    yield* Test.fn("preserves the pagination error tag and details")(() => {
      const error = QueryStream.ReadBudgetExceededError.make({
        rowsRead: 2,
        bytesRead: 20,
      });
      Assert.strictEquals(error._tag, "ReadBudgetExceededError");
      Assert.strictEquals(error.rowsRead, 2);
      Assert.strictEquals(error.bytesRead, 20);
      Assert.includes(error.message, "before a safe page boundary");
      Assert.notIncludes(error.message, "QueryStream.paginate");
    });
  });

  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof QueryStream>("QueryStream");
    const keyLayout = Result.getOrThrow(
      QueryStreamKeyLayout.fromIndex(["text"]),
    );
    yield* RuntimeMarker.verify({
      original: QueryStream.ReadBudgetExceededError,
      copy: copy.ReadBudgetExceededError,
      typeId: "~@confect/server/QueryStream/ReadBudgetExceededError",
      fields: { rowsRead: 1, bytesRead: 2 },
      wire: { _tag: "ReadBudgetExceededError", rowsRead: 1, bytesRead: 2 },
    });
    yield* RuntimeMarker.verify({
      original: QueryStream.IncompatibleStreamsError,
      copy: copy.IncompatibleStreamsError,
      typeId: "~@confect/server/QueryStream/IncompatibleStreamsError",
      fields: {
        expectedOrderDirection: "asc",
        actualOrderDirection: "desc",
        expectedKeyLayout: keyLayout,
        actualKeyLayout: keyLayout,
      },
      wire: {
        _tag: "IncompatibleStreamsError",
        expectedOrderDirection: "asc",
        actualOrderDirection: "desc",
        expectedKeyLayout: keyLayout,
        actualKeyLayout: keyLayout,
      },
    });
    yield* RuntimeMarker.verify({
      original: QueryStream.InnerStreamOrderMismatchError,
      copy: copy.InnerStreamOrderMismatchError,
      typeId: "~@confect/server/QueryStream/InnerStreamOrderMismatchError",
      fields: { expectedOrderDirection: "asc", actualOrderDirection: "desc" },
      wire: {
        _tag: "InnerStreamOrderMismatchError",
        expectedOrderDirection: "asc",
        actualOrderDirection: "desc",
      },
    });
    yield* RuntimeMarker.verify({
      original: QueryStream.InnerStreamLayoutMismatchError,
      copy: copy.InnerStreamLayoutMismatchError,
      typeId: "~@confect/server/QueryStream/InnerStreamLayoutMismatchError",
      fields: { expectedKeyLayout: keyLayout, actualKeyLayout: keyLayout },
      wire: {
        _tag: "InnerStreamLayoutMismatchError",
        expectedKeyLayout: keyLayout,
        actualKeyLayout: keyLayout,
      },
    });
    yield* RuntimeMarker.verify({
      original: QueryStream.MissingReversalRecipeError,
      copy: copy.MissingReversalRecipeError,
      typeId: "~@confect/server/QueryStream/MissingReversalRecipeError",
      fields: {},
      wire: { _tag: "MissingReversalRecipeError" },
    });
    yield* RuntimeMarker.verify({
      original: QueryStream.NotUniqueError,
      copy: copy.NotUniqueError,
      typeId: "~@confect/server/QueryStream/NotUniqueError",
      fields: {},
      wire: { _tag: "NotUniqueError" },
    });
  });
});
