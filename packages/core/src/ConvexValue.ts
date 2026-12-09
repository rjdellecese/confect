import {
  compareValues,
  convexToJson,
  getConvexSize,
  getDocumentSize,
  jsonToConvex,
} from "convex/values";
import type { JSONValue, Value } from "convex/values";
import * as ByteSize from "effect/ByteSize";
import type * as Order_ from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/**
 * A value that Convex can store or pass to a function, built from either
 * mutable or readonly arrays and objects. It accepts every `Value` of the
 * installed `convex/values` package, and also the readonly arrays and objects
 * that a Confect schema encodes to.
 *
 * **Gotchas**
 *
 * As with `Value`, an object typed by an `interface` is not assignable, because
 * an interface has no index signature. Type the object with a type alias or a
 * schema's `Encoded` type.
 *
 * @category Models
 */
export type ConvexValue =
  | Value
  | ReadonlyArray<ConvexValue>
  | { readonly [key: string]: ConvexValue | undefined };

const failureMessage = (operation: string, cause: unknown): string =>
  `ConvexValue.${operation} failed: ${Predicate.isError(cause) ? cause.message : String(cause)}`;

const ToJsonErrorTypeId = "~@confect/core/ConvexValue/ToJsonError";

/**
 * The failure of {@link toJson} for a value that Convex cannot store, such as a
 * `bigint` beyond 64 bits or an object with a field name that starts with `$`.
 * Read `cause` for the error that Convex threw.
 *
 * @category Errors
 */
export class ToJsonError extends Schema.TaggedError<ToJsonError>()(
  "ToJsonError",
  {
    /**
     * The error that Convex threw, retained for diagnosis.
     *
     * @category Errors
     */
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as a `ToJsonError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ToJsonErrorTypeId] = ToJsonErrorTypeId;

  /**
   * Returns `true` when the value is a `ToJsonError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/core` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ToJsonError {
    return Predicate.hasProperty(u, ToJsonErrorTypeId);
  }

  override get message(): string {
    return failureMessage("toJson", this.cause);
  }
}

const FromJsonErrorTypeId = "~@confect/core/ConvexValue/FromJsonError";

/**
 * The failure of {@link fromJson} for JSON that does not stand for a Convex
 * value, such as a malformed tagged object. Read `cause` for the error that
 * Convex threw.
 *
 * @category Errors
 */
export class FromJsonError extends Schema.TaggedError<FromJsonError>()(
  "FromJsonError",
  {
    /**
     * The error that Convex threw, retained for diagnosis.
     *
     * @category Errors
     */
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as a `FromJsonError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [FromJsonErrorTypeId] = FromJsonErrorTypeId;

  /**
   * Returns `true` when the value is a `FromJsonError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/core` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is FromJsonError {
    return Predicate.hasProperty(u, FromJsonErrorTypeId);
  }

  override get message(): string {
    return failureMessage("fromJson", this.cause);
  }
}

const SizeErrorTypeId = "~@confect/core/ConvexValue/SizeError";

/**
 * The failure of {@link size} for a value that is not built from Convex's types,
 * such as a `Date`. Read `cause` for the error that Convex threw.
 *
 * @category Errors
 */
export class SizeError extends Schema.TaggedError<SizeError>()("SizeError", {
  /**
   * The error that Convex threw, retained for diagnosis.
   *
   * @category Errors
   */
  cause: Schema.Defect(),
}) {
  /**
   * Marks this value as a `SizeError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [SizeErrorTypeId] = SizeErrorTypeId;

  /**
   * Returns `true` when the value is a `SizeError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/core` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is SizeError {
    return Predicate.hasProperty(u, SizeErrorTypeId);
  }

  override get message(): string {
    return failureMessage("size", this.cause);
  }
}

const DocumentSizeErrorTypeId = "~@confect/core/ConvexValue/DocumentSizeError";

/**
 * The failure of {@link documentSize} for a document that holds a value that is
 * not built from Convex's types, such as a `Date`. Read `cause` for the error
 * that Convex threw.
 *
 * @category Errors
 */
export class DocumentSizeError extends Schema.TaggedError<DocumentSizeError>()(
  "DocumentSizeError",
  {
    /**
     * The error that Convex threw, retained for diagnosis.
     *
     * @category Errors
     */
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as a `DocumentSizeError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DocumentSizeErrorTypeId] = DocumentSizeErrorTypeId;

  /**
   * Returns `true` when the value is a `DocumentSizeError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/core` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DocumentSizeError {
    return Predicate.hasProperty(u, DocumentSizeErrorTypeId);
  }

  override get message(): string {
    return failureMessage("documentSize", this.cause);
  }
}

/**
 * Converts a Convex value to the JSON that Convex sends over the wire, where
 * tagged objects stand for the values that JSON cannot hold: 64-bit integers,
 * bytes, and the numbers `NaN`, `-0`, and ±`Infinity`.
 *
 * **When to use**
 *
 * Use when a Convex value must pass through something that carries only JSON,
 * such as browser storage, a cache key, or a log line, and must come back
 * unchanged from {@link fromJson}.
 *
 * **Details**
 *
 * The result is a JSON value, not a string. An object property set to
 * `undefined` is left out, as Convex leaves it out of a stored document.
 *
 * **Gotchas**
 *
 * - Pass the encoded value, not the decoded one. A decoded value can hold a
 *   `Date`, an `Option`, or a class instance, none of which is a Convex value.
 * - This is not the JSON of a Convex data export, which writes a 64-bit integer
 *   as a decimal string.
 * - Fails with {@link ToJsonError} for a value that Convex cannot store, such as
 *   a `bigint` beyond 64 bits or an object with a field name that starts with
 *   `$`.
 *
 * **Example** (Keeping a 64-bit integer and bytes through JSON)
 *
 * ```ts
 * import { ConvexValue } from "@confect/core";
 * import * as Result from "effect/Result";
 *
 * const stored = { count: 1n, data: new Uint8Array([1, 2]).buffer };
 *
 * // { count: { $integer: "AQAAAAAAAAA=" }, data: { $bytes: "AQI=" } }
 * const json = ConvexValue.toJson(stored);
 *
 * // { count: 1n, data: an ArrayBuffer holding 1 and 2 }
 * const restored = Result.flatMap(json, ConvexValue.fromJson);
 * ```
 *
 * @category Converting
 *
 * @see {@link fromJson} for the inverse conversion
 */
export const toJson = (
  value: ConvexValue,
): Result.Result<JSONValue, ToJsonError> =>
  Result.try({
    try: () => convexToJson(value as Value),
    catch: (cause) => ToJsonError.make({ cause }),
  });

/**
 * Converts the JSON that Convex sends over the wire back to the Convex value it
 * stands for, restoring 64-bit integers as `bigint`, bytes as `ArrayBuffer`,
 * and the numbers that JSON cannot hold.
 *
 * **When to use**
 *
 * Use to read back JSON that {@link toJson} or Convex's own `convexToJson`
 * produced.
 *
 * **Gotchas**
 *
 * - Takes a JSON value, not a string. Parse the text first.
 * - The result is an encoded value. Decode it with your schema to get the decoded
 *   type.
 * - Fails with {@link FromJsonError} for JSON that does not stand for a Convex
 *   value, such as a malformed tagged object or an object with a field name
 *   that starts with `$`.
 *
 * @category Converting
 *
 * @see {@link toJson} for the inverse conversion
 */
export const fromJson = (
  json: Schema.Json,
): Result.Result<Value, FromJsonError> =>
  Result.try({
    try: () => jsonToConvex(json as JSONValue),
    catch: (cause) => FromJsonError.make({ cause }),
  });

/**
 * Order that sorts Convex values the way a Convex index does, with a missing
 * value (`undefined`) first.
 *
 * **When to use**
 *
 * Use to sort or merge documents outside the database in the order a Convex
 * index would return them, for example when placing an optimistic insert among
 * loaded results.
 *
 * **Details**
 *
 * Values of different types sort by type: `undefined`, `null`, `bigint`,
 * `number`, `boolean`, `string`, `ArrayBuffer`, array, then object. Strings
 * compare by their UTF-8 bytes.
 *
 * **Gotchas**
 *
 * - This is not the order of `Order.Number` or `Order.String` from Effect: `-0`
 *   sorts before `0`, and strings that hold characters outside the Basic
 *   Multilingual Plane can sort differently than they do by UTF-16 code unit.
 * - `NaN` sorts by its sign bit. The `NaN` constant sorts after `Infinity`, but
 *   arithmetic such as `0 / 0` can produce a `NaN` with the sign bit set, which
 *   sorts before `-Infinity`.
 * - An object property set to `undefined` counts as a field: `{ a: undefined }`
 *   sorts after `{}`, although Convex stores the two as the same value. Leave
 *   such properties out of an object you compare.
 *
 * **Example** (Sorting documents as an index on `score` would)
 *
 * ```ts
 * import { ConvexValue } from "@confect/core";
 * import * as Array from "effect/Array";
 * import * as Order from "effect/Order";
 *
 * interface Player {
 *   readonly name: string;
 *   readonly score?: number;
 * }
 *
 * const byScore = Order.mapInput(
 *   ConvexValue.Order,
 *   (player: Player) => player.score,
 * );
 *
 * // Players without a score come first, as they do in the index.
 * const sortPlayers = Array.sort(byScore);
 * ```
 *
 * @category Ordering
 */
export const Order: Order_.Order<ConvexValue | undefined> = (self, that) => {
  const ordering = compareValues(
    self as Value | undefined,
    that as Value | undefined,
  );
  return ordering < 0 ? -1 : ordering > 0 ? 1 : 0;
};

/**
 * Returns the bytes that Convex counts for a value toward its size limits and
 * bandwidth usage, as a `ByteSize` from `effect/ByteSize`.
 *
 * **When to use**
 *
 * Use to measure one value, such as a field or a function argument.
 *
 * **Details**
 *
 * `undefined` measures 0 bytes, because Convex does not store it.
 *
 * **Gotchas**
 *
 * - Pass the encoded value, not the decoded one: Convex stores and measures the
 *   encoded value.
 * - Measuring does not validate. A `bigint` beyond 64 bits still measures 9
 *   bytes; use {@link toJson} to learn whether Convex accepts a value.
 * - Fails with {@link SizeError} for a value that is not built from Convex's
 *   types, such as a `Date`.
 *
 * @category Measuring
 *
 * @see {@link documentSize} to include a document's system fields
 */
export const size = (
  value: ConvexValue | undefined,
): Result.Result<ByteSize.ByteSize, SizeError> =>
  Result.try({
    try: () => getConvexSize(value as Value | undefined),
    catch: (cause) => SizeError.make({ cause }),
  }).pipe(Result.map(ByteSize.bytes));

/**
 * Returns the bytes that Convex counts for a document, including its `_id` and
 * `_creationTime` fields, as a `ByteSize` from `effect/ByteSize`.
 *
 * **When to use**
 *
 * Use before a write to check that a document fits Convex's document size
 * limit, or to add up the size of documents a function has read.
 *
 * **Details**
 *
 * A document that has not been inserted yet lacks its system fields, so their
 * size is added: 23 bytes for `_creationTime` and an estimated 38 bytes for
 * `_id`. System fields that are present are measured as they are.
 *
 * **Gotchas**
 *
 * - Pass the encoded document, not the decoded one.
 * - The size of a missing `_id` is an estimate, because the length of an ID
 *   depends on its table.
 * - Fails with {@link DocumentSizeError} for a document that holds a value that
 *   is not built from Convex's types, such as a `Date`.
 *
 * **Example** (Checking a document against Convex's size limit)
 *
 * ```ts
 * import { ConvexValue } from "@confect/core";
 * import * as ByteSize from "effect/ByteSize";
 * import * as Result from "effect/Result";
 *
 * // Result.succeed(true): Convex accepts a document of up to 1 MiB.
 * const fits = ConvexValue.documentSize({ text: "Hello" }).pipe(
 *   Result.map(ByteSize.isLessThanOrEqualTo(ByteSize.mebibytes(1))),
 * );
 * ```
 *
 * @category Measuring
 *
 * @see {@link size} to measure a value that is not a document
 */
export const documentSize = (document: {
  readonly [key: string]: ConvexValue | undefined;
}): Result.Result<ByteSize.ByteSize, DocumentSizeError> =>
  Result.try({
    try: () => getDocumentSize(document as Record<string, Value>),
    catch: (cause) => DocumentSizeError.make({ cause }),
  }).pipe(Result.map(ByteSize.bytes));
