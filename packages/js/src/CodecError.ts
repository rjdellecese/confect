import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";

const ArgsEncodingErrorTypeId = "~@confect/js/CodecError/ArgsEncodingError";

const ReturnsDecodingErrorTypeId =
  "~@confect/js/CodecError/ReturnsDecodingError";

const SchemaErrorJson = Schema.TaggedStruct("SchemaError", {
  message: Schema.String,
});

const SchemaErrorCause = Schema.instanceOf(Schema.SchemaError, {
  toCodecJson: () =>
    Schema.link<Schema.SchemaError>()(SchemaErrorJson, {
      decode: SchemaGetter.transform(
        ({ message }) =>
          new Schema.SchemaError(new SchemaIssue.InvalidValue({ message })),
      ),
      encode: SchemaGetter.transform((error) =>
        SchemaErrorJson.make({ message: error.message }),
      ),
    }),
});

/**
 * A function's arguments that its args schema could not encode. The client
 * fails with it before sending the request, so the function did not run.
 *
 * **Details**
 *
 * The arguments come from the caller, so this points at the call site: a value
 * the args schema accepts as a type but cannot encode. `cause` holds the
 * `Schema.SchemaError` with the path and the expected value. A JSON encoding of
 * the error keeps the cause's message and drops its issue tree.
 *
 * @category Errors
 *
 * @see {@link ReturnsDecodingError} for a result the client could not decode
 */
export class ArgsEncodingError extends Schema.TaggedError<ArgsEncodingError>()(
  "ArgsEncodingError",
  {
    /**
     * The Convex name of the function, such as `notes:list`.
     *
     * @category Errors
     */
    functionName: Schema.String,
    /**
     * The schema failure, with the path to the rejected value.
     *
     * @category Errors
     */
    cause: SchemaErrorCause,
  },
) {
  /**
   * Marks this value as an argument encoding error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ArgsEncodingErrorTypeId] = ArgsEncodingErrorTypeId;

  /**
   * Returns `true` when the value is an `ArgsEncodingError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/js` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ArgsEncodingError {
    return Predicate.hasProperty(u, ArgsEncodingErrorTypeId);
  }

  /**
   * Names the function, then repeats the schema failure from the next line so
   * that each of its issues starts a line.
   *
   * @category Getters
   */
  override get message(): string {
    return `Could not encode the arguments of ${this.functionName}:\n${this.cause.message}`;
  }
}

/**
 * A function's result that its returns schema could not decode. The function
 * ran, so a mutation or action may already have taken effect.
 *
 * **Details**
 *
 * The result comes from the deployed backend, so this usually means the backend
 * and the client disagree about the function's returns schema, for example when
 * a cached frontend bundle calls a newer deployment. `cause` holds the
 * `Schema.SchemaError` with the path and the expected value. A JSON encoding of
 * the error keeps the cause's message and drops its issue tree.
 *
 * @category Errors
 *
 * @see {@link ArgsEncodingError} for arguments the client could not encode
 */
export class ReturnsDecodingError extends Schema.TaggedError<ReturnsDecodingError>()(
  "ReturnsDecodingError",
  {
    /**
     * The Convex name of the function, such as `notes:list`.
     *
     * @category Errors
     */
    functionName: Schema.String,
    /**
     * The schema failure, with the path to the rejected value.
     *
     * @category Errors
     */
    cause: SchemaErrorCause,
  },
) {
  /**
   * Marks this value as a result decoding error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ReturnsDecodingErrorTypeId] = ReturnsDecodingErrorTypeId;

  /**
   * Returns `true` when the value is a `ReturnsDecodingError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/js` or another
   * realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ReturnsDecodingError {
    return Predicate.hasProperty(u, ReturnsDecodingErrorTypeId);
  }

  /**
   * Names the function, then repeats the schema failure from the next line so
   * that each of its issues starts a line.
   *
   * @category Getters
   */
  override get message(): string {
    return `Could not decode the result of ${this.functionName}:\n${this.cause.message}`;
  }
}
