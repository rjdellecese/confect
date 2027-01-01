import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Api from "./_generated/DeploymentApi.js";

const Inclusion = Schema.Literals(["included", "excluded"]);
const Excluded = Schema.Literal("excluded");
const reserved = { _other: Schema.optionalKey(Schema.Never) };

const isDictionary = (
  input: unknown,
): input is Readonly<Record<string, unknown>> => {
  if (typeof input !== "object" || input === null) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(input);
  return proto === null || proto === Object.prototype;
};
const dictionary = Schema.declare(isDictionary);
const named = <F extends Schema.Struct.Fields, A extends Schema.Constraint>(
  fields: F,
  value: A,
) =>
  dictionary.pipe(
    Schema.decodeTo(
      Schema.StructWithRest(Schema.Struct(fields), [
        Schema.Record(Schema.String, value),
      ]),
    ),
  );
const node = <F extends Schema.Struct.Fields>(fields: F) =>
  dictionary.pipe(Schema.decodeTo(Schema.Struct(fields)));
const Table = node({
  default: Inclusion,
  columns: Schema.optionalKey(
    named(
      { ...reserved, _id: Schema.optionalKey(Schema.Literal("included")) },
      Inclusion,
    ),
  ),
});
const selectionSchema = <TableSchema extends Schema.Constraint>(
  table: TableSchema,
) => {
  const Component = node({
    default: Inclusion,
    tables: Schema.optionalKey(
      named(reserved, Schema.Union([Excluded, table])),
    ),
  });
  return node({
    default: Inclusion,
    components: Schema.optionalKey(
      named(reserved, Schema.Union([Excluded, Component])),
    ),
  });
};
const SelectionSchema = selectionSchema(Table);
const ExportSchema = selectionSchema(
  node({
    default: Schema.Literal("included"),
    columns: Schema.optionalKey(Schema.Never),
  }),
);

/**
 * @internal
 */
export type ExportSelection = typeof ExportSchema.Type;
/**
 * @internal
 */
export type Selection = typeof SelectionSchema.Type;

const strict = { onExcessProperty: "error" } as const;

const toWire = <A, B>(
  fallback: "included" | "excluded",
  entries: Readonly<Record<string, A>> | undefined,
  encode: (item: A) => B,
) => ({ ...Record.map(entries ?? {}, encode), _other: fallback });

/**
 * @internal
 */
export const encode = (value: Selection) =>
  Result.map(
    Schema.decodeResult(SelectionSchema, strict)(value),
    (selection): Api.Selection =>
      toWire(
        selection.default,
        selection.components,
        (component: NonNullable<Selection["components"]>[string]) =>
          component === "excluded"
            ? component
            : toWire(
                component.default,
                component.tables,
                (table: "excluded" | typeof Table.Type) =>
                  table === "excluded"
                    ? table
                    : { ...table.columns, _other: table.default },
              ),
      ),
  );

/**
 * @internal
 */
export const encodeExport = (value: ExportSelection) =>
  Result.flatMap(Schema.decodeResult(ExportSchema, strict)(value), encode);

// On the wire, each level maps names to choices beside an `_other` default.
const levels = ["components", "tables", "columns"] as const;
const isJsonObject = (value: Schema.Json): value is Schema.JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const fromWire = (value: Schema.Json, depth: number): Schema.Json => {
  const level = levels[depth];
  if (level === undefined || !isJsonObject(value)) {
    return value;
  }
  const { _other = null, ...entries } = value;
  return Record.isEmptyRecord(entries) ||
    (level === "columns" &&
      Record.every(entries, (entry) => entry === "included"))
    ? { default: _other }
    : {
        default: _other,
        [level]: Record.map(entries, (entry) => fromWire(entry, depth + 1)),
      };
};

/**
 * @internal
 */
export const decode = (value: Api.Selection) =>
  Schema.decodeUnknownEffect(ExportSchema, strict)(fromWire(value, 0));
