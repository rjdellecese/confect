import { convexToJson, jsonToConvex, compareValues } from "convex/values";
import type { Value } from "convex/values";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order_ from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";
import type * as QueryStreamOrderDirection from "./QueryStreamOrderDirection";

const UNDEFINED_SENTINEL = { $undefined: true } as const;
const KeyValue = Schema.Json.pipe(
  Schema.decodeTo(
    Schema.declare<Value | undefined>(
      (value): value is Value | undefined =>
        value === undefined ||
        Result.isSuccess(Result.try(() => convexToJson(value as Value))),
    ),
    {
      decode: SchemaGetter.transformEffect((value, options) =>
        Effect.try({
          try: () =>
            Result.match(
              Schema.decodeUnknownResult(
                Schema.Struct({ $undefined: Schema.Literal(true) }),
                { onExcessProperty: "error" },
              )(value),
              {
                onSuccess: () => undefined,
                onFailure: () =>
                  jsonToConvex(value as Parameters<typeof jsonToConvex>[0]),
              },
            ),
          catch: () =>
            new SchemaIssue.InvalidValue(
              { message: "Invalid Convex key value" },
              value,
              options,
            ),
        }),
      ),
      encode: SchemaGetter.transform((value) =>
        value === undefined ? UNDEFINED_SENTINEL : convexToJson(value),
      ),
    },
  ),
);

/**
 * @experimental
 *
 * @internal
 */
export type KeyValue = typeof KeyValue.Type;

/**
 * @experimental
 *
 * @internal
 */
export const QueryStreamKeyValues = Schema.Array(KeyValue);

/**
 * @experimental
 *
 * @internal
 */
export type QueryStreamKeyValues = typeof QueryStreamKeyValues.Type;

/**
 * `Order` over Convex values, matching Convex's index ordering—a wrapper around
 * the canonical `compareValues` from `convex/values` (type rank first, then
 * within the type, including UTF-8 string order and NaN bit-level ordering).
 *
 * @experimental
 *
 * @internal
 */
export const ValueOrder: Order_.Order<KeyValue> = (self, that) => {
  const ordering = compareValues(self, that);
  return ordering < 0 ? -1 : ordering > 0 ? 1 : 0;
};

const AscendingOrder = Order_.Array(ValueOrder);
const DescendingOrder = Order_.flip(AscendingOrder);

/**
 * Compare key values in the requested direction. Ascending order is
 * lexicographic by `ValueOrder`, then by length, matching Convex array values;
 * descending order reverses it.
 *
 * @experimental
 *
 * @internal
 */
export const Order = (
  orderDirection: QueryStreamOrderDirection.QueryStreamOrderDirection,
): Order_.Order<QueryStreamKeyValues> =>
  orderDirection === "asc" ? AscendingOrder : DescendingOrder;

/**
 * Read each key path from an encoded document as Convex indexes it. A path
 * segment reads only an own field of a plain object, so a missing field, a
 * property inherited from a prototype, and any field of an array, bytes, or
 * primitive value are `undefined`.
 *
 * @experimental
 *
 * @internal
 */
export const extract = (
  encoded: Record.ReadonlyRecord<string, unknown>,
  keyPaths: ReadonlyArray<ReadonlyArray<string>>,
): QueryStreamKeyValues =>
  Array.map(keyPaths, (path) =>
    Array.reduce(path, encoded as unknown, (value, segment) =>
      Predicate.isObject(value) && Record.has(value, segment)
        ? value[segment]
        : undefined,
    ),
  ) as QueryStreamKeyValues;
