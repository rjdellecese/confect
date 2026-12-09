import * as ConvexValue from "@confect/core/ConvexValue";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { compareValues } from "convex/values";
import type { JSONValue, Value } from "convex/values";
import * as Array from "effect/Array";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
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

describe("ConvexValue", () => {
  describe("toJson", () => {
    it("tags 64-bit integers and bytes", () => {
      expect(
        Result.getOrThrow(
          ConvexValue.toJson({ count: 1n, data: bytes(1, 2), name: "a" }),
        ),
      ).toStrictEqual({
        count: { $integer: "AQAAAAAAAAA=" },
        data: { $bytes: "AQI=" },
        name: "a",
      });
    });

    it.each([
      [-0, "AAAAAAAAAIA="],
      [Number.NaN, "AAAAAAAA+H8="],
      [Number.POSITIVE_INFINITY, "AAAAAAAA8H8="],
      [Number.NEGATIVE_INFINITY, "AAAAAAAA8P8="],
    ])("tags the special float %s", (value, $float) => {
      expect(Result.getOrThrow(ConvexValue.toJson(value))).toStrictEqual({
        $float,
      });
    });

    it("leaves ordinary numbers, strings, booleans and null as they are", () => {
      const value = [0, 1.5, "a", true, null];

      expect(Result.getOrThrow(ConvexValue.toJson(value))).toStrictEqual(value);
    });

    it("omits undefined object properties and preserves its input", () => {
      const input = { kept: 1, omitted: undefined, nested: [{ a: undefined }] };

      expect(Result.getOrThrow(ConvexValue.toJson(input))).toStrictEqual({
        kept: 1,
        nested: [{}],
      });
      expect(input).toStrictEqual({
        kept: 1,
        omitted: undefined,
        nested: [{ a: undefined }],
      });
    });

    it("accepts the readonly values that a schema encodes to", () => {
      const Note = Schema.Struct({
        tags: Schema.Array(Schema.String),
        author: Schema.Struct({
          name: Schema.String,
          age: Schema.optional(Schema.Finite),
        }),
      });
      const note = { tags: ["a"], author: { name: "b" } };

      expect(
        Schema.encodeResult(Note)(note).pipe(
          Result.flatMap(ConvexValue.toJson),
          Result.getOrThrow,
        ),
      ).toStrictEqual(note);
      expectTypeOf(ConvexValue.toJson).returns.toEqualTypeOf<
        Result.Result<JSONValue, ConvexValue.ToJsonError>
      >();
    });

    it("fails for undefined at the top level and in an array", () => {
      expect(
        // @ts-expect-error `undefined` is not a Convex value.
        ConvexValue.ToJsonError.is(failure(ConvexValue.toJson(undefined))),
      ).toBe(true);
      expect(
        // @ts-expect-error An array that holds `undefined` is not a Convex value.
        ConvexValue.ToJsonError.is(failure(ConvexValue.toJson([undefined]))),
      ).toBe(true);
    });

    it.each([
      ["a bigint beyond 64 bits", 2n ** 63n],
      ["a reserved field name", { $reserved: 1 }],
      ["a non-ASCII field name", { é: 1 }],
    ])("fails for %s", (_, value) => {
      const error = failure(ConvexValue.toJson(value));

      expect(ConvexValue.ToJsonError.is(error)).toBe(true);
      expect(error._tag).toBe("ToJsonError");
      expect(error.cause).toBeInstanceOf(Error);
    });

    it("fails for a value that is not built from Convex's types", () => {
      expect(
        // @ts-expect-error A `Map` is not a Convex value.
        ConvexValue.ToJsonError.is(failure(ConvexValue.toJson(new Map()))),
      ).toBe(true);
    });
  });

  describe("fromJson", () => {
    it("restores 64-bit integers, bytes and special floats", () => {
      const value = Result.getOrThrow(
        ConvexValue.fromJson({
          count: { $integer: "AQAAAAAAAAA=" },
          data: { $bytes: "AQI=" },
          zero: { $float: "AAAAAAAAAIA=" },
          nan: { $float: "AAAAAAAA+H8=" },
        }),
      );

      expect(value).toStrictEqual({
        count: 1n,
        data: bytes(1, 2),
        zero: -0,
        nan: Number.NaN,
      });
    });

    it("round-trips what toJson produces", () => {
      const value = {
        min: -(2n ** 63n),
        max: 2n ** 63n - 1n,
        data: bytes(0, 255),
        floats: [-0, 0, Number.NaN, Number.NEGATIVE_INFINITY, 1.5],
        nested: { text: "é", list: [null, true] },
      };

      expect(
        ConvexValue.toJson(value).pipe(
          Result.flatMap(ConvexValue.fromJson),
          Result.getOrThrow,
        ),
      ).toStrictEqual(value);
    });

    it("accepts readonly JSON and returns a Convex value", () => {
      const json: Schema.Json = [{ $integer: "AQAAAAAAAAA=" }];

      expect(Result.getOrThrow(ConvexValue.fromJson(json))).toStrictEqual([1n]);
      expectTypeOf(ConvexValue.fromJson).returns.toEqualTypeOf<
        Result.Result<Value, ConvexValue.FromJsonError>
      >();
    });

    it.each<[string, Schema.Json]>([
      ["a malformed integer", { $integer: "AQ==" }],
      ["an ordinary float tagged as special", { $float: "AAAAAAAA8D8=" }],
      ["non-string bytes", { $bytes: 1 }],
      ["a reserved field name", { $reserved: 1, other: 2 }],
    ])("fails for %s", (_, json) => {
      const error = failure(ConvexValue.fromJson(json));

      expect(ConvexValue.FromJsonError.is(error)).toBe(true);
      expect(error._tag).toBe("FromJsonError");
      expect(error.cause).toBeInstanceOf(Error);
    });
  });

  describe("errors", () => {
    it("name the failed operation and Convex's reason in their message", () => {
      const error = failure(ConvexValue.toJson(2n ** 63n));

      expect(error.message).toBe(
        "ConvexValue.toJson failed: BigInt 9223372036854775808 does not fit into a 64-bit signed integer.",
      );
      expect(ConvexValue.FromJsonError.make({ cause: "boom" }).message).toBe(
        "ConvexValue.fromJson failed: boom",
      );
      expect(ConvexValue.SizeError.make({ cause: "boom" }).message).toBe(
        "ConvexValue.size failed: boom",
      );
      expect(
        ConvexValue.DocumentSizeError.make({ cause: "boom" }).message,
      ).toBe("ConvexValue.documentSize failed: boom");
    });

    it("are recognized only by their own guard", () => {
      const toJson = ConvexValue.ToJsonError.make({ cause: "boom" });
      const fromJson = ConvexValue.FromJsonError.make({ cause: "boom" });
      const size = ConvexValue.SizeError.make({ cause: "boom" });
      const documentSize = ConvexValue.DocumentSizeError.make({
        cause: "boom",
      });
      const other = new Error("other");

      expect(
        Array.map([toJson, fromJson, size, documentSize, other], (error) => [
          ConvexValue.ToJsonError.is(error),
          ConvexValue.FromJsonError.is(error),
          ConvexValue.SizeError.is(error),
          ConvexValue.DocumentSizeError.is(error),
        ]),
      ).toStrictEqual([
        [true, false, false, false],
        [false, true, false, false],
        [false, false, true, false],
        [false, false, false, true],
        [false, false, false, false],
      ]);
    });

    it("type each operation's failure as its own error alone", () => {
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
    });
  });

  describe("Order", () => {
    it("sorts values of different types by type, undefined first", () => {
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
          expect(ConvexValue.Order(value, other)).toBe(
            Math.sign(index - otherIndex),
          );
        }
      }
    });

    it("sorts numbers by Convex's rules, not Effect's", () => {
      const ascending = [
        Number.NEGATIVE_INFINITY,
        -1,
        -0,
        0,
        1,
        Number.POSITIVE_INFINITY,
        Number.NaN,
      ];

      expect(
        Array.sort(Array.reverse(ascending), ConvexValue.Order),
      ).toStrictEqual(ascending);
      expect(ConvexValue.Order(-0, 0)).toBe(-1);
      expect(ConvexValue.Order(0, -0)).toBe(1);
      expect(ConvexValue.Order(-0, -0)).toBe(0);
    });

    it("sorts NaN by its sign bit", () => {
      const signed = new Float64Array(
        new BigUint64Array([0xff_f8_00_00_00_00_00_00n]).buffer,
      ).at(0);

      expect(signed).toBeNaN();
      expect(ConvexValue.Order(signed, Number.NEGATIVE_INFINITY)).toBe(-1);
      expect(ConvexValue.Order(signed, Number.NaN)).toBe(-1);
      expect(ConvexValue.Order(Number.NaN, Number.POSITIVE_INFINITY)).toBe(1);
    });

    it("sorts strings by their UTF-8 bytes", () => {
      const privateUse = "\uE000";
      const supplementary = "\u{10000}";

      expect(privateUse > supplementary).toBe(true);
      expect(ConvexValue.Order(privateUse, supplementary)).toBe(-1);
      expect(ConvexValue.Order(supplementary, privateUse)).toBe(1);
    });

    it("normalizes Convex's comparison to -1, 0 or 1", () => {
      expect(compareValues("\uE000", "\u{10000}")).toBeLessThan(-1);
      expect(ConvexValue.Order("\uE000", "\u{10000}")).toBe(-1);
      expect(ConvexValue.Order("a", "a")).toBe(0);
    });

    it("sorts arrays by element, then by length, and objects by field", () => {
      expect(ConvexValue.Order([1, 2], [1, 3])).toBe(-1);
      expect(ConvexValue.Order([1], [1, 0])).toBe(-1);
      expect(ConvexValue.Order({ a: 2 }, { a: 1, b: 0 })).toBe(1);
      expect(ConvexValue.Order(bytes(1, 2), bytes(1, 3))).toBe(-1);
    });

    it("counts a property set to undefined as a field", () => {
      expect(ConvexValue.Order({ a: undefined }, {})).toBe(1);
      expect(ConvexValue.Order({}, { a: undefined })).toBe(-1);
    });

    it("orders both Convex values and readonly encoded values", () => {
      expectTypeOf(ConvexValue.Order).toExtend<
        Order.Order<Value | undefined>
      >();
      expectTypeOf(ConvexValue.Order).toExtend<
        Order.Order<ReadonlyArray<string> | { readonly name?: string }>
      >();
    });
  });

  describe("size", () => {
    it.each<[string, ConvexValue.ConvexValue | undefined, number]>([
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
    ])("measures %s", (_, value, expected) => {
      expect(Result.getOrThrow(ConvexValue.size(value))).toBe(
        ByteSize.bytes(expected),
      );
    });

    it("does not validate what it measures", () => {
      expect(Result.getOrThrow(ConvexValue.size(2n ** 63n))).toBe(
        ByteSize.bytes(9),
      );
    });

    it("fails for a value that is not built from Convex's types", () => {
      // @ts-expect-error A `Map` is not a Convex value.
      const error = failure(ConvexValue.size({ at: new Map() }));

      expect(ConvexValue.SizeError.is(error)).toBe(true);
      expect(error.cause).toBeInstanceOf(Error);
    });
  });

  describe("documentSize", () => {
    const fields = { x: 1 };
    const _id = String.repeat("a", 32);

    it("adds estimates for both missing system fields", () => {
      expect(Result.getOrThrow(ConvexValue.documentSize(fields))).toBe(
        ByteSize.bytes(13 + 38 + 23),
      );
    });

    it("adds only the system field that is missing", () => {
      expect(
        Result.getOrThrow(ConvexValue.documentSize({ ...fields, _id })),
      ).toBe(
        ConvexValue.size({ ...fields, _id }).pipe(
          Result.getOrThrow,
          ByteSize.sum(ByteSize.bytes(23)),
        ),
      );
      expect(
        Result.getOrThrow(
          ConvexValue.documentSize({ ...fields, _creationTime: 0 }),
        ),
      ).toBe(
        ConvexValue.size({ ...fields, _creationTime: 0 }).pipe(
          Result.getOrThrow,
          ByteSize.sum(ByteSize.bytes(38)),
        ),
      );
    });

    it("measures system fields that are present as they are", () => {
      const document = { ...fields, _id, _creationTime: 0 };

      expect(Result.getOrThrow(ConvexValue.documentSize(document))).toBe(
        ByteSize.bytes(74),
      );
      expect(
        Result.getOrThrow(
          ConvexValue.documentSize({
            ...document,
            _id: String.repeat("a", 31),
          }),
        ),
      ).toBe(ByteSize.bytes(73));
      expect(ConvexValue.documentSize(document)).toStrictEqual(
        ConvexValue.size(document),
      );
    });

    it("fails for a document that holds a value Convex cannot measure", () => {
      // @ts-expect-error A `Map` is not a Convex value.
      const error = failure(ConvexValue.documentSize({ at: new Map() }));

      expect(ConvexValue.DocumentSizeError.is(error)).toBe(true);
      expect(error.cause).toBeInstanceOf(Error);
    });
  });
});

const wire = (_tag: string) => ({
  _tag,
  cause: { name: "Error", message: "boom" },
});

it.effect(
  "recognizes each error by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/core/ConvexValue"),
      );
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
    }),
);
