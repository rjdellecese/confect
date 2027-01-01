import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as ConvexValue from "@confect/core/ConvexValue";
import { compareValues } from "convex/values";
import type { JSONValue, Value } from "convex/values";
import * as Array from "effect/Array";
import * as ByteSize from "effect/ByteSize";
import type * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as RuntimeMarker from "./RuntimeMarker";

const bytes = (...values: ReadonlyArray<number>): ArrayBuffer =>
  new Uint8Array(values).buffer;

type Errors = [
  ConvexValue.ToJsonError,
  ConvexValue.FromJsonError,
  ConvexValue.SizeError,
  ConvexValue.DocumentSizeError,
];

type Assignability<Types extends ReadonlyArray<unknown>> = {
  [Self in keyof Types]: {
    [Other in keyof Types]: [Types[Self]] extends [Types[Other]] ? true : false;
  };
};

type Tags<Types extends ReadonlyArray<unknown>> = {
  [Index in keyof Types]: Types[Index] extends { readonly _tag: infer Tag }
    ? Tag
    : never;
};

const failure = <A, E>(result: Result.Result<A, E>): E =>
  result.pipe(Result.flip, Result.getOrThrow);

const wire = (_tag: string) => ({
  _tag,
  cause: { name: "Error", message: "boom" },
});
export default Test.root("ConvexValue")(function* () {
  yield* Test.suite("ConvexValue")(function* () {
    yield* Test.suite("toJson")(function* () {
      yield* Test.fn("tags 64-bit integers and bytes")(() => {
        assert.deepStrictEqual(
          Result.getOrThrow(
            ConvexValue.toJson({ count: 1n, data: bytes(1, 2), name: "a" }),
          ),
          {
            count: { $integer: "AQAAAAAAAAA=" },
            data: { $bytes: "AQI=" },
            name: "a",
          },
        );
      });

      for (const [value, $float] of [
        [-0, "AAAAAAAAAIA="],
        [Number.NaN, "AAAAAAAA+H8="],
        [Number.POSITIVE_INFINITY, "AAAAAAAA8H8="],
        [Number.NEGATIVE_INFINITY, "AAAAAAAA8P8="],
      ] as const) {
        yield* Test.fn(
          `tags the special float ${Object.is(value, -0) ? "-0" : value}`,
        )(() => {
          assert.deepStrictEqual(Result.getOrThrow(ConvexValue.toJson(value)), {
            $float,
          });
        });
      }

      yield* Test.fn(
        "leaves ordinary numbers, strings, booleans and null as they are",
      )(() => {
        const value = [0, 1.5, "a", true, null];

        assert.deepStrictEqual(
          Result.getOrThrow(ConvexValue.toJson(value)),
          value,
        );
      });

      yield* Test.fn(
        "omits undefined object properties and preserves its input",
      )(() => {
        const input = {
          kept: 1,
          omitted: undefined,
          nested: [{ a: undefined }],
        };

        assert.deepStrictEqual(Result.getOrThrow(ConvexValue.toJson(input)), {
          kept: 1,
          nested: [{}],
        });
        assert.deepStrictEqual(input, {
          kept: 1,
          omitted: undefined,
          nested: [{ a: undefined }],
        });
      });

      yield* Test.fn("accepts the readonly values that a schema encodes to")(
        () => {
          const Note = Schema.Struct({
            tags: Schema.Array(Schema.String),
            author: Schema.Struct({
              name: Schema.String,
              age: Schema.optional(Schema.Finite),
            }),
          });
          const note = { tags: ["a"], author: { name: "b" } };

          assert.deepStrictEqual(
            Schema.encodeResult(Note)(note).pipe(
              Result.flatMap(ConvexValue.toJson),
              Result.getOrThrow,
            ),
            note,
          );
          expectTypeOf(ConvexValue.toJson).returns.toEqualTypeOf<
            Result.Result<JSONValue, ConvexValue.ToJsonError>
          >();
        },
      );

      yield* Test.fn("fails for undefined at the top level and in an array")(
        () => {
          Assert.strictEquals(
            // @ts-expect-error `undefined` is not a Convex value.
            ConvexValue.ToJsonError.is(failure(ConvexValue.toJson(undefined))),
            true,
          );
          Assert.strictEquals(
            ConvexValue.ToJsonError.is(
              // @ts-expect-error An array that holds `undefined` is not a Convex value.
              failure(ConvexValue.toJson([undefined])),
            ),
            true,
          );
        },
      );

      for (const [_, value] of [
        ["a bigint beyond 64 bits", 2n ** 63n],
        ["a reserved field name", { $reserved: 1 }],
        ["a non-ASCII field name", { é: 1 }],
      ] as const) {
        yield* Test.fn(`fails for ${_}`)(() => {
          const error = failure(ConvexValue.toJson(value));

          Assert.strictEquals(ConvexValue.ToJsonError.is(error), true);
          Assert.strictEquals(error._tag, "ToJsonError");
          Assert.instanceOf(error.cause, Error);
        });
      }

      yield* Test.fn("fails for a value that is not built from Convex's types")(
        () => {
          Assert.strictEquals(
            // @ts-expect-error A `Map` is not a Convex value.
            ConvexValue.ToJsonError.is(failure(ConvexValue.toJson(new Map()))),
            true,
          );
        },
      );
    });

    yield* Test.suite("fromJson")(function* () {
      yield* Test.fn("restores 64-bit integers, bytes and special floats")(
        () => {
          const value = Result.getOrThrow(
            ConvexValue.fromJson({
              count: { $integer: "AQAAAAAAAAA=" },
              data: { $bytes: "AQI=" },
              zero: { $float: "AAAAAAAAAIA=" },
              nan: { $float: "AAAAAAAA+H8=" },
            }),
          );

          assert.deepStrictEqual(value, {
            count: 1n,
            data: bytes(1, 2),
            zero: -0,
            nan: Number.NaN,
          });
        },
      );

      yield* Test.fn("round-trips what toJson produces")(() => {
        const value = {
          min: -(2n ** 63n),
          max: 2n ** 63n - 1n,
          data: bytes(0, 255),
          floats: [-0, 0, Number.NaN, Number.NEGATIVE_INFINITY, 1.5],
          nested: { text: "é", list: [null, true] },
        };

        assert.deepStrictEqual(
          ConvexValue.toJson(value).pipe(
            Result.flatMap(ConvexValue.fromJson),
            Result.getOrThrow,
          ),
          value,
        );
      });

      yield* Test.fn("accepts readonly JSON and returns a Convex value")(() => {
        const json: Schema.Json = [{ $integer: "AQAAAAAAAAA=" }];

        assert.deepStrictEqual(Result.getOrThrow(ConvexValue.fromJson(json)), [
          1n,
        ]);
        expectTypeOf(ConvexValue.fromJson).returns.toEqualTypeOf<
          Result.Result<Value, ConvexValue.FromJsonError>
        >();
      });

      for (const [_, json] of [
        ["a malformed integer", { $integer: "AQ==" }],
        ["an ordinary float tagged as special", { $float: "AAAAAAAA8D8=" }],
        ["non-string bytes", { $bytes: 1 }],
        ["a reserved field name", { $reserved: 1, other: 2 }],
      ] satisfies Array<[string, Schema.Json]>) {
        yield* Test.fn(`fails for ${_}`)(() => {
          const error = failure(ConvexValue.fromJson(json));

          Assert.strictEquals(ConvexValue.FromJsonError.is(error), true);
          Assert.strictEquals(error._tag, "FromJsonError");
          Assert.instanceOf(error.cause, Error);
        });
      }
    });

    yield* Test.suite("errors")(function* () {
      yield* Test.fn(
        "name the failed operation and Convex's reason in their message",
      )(() => {
        const error = failure(ConvexValue.toJson(2n ** 63n));

        Assert.strictEquals(
          error.message,
          "ConvexValue.toJson failed: BigInt 9223372036854775808 does not fit into a 64-bit signed integer.",
        );
        Assert.strictEquals(
          ConvexValue.FromJsonError.make({ cause: "boom" }).message,
          "ConvexValue.fromJson failed: boom",
        );
        Assert.strictEquals(
          ConvexValue.SizeError.make({ cause: "boom" }).message,
          "ConvexValue.size failed: boom",
        );
        Assert.strictEquals(
          ConvexValue.DocumentSizeError.make({ cause: "boom" }).message,
          "ConvexValue.documentSize failed: boom",
        );
      });

      yield* Test.fn("are recognized only by their own guard")(() => {
        const toJson = ConvexValue.ToJsonError.make({ cause: "boom" });
        const fromJson = ConvexValue.FromJsonError.make({ cause: "boom" });
        const size = ConvexValue.SizeError.make({ cause: "boom" });
        const documentSize = ConvexValue.DocumentSizeError.make({
          cause: "boom",
        });
        const other = new Error("other");

        assert.deepStrictEqual(
          Array.map([toJson, fromJson, size, documentSize, other], (error) => [
            ConvexValue.ToJsonError.is(error),
            ConvexValue.FromJsonError.is(error),
            ConvexValue.SizeError.is(error),
            ConvexValue.DocumentSizeError.is(error),
          ]),
          [
            [true, false, false, false],
            [false, true, false, false],
            [false, false, true, false],
            [false, false, false, true],
            [false, false, false, false],
          ],
        );
      });

      yield* Test.fn("type each operation's failure as its own error alone")(
        () => {
          expectTypeOf(ConvexValue.size).returns.toEqualTypeOf<
            Result.Result<ByteSize.ByteSize, ConvexValue.SizeError>
          >();
          expectTypeOf(ConvexValue.documentSize).returns.toEqualTypeOf<
            Result.Result<ByteSize.ByteSize, ConvexValue.DocumentSizeError>
          >();
          expectTypeOf<Assignability<Errors>>().toEqualTypeOf<
            [
              [true, false, false, false],
              [false, true, false, false],
              [false, false, true, false],
              [false, false, false, true],
            ]
          >();
          expectTypeOf<Tags<Errors>>().toEqualTypeOf<
            ["ToJsonError", "FromJsonError", "SizeError", "DocumentSizeError"]
          >();
        },
      );
    });

    yield* Test.suite("Order")(function* () {
      yield* Test.fn(
        "sorts values of different types by type, undefined first",
      )(() => {
        const ascending = [
          undefined,
          null,
          1n,
          1,
          false,
          "a",
          bytes(1),
          [1],
          { a: 1 },
        ];

        for (const [index, value] of ascending.entries()) {
          for (const [otherIndex, other] of ascending.entries()) {
            Assert.strictEquals(
              ConvexValue.Order(value, other),
              Math.sign(index - otherIndex),
            );
          }
        }
      });

      yield* Test.fn("sorts numbers by Convex's rules, not Effect's")(() => {
        const ascending = [
          Number.NEGATIVE_INFINITY,
          -1,
          -0,
          0,
          1,
          Number.POSITIVE_INFINITY,
          Number.NaN,
        ];

        assert.deepStrictEqual(
          Array.sort(Array.reverse(ascending), ConvexValue.Order),
          ascending,
        );
        Assert.strictEquals(ConvexValue.Order(-0, 0), -1);
        Assert.strictEquals(ConvexValue.Order(0, -0), 1);
        Assert.strictEquals(ConvexValue.Order(-0, -0), 0);
      });

      yield* Test.fn("sorts NaN by its sign bit")(() => {
        const signed = new Float64Array(
          new BigUint64Array([0xff_f8_00_00_00_00_00_00n]).buffer,
        ).at(0);

        Assert.isNaN(signed);
        Assert.strictEquals(
          ConvexValue.Order(signed, Number.NEGATIVE_INFINITY),
          -1,
        );
        Assert.strictEquals(ConvexValue.Order(signed, Number.NaN), -1);
        Assert.strictEquals(
          ConvexValue.Order(Number.NaN, Number.POSITIVE_INFINITY),
          1,
        );
      });

      yield* Test.fn("sorts strings by their UTF-8 bytes")(() => {
        const privateUse = "\uE000";
        const supplementary = "\u{10000}";

        Assert.strictEquals(privateUse > supplementary, true);
        Assert.strictEquals(ConvexValue.Order(privateUse, supplementary), -1);
        Assert.strictEquals(ConvexValue.Order(supplementary, privateUse), 1);
      });

      yield* Test.fn("normalizes Convex's comparison to -1, 0 or 1")(() => {
        Assert.lessThan(compareValues("\uE000", "\u{10000}"), -1);
        Assert.strictEquals(ConvexValue.Order("\uE000", "\u{10000}"), -1);
        Assert.strictEquals(ConvexValue.Order("a", "a"), 0);
      });

      yield* Test.fn(
        "sorts arrays by element, then by length, and objects by field",
      )(() => {
        Assert.strictEquals(ConvexValue.Order([1, 2], [1, 3]), -1);
        Assert.strictEquals(ConvexValue.Order([1], [1, 0]), -1);
        Assert.strictEquals(ConvexValue.Order({ a: 2 }, { a: 1, b: 0 }), 1);
        Assert.strictEquals(ConvexValue.Order(bytes(1, 2), bytes(1, 3)), -1);
      });

      yield* Test.fn("counts a property set to undefined as a field")(() => {
        Assert.strictEquals(ConvexValue.Order({ a: undefined }, {}), 1);
        Assert.strictEquals(ConvexValue.Order({}, { a: undefined }), -1);
      });

      yield* Test.fn("orders both Convex values and readonly encoded values")(
        () => {
          expectTypeOf(ConvexValue.Order).toExtend<
            Order.Order<Value | undefined>
          >();
          expectTypeOf(ConvexValue.Order).toExtend<
            Order.Order<ReadonlyArray<string> | { readonly name?: string }>
          >();
        },
      );
    });

    yield* Test.suite("size")(function* () {
      for (const [_, value, expected] of [
        ["undefined", undefined, 0],
        ["null", null, 1],
        ["a boolean", true, 1],
        ["a 64-bit integer", 1n, 9],
        ["a number", 1.5, 9],
        ["a string, by its UTF-8 bytes", "é", 4],
        ["bytes", bytes(1, 2, 3), 5],
        ["an array", [true, null], 4],
        ["an object", { x: 1 }, 13],
        ["an object with an undefined property", { x: 1, y: undefined }, 13],
      ] satisfies Array<
        [string, ConvexValue.ConvexValue | undefined, number]
      >) {
        yield* Test.fn(`measures ${_}`)(() => {
          Assert.strictEquals(
            Result.getOrThrow(ConvexValue.size(value)),
            ByteSize.bytes(expected),
          );
        });
      }

      yield* Test.fn("does not validate what it measures")(() => {
        Assert.strictEquals(
          Result.getOrThrow(ConvexValue.size(2n ** 63n)),
          ByteSize.bytes(9),
        );
      });

      yield* Test.fn("fails for a value that is not built from Convex's types")(
        () => {
          // @ts-expect-error A `Map` is not a Convex value.
          const error = failure(ConvexValue.size({ at: new Map() }));

          Assert.strictEquals(ConvexValue.SizeError.is(error), true);
          Assert.instanceOf(error.cause, Error);
        },
      );
    });

    yield* Test.suite("documentSize")(function* () {
      const fields = { x: 1 };
      const _id = String.repeat("a", 32);

      yield* Test.fn("adds estimates for both missing system fields")(() => {
        Assert.strictEquals(
          Result.getOrThrow(ConvexValue.documentSize(fields)),
          ByteSize.bytes(13 + 38 + 23),
        );
      });

      yield* Test.fn("adds only the system field that is missing")(() => {
        Assert.strictEquals(
          Result.getOrThrow(ConvexValue.documentSize({ ...fields, _id })),
          ConvexValue.size({ ...fields, _id }).pipe(
            Result.getOrThrow,
            ByteSize.sum(ByteSize.bytes(23)),
          ),
        );
        Assert.strictEquals(
          Result.getOrThrow(
            ConvexValue.documentSize({ ...fields, _creationTime: 0 }),
          ),
          ConvexValue.size({ ...fields, _creationTime: 0 }).pipe(
            Result.getOrThrow,
            ByteSize.sum(ByteSize.bytes(38)),
          ),
        );
      });

      yield* Test.fn("measures system fields that are present as they are")(
        () => {
          const document = { ...fields, _id, _creationTime: 0 };

          Assert.strictEquals(
            Result.getOrThrow(ConvexValue.documentSize(document)),
            ByteSize.bytes(74),
          );
          Assert.strictEquals(
            Result.getOrThrow(
              ConvexValue.documentSize({
                ...document,
                _id: String.repeat("a", 31),
              }),
            ),
            ByteSize.bytes(73),
          );
          assert.deepStrictEqual(
            ConvexValue.documentSize(document),
            ConvexValue.size(document),
          );
        },
      );

      yield* Test.fn(
        "fails for a document that holds a value Convex cannot measure",
      )(() => {
        // @ts-expect-error A `Map` is not a Convex value.
        const error = failure(ConvexValue.documentSize({ at: new Map() }));

        Assert.strictEquals(ConvexValue.DocumentSizeError.is(error), true);
        Assert.instanceOf(error.cause, Error);
      });
    });
  });

  yield* Test.test(
    "recognizes each error by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof ConvexValue>("ConvexValue");
    const fields = { cause: new Error("boom") };
    yield* RuntimeMarker.verify({
      original: ConvexValue.ToJsonError,
      copy: copy.ToJsonError,
      typeId: "~@confect/core/ConvexValue/ToJsonError",
      fields,
      wire: wire("ToJsonError"),
    });
    yield* RuntimeMarker.verify({
      original: ConvexValue.FromJsonError,
      copy: copy.FromJsonError,
      typeId: "~@confect/core/ConvexValue/FromJsonError",
      fields,
      wire: wire("FromJsonError"),
    });
    yield* RuntimeMarker.verify({
      original: ConvexValue.SizeError,
      copy: copy.SizeError,
      typeId: "~@confect/core/ConvexValue/SizeError",
      fields,
      wire: wire("SizeError"),
    });
    yield* RuntimeMarker.verify({
      original: ConvexValue.DocumentSizeError,
      copy: copy.DocumentSizeError,
      typeId: "~@confect/core/ConvexValue/DocumentSizeError",
      fields,
      wire: wire("DocumentSizeError"),
    });
  });
});
