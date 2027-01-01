import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Result from "effect/Result";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as GenericId from "@confect/core/GenericId";
export default Test.root("GenericId")(function* () {
  yield* Test.suite("GenericId")(function* () {
    yield* Test.fn("preserves the table-specific decoded and encoded types")(
      () => {
        const id = GenericId.GenericId("users");

        expectTypeOf<typeof id.Type>().toEqualTypeOf<
          GenericId.GenericId<"users">
        >();
        expectTypeOf<typeof id.Encoded>().toEqualTypeOf<
          GenericId.GenericId<"users">
        >();
        expectTypeOf<typeof id>().toExtend<
          Schema.Codec<GenericId.GenericId<"users">>
        >();
        expectTypeOf<typeof id.Type>().not.toExtend<
          GenericId.GenericId<"posts">
        >();
      },
    );

    yield* Test.fn(
      "constructs and round-trips candidate strings without validating their table",
    )(() => {
      const id = GenericId.GenericId("users");

      for (const value of ["", "candidate-id"]) {
        const constructed = id.make(value);
        expectTypeOf(constructed).toEqualTypeOf<GenericId.GenericId<"users">>();
        Assert.strictEquals(constructed, value);
        Assert.strictEquals(
          Result.getOrThrow(Schema.decodeUnknownResult(id)(value)),
          value,
        );
        Assert.strictEquals(
          Result.getOrThrow(Schema.encodeResult(id)(constructed)),
          value,
        );
      }
      assert.throws(
        () => Result.getOrThrow(Schema.decodeUnknownResult(id)(42)),
        Schema.SchemaError,
      );
    });

    yield* Test.fn(
      "supports checks, annotations, and piping without losing the ID type",
    )(() => {
      const base = GenericId.GenericId("users");
      const id = base
        .check(Schema.isMinLength(1))
        .annotate({ title: "User ID" })
        .pipe(Schema.toType);

      expectTypeOf<typeof id.Type>().toEqualTypeOf<
        GenericId.GenericId<"users">
      >();
      expectTypeOf<typeof id.Encoded>().toEqualTypeOf<
        GenericId.GenericId<"users">
      >();
      Assert.equals(GenericId.tableName(id.ast), Option.some("users"));
      Assert.strictEquals(id.make("candidate-id"), "candidate-id");
      assert.throws(() => id.make(""), /Schema validation failed/);
      assert.throws(
        () => Result.getOrThrow(Schema.decodeUnknownResult(id)("")),
        Schema.SchemaError,
      );
      Assert.strictEquals(base.make(""), "");
    });

    yield* Test.fn("supports ID-keyed records with record checks")(() => {
      const counts = Schema.Record(
        GenericId.GenericId("shipmentLineItems"),
        Schema.Finite,
      ).check(Schema.isMinProperties(1));

      expectTypeOf<typeof counts.Type>().toEqualTypeOf<{
        readonly [id in GenericId.GenericId<"shipmentLineItems">]: number;
      }>();
      expectTypeOf<typeof counts.Encoded>().toEqualTypeOf<typeof counts.Type>();
      const value = { "candidate-id": 2 };
      const decoded = Result.getOrThrow(Schema.decodeResult(counts)(value));
      Assert.equals(decoded, value);
      Assert.equals(
        Result.getOrThrow(Schema.encodeResult(counts)(decoded)),
        value,
      );
      assert.throws(
        () => Result.getOrThrow(Schema.decodeResult(counts)({})),
        Schema.SchemaError,
      );
      assert.throws(
        () =>
          Result.getOrThrow(
            Schema.decodeUnknownResult(counts)({ "candidate-id": "2" }),
          ),
        Schema.SchemaError,
      );
    });
  });

  yield* Test.suite("tableName")(function* () {
    yield* Test.fn("returns the table name of the GenericId")(() => {
      const expectedTableName = "users" as const;
      const id = GenericId.GenericId(expectedTableName);

      const actualTableName = GenericId.tableName(id.ast);

      assert.deepStrictEqual(actualTableName, Option.some(expectedTableName));
    });
  });
});
