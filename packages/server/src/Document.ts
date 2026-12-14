import type { SystemFields } from "convex/server";
import type { GenericId } from "@confect/core/GenericId";
import type { ReadonlyValue } from "@confect/core/SchemaToValidator";
import { isTable } from "@confect/core/Table";
import { pipe } from "effect/Function";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import type { ReadonlyRecord } from "effect/Record";
import type * as DatabaseSchema from "./DatabaseSchema";
import type * as DataModel from "./DataModel";
import type * as TableInfo from "./TableInfo";
import type * as Table from "./Table";

/**
 * Decoded document type for one application table, including `_id` and
 * `_creationTime`. Use the generated named types from `confect/_generated/docs`
 * when available, or select a table in an annotation such as `Document<typeof
 * schema, "notes">`.
 *
 * @category Models
 */
export type Document<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  TableName extends DatabaseSchema.TableNames<DatabaseSchema_>,
> = DataModel.DocumentWithName<
  DataModel.FromDatabaseSchema<DatabaseSchema_>,
  TableName
>;

/**
 * Decoded user fields for an insert or a full replacement. This type omits
 * `_id` and `_creationTime` from each union member and preserves the
 * optionality of all other fields.
 *
 * @category Utility types
 */
export type WithoutSystemFields<Doc> = Doc extends unknown
  ? Omit<Doc, "_creationTime" | "_id">
  : never;

/**
 * @internal
 */
export type Any = { _id: GenericId<string, string | undefined> } & SystemFields;
/**
 * @internal
 */
export type AnyEncoded = ReadonlyRecord<string, ReadonlyValue>;

const errorDetails = (table: Table.Any, error: Schema.SchemaError) => ({
  tableName: table.tableName,
  parseError: error.message,
});

/**
 * @internal
 */
export const decode = Function.dual<
  <Table_ extends Table.AnyWithProps>(
    table: Table_,
  ) => (
    self: TableInfo.TableInfo<Table_>["convexDocument"],
  ) => Effect.Effect<
    TableInfo.TableInfo<Table_>["document"],
    DocumentDecodeError
  >,
  <Table_ extends Table.AnyWithProps>(
    self: TableInfo.TableInfo<Table_>["convexDocument"],
    table: Table_,
  ) => Effect.Effect<
    TableInfo.TableInfo<Table_>["document"],
    DocumentDecodeError
  >
>(
  2,
  <Doc>(
    self: { readonly _id: string },
    table: Table.Any & { readonly Doc: Schema.Codec<Doc, unknown> },
  ): Effect.Effect<Doc, DocumentDecodeError> =>
    pipe(
      self,
      Schema.decodeEffect(table.Doc),
      Effect.catchIf(Schema.isSchemaError, (schemaError) =>
        Effect.fail(
          DocumentDecodeError.make({
            ...errorDetails(table, schemaError),
            id: self._id,
          }),
        ),
      ),
    ),
);

/**
 * @internal
 */
export const encode = Function.dual<
  <Table_ extends Table.AnyWithProps>(
    table: Table_,
    id?: string,
  ) => (
    self: Schema.Schema.Type<Table.Fields<Table_>>,
  ) => Effect.Effect<
    Schema.Codec.Encoded<Table.Fields<Table_>>,
    DocumentEncodeError
  >,
  <Table_ extends Table.AnyWithProps>(
    self: Schema.Schema.Type<Table.Fields<Table_>>,
    table: Table_,
    id?: string,
  ) => Effect.Effect<
    Schema.Codec.Encoded<Table.Fields<Table_>>,
    DocumentEncodeError
  >
>(
  (args) => isTable(args[1]),
  <Table_ extends Table.AnyWithProps>(
    self: Schema.Schema.Type<Table.Fields<Table_>>,
    table: Table_,
    id?: string,
  ): Effect.Effect<
    Schema.Codec.Encoded<Table.Fields<Table_>>,
    DocumentEncodeError
  > =>
    pipe(
      self,
      Schema.encodeEffect<Table_["Fields"]>(table.Fields),
      Effect.catchIf(Schema.isSchemaError, (schemaError) => {
        const details = errorDetails(table, schemaError);
        return Effect.fail(
          DocumentEncodeError.make(
            id === undefined ? details : { ...details, id },
          ),
        );
      }),
    ),
);

const DocumentDecodeErrorTypeId =
  "~@confect/server/Document/DocumentDecodeError";

/**
 * Typed failure from reading a stored document that its table's `Doc` codec
 * cannot decode. It identifies the table and document ID and carries the schema
 * diagnostic as text rather than the original document or `SchemaError`.
 *
 * @category Errors
 */
export class DocumentDecodeError extends Schema.TaggedError<DocumentDecodeError>()(
  "DocumentDecodeError",
  {
    /**
     * Name of the table whose document codec rejected the stored value.
     *
     * @category Getters
     */
    tableName: Schema.String,
    /**
     * `_id` copied from the stored document.
     *
     * @category Getters
     */
    id: Schema.String,
    /**
     * Diagnostic message from the underlying schema error.
     *
     * @category Getters
     */
    parseError: Schema.String,
  },
) {
  /**
   * Marks this value as a document decoding error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DocumentDecodeErrorTypeId] = DocumentDecodeErrorTypeId;

  /**
   * Returns `true` when the value is a `DocumentDecodeError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DocumentDecodeError {
    return Predicate.hasProperty(u, DocumentDecodeErrorTypeId);
  }

  /**
   * Returns the table, document ID, and decoding diagnostic in one message.
   *
   * @category Getters
   */
  override get message(): string {
    return documentErrorMessage({
      id: this.id,
      tableName: this.tableName,
      message: `could not be decoded:\n\n${this.parseError}`,
    });
  }
}

const DocumentEncodeErrorTypeId =
  "~@confect/server/Document/DocumentEncodeError";

/**
 * Typed failure from a write whose decoded user fields the table's `Fields`
 * codec cannot encode. It identifies the table and carries the schema
 * diagnostic as text rather than the rejected input or `SchemaError`.
 *
 * **Details**
 *
 * `id` is the document ID passed to `patch` or `replace`. An `insert` fails
 * before its document has an ID, so its error has no `id`.
 *
 * @category Errors
 */
export class DocumentEncodeError extends Schema.TaggedError<DocumentEncodeError>()(
  "DocumentEncodeError",
  {
    /**
     * Name of the table whose field codec rejected the decoded input.
     *
     * @category Getters
     */
    tableName: Schema.String,
    /**
     * ID of the document being patched or replaced. Absent when an insert
     * fails, because the document has no ID yet.
     *
     * @category Getters
     */
    id: Schema.optionalKey(Schema.String),
    /**
     * Diagnostic message from the underlying schema error.
     *
     * @category Getters
     */
    parseError: Schema.String,
  },
) {
  /**
   * Marks this value as a document encoding error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DocumentEncodeErrorTypeId] = DocumentEncodeErrorTypeId;

  /**
   * Returns `true` when the value is a `DocumentEncodeError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DocumentEncodeError {
    return Predicate.hasProperty(u, DocumentEncodeErrorTypeId);
  }

  /**
   * Returns the table, the document ID when the error has one, and the encoding
   * diagnostic in one message.
   *
   * @category Getters
   */
  override get message(): string {
    return documentErrorMessage({
      id: this.id,
      tableName: this.tableName,
      message: `could not be encoded:\n\n${this.parseError}`,
    });
  }
}

/**
 * @internal
 */
export const documentErrorMessage = ({
  id,
  tableName,
  message,
}: {
  id: string | undefined;
  tableName: string;
  message: string;
}) =>
  id === undefined
    ? `Document in table '${tableName}' ${message}`
    : `Document with ID '${id}' in table '${tableName}' ${message}`;
