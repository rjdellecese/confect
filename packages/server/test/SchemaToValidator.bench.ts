// @effect-diagnostics schemaNumber:off
import { bench } from "confect-bench-harness";
import type { GenericId } from "@confect/core/GenericId";
import * as Schema from "effect/Schema";
import type {
  TableSchemaToTableValidator,
  ValueToValidator,
} from "@confect/core/SchemaToValidator";

// Force module-level instantiations so they are excluded from individual benchmarks.
bench.baseline(() => ({}) as unknown as ValueToValidator<any>);

// --- Primitives and scalars ---

bench("ValueToValidator<string>", () =>
  ({}) as unknown as ValueToValidator<string>).types([96, "instantiations"]);

bench("ValueToValidator<number>", () =>
  ({}) as unknown as ValueToValidator<number>).types([73, "instantiations"]);

bench("ValueToValidator<bigint>", () =>
  ({}) as unknown as ValueToValidator<bigint>).types([78, "instantiations"]);

bench("ValueToValidator<boolean>", () =>
  ({}) as unknown as ValueToValidator<boolean>).types([57, "instantiations"]);

bench("ValueToValidator<null>", () =>
  ({}) as unknown as ValueToValidator<null>).types([46, "instantiations"]);

bench("ValueToValidator<ArrayBuffer>", () =>
  ({}) as unknown as ValueToValidator<ArrayBuffer>).types([
  82,
  "instantiations",
]);

bench("ValueToValidator<any>", () =>
  ({}) as unknown as ValueToValidator<any>).types([0, "instantiations"]);

bench("ValueToValidator<never>", () =>
  ({}) as unknown as ValueToValidator<never>).types([3, "instantiations"]);

// --- Literals ---

bench('ValueToValidator<"foo">', () =>
  ({}) as unknown as ValueToValidator<"foo">).types([98, "instantiations"]);

bench("ValueToValidator<1>", () =>
  ({}) as unknown as ValueToValidator<1>).types([75, "instantiations"]);

bench("ValueToValidator<true>", () =>
  ({}) as unknown as ValueToValidator<true>).types([59, "instantiations"]);

bench("ValueToValidator<1n>", () =>
  ({}) as unknown as ValueToValidator<1n>).types([80, "instantiations"]);

// --- GenericId ---

bench('ValueToValidator<GenericId<"users">>', () =>
  ({}) as unknown as ValueToValidator<GenericId<"users">>).types([
  108,
  "instantiations",
]);

// --- Arrays ---

bench("ValueToValidator<string[]>", () =>
  ({}) as unknown as ValueToValidator<Array<string>>).types([
  319,
  "instantiations",
]);

bench("ValueToValidator<string[][]>", () =>
  ({}) as unknown as ValueToValidator<Array<Array<string>>>).types([
  421,
  "instantiations",
]);

bench("ValueToValidator<any[]>", () =>
  ({}) as unknown as ValueToValidator<Array<any>>).types([
  265,
  "instantiations",
]);

// --- Objects (small/medium/large) ---

bench("small object", () =>
  ({}) as unknown as ValueToValidator<{ foo: string }>).types([
  746,
  "instantiations",
]);

bench("medium object", () =>
  ({}) as unknown as ValueToValidator<{
    foo: string;
    bar: number;
    baz: boolean;
    items: Array<string>;
  }>).types([1201, "instantiations"]);

bench("large object", () =>
  ({}) as unknown as ValueToValidator<{
    a: string;
    b: number;
    c: boolean;
    d: bigint;
    e: ArrayBuffer;
    f: null;
    g: Array<string>;
    h: { nested: number };
    i?: string | undefined;
    j: "admin" | "user";
  }>).types([2914, "instantiations"]);

// --- Optional fields ---

bench("ValueToValidator<{ foo?: string | undefined }>", () =>
  ({}) as unknown as ValueToValidator<{ foo?: string | undefined }>).types([
  782,
  "instantiations",
]);

bench("ValueToValidator<{ foo?: { bar?: number | undefined } | undefined }>", () =>
  ({}) as unknown as ValueToValidator<{
    foo?: { bar?: number | undefined } | undefined;
  }>).types([1089, "instantiations"]);

// --- Unions ---

bench("ValueToValidator<string | number>", () =>
  ({}) as unknown as ValueToValidator<string | number>).types([
  928,
  "instantiations",
]);

bench('ValueToValidator<"admin" | "user">', () =>
  ({}) as unknown as ValueToValidator<"admin" | "user">).types([
  935,
  "instantiations",
]);

bench("ValueToValidator<string | number | boolean[]>", () =>
  ({}) as unknown as ValueToValidator<string | number | Array<boolean>>).types([
  1399,
  "instantiations",
]);

bench("ValueToValidator<{ foo: string } | { bar: number }>", () =>
  ({}) as unknown as ValueToValidator<{ foo: string } | { bar: number }>).types(
  [1914, "instantiations"],
);

bench("ValueToValidator (64-member literal field)", () => {
  type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7";
  type Converted = ValueToValidator<{ code: `member_${Digit}${Digit}` }>;
  return {} as [
    Converted["fields"]["code"]["members"]["length"],
    Converted["type"],
    Converted["fieldPaths"],
  ];
}).types([60_766, "instantiations"]);

bench("ValueToValidator (256-member optional literal field)", () => {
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
  type Converted = ValueToValidator<{ code?: `member_${Hex}${Hex}` }>;
  return {} as [
    Converted["fields"]["code"]["members"]["length"],
    Converted["type"],
    Converted["fieldPaths"],
  ];
}).types([780_612, "instantiations"]);

// --- Recursive types ---

type RecursiveObj = { foo: RecursiveObj };

bench("ValueToValidator<RecursiveObj> (recursive object)", () =>
  ({}) as unknown as ValueToValidator<RecursiveObj>).types([
  262,
  "instantiations",
]);

type RecursiveArr = Array<RecursiveArr>;

bench("ValueToValidator<RecursiveArr> (recursive array)", () =>
  ({}) as unknown as ValueToValidator<RecursiveArr>).types([
  228,
  "instantiations",
]);

// --- TableSchemaToTableValidator ---

const SmallTableSchema = Schema.Struct({
  foo: Schema.String,
  bar: Schema.optional(Schema.Number),
});

type SmallTableSchema = typeof SmallTableSchema;

bench("TableSchemaToTableValidator (small struct)", () =>
  ({}) as unknown as TableSchemaToTableValidator<SmallTableSchema>).types([
  10_113,
  "instantiations",
]);

const MediumTableSchema = Schema.Struct({
  text: Schema.String,
  count: Schema.Number,
  active: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  metadata: Schema.optional(
    Schema.Struct({
      key: Schema.String,
      value: Schema.Number,
    }),
  ),
});

type MediumTableSchema = typeof MediumTableSchema;

bench("TableSchemaToTableValidator (medium struct with optional)", () =>
  ({}) as unknown as TableSchemaToTableValidator<MediumTableSchema>).types([
  11_373,
  "instantiations",
]);

const LargeTableSchema = Schema.Struct({
  name: Schema.String,
  age: Schema.Number,
  active: Schema.Boolean,
  score: Schema.BigInt,
  avatar: Schema.instanceOf(ArrayBuffer),
  deletedAt: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  address: Schema.Struct({
    street: Schema.String,
    city: Schema.String,
    zip: Schema.Number,
  }),
  notes: Schema.optional(Schema.String),
  role: Schema.Union([Schema.Literal("admin"), Schema.Literal("user")]),
});

type LargeTableSchema = typeof LargeTableSchema;

bench("TableSchemaToTableValidator (large struct)", () =>
  ({}) as unknown as TableSchemaToTableValidator<LargeTableSchema>).types([
  13_451,
  "instantiations",
]);

bench("ValueToValidator<Record<string, any>>", () =>
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- Measure the validator for an open record of any, not a narrowed dictionary.
  ({}) as unknown as ValueToValidator<Record<string, any>>).types([
  622,
  "instantiations",
]);

bench("ValueToValidator (optional record)", () =>
  ({}) as unknown as ValueToValidator<{
    // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- Measure the validator for an open record of any, not a narrowed dictionary.
    metadata?: Record<string, any>;
  }>).types([1229, "instantiations"]);

bench("ValueToValidator (readonly nested output)", () => {
  type Vd = ValueToValidator<{
    readonly profile?: {
      readonly name: string;
      readonly preferences?: { readonly active: boolean };
    };
    readonly rows: ReadonlyArray<{ readonly count: number }>;
  }>;
  return {} as [Vd["type"], Vd["fieldPaths"]];
}).types([2269, "instantiations"]);

bench("ValueToValidator (shared subtree output)", () => {
  type Child = {
    readonly label: string;
    readonly items: ReadonlyArray<string>;
  };
  type Vd = ValueToValidator<{
    readonly left: Child;
    readonly right: Child;
    readonly nested: { readonly child: Child };
  }>;
  return {} as [Vd["type"], Vd["fieldPaths"]];
}).types([2142, "instantiations"]);
