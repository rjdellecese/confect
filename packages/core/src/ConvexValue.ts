import {
  compareValues,
  convexToJson,
  getConvexSize,
  getDocumentSize,
  jsonToConvex,
} from "convex/values";
import type { JSONValue, Value } from "convex/values";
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

const ConvexValueErrorTypeId = "~@confect/core/ConvexValue/ConvexValueError";

/**
 * The failure of a `ConvexValue` operation whose input Convex rejected. Read
 * `operation` to learn which operation failed and `cause` for the error that
 * Convex threw.
 *
 * @category Errors
 */
export class ConvexValueError extends Schema.TaggedError<ConvexValueError>()(
  "ConvexValueError",
  {
    /**
     * The name of the `ConvexValue` operation that failed.
     *
     * @category Errors
     */
    operation: Schema.Literals(["toJson", "fromJson", "size", "documentSize"]),
    /**
     * The error that Convex threw, retained for diagnosis.
     *
     * @category Errors
     */
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as a Convex value error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ConvexValueErrorTypeId] = ConvexValueErrorTypeId;

  /**
   * Returns `true` when the value is a `ConvexValueError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/core` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ConvexValueError {
    return Predicate.hasProperty(u, ConvexValueErrorTypeId);
  }

  override get message(): string {
    return `ConvexValue.${this.operation} failed: ${Predicate.isError(this.cause) ? this.cause.message : String(this.cause)}`;
  }
}

const attempt = <A>(
  operation: ConvexValueError["operation"],
  evaluate: () => A,
): Result.Result<A, ConvexValueError> =>
  Result.try({
    try: evaluate,
    catch: (cause) => ConvexValueError.make({ operation, cause }),
  });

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
 * - Fails for a value that Convex cannot store, such as a `bigint` beyond 64 bits
 *   or an object with a field name that starts with `$`.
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
): Result.Result<JSONValue, ConvexValueError> =>
  attempt("toJson", () => convexToJson(value as Value));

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
 * - Fails for JSON that does not stand for a Convex value, such as a malformed
 *   tagged object or an object with a field name that starts with `$`.
 *
 * @category Converting
 *
 * @see {@link toJson} for the inverse conversion
 */
export const fromJson = (
  json: Schema.Json,
): Result.Result<Value, ConvexValueError> =>
  attempt("fromJson", () => jsonToConvex(json as JSONValue));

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
 * Returns the number of bytes that Convex counts for a value toward its size
 * limits and bandwidth usage.
 *
 * **When to use**
 *
 * Use to measure one value, such as a field or a function argument.
 *
 * **Details**
 *
 * `undefined` measures 0 bytes on every supported version of Convex, because
 * Convex does not store it.
 *
 * **Gotchas**
 *
 * - Pass the encoded value, not the decoded one: Convex stores and measures the
 *   encoded value.
 * - Measuring does not validate. A `bigint` beyond 64 bits still measures 9
 *   bytes; use {@link toJson} to learn whether Convex accepts a value.
 * - Fails for a value that is not built from Convex's types, such as a `Date`.
 *
 * @category Measuring
 *
 * @see {@link documentSize} to include a document's system fields
 */
export const size = (
  value: ConvexValue | undefined,
): Result.Result<number, ConvexValueError> =>
  value === undefined
    ? Result.succeed(0)
    : attempt("size", () => getConvexSize(value as Value));

/**
 * Returns the number of bytes that Convex counts for a document, including its
 * `_id` and `_creationTime` fields.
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
 * - Fails for a document that holds a value that is not built from Convex's
 *   types, such as a `Date`.
 *
 * @category Measuring
 *
 * @see {@link size} to measure a value that is not a document
 */
export const documentSize = (document: {
  readonly [key: string]: ConvexValue | undefined;
}): Result.Result<number, ConvexValueError> =>
  attempt("documentSize", () =>
    getDocumentSize(document as Record<string, Value>),
  );
