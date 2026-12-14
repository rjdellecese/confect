import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import * as RuntimeMarker from "./RuntimeMarker";
import {
  compileArgsSchema,
  compileReturnsSchema,
  compileTableSchema,
  compileSchema,
  EmptyTupleIsNotSupportedError,
  EmptyUnionIsNotSupportedError,
  IndexSignaturesAreNotSupportedError,
  MixedIndexAndPropertySignaturesAreNotSupportedError,
  OptionalTupleElementsAreNotSupportedError,
  TopLevelMustBeObjectError,
  TopLevelMustBeObjectOrUnionError,
  UnsupportedSchemaTypeError,
  compileAst,
  UnsupportedPropertySignatureKeyTypeError,
} from "@confect/core/SchemaToValidator";
import type {
  UndefinedOrValueToValidator,
  ValueToValidator,
} from "@confect/core/SchemaToValidator";
import { paginationOptsValidator } from "convex/server";
import * as PaginationOptions from "@confect/core/PaginationOptions";
import * as CommitTimestamp from "@confect/core/CommitTimestamp";
import { GenericId, foreign, rebindSchema } from "@confect/core/GenericId";
import type { TypeError } from "@confect/core/Types";
import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { CommitTsPlaceholder, v } from "convex/values";
import type {
  VAny,
  VArray,
  VCommitTs,
  VInt64,
  VObject,
  VOptional,
} from "convex/values";
import type { Brand } from "effect";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as Result from "effect/Result";

describe("UnsupportedPropertySignatureKeyTypeError", () => {
  it("preserves raw numeric and symbol keys through construction and schema decoding", () => {
    for (const propertyKey of [
      Number.NaN,
      Infinity,
      -Infinity,
      Symbol("key"),
    ]) {
      const error = UnsupportedPropertySignatureKeyTypeError.make({
        propertyKey,
      });
      const decoded = Result.getOrThrow(
        Schema.decodeResult(UnsupportedPropertySignatureKeyTypeError)({
          _tag: "UnsupportedPropertySignatureKeyTypeError",
          propertyKey,
        }),
      );

      expect(error.propertyKey).toBe(propertyKey);
      expect(decoded).toBeInstanceOf(UnsupportedPropertySignatureKeyTypeError);
      expect(decoded.propertyKey).toBe(propertyKey);
      expect(error.message).toContain(propertyKey.toString());
    }
  });
});

describe("database-owned IDs", () => {
  it("uses native IDs locally and strings for nested installed IDs without changing siblings", () => {
    const id = GenericId("items", "definition:counter");
    const record = Schema.Struct({
      entries: id.pipe(Schema.NullOr, Schema.Array),
      keys: Schema.Record(id, id),
      source: GenericId("items"),
    }).pipe(Schema.encodeKeys({ entries: "values" }));
    const mounted = rebindSchema<
      typeof record,
      "definition:counter",
      "app/installation:left"
    >(record, "definition:counter");
    const fields = {
      values: v.array(v.union(v.string(), v.null())),
      keys: v.record(v.string(), v.string()),
      source: v.id("items"),
    };
    expect(compileArgsSchema(mounted)).toEqual(fields);
    expect(compileReturnsSchema(mounted)).toEqual(v.object(fields));
    expect(
      compileTableSchema(
        Schema.Struct({ record: mounted, id: GenericId("items") }),
      ),
    ).toEqual(v.object({ record: v.object(fields), id: v.id("items") }));
    expect(compileReturnsSchema(record, "definition:counter")).toEqual(
      v.object({
        values: v.array(v.union(v.id("items"), v.null())),
        keys: v.record(v.id("items"), v.id("items")),
        source: v.string(),
      }),
    );
  });

  it("stores foreign IDs as strings and preserves local ID checks", () => {
    const local = GenericId("items", "definition:counter").check(
      Schema.isMinLength(1),
    );
    const mounted = rebindSchema<
      typeof local,
      "definition:counter",
      "app/installation:left"
    >(local, "definition:counter");
    const other = foreign("items", "app/installation:right");
    expect(compileReturnsSchema(local, "definition:counter")).toEqual(
      v.id("items"),
    );
    expect(compileReturnsSchema(mounted)).toEqual(v.string());
    expect(compileReturnsSchema(other)).toEqual(v.string());
    expectTypeOf(
      compileSchema(local, "definition:counter").kind,
    ).toEqualTypeOf<"id">();
    expectTypeOf(compileSchema(mounted).kind).toEqualTypeOf<"string">();
    expectTypeOf(other.Type).not.toExtend<typeof mounted.Type>();
    expect(Schema.decodeUnknownResult(mounted)("")).toSatisfy(Result.isFailure);
  });
});

describe("ValueToValidator", () => {
  it("maps scalar types to required Convex validators", () => {
    expectTypeOf<ValueToValidator<any>>().toEqualTypeOf(v.any());
    expectTypeOf<ValueToValidator<never>>().toBeNever();
    expectTypeOf<ValueToValidator<GenericId<"users">>>().toEqualTypeOf(
      v.id("users"),
    );
    expectTypeOf<ValueToValidator<null>>().toEqualTypeOf(v.null());
    expectTypeOf<ValueToValidator<boolean>>().toEqualTypeOf(v.boolean());
    expectTypeOf<ValueToValidator<number>>().toEqualTypeOf(v.float64());
    expectTypeOf<ValueToValidator<bigint>>().toEqualTypeOf(v.int64());
    expectTypeOf<ValueToValidator<string>>().toEqualTypeOf(v.string());
    expectTypeOf<ValueToValidator<ArrayBuffer>>().toEqualTypeOf(v.bytes());
  });

  it("preserves literal values", () => {
    expectTypeOf<ValueToValidator<"foo">>().toEqualTypeOf(v.literal("foo"));
    expectTypeOf<ValueToValidator<1>>().toEqualTypeOf(v.literal(1));
    expectTypeOf<ValueToValidator<true>>().toEqualTypeOf(v.literal(true));
    expectTypeOf<ValueToValidator<1n>>().toEqualTypeOf(v.literal(1n));
  });

  it("folds both boolean literals even beside another union member", () => {
    const booleanFirst = v.union(v.boolean(), v.string());
    const stringFirst = v.union(v.string(), v.boolean());
    expectTypeOf<ValueToValidator<true | false>>().toEqualTypeOf(v.boolean());
    expectTypeOf<ValueToValidator<true | false | string>>().toExtend<
      typeof booleanFirst | typeof stringFirst
    >();
  });

  describe("array", () => {
    it("string[]", () => {
      const expected = v.array(v.string());
      expectTypeOf<ValueToValidator<Array<string>>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("number[]", () => {
      const expected = v.array(v.float64());
      expectTypeOf<ValueToValidator<Array<number>>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("'foo'[]", () => {
      const expected = v.array(v.literal("foo"));
      expectTypeOf<ValueToValidator<Array<"foo">>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("string[][]", () => {
      const expected = v.array(v.array(v.string()));
      expectTypeOf<ValueToValidator<Array<Array<string>>>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("any[]", () => {
      const expected = v.array(v.any());
      expectTypeOf<ValueToValidator<Array<any>>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("type NestedArray = (string | NestedArray)[]", () => {
      const expected = v.any();

      type NestedArray = Array<string | NestedArray>;
      type CompiledValidator = ValueToValidator<NestedArray>;

      expectTypeOf<CompiledValidator>().toExtend<typeof expected>();
    });

    it("type NonEmptyArray = readonly [string, ...string[]]", () => {
      const expected = v.array(v.string());

      type NonEmptyArray = readonly [string, ...Array<string>];
      type CompiledValidator = ValueToValidator<NonEmptyArray>;

      expectTypeOf<CompiledValidator>().toExtend<typeof expected>();
    });
  });

  describe("object", () => {
    it("{}", () => {
      const expected = v.object({});
      expectTypeOf<ValueToValidator<Record<never, never>>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("{ foo: string }", () => {
      const expected = v.object({ foo: v.string() });
      expectTypeOf<ValueToValidator<{ foo: string }>>().toEqualTypeOf<
        typeof expected
      >();
    });

    it("{ foo: { bar: number } }", () => {
      const expected = v.object({
        foo: v.object({ bar: v.float64() }),
      });
      expectTypeOf<
        ValueToValidator<{
          foo: { bar: number };
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ badge: string; rows?: { badge: string }[] | undefined }", () => {
      const expected = v.object({
        badge: v.string(),
        rows: v.optional(v.array(v.object({ badge: v.string() }))),
      });
      expectTypeOf<
        ValueToValidator<{
          badge: string;
          rows?: Array<{ badge: string }> | undefined;
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ foo: { bar?: number | undefined } }", () => {
      const expected = v.object({
        foo: v.object({ bar: v.optional(v.float64()) }),
      });
      expectTypeOf<
        ValueToValidator<{
          foo: { bar?: number | undefined };
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ foo?: { bar: number } | undefined }", () => {
      const expected = v.object({
        foo: v.optional(v.object({ bar: v.float64() })),
      });
      expectTypeOf<
        ValueToValidator<{
          foo?: { bar: number } | undefined;
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ foo?: string | undefined }", () => {
      const expected = v.object({
        foo: v.optional(v.string()),
      });
      expectTypeOf<
        ValueToValidator<{ foo?: string | undefined }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ foo?: { bar?: number | undefined } | undefined }", () => {
      const expected = v.object({
        foo: v.optional(v.object({ bar: v.optional(v.float64()) })),
      });
      expectTypeOf<
        ValueToValidator<{
          foo?: { bar?: number | undefined } | undefined;
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ foo: { bar: any[] } }", () => {
      const expected = v.object({
        foo: v.object({ bar: v.array(v.any()) }),
      });
      expectTypeOf<
        ValueToValidator<{ foo: { bar: Array<any> } }>
      >().toEqualTypeOf<typeof expected>();
    });
  });

  describe("union", () => {
    it("string | number | boolean[]", () => {
      const expected = v.union(v.string(), v.float64(), v.array(v.boolean()));
      expectTypeOf<
        ValueToValidator<string | number | Array<boolean>>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ foo: string } | { bar: number }", () => {
      const expected = v.union(
        v.object({ foo: v.string() }),
        v.object({ bar: v.float64() }),
      );
      expectTypeOf<
        ValueToValidator<{ foo: string } | { bar: number }>
      >().toEqualTypeOf<typeof expected>();
    });

    // The two literal-union cases below assert `members` as an unordered set
    // rather than comparing the whole validator with `toEqualTypeOf`: the
    // `VUnion` member *tuple* order comes from `UnionToTuple`, which follows
    // TypeScript's internal interning of the union and is not stable.
    it("'admin' | 'user'", () => {
      type Role = "admin" | "user";

      type CompiledValidator = ValueToValidator<Role>;

      expectTypeOf<CompiledValidator["kind"]>().toEqualTypeOf<"union">();
      expectTypeOf<CompiledValidator["type"]>().toEqualTypeOf<Role>();
      expectTypeOf<
        CompiledValidator["members"][number]["kind"]
      >().toEqualTypeOf<"literal">();
      expectTypeOf<
        CompiledValidator["members"][number]["value"]
      >().toEqualTypeOf<Role>();
    });

    it("{ foo: 'admin' | 'user' }", () => {
      type Role = "admin" | "user";

      type CompiledValidator = ValueToValidator<{ foo: Role }>;
      type FooValidator = CompiledValidator["fields"]["foo"];

      expectTypeOf<CompiledValidator["kind"]>().toEqualTypeOf<"object">();
      expectTypeOf<CompiledValidator["type"]>().toEqualTypeOf<{ foo: Role }>();
      expectTypeOf<FooValidator["kind"]>().toEqualTypeOf<"union">();
      expectTypeOf<
        FooValidator["members"][number]["value"]
      >().toEqualTypeOf<Role>();
    });
  });

  describe("optional", () => {
    it("{ userId?: GenericId<'users'> | undefined }", () => {
      const expected = v.object({
        userId: v.optional(v.id("users")),
      });
      expectTypeOf<
        ValueToValidator<{
          userId?: GenericId<"users"> | undefined;
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ userId?: GenericId<'users'> }", () => {
      const expected = v.object({
        userId: v.optional(v.id("users")),
      });
      expectTypeOf<
        ValueToValidator<{
          userId?: GenericId<"users">;
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ name: string; bytes?: ArrayBuffer | undefined }", () => {
      const expected = v.object({
        name: v.string(),
        bytes: v.optional(v.bytes()),
      });
      expectTypeOf<
        ValueToValidator<{
          name: string;
          bytes?: ArrayBuffer | undefined;
        }>
      >().toEqualTypeOf<typeof expected>();
    });

    it("{ name: string; userId?: GenericId<'users'> | undefined }", () => {
      const expected = v.object({
        name: v.string(),
        userId: v.optional(v.id("users")),
      });
      expectTypeOf<
        ValueToValidator<{
          name: string;
          userId?: GenericId<"users"> | undefined;
        }>
      >().toEqualTypeOf<typeof expected>();
    });
  });

  it("collapses required and optional recursion through objects, arrays, tuples, and unions", () => {
    type Required = { child: Required };
    type Optional = { child?: Optional };
    type Elements = Array<Elements>;
    type Tuple = [string, Tuple];
    type Union = { children: Array<Union> } | null;
    expectTypeOf<ValueToValidator<Required>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<Optional>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<Elements>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<Tuple>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<Union>>().toEqualTypeOf<VAny>();
  });

  it("preserves wide literal unions in required, optional, and nested validators", () => {
    type Hex =
      | "0"
      | "1"
      | "2"
      | "3"
      | "4"
      | "5"
      | "6"
      | "7"
      | "8"
      | "9"
      | "a"
      | "b"
      | "c"
      | "d"
      | "e"
      | "f";
    type Wide = `member_${Hex}${Hex}`;
    type Converted = ValueToValidator<{
      code: Wide;
      optional?: Wide;
      nested: { codes: ReadonlyArray<Wide> };
    }>;
    type Required = Converted["fields"]["code"];
    type Optional = Converted["fields"]["optional"];
    type Element = Converted["fields"]["nested"]["fields"]["codes"]["element"];
    expectTypeOf<Required["members"]["length"]>().toEqualTypeOf<256>();
    expectTypeOf<Required["members"][number]["type"]>().toEqualTypeOf<Wide>();
    expectTypeOf<
      Required["members"][number]["kind"]
    >().toEqualTypeOf<"literal">();
    expectTypeOf<
      Required["members"][number]["isOptional"]
    >().toEqualTypeOf<"required">();
    expectTypeOf<Optional["type"]>().toEqualTypeOf<Wide | undefined>();
    expectTypeOf<Optional["isOptional"]>().toEqualTypeOf<"optional">();
    expectTypeOf<Optional["members"]>().toEqualTypeOf<Required["members"]>();
    expectTypeOf<Element>().toEqualTypeOf<Required>();
    expectTypeOf<Converted["fieldPaths"]>().toEqualTypeOf<
      "code" | "optional" | "nested" | "nested.codes"
    >();
  });

  it("preserves boolean folding and member types in wide mixed unions", () => {
    type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7";
    type Wide = `member_${Digit}${Digit}`;
    type Converted = ValueToValidator<
      Wide | boolean | 42 | null | { count: number }
    >;
    type Members = Converted["members"][number];
    expectTypeOf<Converted["members"]["length"]>().toEqualTypeOf<68>();
    expectTypeOf<Members["type"]>().toEqualTypeOf<
      Wide | boolean | 42 | null | { count: number }
    >();
    expectTypeOf<
      Extract<Members, { kind: "boolean" }>["type"]
    >().toEqualTypeOf<boolean>();
    expectTypeOf<Members["isOptional"]>().toEqualTypeOf<"required">();
    expectTypeOf<Converted["fieldPaths"]>().toEqualTypeOf<"count">();
  });

  it("preserves never element validators", () => {
    expectTypeOf<ValueToValidator<[]>>().toEqualTypeOf<
      VArray<Array<never>, never>
    >();
    expectTypeOf<ValueToValidator<readonly []>>().toEqualTypeOf<
      VArray<Array<never>, never>
    >();
    expectTypeOf<ValueToValidator<Array<never>>>().toEqualTypeOf<
      VArray<Array<never>, never>
    >();
  });

  it("preserves undefined-only and optional-never fields", () => {
    expectTypeOf<ValueToValidator<{ value: undefined }>>().toEqualTypeOf<
      VObject<{ value: never }, { value: VOptional<VAny> }>
    >();
    expectTypeOf<ValueToValidator<{ value?: never }>>().toEqualTypeOf<
      VObject<{ value?: never }, { value: VOptional<VAny> }>
    >();
  });

  it("distinguishes required and optional any fields", () => {
    const expected = v.object({
      required: v.any(),
      optional: v.optional(v.any()),
    });
    expectTypeOf<
      ValueToValidator<{ required: any; optional?: any }>
    >().toEqualTypeOf<typeof expected>();
  });

  it("constructs required record values independently of object optionality", () => {
    const record = v.record(v.string(), v.any());
    const expected = v.object({
      records: v.array(record),
      optional: v.optional(record),
    });
    expectTypeOf<
      ValueToValidator<{
        readonly records: ReadonlyArray<typeof record.type>;
        readonly optional?: typeof record.type;
      }>
    >().toEqualTypeOf<typeof expected>();
  });

  it("keeps collection children required when their containing fields are optional", () => {
    type Converted = ValueToValidator<{
      rows?: ReadonlyArray<Record<string, { label?: string }>>;
      metadata?: Record<string, ReadonlyArray<number>>;
      choice?:
        | { kind: "text"; text: string }
        | { kind: "number"; value: number };
    }>;
    type Rows = Converted["fields"]["rows"];
    type Metadata = Converted["fields"]["metadata"];
    type Choice = Converted["fields"]["choice"];

    expectTypeOf<Rows["isOptional"]>().toEqualTypeOf<"optional">();
    expectTypeOf<Rows["element"]["isOptional"]>().toEqualTypeOf<"required">();
    expectTypeOf<
      Rows["element"]["value"]["isOptional"]
    >().toEqualTypeOf<"required">();
    expectTypeOf<
      Rows["element"]["value"]["fields"]["label"]["isOptional"]
    >().toEqualTypeOf<"optional">();
    expectTypeOf<Metadata["isOptional"]>().toEqualTypeOf<"optional">();
    expectTypeOf<Metadata["value"]["isOptional"]>().toEqualTypeOf<"required">();
    expectTypeOf<
      Metadata["value"]["element"]["isOptional"]
    >().toEqualTypeOf<"required">();
    expectTypeOf<Choice["isOptional"]>().toEqualTypeOf<"optional">();
    expectTypeOf<
      Choice["members"][number]["isOptional"]
    >().toEqualTypeOf<"required">();
  });

  it("rejects undefined record values without absorbing a never array element", () => {
    expectTypeOf<
      ValueToValidator<Record<string, number | undefined>>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      ValueToValidator<ReadonlyArray<Record<string, number | undefined>>>
    >().toEqualTypeOf<VArray<Array<Record<string, number>>, never>>();
  });

  it("keeps optional fields in record values", () => {
    const metadata = v.record(v.string(), v.any());
    const expected = v.record(
      v.string(),
      v.object({
        labels: v.array(v.literal("label")),
        metadata: v.optional(metadata),
      }),
    );
    expectTypeOf<
      ValueToValidator<
        Record<
          string,
          {
            readonly labels: ReadonlyArray<"label">;
            readonly metadata?: typeof metadata.type;
          }
        >
      >
    >().toEqualTypeOf<typeof expected>();
  });

  it("preserves the types and field paths of readonly nested values", () => {
    const expected = v.object({
      profile: v.optional(v.object({ name: v.string(), active: v.boolean() })),
      rows: v.array(v.object({ count: v.float64() })),
    });
    type Input = {
      readonly profile?: { readonly name: string; readonly active: boolean };
      readonly rows: ReadonlyArray<{ readonly count: number }>;
    };
    expectTypeOf<ValueToValidator<Input>>().toEqualTypeOf<typeof expected>();
    expectTypeOf<ValueToValidator<Input>["fieldPaths"]>().toEqualTypeOf<
      "profile" | "profile.name" | "profile.active" | "rows"
    >();
  });

  it("does not treat shared subtrees as cycles", () => {
    type Child = { label: string };
    const expected = v.object({
      left: v.object({ label: v.string() }),
      right: v.object({ label: v.string() }),
    });
    expectTypeOf<
      ValueToValidator<{ left: Child; right: Child }>
    >().toEqualTypeOf<typeof expected>();
  });

  it("collapses a nested cycle but not a legitimate any field", () => {
    type Recursive = { next: Recursive };
    expectTypeOf<
      ValueToValidator<{ value: any; nested: Recursive }>
    >().toEqualTypeOf<VAny>();
  });

  it("preserves recursion detection before invalid-value rejection", () => {
    type RecursiveTuple = [string, RecursiveTuple?];
    type RecursiveMap = Map<string, RecursiveMap>;
    type RecursiveSet = Set<RecursiveSet>;
    type InvalidRecursive = { invalid: Date; next: InvalidRecursive };
    expectTypeOf<ValueToValidator<RecursiveTuple>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<RecursiveMap>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<RecursiveSet>>().toEqualTypeOf<VAny>();
    expectTypeOf<ValueToValidator<InvalidRecursive>>().toEqualTypeOf<VAny>();
    expectTypeOf<
      ValueToValidator<Date | InvalidRecursive>
    >().toEqualTypeOf<VAny>();
  });

  it("preserves branded recursion boundaries", () => {
    type Recursive = { next: Recursive };
    type Branded = { child: Recursive } & Brand.Brand<"parent">;
    expectTypeOf<ValueToValidator<Branded>>().toEqualTypeOf<
      TypeError<"Provided value is not a valid Convex value", Branded>
    >();
    type BrandedArray = Array<Recursive> & Brand.Brand<"array">;
    expectTypeOf<
      ValueToValidator<BrandedArray>["kind"]
    >().toEqualTypeOf<"array">();
    expectTypeOf<
      ValueToValidator<BrandedArray>["element"]
    >().toEqualTypeOf<VAny>();
  });

  it("detects recursion through augmented primitives and readonly arrays", () => {
    type Recursive = { next: Recursive };
    expectTypeOf<
      ValueToValidator<{ value: string & { child: Recursive } }>
    >().toEqualTypeOf<VAny>();
    expectTypeOf<
      ValueToValidator<ReadonlyArray<string> & { child: Recursive }>
    >().toEqualTypeOf<VAny>();
  });

  it("preserves invalid symbol-keyed fields as never", () => {
    const metadata = Symbol();
    type Input = { name: string; [metadata]: () => string };
    expectTypeOf<
      ValueToValidator<Input>["fields"][typeof metadata]
    >().toEqualTypeOf<never>();
  });

  it("preserves tagged errors for non-recursive invalid values", () => {
    expectTypeOf<ValueToValidator<unknown>>().toEqualTypeOf<
      TypeError<"Provided value is not a valid Convex value", unknown>
    >();
    expectTypeOf<ValueToValidator<Date | string>>().toEqualTypeOf<
      TypeError<"Provided value is not a valid Convex value", Date | string>
    >();
  });

  it("gives no validator to the placeholder without the full bigint member", () => {
    expectTypeOf<ValueToValidator<CommitTsPlaceholder>>().toBeNever();
    expectTypeOf<ValueToValidator<CommitTsPlaceholder | null>>().toBeNever();
    expectTypeOf<
      ValueToValidator<{ readonly at: CommitTsPlaceholder }>["fields"]["at"]
    >().toBeNever();
    expectTypeOf<
      ValueToValidator<{
        readonly at: 1n | CommitTsPlaceholder;
      }>["fields"]["at"]
    >().toBeNever();
  });

  it("converts commit timestamp values to one validator in required, optional, nested, and wider-union positions", () => {
    type Pending = bigint | CommitTsPlaceholder;
    const native = v.commitTs();
    expectTypeOf<ValueToValidator<Pending>>().toEqualTypeOf<typeof native>();
    expectTypeOf<ValueToValidator<Pending>>().toEqualTypeOf<
      VCommitTs<Pending>
    >();
    expectTypeOf<ValueToValidator<bigint>>().toEqualTypeOf<VInt64>();

    type Converted = ValueToValidator<{
      readonly at: Pending;
      readonly optional?: Pending;
      readonly nullable: Pending | null;
      readonly nested: { readonly history: ReadonlyArray<Pending> };
      readonly byKey: Record<string, Pending>;
    }>;
    const nativeObject = v.object({
      at: v.commitTs(),
      optional: v.optional(v.commitTs()),
      nullable: v.union(v.commitTs(), v.null()),
      nested: v.object({ history: v.array(v.commitTs()) }),
      byKey: v.record(v.string(), v.commitTs()),
    });
    type NativeFields = (typeof nativeObject)["fields"];
    expectTypeOf<Converted["fields"]["at"]>().toEqualTypeOf<
      NativeFields["at"]
    >();
    expectTypeOf<Converted["fields"]["optional"]>().toEqualTypeOf<
      NativeFields["optional"]
    >();
    expectTypeOf<Converted["fields"]["nested"]>().toEqualTypeOf<
      NativeFields["nested"]
    >();
    expectTypeOf<Converted["fields"]["byKey"]>().toEqualTypeOf<
      NativeFields["byKey"]
    >();
    expectTypeOf<Converted["fields"]["nullable"]>().toEqualTypeOf<
      NativeFields["nullable"]
    >();
    expectTypeOf<Converted["type"]["at"]>().toEqualTypeOf<Pending>();
    expectTypeOf<Converted["fieldPaths"]>().toEqualTypeOf<
      | "at"
      | "optional"
      | "nullable"
      | "nested"
      | "nested.history"
      | "byKey"
      | `byKey.${string}`
    >();
  });
});

describe("UndefinedOrValueToValidator", () => {
  it("preserves any, never, undefined, and recursive values", () => {
    type Recursive = { child: Recursive };
    expectTypeOf<UndefinedOrValueToValidator<any>>().toEqualTypeOf<
      VOptional<VAny>
    >();
    expectTypeOf<UndefinedOrValueToValidator<never>>().toEqualTypeOf<never>();
    expectTypeOf<UndefinedOrValueToValidator<undefined>>().toEqualTypeOf<
      VOptional<VAny>
    >();
    expectTypeOf<
      UndefinedOrValueToValidator<Recursive | undefined>
    >().toEqualTypeOf<VOptional<VAny>>();
  });

  it("matches native optional wrapping for arrays, objects, records, and unions", () => {
    type ArrayValue = ReadonlyArray<string>;
    type ObjectValue = { readonly name: string };
    const record = v.record(v.string(), v.any());
    const optionalRecord = v.optional(record);
    type UnionValue = string | number | null;
    expectTypeOf<
      UndefinedOrValueToValidator<ArrayValue | undefined>
    >().toEqualTypeOf<VOptional<ValueToValidator<ArrayValue>>>();
    expectTypeOf<
      UndefinedOrValueToValidator<ObjectValue | undefined>
    >().toEqualTypeOf<VOptional<ValueToValidator<ObjectValue>>>();
    expectTypeOf<
      UndefinedOrValueToValidator<typeof record.type | undefined>
    >().toEqualTypeOf<typeof optionalRecord>();
    expectTypeOf<
      UndefinedOrValueToValidator<UnionValue | undefined>
    >().toEqualTypeOf<VOptional<ValueToValidator<UnionValue>>>();
  });
});

describe("compileAst", () => {
  it.effect.each([
    {
      name: "literal union",
      schema: Schema.Literals(["LiteralString", 1]),
      validator: v.union(v.literal("LiteralString"), v.literal(1)),
    },
    {
      name: "exact optional field",
      schema: Schema.Struct({ foo: Schema.optionalKey(Schema.String) }),
      validator: v.object({ foo: v.optional(v.string()) }),
    },
    {
      name: "singleton union",
      schema: Schema.Union([Schema.String]),
      validator: v.string(),
    },
    {
      name: "heterogeneous union",
      schema: Schema.Union([
        Schema.String,
        Schema.Finite,
        Schema.Boolean,
        Schema.Struct({}),
      ]),
      validator: v.union(v.string(), v.float64(), v.boolean(), v.object({})),
    },
    {
      name: "single-element tuple",
      schema: Schema.Tuple([Schema.String]),
      validator: v.array(v.string()),
    },
    {
      name: "two-element tuple",
      schema: Schema.Tuple([Schema.String, Schema.Finite]),
      validator: v.array(v.union(v.string(), v.float64())),
    },
    {
      name: "three-element tuple",
      schema: Schema.Tuple([Schema.String, Schema.Finite, Schema.Boolean]),
      validator: v.array(v.union(v.string(), v.float64(), v.boolean())),
    },
  ])("compiles a $name", ({ schema, validator }) =>
    Effect.gen(function* () {
      const compiled = yield* compileAst(Schema.toEncoded(schema).ast);
      expect(compiled).toStrictEqual(validator);
    }),
  );

  const symbolKey = Symbol("key");

  it.effect.each([
    {
      name: "numeric key",
      schema: Schema.Struct({ 100: Schema.String }),
      error: UnsupportedPropertySignatureKeyTypeError.make({
        propertyKey: 100,
      }),
    },
    {
      name: "symbol key",
      schema: Schema.Struct({ [symbolKey]: Schema.Finite }),
      error: UnsupportedPropertySignatureKeyTypeError.make({
        propertyKey: symbolKey,
      }),
    },
    {
      name: "union with undefined",
      schema: Schema.Union([Schema.String, Schema.Undefined]),
      error: UnsupportedSchemaTypeError.make({ schemaType: "Undefined" }),
    },
    {
      name: "required field union with undefined",
      schema: Schema.Struct({
        foo: Schema.Union([Schema.String, Schema.Undefined]),
      }),
      error: UnsupportedSchemaTypeError.make({ schemaType: "Undefined" }),
    },
    {
      name: "empty tuple",
      schema: Schema.Tuple([]),
      error: EmptyTupleIsNotSupportedError.make(),
    },
    {
      name: "empty union",
      schema: Schema.Union([]),
      error: EmptyUnionIsNotSupportedError.make(),
    },
    {
      name: "optional field with only undefined",
      schema: Schema.Struct({ foo: Schema.optional(Schema.Undefined) }),
      error: EmptyUnionIsNotSupportedError.make(),
    },
    {
      name: "tuple with optional element",
      schema: Schema.Tuple([Schema.optionalKey(Schema.String)]),
      error: OptionalTupleElementsAreNotSupportedError.make(),
    },
    {
      name: "unsupported keyword",
      schema: Schema.Undefined,
      error: UnsupportedSchemaTypeError.make({ schemaType: "Undefined" }),
    },
    {
      name: "unsupported declaration",
      schema: Schema.instanceOf(URL),
      error: UnsupportedSchemaTypeError.make({ schemaType: "Declaration" }),
    },
    {
      name: "record mixed with a named field",
      schema: Schema.StructWithRest(Schema.Struct({ title: Schema.String }), [
        Schema.Record(Schema.String, Schema.String),
      ]),
      error: MixedIndexAndPropertySignaturesAreNotSupportedError.make(),
    },
  ])("rejects a $name", ({ schema, error }) =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(
        compileAst(Schema.toEncoded(schema).ast),
      );
      expect(failure).toStrictEqual(error);
    }),
  );
});

describe("compileSchema", () => {
  it("commit timestamp", () => {
    const expectedValidator = v.commitTs();

    const compiledValidator = compileSchema(CommitTimestamp.CommitTimestamp);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compileSchema(Schema.BigInt)).toStrictEqual(v.int64());
  });

  it("commit timestamps in optional, nested, and wider-union positions", () => {
    const expectedValidator = v.object({
      at: v.commitTs(),
      optionalKey: v.optional(v.commitTs()),
      optional: v.optional(v.commitTs()),
      nullable: v.union(v.commitTs(), v.null()),
      nested: v.object({ history: v.array(v.commitTs()) }),
      titled: v.commitTs(),
    });

    const schema = Schema.Struct({
      at: CommitTimestamp.CommitTimestamp,
      optionalKey: Schema.optionalKey(CommitTimestamp.CommitTimestamp),
      optional: Schema.optional(CommitTimestamp.CommitTimestamp),
      nullable: Schema.Union([CommitTimestamp.CommitTimestamp, Schema.Null]),
      nested: Schema.Struct({
        history: Schema.Array(CommitTimestamp.CommitTimestamp),
      }),
      titled: CommitTimestamp.CommitTimestamp.annotate({
        title: "Committed at",
      }),
    });
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compileTableSchema(schema)).toStrictEqual(expectedValidator);
    expect(compileArgsSchema(schema)).toStrictEqual(expectedValidator.fields);
    expect(compileReturnsSchema(schema)).toStrictEqual(expectedValidator);
  });

  it("rejects the commit timestamp placeholder outside the commit timestamp schema", () => {
    const result = compileAst(Schema.instanceOf(CommitTsPlaceholder).ast).pipe(
      Effect.result,
      Effect.runSync,
    );

    expect(result).toStrictEqual(
      Result.fail(
        UnsupportedSchemaTypeError.make({ schemaType: "Declaration" }),
      ),
    );
  });

  it("any", () => {
    const expectedValidator = v.any();

    const schema = Schema.Any;
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("literal", () => {
    const expectedValidator = v.literal("LiteralString");

    const schema = Schema.Literal("LiteralString");
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("boolean", () => {
    const expectedValidator = v.boolean();

    const schema = Schema.Boolean;
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("string", () => {
    const expectedValidator = v.string();

    const schema = Schema.String;
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("branded string", () => {
    const expectedValidator = v.string();

    const schema = Schema.String.pipe(Schema.brand("BrandedString"));
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("number", () => {
    const expectedValidator = v.float64();

    // oxlint-disable-next-line effecttsgo/schema-number -- Exercise the raw Number AST as well as checked numeric schemas.
    const compiledValidator = compileSchema(Schema.Number);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("array buffer", () => {
    const expectedValidator = v.bytes();

    const schema = Schema.instanceOf(ArrayBuffer);
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("empty object", () => {
    const expectedValidator = v.object({});

    const schema = Schema.Struct({});
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("simple object", () => {
    const expectedValidator = v.object({ foo: v.string(), bar: v.float64() });

    const schema = Schema.Struct({ foo: Schema.String, bar: Schema.Finite });
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("object with optional field", () => {
    const expectedValidator = v.object({ foo: v.optional(v.string()) });

    const schema = Schema.Struct({
      foo: Schema.optional(Schema.String),
    });
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("nested objects", () => {
    const expectedValidator = v.object({
      foo: v.object({ bar: v.object({ baz: v.string() }) }),
    });

    const schema = Schema.Struct({
      foo: Schema.Struct({ bar: Schema.Struct({ baz: Schema.String }) }),
    });
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("array", () => {
    const expectedValidator = v.array(v.string());

    const schema = Schema.Array(Schema.String);
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("array of union", () => {
    const expectedValidator = v.array(v.union(v.string(), v.float64()));

    const schema = Schema.Array(Schema.Union([Schema.String, Schema.Finite]));
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  it("non-empty array", () => {
    const expectedValidator = v.array(v.string());

    const schema = Schema.NonEmptyArray(Schema.String);
    const compiledValidator = compileSchema(schema);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
  });

  describe("refinements", () => {
    it("int", () => {
      const expectedValidator = v.number();

      const compiledValidator = compileSchema(Schema.Int);

      expect(compiledValidator).toStrictEqual(expectedValidator);
      expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    });

    it("filter", () => {
      const expectedValidator = v.string();

      const compiledValidator = compileSchema(
        Schema.String.check(Schema.makeFilter((s: string) => s.length > 1)),
      );

      expect(compiledValidator).toStrictEqual(expectedValidator);
      expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    });

    describe("record", () => {
      it("simple record", () => {
        const expectedValidator = v.record(v.string(), v.number());

        const compiledValidator = compileSchema(
          Schema.Record(Schema.String, Schema.Finite),
        );

        expect(compiledValidator).toStrictEqual(expectedValidator);
        expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
      });

      it("record of any", () => {
        const expectedValidator = v.record(v.string(), v.any());

        const compiledValidator = compileSchema(
          Schema.Record(Schema.String, Schema.Any),
        );

        expect(compiledValidator).toStrictEqual(expectedValidator);
        expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
      });
    });
  });

  describe("optional GenericId", () => {
    it("object with optional GenericId field (not exact)", () => {
      const expectedValidator = v.object({
        userId: v.optional(v.id("users")),
      });

      const schema = Schema.Struct({
        userId: Schema.optional(GenericId("users")),
      });
      const compiledValidator = compileSchema(schema);

      expect(compiledValidator).toStrictEqual(expectedValidator);
      expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    });

    it("object with optional GenericId field (exact)", () => {
      const expectedValidator = v.object({
        userId: v.optional(v.id("users")),
      });

      const schema = Schema.Struct({
        userId: Schema.optionalKey(GenericId("users")),
      });
      const compiledValidator = compileSchema(schema);

      expect(compiledValidator).toStrictEqual(expectedValidator);
      expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    });
  });
});

describe("recursive schemas", () => {
  it("object with optional recursive field", () => {
    const expectedValidator = v.any();

    type Foo = {
      foo?: Foo | undefined;
    };
    const Foo = Schema.Struct({
      foo: Schema.suspend((): Schema.Codec<Foo> => Foo).pipe(Schema.optional),
    });
    const compiledValidator = compileSchema(Foo);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toExtend<typeof expectedValidator>();
  });

  it("object with required recursive field", () => {
    const expectedValidator = v.any();

    type Foo = {
      foo: Foo;
    };
    const Foo = Schema.Struct({
      foo: Schema.suspend((): Schema.Codec<Foo> => Foo),
    });
    const compiledValidator = compileSchema(Foo);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toExtend<typeof expectedValidator>();
  });

  it("array with recursive element", () => {
    const expectedValidator = v.any();

    type Foo = ReadonlyArray<Foo>;
    const Foo = Schema.Array(Schema.suspend((): Schema.Codec<Foo> => Foo));
    const compiledValidator = compileSchema(Foo);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toExtend<typeof expectedValidator>();
  });

  it("tuple with recursive element", () => {
    const expectedValidator = v.any();

    type Foo = readonly [Foo, string];
    const Foo = Schema.Tuple([
      Schema.suspend((): Schema.Codec<Foo> => Foo),
      Schema.String,
    ]);
    const compiledValidator = compileSchema(Foo);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toExtend<typeof expectedValidator>();

    type Tail = readonly [string, Tail];
    const tail: Schema.Codec<Tail> = Schema.Tuple([
      Schema.String,
      Schema.suspend((): Schema.Codec<Tail> => tail),
    ]);
    expect(compileSchema(tail)).toStrictEqual(expectedValidator);
  });

  it("union with recursive element", () => {
    const expectedValidator = v.any();

    type Foo = {
      foos: ReadonlyArray<Foo>;
    } | null;
    const Foo = Schema.Union([
      Schema.Struct({
        foos: Schema.Array(Schema.suspend((): Schema.Codec<Foo> => Foo)),
      }),
      Schema.Null,
    ]);
    const compiledValidator = compileSchema(Foo);

    expect(compiledValidator).toStrictEqual(expectedValidator);
    expectTypeOf(compiledValidator).toExtend<typeof expectedValidator>();
  });
});

describe("compileTableSchema", () => {
  it("succeeds if provided Schema is a Struct", () => {
    const compiledValidator = compileTableSchema(
      Schema.Struct({
        foo: Schema.String,
        bar: Schema.optional(Schema.Struct({ bar: Schema.Finite })),
      }),
    );

    const expectedValidator = v.object({
      foo: v.string(),
      bar: v.optional(v.object({ bar: v.float64() })),
    });

    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compiledValidator).toStrictEqual(expectedValidator);
  });

  it("succeeds if provided Schema has a name field and optional ID", () => {
    const compiledValidator = compileTableSchema(
      Schema.Struct({
        name: Schema.String,
        userId: Schema.optional(GenericId("users")),
      }),
    );

    const expectedValidator = v.object({
      name: v.string(),
      userId: v.optional(v.id("users")),
    });

    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compiledValidator).toStrictEqual(expectedValidator);
  });

  it("succeeds if provided Schema has a name field and optional bytes", () => {
    const compiledValidator = compileTableSchema(
      Schema.Struct({
        name: Schema.String,
        bytes: Schema.optional(Schema.instanceOf(ArrayBuffer)),
      }),
    );

    const expectedValidator = v.object({
      name: v.string(),
      bytes: v.optional(v.bytes()),
    });

    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compiledValidator).toStrictEqual(expectedValidator);
  });

  it("compiles exact optional ID fields", () => {
    const compiledValidator = compileTableSchema(
      Schema.Struct({
        text: Schema.String,
        userId: Schema.optionalKey(GenericId("users")),
      }),
    );

    const expectedValidator = v.object({
      text: v.string(),
      userId: v.optional(v.id("users")),
    });

    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compiledValidator).toStrictEqual(expectedValidator);
  });

  it("succeeds if provided Schema is a Union", () => {
    const compiledValidator = compileTableSchema(
      Schema.Union([Schema.String, Schema.Finite]),
    );

    const expectedValidator = v.union(v.string(), v.number());

    expectTypeOf(compiledValidator).toEqualTypeOf(expectedValidator);
    expect(compiledValidator).toStrictEqual(expectedValidator);
  });

  it("fails if provided Schema is neither a Struct nor a Union", () => {
    const stringSchema = Schema.String;

    expect(() => compileTableSchema(stringSchema)).toThrow(
      TopLevelMustBeObjectOrUnionError.make(),
    );
  });

  it("fails if provided Schema requires context", () => {
    expectTypeOf<Schema.Codec<any, any> & Schema.Struct<any>>().toExtend<
      Parameters<typeof compileTableSchema>[0]
    >();

    expectTypeOf<
      Schema.Codec<any, any, "Dep"> & Schema.Struct<any>
    >().not.toExtend<Parameters<typeof compileTableSchema>[0]>();
  });

  it("fails if provided Schema contains index signatures", () => {
    const structWithIndexSignatures = Schema.StructWithRest(
      Schema.Struct({ foo: Schema.String }),
      [Schema.Record(Schema.String, Schema.String)],
    );

    expect(() => compileTableSchema(structWithIndexSignatures)).toThrow(
      IndexSignaturesAreNotSupportedError.make(),
    );
  });
});

it("compiles the encoded side of a transformed return schema", () => {
  expect(compileReturnsSchema(Schema.FiniteFromString)).toStrictEqual(
    v.string(),
  );
});

describe("compileArgsSchema", () => {
  it("extracts the wrapping schema and returns the object", () => {
    const compiledArgsValidator = compileArgsSchema(
      Schema.Struct({
        foo: Schema.String,
        bar: Schema.optional(Schema.Finite),
      }),
    );
    const expectedArgsValidator = {
      foo: v.string(),
      bar: v.optional(v.number()),
    };

    expect(compiledArgsValidator).toStrictEqual(expectedArgsValidator);
  });

  it("PaginationOptions compiles to Convex's paginationOptsValidator", () => {
    // Paginated queries must accept the protocol fields Convex's client
    // sends (`id`, `endCursor`, ...), so the args schema must produce the
    // exact validator Convex prescribes for `paginationOpts`.
    const compiledArgsValidator = compileArgsSchema(
      Schema.Struct({
        paginationOpts: PaginationOptions.PaginationOptions,
      }),
    );

    expect(compiledArgsValidator).toStrictEqual({
      paginationOpts: paginationOptsValidator,
    });
  });

  it("rejects index signatures on args", () => {
    const schema = Schema.StructWithRest(
      Schema.Struct({ foo: Schema.String }),
      [Schema.Record(Schema.String, Schema.String)],
    );
    expect(() => compileArgsSchema(schema)).toThrow(
      IndexSignaturesAreNotSupportedError.make(),
    );
  });

  it("rejects a non-struct args schema", () => {
    expect(() => compileArgsSchema(Schema.String)).toThrow(
      TopLevelMustBeObjectError.make(),
    );
  });
});

describe("ID schemas", () => {
  it("compiles an ID to a table-specific validator", () => {
    const expected = v.id("users");
    const compiled = compileSchema(GenericId("users"));

    expect(compiled).toEqual(expected);
    expectTypeOf(compiled).toEqualTypeOf<typeof expected>();
  });

  it("compiles an ID-keyed record field with checks and annotations", () => {
    const schema = Schema.Struct({
      counts: Schema.Record(
        GenericId("shipmentLineItems")
          .check(Schema.isMinLength(1))
          .annotate({ title: "Line item ID" }),
        Schema.Finite,
      ).check(Schema.isMinProperties(1)),
    });

    expect(compileSchema(schema)).toEqual(
      v.object({
        counts: v.record(v.id("shipmentLineItems"), v.float64()),
      }),
    );
  });
});

describe("compiler preprocessing", () => {
  it.effect(
    "preserves field order, own properties, and the first validator for a repeated field",
    () =>
      Effect.gen(function* () {
        const validator = yield* compileAst(
          new SchemaAST.Objects(
            [
              new SchemaAST.PropertySignature("repeated", Schema.String.ast),
              new SchemaAST.PropertySignature("__proto__", Schema.Boolean.ast),
              new SchemaAST.PropertySignature("repeated", Schema.Finite.ast),
              new SchemaAST.PropertySignature("last", Schema.Null.ast),
            ],
            [],
          ),
        );

        assert(validator.kind === "object");
        const fields = validator.fields;
        expect(Reflect.ownKeys(fields)).toEqual([
          "last",
          "repeated",
          "__proto__",
        ]);
        expect(fields).toEqual({
          last: v.null(),
          repeated: v.string(),
          ["__proto__"]: v.boolean(),
        });
      }),
  );

  it.effect.each([
    {
      name: "union members",
      makeAst: () => Schema.Union([Schema.String, Schema.Boolean]).ast,
      key: "types",
      replacement: Schema.Null.ast,
      expected: v.union(v.string(), v.boolean()),
      recompiled: v.null(),
    },
    {
      name: "tuple elements",
      makeAst: () => Schema.Tuple([Schema.String]).ast,
      key: "elements",
      replacement: Schema.Boolean.ast,
      expected: v.array(v.string()),
      recompiled: v.array(v.boolean()),
    },
    {
      name: "array rest elements",
      makeAst: () => Schema.Array(Schema.String).ast,
      key: "rest",
      replacement: Schema.Boolean.ast,
      expected: v.array(v.string()),
      recompiled: v.array(v.boolean()),
    },
  ])(
    "captures $name before executing the compiler effect",
    ({ makeAst, key, replacement, expected, recompiled }) =>
      Effect.gen(function* () {
        const ast = makeAst();
        const effect = compileAst(ast);
        Object.defineProperty(ast, key, { value: [replacement] });
        const first = yield* effect;
        const second = yield* effect;
        const fresh = yield* compileAst(ast);
        expect(first).toEqual(expected);
        expect(second).toEqual(expected);
        expect(fresh).toEqual(recompiled);
      }),
  );
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/core/SchemaToValidator"),
      );
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.TopLevelMustBeObjectError,
        copy: copy.TopLevelMustBeObjectError,
        typeId: "~@confect/core/SchemaToValidator/TopLevelMustBeObjectError",
        fields: {},
        wire: { _tag: "TopLevelMustBeObjectError" },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.TopLevelMustBeObjectOrUnionError,
        copy: copy.TopLevelMustBeObjectOrUnionError,
        typeId:
          "~@confect/core/SchemaToValidator/TopLevelMustBeObjectOrUnionError",
        fields: {},
        wire: { _tag: "TopLevelMustBeObjectOrUnionError" },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.UnsupportedPropertySignatureKeyTypeError,
        copy: copy.UnsupportedPropertySignatureKeyTypeError,
        typeId:
          "~@confect/core/SchemaToValidator/UnsupportedPropertySignatureKeyTypeError",
        fields: { propertyKey: 1 },
        wire: {
          _tag: "UnsupportedPropertySignatureKeyTypeError",
          propertyKey: 1,
        },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.EmptyTupleIsNotSupportedError,
        copy: copy.EmptyTupleIsNotSupportedError,
        typeId:
          "~@confect/core/SchemaToValidator/EmptyTupleIsNotSupportedError",
        fields: {},
        wire: { _tag: "EmptyTupleIsNotSupportedError" },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.EmptyUnionIsNotSupportedError,
        copy: copy.EmptyUnionIsNotSupportedError,
        typeId:
          "~@confect/core/SchemaToValidator/EmptyUnionIsNotSupportedError",
        fields: {},
        wire: { _tag: "EmptyUnionIsNotSupportedError" },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.UnsupportedSchemaTypeError,
        copy: copy.UnsupportedSchemaTypeError,
        typeId: "~@confect/core/SchemaToValidator/UnsupportedSchemaTypeError",
        fields: { schemaType: "Never" },
        wire: { _tag: "UnsupportedSchemaTypeError", schemaType: "Never" },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.IndexSignaturesAreNotSupportedError,
        copy: copy.IndexSignaturesAreNotSupportedError,
        typeId:
          "~@confect/core/SchemaToValidator/IndexSignaturesAreNotSupportedError",
        fields: {},
        wire: { _tag: "IndexSignaturesAreNotSupportedError" },
      });
      yield* RuntimeMarker.verify({
        original:
          SchemaToValidator.MixedIndexAndPropertySignaturesAreNotSupportedError,
        copy: copy.MixedIndexAndPropertySignaturesAreNotSupportedError,
        typeId:
          "~@confect/core/SchemaToValidator/MixedIndexAndPropertySignaturesAreNotSupportedError",
        fields: {},
        wire: { _tag: "MixedIndexAndPropertySignaturesAreNotSupportedError" },
      });
      yield* RuntimeMarker.verify({
        original: SchemaToValidator.OptionalTupleElementsAreNotSupportedError,
        copy: copy.OptionalTupleElementsAreNotSupportedError,
        typeId:
          "~@confect/core/SchemaToValidator/OptionalTupleElementsAreNotSupportedError",
        fields: {},
        wire: { _tag: "OptionalTupleElementsAreNotSupportedError" },
      });
    }),
);
