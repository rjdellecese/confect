import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

const PathInUseErrorTypeId = "~@confect/cli/PathInUseError/PathInUseError";

export class PathInUseError extends Schema.TaggedError<PathInUseError>()(
  "PathInUseError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  /**
   * Marks this value as a path in use error for runtime guards.
   */
  readonly [PathInUseErrorTypeId] = PathInUseErrorTypeId;

  /**
   * Returns `true` when the value is a `PathInUseError`.
   */
  static is(u: unknown): u is PathInUseError {
    return Predicate.hasProperty(u, PathInUseErrorTypeId);
  }

  override get message(): string {
    return `Could not remove ${this.path}: another program is still using it`;
  }
}
