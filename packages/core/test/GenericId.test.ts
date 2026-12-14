import * as Result from "effect/Result";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as GenericId from "@confect/core/GenericId";
import type * as DateTime from "effect/DateTime";

describe("GenericId", () => {
  it("distinguishes the app, component definitions, installations and child paths", () => {
    type App = GenericId.GenericId<"items">;
    type Local = GenericId.GenericId<"items", "definition:counter">;
    type Left = GenericId.GenericId<"items", "app/installation:left">;
    type Right = GenericId.GenericId<"items", "app/installation:right">;
    type Child = GenericId.GenericId<
      "items",
      "definition:counter/installation:child"
    >;
    type InstalledChild = GenericId.GenericId<
      "items",
      "app/installation:left/installation:child"
    >;
    type Other = GenericId.GenericId<"items", "definition:unrelated">;
    type Bind<A> = GenericId.Rebind<
      A,
      "definition:counter",
      "app/installation:left"
    >;
    expectTypeOf<Local>().not.toExtend<App>();
    expectTypeOf<App>().not.toExtend<Local>();
    expectTypeOf<Left>().not.toExtend<Local | Right | App | InstalledChild>();
    expectTypeOf<
      Bind<readonly [Local, Child, App, Right, Other]>
    >().toEqualTypeOf<readonly [Left, InstalledChild, App, Right, Other]>();
    expectTypeOf<Bind<ReadonlyMap<Local, ReadonlySet<Child>>>>().toEqualTypeOf<
      ReadonlyMap<Left, ReadonlySet<InstalledChild>>
    >();
    expectTypeOf<Bind<Record<Local, Child>>>().toExtend<
      Record<Left, InstalledChild>
    >();
    expectTypeOf<Record<Left, InstalledChild>>().toExtend<
      Bind<Record<Local, Child>>
    >();
    expectTypeOf<keyof Bind<Record<Local, Child>>>().toEqualTypeOf<Left>();
    expectTypeOf<
      Bind<Record<Local, Child>>[Left]
    >().toEqualTypeOf<InstalledChild>();
    expectTypeOf<Bind<never>>().toBeNever();
    expectTypeOf<Bind<any>>().toBeAny();
    expectTypeOf<Bind<DateTime.Utc>>().toEqualTypeOf<DateTime.Utc>();
    expectTypeOf<Bind<Option.Option<Local>>>().toExtend<Option.Option<Left>>();
    class Unavailable extends Schema.TaggedError<Unavailable>()("Unavailable", {
      reason: Schema.String,
    }) {}
    expectTypeOf<Bind<Unavailable>>().toEqualTypeOf<Unavailable>();
  });

  it("retains decoded and encoded transformations when rebinding an exported codec", () => {
    const schema = Schema.Struct({
      id: GenericId.GenericId("items", "definition:counter"),
      entries: Schema.Array(
        Schema.Struct({
          id: GenericId.GenericId("items", "definition:counter"),
          score: Schema.FiniteFromString,
        }),
      ),
      other: GenericId.GenericId("items", "definition:other"),
    }).pipe(Schema.encodeKeys({ id: "item_id" }));
    const mounted = GenericId.rebindSchema<
      typeof schema,
      "definition:counter",
      "app/installation:left"
    >(schema, "definition:counter");
    const encoded = {
      item_id: "id",
      entries: [{ id: "nested", score: "42" }],
      other: "separate",
    };
    const decoded = Result.getOrThrow(
      Schema.decodeUnknownResult(mounted)(encoded),
    );
    expect(decoded).toEqual({
      id: "id",
      entries: [{ id: "nested", score: 42 }],
      other: "separate",
    });
    expect(Result.getOrThrow(Schema.encodeResult(mounted)(decoded))).toEqual(
      encoded,
    );
    type Left = GenericId.GenericId<"items", "app/installation:left">;
    expectTypeOf(decoded.id).toEqualTypeOf<Left>();
    expectTypeOf(decoded.entries[0].id).toEqualTypeOf<Left>();
    expectTypeOf(decoded.other).toEqualTypeOf<typeof schema.Type.other>();
    expectTypeOf<typeof mounted.Encoded.item_id>().toEqualTypeOf<Left>();
    expectTypeOf<
      (typeof mounted.Encoded.entries)[number]["score"]
    >().toEqualTypeOf<string>();
    expectTypeOf(decoded.entries[0].score).toEqualTypeOf<number>();
  });

  it("preserves the table-specific decoded and encoded types", () => {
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
    expectTypeOf<typeof id.Type>().not.toExtend<GenericId.GenericId<"posts">>();
  });

  it("constructs and round-trips candidate strings without validating their table", () => {
    const id = GenericId.GenericId("users");

    for (const value of ["", "candidate-id"]) {
      const constructed = id.make(value);
      expectTypeOf(constructed).toEqualTypeOf<GenericId.GenericId<"users">>();
      expect(constructed).toBe(value);
      expect(Result.getOrThrow(Schema.decodeUnknownResult(id)(value))).toBe(
        value,
      );
      expect(Result.getOrThrow(Schema.encodeResult(id)(constructed))).toBe(
        value,
      );
    }
    expect(() => Result.getOrThrow(Schema.decodeUnknownResult(id)(42))).toThrow(
      Schema.SchemaError,
    );
  });

  it("supports checks, annotations, and piping without losing the ID type", () => {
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
    expect(GenericId.tableName(id.ast)).toEqual(Option.some("users"));
    expect(id.make("candidate-id")).toBe("candidate-id");
    expect(() => id.make("")).toThrow("Schema validation failed");
    expect(() => Result.getOrThrow(Schema.decodeUnknownResult(id)(""))).toThrow(
      Schema.SchemaError,
    );
    expect(base.make("")).toBe("");
  });

  it("supports ID-keyed records with record checks", () => {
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
    expect(decoded).toEqual(value);
    expect(Result.getOrThrow(Schema.encodeResult(counts)(decoded))).toEqual(
      value,
    );
    expect(() => Result.getOrThrow(Schema.decodeResult(counts)({}))).toThrow(
      Schema.SchemaError,
    );
    expect(() =>
      Result.getOrThrow(
        Schema.decodeUnknownResult(counts)({ "candidate-id": "2" }),
      ),
    ).toThrow(Schema.SchemaError);
  });
});

describe("tableName", () => {
  it("returns the table name of the GenericId", () => {
    const expectedTableName = "users" as const;
    const id = GenericId.GenericId(expectedTableName);

    const actualTableName = GenericId.tableName(id.ast);

    expect(actualTableName).toStrictEqual(Option.some(expectedTableName));
  });
});
