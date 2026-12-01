import type * as IdScope from "./IdScope";
import type { SystemFields as NonIdSystemFields } from "convex/server";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Struct from "effect/Struct";
import * as GenericId from "./GenericId";

/**
 * Produces a schema for Convex system fields. In Confect, system fields include
 * `_id`.
 *
 * @internal
 */
export const SystemFields = <
  TableName extends string,
  const Scope extends IdScope.IdScope = IdScope.App,
>(
  tableName: TableName,
  ...scope: IdScope.Args<Scope>
) =>
  Schema.Struct({
    _id: GenericId.GenericId<TableName, Scope>(tableName, ...scope),
    _creationTime: Schema.Finite,
  });

/**
 * The field map added to a table schema, derived from {@link SystemFields} so it
 * stays in lockstep with the runtime schema.
 */
type SystemFieldsFor<
  TableName extends string,
  Scope extends IdScope.IdScope = IdScope.App,
> = ReturnType<typeof SystemFields<TableName, Scope>>["fields"];

/**
 * The system field names, derived from {@link SystemFields} so they stay in
 * lockstep with the schema.
 */
const systemFieldNames: ReadonlyArray<string> = Record.keys(
  SystemFields("").fields,
);

const isSystemFieldKey = (key: string | symbol): key is string =>
  Predicate.isString(key) && Array.contains(systemFieldNames, key);

const splitSystemFields = <Value>(
  input: Readonly<Record<PropertyKey, Value>>,
) => {
  const keys = Reflect.ownKeys(input);
  const pick = (pickedKeys: ReadonlyArray<string | symbol>) =>
    Record.fromEntries(
      Array.map(pickedKeys, (key) => [key, input[key]] as const),
    );
  return {
    system: pick(Array.filter(keys, isSystemFieldKey)),
    rest: pick(Array.filter(keys, Predicate.not(isSystemFieldKey))),
  };
};

/**
 * Wraps a transformation getter so the system fields bypass it: they are split
 * off the input before the user-defined getter runs and merged back into its
 * output. Transformations construct fresh objects, so without this the system
 * fields would be dropped at every transformation step.
 */
const wrapGetter = <R>(
  getter: SchemaGetter.Getter<unknown, unknown, R>,
): SchemaGetter.Getter<unknown, unknown, R> =>
  SchemaGetter.transformOptionalEffect((input, options) => {
    if (Option.isNone(input) || !Predicate.isObject(input.value)) {
      return SchemaGetter.run(getter, input, options);
    }
    const { system, rest } = splitSystemFields(input.value);
    return SchemaGetter.run(getter, Option.some(rest), options).pipe(
      Effect.map(
        Option.map((output) =>
          Predicate.isObject(output) ? Struct.assign(output, system) : output,
        ),
      ),
    );
  });

const wrapTransformation = (
  transformation: SchemaAST.Link["transformation"],
) => {
  if (!SchemaTransformation.isTransformation(transformation)) {
    throw new Error(
      "Cannot extend a table schema that uses decoding/encoding middleware with system fields",
    );
  }
  return new SchemaTransformation.Transformation(
    wrapGetter(transformation.decode),
    wrapGetter(transformation.encode),
  );
};

/**
 * Builds an AST walker that adds the given system-field property signatures to
 * every object node of a schema's AST—including each step of its encoding
 * chain—wrapping transformations so the fields survive them.
 */
const makeExtendAst = (
  systemPropertySignatures: ReadonlyArray<SchemaAST.PropertySignature>,
) => {
  const extendEncoding = (encoding: SchemaAST.Encoding): SchemaAST.Encoding =>
    Array.map(
      encoding,
      (link) =>
        new SchemaAST.Link(
          extendAst(link.to),
          wrapTransformation(link.transformation),
        ),
    );

  const extendAst = (ast: SchemaAST.AST): SchemaAST.AST => {
    if (SchemaAST.isUnion(ast)) {
      return new SchemaAST.Union(
        Array.map(ast.types, extendAst),
        ast.options,
        ast.annotations,
        ast.checks,
        ast.encoding === undefined ? undefined : extendEncoding(ast.encoding),
        ast.context,
        ast.encodingChecks,
      );
    }
    if (SchemaAST.isSuspend(ast)) {
      return new SchemaAST.Suspend(
        () => extendAst(ast.thunk()),
        ast.annotations,
        undefined,
        ast.encoding === undefined ? undefined : extendEncoding(ast.encoding),
        ast.context,
      );
    }
    if (SchemaAST.isObjects(ast)) {
      return new SchemaAST.Objects(
        Array.appendAll(ast.propertySignatures, systemPropertySignatures),
        ast.indexSignatures,
        ast.annotations,
        ast.checks,
        ast.encoding === undefined ? undefined : extendEncoding(ast.encoding),
        ast.context,
        ast.encodingChecks,
      );
    }
    throw new Error(
      ast._tag === "Declaration"
        ? "Cannot extend a `Declaration` schema (such as a `Schema.Class`) with system fields: its decoded values are constructed instances, which cannot gain extra fields. Use a plain `Schema.Struct`, or transform to one with `Schema.decodeTo`."
        : `Cannot extend a \`${ast._tag}\` schema node with system fields: a table schema must resolve to an object shape at every step of its encoding.`,
    );
  };

  return extendAst;
};

/**
 * Extend a table schema with Convex system fields.
 *
 * A plain `Struct` gains the fields via `mapFields` and a `Union` has them
 * distributed across its members via `mapMembers`, preserving the schema's
 * checks and `Struct`/`Union` structure. Any other object-shaped schema—one
 * built with `Schema.decodeTo`/`Schema.encodeKeys`, a branded struct, a
 * suspended schema—is extended at the AST level: every object node in its
 * encoding chain gains the system fields, and each transformation is wrapped so
 * the fields bypass the user-defined getters. Schemas that do not resolve to an
 * object shape at every step (such as `Schema.Class`, whose decoded values are
 * class instances) are rejected with a descriptive error.
 *
 * Note that struct-level checks on an extended schema observe the value with
 * the system fields attached, and encoding an extended schema emits the system
 * fields alongside the table fields.
 *
 * @internal
 */
export const extendWithSystemFields = <
  TableName extends string,
  TableSchema extends Schema.Codec<any, any>,
  const Scope extends IdScope.IdScope = IdScope.App,
>(
  tableName: TableName,
  schema: TableSchema,
  ...scope: IdScope.Args<Scope>
): ExtendWithSystemFields<TableName, TableSchema, Scope> => {
  const system = SystemFields<TableName, Scope>(tableName, ...scope).fields;

  const extendAst = makeExtendAst(
    pipe(
      system,
      Record.toEntries,
      Array.map(
        ([name, field]) => new SchemaAST.PropertySignature(name, field.ast),
      ),
    ),
  );

  const extend = (s: Schema.Top): Schema.Top => {
    if (
      s.ast.encoding === undefined &&
      SchemaAST.isUnion(s.ast) &&
      "members" in s &&
      Array.isArray(s.members) &&
      Array.every(s.members, Schema.isSchema) &&
      "mapMembers" in s &&
      typeof s.mapMembers === "function"
    ) {
      return (s as Schema.Union<ReadonlyArray<Schema.Top>>).mapMembers(
        Array.map(extend),
        { unsafePreserveChecks: true },
      );
    }
    if (
      s.ast.encoding === undefined &&
      SchemaAST.isObjects(s.ast) &&
      "fields" in s &&
      Predicate.isObject(s.fields) &&
      "mapFields" in s &&
      typeof s.mapFields === "function"
    ) {
      return (s as Schema.Struct<Schema.Struct.Fields>).mapFields(
        Struct.assign(system),
        { unsafePreserveChecks: true },
      );
    }
    return Schema.make(extendAst(s.ast));
  };

  return extend(schema) as ExtendWithSystemFields<
    TableName,
    TableSchema,
    Scope
  >;
};

/**
 * Applies the system fields to a single struct, mirroring
 * `Schema.fieldsAssign`. Any other (already-extended or opaque) schema falls
 * back to a `Codec` carrying the system-field document shape.
 */
type ApplySystemFields<
  TableName extends string,
  Schema_,
  Scope extends IdScope.IdScope,
> =
  Schema_ extends Schema.Struct<infer Fields extends Schema.Struct.Fields>
    ? Schema.Struct<
        Struct.Simplify<
          Struct.Assign<Fields, SystemFieldsFor<TableName, Scope>>
        >
      >
    : Schema_ extends Schema.Codec<infer Type, infer Encoded>
      ? Schema.Codec<
          WithSystemFields<TableName, Type, Scope>,
          WithSystemFields<TableName, Encoded, Scope>
        >
      : never;

/**
 * The codec type of a bound table's `Doc` field. Both decoded and encoded
 * documents include an `_id` branded for `TableName` in `Scope` and a numeric
 * `_creationTime` in milliseconds since the Unix epoch.
 *
 * **Details**
 *
 * A struct retains its field map with the system fields added. A union extends
 * each member separately and preserves the union. Other codecs expose the
 * extended decoded and encoded document types without promising a struct or
 * union API.
 *
 * @category Schemas
 *
 * @see {@link WithSystemFields} for the corresponding document value type.
 */
export type ExtendWithSystemFields<
  TableName extends string,
  TableSchema extends Schema.Top,
  Scope extends IdScope.IdScope = IdScope.App,
> =
  TableSchema extends Schema.Union<
    infer Members extends ReadonlyArray<Schema.Top>
  >
    ? Schema.Union<
        Struct.Simplify<
          Readonly<{
            [MemberIndex in keyof Members]: ExtendWithSystemFields<
              TableName,
              Members[MemberIndex],
              Scope
            >;
          }>
        >
      >
    : ApplySystemFields<TableName, TableSchema, Scope>;

/**
 * A document value with the table's fields plus Convex's system fields.
 * `TableName` and `Scope` brand the `_id` string for that table and database;
 * `_creationTime` is a number of milliseconds since the Unix epoch. Apply the
 * type to either a decoded or encoded document shape. Union members retain
 * their own fields.
 *
 * @category Utility types
 */
export type WithSystemFields<
  TableName extends string,
  Document,
  Scope extends IdScope.IdScope = IdScope.App,
> = Document extends unknown
  ? { _id: GenericId.GenericId<TableName, Scope> } & NonIdSystemFields &
      Document
  : never;
