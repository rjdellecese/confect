import { deepStrictEqual } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Array from "effect/Array";
import * as QueryStreamIndexPrefix from "@confect/server/QueryStreamIndexPrefix";
import * as QueryStreamIndexRange from "@confect/server/QueryStreamIndexRange";
import type * as QueryStreamKeyBounds from "@confect/server/QueryStreamKeyBounds";
import { Order } from "@confect/server/QueryStreamKeyValues";
import type { KeyValue } from "@confect/server/QueryStreamKeyValues";
import type {
  IndexRange as ConvexIndexRange,
  IndexRangeBuilder as ConvexIndexRangeBuilder,
  GenericDocument,
} from "convex/server";
import * as Result from "effect/Result";
import { GenericId } from "@confect/core/GenericId";

const fromBounds = (
  ...args: Parameters<typeof QueryStreamIndexRange.fromBounds>
) => Result.getOrThrow(QueryStreamIndexRange.fromBounds(...args));

type Doc = {
  _id: GenericId<"items">;
  _creationTime: number;
  category: string;
  score: number;
  nested: { active: boolean };
};

const builder = () =>
  QueryStreamIndexRange.builder<Doc, ["category", "score", "_id"]>();

export default Test.root("QueryStreamIndexRange")(function* () {
  yield* Test.suite("QueryStreamIndexRange.builder")(function* () {
    yield* Test.fn("preserves field tuple inference")(() => {
      type Fields = readonly ["category", "_id"];
      type Builder<F extends ReadonlyArray<string>> =
        QueryStreamIndexRange.Builder<Doc, F>;
      expectTypeOf<
        Parameters<Builder<Fields>["eq"]>[0]
      >().toEqualTypeOf<"category">();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<ReturnType<Builder<Fields>["eq"]>>
      >().toEqualTypeOf<["_id"]>();
      expectTypeOf<Parameters<Builder<[]>["eq"]>[0]>().toEqualTypeOf<never>();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<ReturnType<Builder<["_id"]>["eq"]>>
      >().toEqualTypeOf<[]>();
      expectTypeOf<
        Parameters<Builder<ReadonlyArray<string>>["eq"]>[0]
      >().toEqualTypeOf<never>();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<
          ReturnType<Builder<ReadonlyArray<string>>["eq"]>
        >
      >().toEqualTypeOf<ReadonlyArray<string>>();
    });

    yield* Test.fn(
      "keeps branches independent and derives the equality prefix length",
    )(() => {
      const root = Object.freeze(builder());
      const pinned = Object.freeze(root.eq("category", "a"));
      const lower = pinned.gt("score", 1);
      const upper = pinned.lte("score", 5);
      Assert.equals(QueryStreamIndexRange.toBounds(root), {
        lower: { keyValues: [], inclusive: true },
        upper: { keyValues: [], inclusive: true },
      });
      Assert.equals(QueryStreamIndexRange.toBounds(pinned), {
        lower: { keyValues: ["a"], inclusive: true },
        upper: { keyValues: ["a"], inclusive: true },
      });
      Assert.equals(QueryStreamIndexRange.toBounds(lower), {
        lower: { keyValues: ["a", 1], inclusive: false },
        upper: { keyValues: ["a"], inclusive: true },
      });
      Assert.equals(QueryStreamIndexRange.toBounds(upper), {
        lower: { keyValues: ["a"], inclusive: true },
        upper: { keyValues: ["a", 5], inclusive: true },
      });
      for (const [range, length] of [
        [root, 0],
        [pinned, 1],
        [lower, 1],
        [upper, 1],
        [pinned.eq("score", 2), 2],
      ] as const) {
        Assert.strictEquals(
          QueryStreamIndexRange.equalityPrefixLength(range),
          length,
        );
        const copied = { ...range, eqCount: 99 };
        Assert.strictEquals(
          QueryStreamIndexRange.equalityPrefixLength(copied),
          length,
        );
        Assert.notHasProperty(range, "eqCount");
      }
      Assert.equals(
        QueryStreamIndexRange.toBounds(root.eq("category", "b")).lower
          .keyValues,
        ["b"],
      );
    });

    yield* Test.fn(
      "consumes equality fields while preserving bounded fields and their value types",
    )(() => {
      const root = builder();
      const pinned = root.eq("category", "a");
      const lower = pinned.gte("score", 1);
      const bounded = lower.lt("score", 5);
      Assert.notHasProperty(lower, "eq");
      Assert.notHasProperty(lower, "gt");
      Assert.notHasProperty(bounded, "lt");
      const allPinned = pinned
        .eq("score", 2)
        .eq("_id", GenericId("items").make("item"));
      expectTypeOf<
        QueryStreamIndexRange.Remaining<typeof root>
      >().toEqualTypeOf<["category", "score", "_id"]>();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<typeof pinned>
      >().toEqualTypeOf<["score", "_id"]>();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<typeof lower>
      >().toEqualTypeOf<["score", "_id"]>();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<typeof bounded>
      >().toEqualTypeOf<["score", "_id"]>();
      expectTypeOf<
        QueryStreamIndexRange.Remaining<typeof allPinned>
      >().toEqualTypeOf<[]>();
      expectTypeOf(root.eq).parameters.toEqualTypeOf<
        [field: "category", value: string]
      >();
      expectTypeOf(pinned.gt).parameters.toEqualTypeOf<
        [field: "score", value: number]
      >();
      expectTypeOf(lower.lte).parameters.toEqualTypeOf<
        [field: "score", value: number]
      >();
      expectTypeOf<keyof typeof lower>().toEqualTypeOf<
        | keyof QueryStreamIndexRange.QueryStreamIndexRange<["score", "_id"]>
        | "lt"
        | "lte"
      >();
      expectTypeOf(bounded).toEqualTypeOf<
        QueryStreamIndexRange.QueryStreamIndexRange<["score", "_id"]>
      >();
      expectTypeOf(allPinned.eq).parameter(0).toEqualTypeOf<never>();
      const nested = QueryStreamIndexRange.builder<Doc, ["nested.active"]>();
      expectTypeOf(nested.eq).parameters.toEqualTypeOf<
        [field: "nested.active", value: boolean]
      >();
    });
  });

  yield* Test.suite("QueryStreamIndexRange.apply")(function* () {
    type Call = readonly [
      tag: "eq" | "gt" | "gte" | "lt" | "lte",
      fieldPath: string,
      value: KeyValue,
    ];

    class RecordedRange {
      constructor(readonly calls: ReadonlyArray<Call> = []) {}
    }

    class UpperBuilder extends RecordedRange {
      lt(fieldPath: string, value: KeyValue): RecordedRange {
        return new RecordedRange([...this.calls, ["lt", fieldPath, value]]);
      }
      lte(fieldPath: string, value: KeyValue): RecordedRange {
        return new RecordedRange([...this.calls, ["lte", fieldPath, value]]);
      }
    }

    class RecordingBuilder extends UpperBuilder {
      eq(fieldPath: string, value: KeyValue): RecordingBuilder {
        return new RecordingBuilder([...this.calls, ["eq", fieldPath, value]]);
      }
      gt(fieldPath: string, value: KeyValue): UpperBuilder {
        return new UpperBuilder([...this.calls, ["gt", fieldPath, value]]);
      }
      gte(fieldPath: string, value: KeyValue): UpperBuilder {
        return new UpperBuilder([...this.calls, ["gte", fieldPath, value]]);
      }
    }

    const recordingBuilder = () =>
      // oxlint-disable-next-line quality/no-chained-type-assertions -- Convex exports IndexRange only as a type; the recording fixture supplies its behavior without access to the SDK's private nominal marker.
      new RecordingBuilder() as unknown as RecordingBuilder &
        ConvexIndexRangeBuilder<GenericDocument, Array<string>>;

    for (const tag of ["eq", "gt", "gte", "lt", "lte"] as const) {
      yield* Test.fn(
        `applies ${tag} with its receiver and preserves missing field values`,
      )(() => {
        for (const value of ["hello", undefined]) {
          const receiver = recordingBuilder();
          const range = QueryStreamIndexRange.builder<
            Doc & { text?: string },
            ["text"]
          >()[tag]("text", value);
          const result = QueryStreamIndexRange.apply(range, receiver);
          expectTypeOf(result).toEqualTypeOf<ConvexIndexRange>();
          expectTypeOf(QueryStreamIndexRange.apply)
            .parameter(1)
            .toEqualTypeOf<
              ConvexIndexRangeBuilder<GenericDocument, Array<string>>
            >();
          Assert.propertyEquals(result, "calls", [[tag, "text", value]]);
          Assert.notStrictEquals(result, receiver);
          Assert.equals(receiver.calls, []);
        }
      });
    }

    yield* Test.fn(
      "threads returned Convex builders through an equality prefix and both endpoints",
    )(() => {
      const target = recordingBuilder();
      Assert.strictEquals(
        QueryStreamIndexRange.apply(builder(), target),
        target,
      );
      Assert.equals(target.calls, []);
      const result = QueryStreamIndexRange.apply(
        builder()
          .eq("category", "a")
          .eq("score", 1)
          .gt("_id", GenericId("items").make("first"))
          .lte("_id", GenericId("items").make("last")),
        target,
      );
      deepStrictEqual(
        result,
        new RecordedRange([
          ["eq", "category", "a"],
          ["eq", "score", 1],
          ["gt", "_id", "first"],
          ["lte", "_id", "last"],
        ]),
      );
      Assert.equals(target.calls, []);
    });
  });

  yield* Test.suite("QueryStreamIndexRange.toBounds")(function* () {
    yield* Test.fn(
      "keeps an unconstrained range unbounded and pins equalities on both endpoints",
    )(() => {
      Assert.equals(QueryStreamIndexRange.toBounds(builder()), {
        lower: { keyValues: [], inclusive: true },
        upper: { keyValues: [], inclusive: true },
      });
      Assert.equals(
        QueryStreamIndexRange.toBounds(
          builder().eq("category", "a").eq("score", 2),
        ),
        {
          lower: { keyValues: ["a", 2], inclusive: true },
          upper: { keyValues: ["a", 2], inclusive: true },
        },
      );
    });

    for (const lowerTag of ["gt", "gte"] as const) {
      yield* Test.fn(
        `folds ${lowerTag} and each upper-bound variant onto the equality prefix`,
      )(() => {
        const lower = builder().eq("category", "a")[lowerTag]("score", 1);
        Assert.equals(QueryStreamIndexRange.toBounds(lower), {
          lower: { keyValues: ["a", 1], inclusive: lowerTag === "gte" },
          upper: { keyValues: ["a"], inclusive: true },
        });
        for (const upperTag of ["lt", "lte"] as const) {
          Assert.equals(
            QueryStreamIndexRange.toBounds(lower[upperTag]("score", 5)),
            {
              lower: { keyValues: ["a", 1], inclusive: lowerTag === "gte" },
              upper: { keyValues: ["a", 5], inclusive: upperTag === "lte" },
            },
          );
          Assert.equals(
            QueryStreamIndexRange.toBounds(
              builder().eq("category", "a")[upperTag]("score", 5),
            ),
            {
              lower: { keyValues: ["a"], inclusive: true },
              upper: { keyValues: ["a", 5], inclusive: upperTag === "lte" },
            },
          );
        }
      });
    }
  });

  yield* Test.suite("QueryStreamIndexRange.fromBounds")(function* () {
    yield* Test.fn(
      "returns a named error when either bound exceeds the index width",
    )(() => {
      for (const [lower, upper] of [
        [[3, "id"], []],
        [[], [3, "id"]],
      ] as const) {
        const split = QueryStreamIndexRange.fromBounds(["score"], "asc", {
          lower: { keyValues: lower, inclusive: true },
          upper: { keyValues: upper, inclusive: true },
        });
        Assert.equals(
          split,
          Result.fail(
            QueryStreamIndexPrefix.IndexPrefixWidthMismatchError.make({
              width: 1,
              actual: 2,
            }),
          ),
        );
      }
    });

    for (const order of ["asc", "desc"] as const) {
      yield* Test.fn(`decomposes a compound interval in ${order} order`)(() => {
        const bounds = {
          lower: { keyValues: [1, 2, 3], inclusive: false },
          upper: { keyValues: [1, 3, 2], inclusive: true },
        };
        const expected = [
          {
            lower: { keyValues: [1, 2, 3], inclusive: false },
            upper: { keyValues: [1, 2], inclusive: true },
          },
          {
            lower: { keyValues: [1, 2], inclusive: false },
            upper: { keyValues: [1, 3], inclusive: false },
          },
          {
            lower: { keyValues: [1, 3], inclusive: true },
            upper: { keyValues: [1, 3, 2], inclusive: true },
          },
        ];
        const ranges = fromBounds(["f1", "f2", "f3"], order, bounds);
        expectTypeOf(ranges).toEqualTypeOf<
          ReadonlyArray<QueryStreamIndexRange.QueryStreamIndexRange>
        >();
        Assert.equals(
          Array.map(ranges, QueryStreamIndexRange.toBounds),
          order === "asc" ? expected : Array.reverse(expected),
        );
        Assert.equals(
          Array.map(ranges, QueryStreamIndexRange.equalityPrefixLength),
          [2, 1, 2],
        );
      });
    }

    yield* Test.fn(
      "preserves unconstrained, equality-only, and one-sided ranges",
    )(() => {
      const pinned = builder().eq("category", "a");
      for (const range of [
        builder(),
        pinned,
        pinned.gt("score", 2),
        pinned.gte("score", 2),
        pinned.lt("score", 2),
        pinned.lte("score", 2),
      ]) {
        const bounds = QueryStreamIndexRange.toBounds(range);
        const ranges = fromBounds(["category", "score", "_id"], "asc", bounds);
        Assert.equals(Array.map(ranges, QueryStreamIndexRange.toBounds), [
          bounds,
        ]);
        Assert.equals(
          Array.map(ranges, QueryStreamIndexRange.equalityPrefixLength),
          [QueryStreamIndexRange.equalityPrefixLength(range)],
        );
      }
    });

    for (const order of ["asc", "desc"] as const) {
      yield* Test.fn(
        `partitions every tested prefix interval exactly once and in ${order} order`,
      )(() => {
        const keys = [
          [0, 0],
          [0, 1],
          [1, 0],
          [1, 1],
        ];
        const ordered = order === "asc" ? keys : Array.reverse(keys);
        const endpoints = Array.flatMap([[], [0], [1], ...keys], (keyValues) =>
          Array.map([true, false], (inclusive) => ({ keyValues, inclusive })),
        );
        const compare = Order("asc");
        const admits =
          ({ lower, upper }: QueryStreamKeyBounds.IndexBounds) =>
          (key: ReadonlyArray<number>) => {
            const from = compare(
              key.slice(0, lower.keyValues.length),
              lower.keyValues,
            );
            const to = compare(
              key.slice(0, upper.keyValues.length),
              upper.keyValues,
            );
            return (
              (from > 0 || (from === 0 && lower.inclusive)) &&
              (to < 0 || (to === 0 && upper.inclusive))
            );
          };
        for (const lower of endpoints) {
          for (const upper of endpoints) {
            const bounds = { lower, upper };
            const ranges = fromBounds(["a", "b"], order, bounds);
            Assert.equals(
              Array.flatMap(ranges, (range) =>
                Array.filter(
                  ordered,
                  admits(QueryStreamIndexRange.toBounds(range)),
                ),
              ),
              Array.filter(ordered, admits(bounds)),
            );
          }
        }
      });
    }

    for (const order of ["asc", "desc"] as const) {
      yield* Test.fn(
        `returns no segments for reversed or empty ranges in ${order} order`,
      )(() => {
        const cases: ReadonlyArray<QueryStreamKeyBounds.IndexBounds> = [
          {
            lower: { keyValues: [2], inclusive: true },
            upper: { keyValues: [1], inclusive: true },
          },
          {
            lower: { keyValues: [1], inclusive: false },
            upper: { keyValues: [1], inclusive: true },
          },
          {
            lower: { keyValues: [1], inclusive: true },
            upper: { keyValues: [1], inclusive: false },
          },
          {
            lower: { keyValues: [1], inclusive: false },
            upper: { keyValues: [1], inclusive: false },
          },
          {
            lower: { keyValues: [1], inclusive: false },
            upper: { keyValues: [1, 2], inclusive: true },
          },
          {
            lower: { keyValues: [1, 2], inclusive: true },
            upper: { keyValues: [1], inclusive: false },
          },
          {
            lower: { keyValues: [], inclusive: false },
            upper: { keyValues: [], inclusive: true },
          },
        ];
        for (const bounds of cases) {
          Assert.equals(fromBounds(["score", "_id"], order, bounds), []);
        }
      });
    }
  });
});
