import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

const BlobNotFoundErrorTypeId =
  "~@confect/server/BlobNotFoundError/BlobNotFoundError";

/**
 * Tagged failure of a storage operation that could not read a blob or its
 * download URL. The `id` identifies the requested storage object.
 *
 * **Gotchas**
 *
 * Deletion also fails with `BlobNotFoundError` for any Convex rejection, so
 * catching this tag after a delete does not prove the blob was missing.
 *
 * @category Errors
 */
export class BlobNotFoundError extends Schema.TaggedError<BlobNotFoundError>()(
  "BlobNotFoundError",
  {
    /**
     * Storage ID supplied to the operation that failed.
     *
     * @category Errors
     */
    id: Schema.String,
  },
) {
  /**
   * Marks this value as a missing blob error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [BlobNotFoundErrorTypeId] = BlobNotFoundErrorTypeId;

  /**
   * Returns `true` when the value is a `BlobNotFoundError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is BlobNotFoundError {
    return Predicate.hasProperty(u, BlobNotFoundErrorTypeId);
  }

  /**
   * Returns a message containing the requested storage ID.
   *
   * @category Getters
   */
  override get message(): string {
    return `File with ID '${this.id}' not found`;
  }
}
