import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { format } from "node:util";
import * as QueryStreamKeyValues from "@confect/server/QueryStreamKeyValues";
import { compareValues } from "convex/values";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export default Test.root("QueryStreamKeyValues")(function* () {
  yield* Test.suite("QueryStreamKeyValues")(function* () {
    yield* Test.fn("round-trips native key values through its JSON codec")(
      () => {
        const values: QueryStreamKeyValues.QueryStreamKeyValues = [
          undefined,
          null,
          true,
          "text",
          1,
          42n,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          new Uint8Array([1, 2]).buffer,
          ["nested"],
          { nested: "value" },
        ];
        const Json = Schema.fromJsonString(
          QueryStreamKeyValues.QueryStreamKeyValues,
        );
        const encoded = Schema.encodeResult(Json)(values).pipe(
          Result.getOrThrow,
        );
        Assert.equals(
          Schema.decodeResult(Json)(encoded).pipe(Result.getOrThrow),
          values,
        );
        Assert.equals(
          Schema.decodeResult(
            Schema.Json.pipe(Schema.Array, Schema.fromJsonString),
          )(encoded).pipe(Result.getOrThrow)[0],
          { $undefined: true },
        );
        expectTypeOf<QueryStreamKeyValues.QueryStreamKeyValues>().toEqualTypeOf<
          ReadonlyArray<QueryStreamKeyValues.KeyValue>
        >();
      },
    );

    const malformed: ReadonlyArray<Record<string, boolean | number | string>> =
      [
        { $undefined: false },
        { $undefined: true, extra: 1 },
        { $integer: "invalid" },
      ];
    for (const value of malformed) {
      yield* Test.fn(
        `rejects malformed JSON key values: ${format("%j", value)}`,
      )(() => {
        Assert.strictEquals(
          Result.isFailure(
            Schema.decodeResult(QueryStreamKeyValues.QueryStreamKeyValues)([
              value,
            ]),
          ),
          true,
        );
      });
    }

    yield* Test.fn("uses Convex ordering for individual values")(() => {
      const values: QueryStreamKeyValues.QueryStreamKeyValues = [
        undefined,
        null,
        -1,
        0,
        1,
        Number.NaN,
        42n,
        false,
        true,
        "a",
        "b",
        [1],
        { a: 1 },
      ];
      for (const left of values) {
        for (const right of values) {
          Assert.strictEquals(
            QueryStreamKeyValues.ValueOrder(left, right),
            Math.sign(compareValues(left, right)),
          );
        }
      }
    });

    for (const [index, [left, right, expected]] of (
      [
        [-0, 0, -1],
        [0, -0, 1],
      ] as const
    ).entries()) {
      yield* Test.fn(
        `distinguishes signed zeros in native order (case ${index})`,
      )(() => {
        Assert.strictEquals(compareValues(left, right), expected);
        Assert.strictEquals(
          QueryStreamKeyValues.ValueOrder(left, right),
          expected,
        );
      });
    }

    yield* Test.fn("normalizes native comparison magnitudes")(() => {
      Assert.lessThan(compareValues("a", "c"), -1);
      Assert.strictEquals(QueryStreamKeyValues.ValueOrder("a", "c"), -1);
      Assert.strictEquals(QueryStreamKeyValues.ValueOrder("c", "a"), 1);
    });

    for (const direction of ["asc", "desc"] as const) {
      yield* Test.fn(
        `preserves signed-zero ordering through key arrays in ${direction} order`,
      )(() => {
        const negative: QueryStreamKeyValues.QueryStreamKeyValues = [
          "prefix",
          -0,
          "z",
        ];
        const positive: QueryStreamKeyValues.QueryStreamKeyValues = [
          "prefix",
          0,
          "a",
        ];
        const order = QueryStreamKeyValues.Order(direction);
        Assert.strictEquals(
          order(negative, positive),
          direction === "asc" ? -1 : 1,
        );
        Assert.strictEquals(
          order(positive, negative),
          direction === "asc" ? 1 : -1,
        );
        Assert.strictEquals(order(negative, negative), 0);
        Assert.strictEquals(order(negative, ["prefix", -0, "z"]), 0);
        Assert.strictEquals(order(positive, ["prefix", 0, "a"]), 0);
        Assert.equals(negative, ["prefix", -0, "z"]);
        Assert.equals(positive, ["prefix", 0, "a"]);
      });
    }

    yield* Test.fn("requires a direction and compares keys lexicographically")(
      () => {
        expectTypeOf(QueryStreamKeyValues.Order).parameters.toEqualTypeOf<
          [orderDirection: "asc" | "desc"]
        >();
        Assert.strictEquals(
          QueryStreamKeyValues.Order("asc")(["a", 1], ["a", 2]),
          -1,
        );
        Assert.strictEquals(
          QueryStreamKeyValues.Order("asc")(["a"], ["a", 1]),
          -1,
        );
        Assert.strictEquals(
          QueryStreamKeyValues.Order("asc")(["b"], ["a", 2]),
          1,
        );
        Assert.strictEquals(QueryStreamKeyValues.Order("asc")([], []), 0);
        Assert.strictEquals(
          QueryStreamKeyValues.Order("asc")(["a"], ["b"]),
          -1,
        );
        Assert.strictEquals(
          QueryStreamKeyValues.Order("desc")(["a"], ["b"]),
          1,
        );
      },
    );

    yield* Test.fn("extracts nested values and retains missing fields")(() => {
      Assert.equals(
        QueryStreamKeyValues.extract({ nested: { score: 2 }, _id: "n1" }, [
          ["nested", "score"],
          ["missing", "field"],
          ["_id"],
        ]),
        [2, undefined, "n1"],
      );
      Assert.equals(QueryStreamKeyValues.extract({}, []), []);
    });

    yield* Test.fn(
      "reads only own fields, as Convex does for a field named like an inherited property",
    )(() => {
      Assert.equals(
        QueryStreamKeyValues.extract({ nested: {} }, [
          ["constructor"],
          ["toString"],
          ["__proto__"],
          ["nested", "constructor"],
          ["nested", "hasOwnProperty"],
        ]),
        [undefined, undefined, undefined, undefined, undefined],
      );
      Assert.equals(
        QueryStreamKeyValues.extract(
          { constructor: 1, nested: { toString: "own" } },
          [["constructor"], ["nested", "toString"]],
        ),
        [1, "own"],
      );
    });

    yield* Test.fn(
      "reads no field of a string, bytes, or array parent, as Convex indexes them",
    )(() => {
      Assert.equals(
        QueryStreamKeyValues.extract(
          {
            text: "abc",
            data: new Uint8Array([7, 8]).buffer,
            list: [7],
            flag: true,
            count: 1n,
          },
          [
            ["text", "length"],
            ["text", "0"],
            ["data", "byteLength"],
            ["list", "0"],
            ["list", "length"],
            ["flag", "valueOf"],
            ["count", "constructor"],
          ],
        ),
        [
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
        ],
      );
    });
  });
});
