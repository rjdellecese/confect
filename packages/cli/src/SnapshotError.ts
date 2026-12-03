import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

const SnapshotErrorTypeId = "~@confect/cli/SnapshotError/SnapshotError";

export class SnapshotError extends Schema.TaggedError<SnapshotError>()(
  "SnapshotError",
  {
    reason: Schema.Literals([
      "InvalidShape",
      "NoncanonicalPath",
      "DuplicateLeaf",
      "NoncanonicalFunctionNames",
      "InvalidContextReuse",
    ]),
    relativePath: Schema.String,
    pathSegments: Schema.Array(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  /**
   * Marks this value as a snapshot error for runtime guards.
   */
  readonly [SnapshotErrorTypeId] = SnapshotErrorTypeId;

  /**
   * Returns `true` when the value is a `SnapshotError`.
   */
  static is(u: unknown): u is SnapshotError {
    return Predicate.hasProperty(u, SnapshotErrorTypeId);
  }

  override get message(): string {
    return `Invalid generation snapshot (${this.reason}) at ${this.relativePath || "<snapshot>"}`;
  }
}
