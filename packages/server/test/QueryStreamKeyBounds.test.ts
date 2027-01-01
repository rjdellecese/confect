import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as QueryStreamKeyBounds from "@confect/server/QueryStreamKeyBounds";
import * as Key from "@confect/server/QueryStreamKey";
import * as Layout from "@confect/server/QueryStreamKeyLayout";
import * as Labels from "@confect/server/QueryStreamKeyLabels";
import * as Result from "effect/Result";
import type * as QueryStreamKeyValues from "@confect/server/QueryStreamKeyValues";
import * as Option from "effect/Option";

const admits =
  (side: "lower" | "upper") =>
  (bound: Option.Option<QueryStreamKeyBounds.KeyBound>) =>
  (values: QueryStreamKeyValues.QueryStreamKeyValues) => {
    const layout = Result.getOrThrow(
      Layout.fromIndex(Array.from({ length: values.length }, () => "_id")),
    );
    // An empty explicit layout has no implicit ID.
    const actualLayout =
      values.length === 0
        ? Result.getOrThrow(Layout.fromIndex(["_id"], 1))
        : layout;
    const key = Result.getOrThrow(Key.complete(actualLayout, values));
    const bounds = Result.getOrThrow(
      QueryStreamKeyBounds.parse(actualLayout, {
        lower: side === "lower" ? bound : Option.none(),
        upper: side === "upper" ? bound : Option.none(),
      }),
    );
    return Result.getOrThrow(
      side === "lower"
        ? QueryStreamKeyBounds.admittedByLower(bounds)(key)
        : QueryStreamKeyBounds.admittedByUpper(bounds)(key),
    );
  };
const admittedByLower = admits("lower");
const admittedByUpper = admits("upper");
const boundLayout = Result.getOrThrow(Layout.fromIndex(["_id"]));
const parseBound = (bound: QueryStreamKeyBounds.KeyBound) =>
  Result.getOrThrow(QueryStreamKeyBounds.parseBound(boundLayout, bound));
const parsedBounds = (
  lower: Option.Option<QueryStreamKeyBounds.ParsedBound>,
  upper: Option.Option<QueryStreamKeyBounds.ParsedBound>,
) =>
  Result.getOrThrow(
    QueryStreamKeyBounds.fromParsed(boundLayout, { lower, upper }),
  );
const intersect = (
  self: QueryStreamKeyBounds.ParsedBounds,
  that: QueryStreamKeyBounds.ParsedBounds,
) => Result.getOrThrow(QueryStreamKeyBounds.intersect(self, that));

export default Test.root("QueryStreamKeyBounds")(function* () {
  yield* Test.suite("QueryStreamKeyBounds")(function* () {
    const layout = Result.getOrThrow(Layout.fromIndex(["score"]));
    const bounded = Result.getOrThrow(
      QueryStreamKeyBounds.parse(layout, {
        lower: Option.some({ keyValues: [1, 1], inclusive: true }),
        upper: Option.some({ keyValues: [3, 3], inclusive: true }),
      }),
    );

    yield* Test.fn("retains a layout even when both endpoints are absent")(
      () => {
        const empty = QueryStreamKeyBounds.unbounded(layout);
        Assert.strictEquals(empty.keyLayout, layout);
        Assert.equals(empty.lower, Option.none());
        Assert.equals(empty.upper, Option.none());
        expectTypeOf<{
          readonly layout: Layout.QueryStreamKeyLayout;
          readonly lower: Option.Option<QueryStreamKeyBounds.ParsedBound>;
          readonly upper: Option.Option<QueryStreamKeyBounds.ParsedBound>;
        }>().not.toExtend<QueryStreamKeyBounds.ParsedBounds>();
      },
    );

    for (const { name, actual } of [
      {
        name: "different labels",
        actual: Result.getOrThrow(Layout.fromIndex(["rank"])),
      },
      {
        name: "different implicit ID positions",
        actual: Layout.concat(
          Result.getOrThrow(Layout.fromIndex([])),
          Result.getOrThrow(
            Layout.rename(
              Result.getOrThrow(Layout.fromIndex(["_id"])),
              Labels.make(["score"]),
            ),
          ),
        ),
      },
      {
        name: "different runtime widths",
        actual: Result.getOrThrow(Layout.fromIndex([])),
      },
    ]) {
      yield* Test.fn(`rejects ${name} before combining or comparing keys`)(
        () => {
          const mismatch = (
            result: Result.Result<unknown, Layout.KeyLayoutMismatchError>,
          ) => {
            const error = result.pipe(Result.flip, Result.getOrThrow);
            Assert.instanceOf(error, Layout.KeyLayoutMismatchError);
            Assert.strictEquals(error.expectedKeyLayout, layout);
            Assert.strictEquals(error.actualKeyLayout, actual);
          };
          const key = Result.getOrThrow(
            Key.complete(
              actual,
              Array.from({ length: Layout.runtimeWidth(actual) }, () => 2),
            ),
          );
          const other = QueryStreamKeyBounds.unbounded(actual);
          mismatch(QueryStreamKeyBounds.forLayout(layout, other));
          for (const bounds of [
            bounded,
            QueryStreamKeyBounds.unbounded(layout),
          ]) {
            mismatch(QueryStreamKeyBounds.admittedByLower(bounds)(key));
            mismatch(QueryStreamKeyBounds.admittedByUpper(bounds)(key));
            mismatch(QueryStreamKeyBounds.intersect(bounds, other));
          }
          const endpoint = { key: Key.toPrefix(key), inclusive: true };
          for (const endpoints of [
            { lower: Option.some(endpoint), upper: Option.none() },
            { lower: Option.none(), upper: Option.some(endpoint) },
          ]) {
            mismatch(QueryStreamKeyBounds.fromParsed(layout, endpoints));
          }
          mismatch(
            QueryStreamKeyBounds.tightestParsedLower(
              Option.getOrThrow(bounded.lower),
              endpoint,
            ),
          );
          mismatch(
            QueryStreamKeyBounds.tightestParsedUpper(
              Option.getOrThrow(bounded.upper),
              endpoint,
            ),
          );
        },
      );
    }

    yield* Test.fn(
      "accepts equivalent layouts constructed separately and preserves parsed endpoints",
    )(() => {
      const equivalent = Result.getOrThrow(Layout.fromIndex(["score"]));
      Assert.notStrictEquals(equivalent, layout);
      const key = Result.getOrThrow(Key.complete(equivalent, [2, 2]));
      const endpoint = { key: Key.toPrefix(key), inclusive: true };
      const other = Result.getOrThrow(
        QueryStreamKeyBounds.fromParsed(layout, {
          lower: Option.some(endpoint),
          upper: Option.none(),
        }),
      );
      Assert.strictEquals(Option.getOrThrow(other.lower), endpoint);
      Assert.strictEquals(
        Result.getOrThrow(QueryStreamKeyBounds.forLayout(equivalent, other)),
        other,
      );
      Assert.strictEquals(
        Result.getOrThrow(QueryStreamKeyBounds.admittedByLower(bounded)(key)),
        true,
      );
      Assert.strictEquals(
        Result.getOrThrow(QueryStreamKeyBounds.admittedByUpper(bounded)(key)),
        true,
      );
      const combined = Result.getOrThrow(
        QueryStreamKeyBounds.intersect(
          QueryStreamKeyBounds.unbounded(equivalent),
          other,
        ),
      );
      Assert.strictEquals(combined.keyLayout, equivalent);
      Assert.strictEquals(Option.getOrThrow(combined.lower), endpoint);
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyBounds.tightestParsedLower(
            Option.getOrThrow(bounded.lower),
            endpoint,
          ),
        ),
        endpoint,
      );
      Assert.strictEquals(
        Result.getOrThrow(
          QueryStreamKeyBounds.tightestParsedUpper(
            Option.getOrThrow(bounded.upper),
            endpoint,
          ),
        ),
        endpoint,
      );
    });

    yield* Test.fn(
      "orders bounds around every extension of a prefix in both directions",
    )(() => {
      const lowerBounds: ReadonlyArray<QueryStreamKeyBounds.KeyBound> = [
        { keyValues: [], inclusive: true },
        { keyValues: ["a"], inclusive: true },
        { keyValues: ["a", 1], inclusive: true },
        { keyValues: ["a", 1], inclusive: false },
        { keyValues: ["a", 2], inclusive: true },
        { keyValues: ["a", 2], inclusive: false },
        { keyValues: ["a"], inclusive: false },
        { keyValues: ["b"], inclusive: true },
        { keyValues: [], inclusive: false },
      ];
      for (const [leftIndex, lower] of lowerBounds.entries()) {
        for (const [rightIndex, right] of lowerBounds.entries()) {
          const upper = {
            keyValues: right.keyValues,
            inclusive: !right.inclusive,
          };
          Assert.strictEquals(
            QueryStreamKeyBounds.isEmpty({ lower, upper }),
            leftIndex >= rightIndex,
          );
        }
        const upper = {
          keyValues: lower.keyValues,
          inclusive: !lower.inclusive,
        };
        for (const [keyValues, position] of [
          [["a", 1], 2.5],
          [["a", 2], 4.5],
        ] as const) {
          Assert.strictEquals(
            admittedByLower(Option.some(lower))(keyValues),
            position > leftIndex,
          );
          Assert.strictEquals(
            admittedByUpper(Option.some(upper))(keyValues),
            position < leftIndex,
          );
        }
      }
    });

    for (const inclusive of [true, false]) {
      yield* Test.fn(
        `detects empty equal-key ranges with inclusive=${inclusive} lower bounds`,
      )(() => {
        const lower = { keyValues: ["a"], inclusive };
        for (const upperInclusive of [true, false]) {
          const upper = { keyValues: ["a"], inclusive: upperInclusive };
          Assert.strictEquals(
            QueryStreamKeyBounds.isEmpty({ lower, upper }),
            !inclusive || !upperInclusive,
          );
        }
      });
    }

    for (const inclusive of [true, false]) {
      yield* Test.fn(
        `admits the entire prefix family only for inclusive=${inclusive} endpoints`,
      )(() => {
        const bound = Option.some({ keyValues: ["b"], inclusive });
        const lower = admittedByLower(bound);
        const upper = admittedByUpper(bound);
        for (const keyValues of [["b"], ["b", 0], ["b", 99, "id"]]) {
          Assert.strictEquals(lower(keyValues), inclusive);
          Assert.strictEquals(upper(keyValues), inclusive);
        }
        Assert.strictEquals(lower(["a", 99]), false);
        Assert.strictEquals(lower(["c", 0]), true);
        Assert.strictEquals(upper(["a", 99]), true);
        Assert.strictEquals(upper(["c", 0]), false);
      });
    }

    yield* Test.fn(
      "treats absent and inclusive empty-prefix bounds as unbounded",
    )(() => {
      for (const bound of [
        Option.none(),
        Option.some({ keyValues: [], inclusive: true }),
      ]) {
        for (const keyValues of [[], [undefined], ["a", 1]]) {
          Assert.strictEquals(admittedByLower(bound)(keyValues), true);
          Assert.strictEquals(admittedByUpper(bound)(keyValues), true);
        }
      }
      const excluded = Option.some({ keyValues: [], inclusive: false });
      Assert.strictEquals(admittedByLower(excluded)(["a"]), false);
      Assert.strictEquals(admittedByUpper(excluded)(["a"]), false);
    });

    yield* Test.fn(
      "chooses the stricter lower and upper bounds independently of argument order",
    )(() => {
      const inclusive = { keyValues: ["a"], inclusive: true };
      const exclusive = { keyValues: ["a"], inclusive: false };
      const extension = { keyValues: ["a", 1], inclusive: true };
      const later = { keyValues: ["b"], inclusive: true };
      for (const [first, second, lower, upper] of [
        [inclusive, exclusive, exclusive, exclusive],
        [inclusive, extension, extension, extension],
        [exclusive, extension, exclusive, exclusive],
        [inclusive, later, later, inclusive],
      ] as const) {
        Assert.strictEquals(
          QueryStreamKeyBounds.tightestLower(first, second),
          lower,
        );
        Assert.strictEquals(
          QueryStreamKeyBounds.tightestLower(second, first),
          lower,
        );
        Assert.strictEquals(
          QueryStreamKeyBounds.tightestUpper(first, second),
          upper,
        );
        Assert.strictEquals(
          QueryStreamKeyBounds.tightestUpper(second, first),
          upper,
        );
      }
      const equal = { ...inclusive };
      Assert.strictEquals(
        QueryStreamKeyBounds.tightestLower(inclusive, equal),
        inclusive,
      );
      Assert.strictEquals(
        QueryStreamKeyBounds.tightestUpper(inclusive, equal),
        inclusive,
      );
    });

    yield* Test.fn(
      "combines absent bounds and intersects present bounds with the tightest endpoints",
    )(() => {
      const first = Option.some(
        parseBound({ keyValues: [1], inclusive: true }),
      );
      const second = Option.some(
        parseBound({ keyValues: [2], inclusive: false }),
      );
      const none = Option.none<QueryStreamKeyBounds.ParsedBound>();
      Assert.equals(
        intersect(parsedBounds(none, none), parsedBounds(none, none)),
        parsedBounds(none, none),
      );
      const fromRight = intersect(
        parsedBounds(none, none),
        parsedBounds(first, first),
      );
      Assert.equals(fromRight, parsedBounds(first, first));
      Assert.strictEquals(fromRight.lower, first);
      Assert.strictEquals(fromRight.upper, first);
      Assert.equals(
        intersect(parsedBounds(first, first), parsedBounds(none, none)),
        parsedBounds(first, first),
      );
      for (const [left, right] of [
        [first, second],
        [second, first],
      ]) {
        Assert.equals(
          intersect(parsedBounds(left, left), parsedBounds(right, right)),
          parsedBounds(second, first),
        );
      }
      Assert.equals(
        intersect(parsedBounds(first, none), parsedBounds(none, second)),
        parsedBounds(first, second),
      );
    });

    yield* Test.fn(
      "intersects optional endpoints without mutating either range",
    )(() => {
      const first = Object.freeze(
        parsedBounds(
          Option.some(parseBound({ keyValues: [1], inclusive: true })),
          Option.some(parseBound({ keyValues: [5], inclusive: true })),
        ),
      );
      const second = Object.freeze(
        parsedBounds(
          Option.some(parseBound({ keyValues: [2], inclusive: false })),
          Option.some(parseBound({ keyValues: [4], inclusive: false })),
        ),
      );
      Assert.equals(intersect(first, second), second);
      Assert.equals(intersect(second, first), second);
      const intersection = intersect(first, second);
      Assert.strictEquals(
        Option.getOrThrow(intersection.lower),
        Option.getOrThrow(second.lower),
      );
      Assert.strictEquals(
        Option.getOrThrow(intersection.upper),
        Option.getOrThrow(second.upper),
      );
    });

    yield* Test.fn("intersects both endpoints without mutating either range")(
      () => {
        const first = Object.freeze({
          lower: { keyValues: [1], inclusive: true },
          upper: { keyValues: [5], inclusive: true },
        });
        const second = Object.freeze({
          lower: { keyValues: [2], inclusive: false },
          upper: { keyValues: [4], inclusive: false },
        });
        Assert.equals(
          QueryStreamKeyBounds.intersectIndexBounds(first, second),
          second,
        );
        Assert.equals(
          QueryStreamKeyBounds.intersectIndexBounds(second, first),
          second,
        );
        const disjoint = {
          lower: { keyValues: [6], inclusive: true },
          upper: { keyValues: [7], inclusive: true },
        };
        Assert.equals(
          QueryStreamKeyBounds.intersectIndexBounds(first, disjoint),
          {
            lower: disjoint.lower,
            upper: first.upper,
          },
        );
        Assert.strictEquals(QueryStreamKeyBounds.isEmpty(first), false);
        Assert.strictEquals(QueryStreamKeyBounds.isEmpty(second), false);
        Assert.strictEquals(
          QueryStreamKeyBounds.isEmpty(
            QueryStreamKeyBounds.intersectIndexBounds(first, disjoint),
          ),
          true,
        );
      },
    );

    yield* Test.fn("requires at least one NarrowBounds endpoint")(() => {
      type Bound = QueryStreamKeyBounds.KeyBound;
      type Narrow = QueryStreamKeyBounds.NarrowBounds;
      expectTypeOf<{ start: Bound }>().toExtend<Narrow>();
      expectTypeOf<{ end: Bound }>().toExtend<Narrow>();
      expectTypeOf<{ start: Bound; end: Bound }>().toExtend<Narrow>();
      expectTypeOf<{ start: Bound; end: undefined }>().toExtend<Narrow>();
      expectTypeOf<{ start: undefined; end: Bound }>().toExtend<Narrow>();
      expectTypeOf<Record<never, never>>().not.toExtend<Narrow>();
      expectTypeOf<{
        start: undefined;
        end: undefined;
      }>().not.toExtend<Narrow>();
      expectTypeOf<{ start?: Bound; end?: Bound }>().not.toExtend<Narrow>();
    });
  });
});
