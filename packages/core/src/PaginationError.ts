import * as String from "effect/String";
import { ConvexError } from "convex/values";
import type { Value } from "convex/values";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

const InvalidCursorTypeId = "~@confect/core/PaginationError/InvalidCursor";

/**
 * A pagination failure that a client reports when Convex rejects a cursor for
 * the current query. Match on `_tag: "InvalidCursor"` and restart pagination
 * rather than retrying the rejected cursor. The `cause` field retains the
 * original failure or error data.
 *
 * @category Errors
 */
export class InvalidCursor extends Schema.TaggedError<InvalidCursor>()(
  "InvalidCursor",
  {
    /**
     * The original Convex failure or error data, retained for diagnosis.
     *
     * @category Errors
     */
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as an invalid cursor error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidCursorTypeId] = InvalidCursorTypeId;

  /**
   * Returns `true` when the value is an `InvalidCursor`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/core` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidCursor {
    return Predicate.hasProperty(u, InvalidCursorTypeId);
  }
}

interface InvalidCursorData {
  readonly isConvexSystemError?: true;
  readonly paginationError: "InvalidCursor";
}

const ConvexErrorIdentifier = Symbol.for("ConvexError");

const isConvexError = (error: unknown): error is ConvexError<Value> =>
  error instanceof ConvexError ||
  (typeof error === "object" &&
    error !== null &&
    ConvexErrorIdentifier in error);

const isInvalidCursorData = (value: unknown): value is InvalidCursorData =>
  typeof value === "object" &&
  value !== null &&
  (!("isConvexSystemError" in value) || value.isConvexSystemError === true) &&
  "paginationError" in value &&
  value.paginationError === "InvalidCursor";

const fromErrorMessage = (
  error: globalThis.Error,
): Option.Option<InvalidCursor> =>
  String.includes("InvalidCursor")(error.message)
    ? Option.some(InvalidCursor.make({ cause: error }))
    : Option.none();

/**
 * Recognizes an invalid-cursor error emitted by a Convex query.
 *
 * @internal
 */
export const fromConvexQueryError = (
  error: unknown,
): Option.Option<InvalidCursor> =>
  Match.value(error).pipe(
    Match.when(isConvexError, (convexError) =>
      Match.value(isInvalidCursorData(convexError.data)).pipe(
        Match.when(true, () =>
          Option.some(InvalidCursor.make({ cause: error })),
        ),
        Match.when(false, () => fromErrorMessage(convexError)),
        Match.exhaustive,
      ),
    ),
    Match.when(Match.instanceOf(globalThis.Error), fromErrorMessage),
    Match.when(Match.any, () => Option.none<InvalidCursor>()),
    Match.exhaustive,
  );

/**
 * Recognizes the error data attached to Convex's invalid-cursor error.
 *
 * @internal
 */
export const fromConvexErrorData = (
  errorData: unknown,
): Option.Option<InvalidCursor> =>
  Match.value(errorData).pipe(
    Match.when(isInvalidCursorData, (cause) =>
      Option.some(InvalidCursor.make({ cause })),
    ),
    Match.when(Match.any, () => Option.none<InvalidCursor>()),
    Match.exhaustive,
  );
