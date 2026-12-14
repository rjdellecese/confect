/**
 * Implementation of the generated ID helper. Use `Id` from
 * `confect/_generated/id` rather than this package subpath.
 *
 * @module
 *
 * @internal
 */

import type { GenericId as ConvexGenericId } from "convex/values";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type { IsAny } from "./Types";

const ConvexId = "~@confect/core/ConvexId";
const Database = "~@confect/core/GenericId/Database";

/**
 * @internal
 */
export type Scoped<TableName extends string, Owner extends string> = string & {
  readonly [Database]: readonly [TableName, Owner];
};

/**
 * Builds the schema behind the generated ID helper. Use `Id(tableName)` from
 * `confect/_generated/id` rather than calling this constructor directly.
 *
 * @internal
 */
export const GenericId = <
  TableName extends string,
  Owner extends string | undefined = undefined,
>(
  tableName: TableName,
  owner?: Owner,
): Schema.toType<Schema.refine<GenericId<TableName, Owner>, Schema.String>> =>
  Schema.String.annotate({ [ConvexId]: tableName, [Database]: owner }).pipe(
    Schema.refine((_value): _value is GenericId<TableName, Owner> => true),
    Schema.toType,
  );

/**
 * Codegen uses this to type document IDs. In application code, import `Id` from
 * `confect/_generated/id` and use `Id<TableName>`.
 *
 * @internal
 */
export type GenericId<
  TableName extends string,
  Owner extends string | undefined = undefined,
> = Owner extends string
  ? Scoped<TableName, Owner>
  : ConvexGenericId<TableName>;

/**
 * Creates a string codec for an ID stored outside its owning database.
 *
 * @internal
 */
export const foreign = <TableName extends string, Owner extends string>(
  _tableName: TableName,
  _owner?: Owner,
) =>
  Schema.String.pipe(
    Schema.refine((_value): _value is Scoped<TableName, Owner> => true),
    Schema.toType,
  );

type RebindId<Value, From extends string, To extends string> =
  Value extends Scoped<infer Name, infer Owner>
    ? Owner extends From
      ? Scoped<Name, To>
      : Owner extends `${From}/installation:${infer Child}`
        ? Scoped<Name, `${To}/installation:${Child}`>
        : Value
    : Value;

type RebindObject<Value, From extends string, To extends string> = {
  [K in keyof Value as RebindId<K, From, To>]: Rebind<Value[K], From, To>;
};

type PreserveUnchanged<Original, Bound> = Original extends Bound
  ? keyof Bound extends keyof Original
    ? Original
    : Bound
  : Bound;

type RebindCollection<Value, From extends string, To extends string> =
  Value extends ReadonlyArray<unknown>
    ? { [K in keyof Value]: Rebind<Value[K], From, To> }
    : Value extends Map<infer Key, infer Item>
      ? Map<Rebind<Key, From, To>, Rebind<Item, From, To>>
      : Value extends ReadonlyMap<infer Key, infer Item>
        ? ReadonlyMap<Rebind<Key, From, To>, Rebind<Item, From, To>>
        : Value extends Set<infer Item>
          ? Set<Rebind<Item, From, To>>
          : Value extends ReadonlySet<infer Item>
            ? ReadonlySet<Rebind<Item, From, To>>
            : PreserveUnchanged<Value, RebindObject<Value, From, To>>;

/**
 * Replaces a component definition's database path, including its children,
 * without changing IDs owned by other databases.
 *
 * @internal
 */
export type Rebind<Value, From extends string, To extends string> =
  IsAny<Value> extends true
    ? Value
    : Value extends string
      ? RebindId<Value, From, To>
      : Value extends Date | ArrayBuffer | URL | CallableFunction
        ? Value
        : Value extends Option.Some<infer Item>
          ? Option.Some<Rebind<Item, From, To>>
          : Value extends Option.None<infer Item>
            ? Option.None<Rebind<Item, From, To>>
            : Value extends object
              ? RebindCollection<Value, From, To>
              : Value;

/**
 * @internal
 */
export type RebindSchema<
  S extends Schema.Top,
  From extends string,
  To extends string,
> = Schema.Codec<
  Rebind<S["Type"], From, To>,
  Rebind<S["Encoded"], From, To>,
  S["DecodingServices"],
  S["EncodingServices"]
>;

/**
 * Reuses a component codec in its parent. Only the owning database can check
 * its IDs with `v.id`; the parent validates their string wire representation.
 *
 * @internal
 */
export const rebindSchema = <
  S extends Schema.Top,
  From extends string,
  To extends string,
>(
  schema: S,
  _from?: From,
): RebindSchema<S, From, To> =>
  Schema.make<RebindSchema<S, From, To>>(schema.ast);

/**
 * @internal
 */
export const tableName = <TableName extends string>(
  ast: SchemaAST.AST,
  currentDatabase?: string,
): Option.Option<TableName> => {
  const name =
    ast.annotations?.[ConvexId] ?? SchemaAST.resolveAt<unknown>(ConvexId)(ast);
  const owner = ast.annotations?.[Database];
  if (typeof name !== "string" || owner !== currentDatabase) {
    return Option.none();
  }
  return Option.some(name as TableName);
};
