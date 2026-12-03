import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as Array from "effect/Array";

// --- Variants ---

const BundleFailedErrorTypeId = "~@confect/cli/BuildError/BundleFailedError";

export class BundleFailedError extends Schema.TaggedError<BundleFailedError>()(
  "BundleFailedError",
  {
    file: Schema.String,
    errors: Schema.Array(Schema.Unknown),
  },
) {
  /**
   * Marks this value as a failed bundle error for runtime guards.
   */
  readonly [BundleFailedErrorTypeId] = BundleFailedErrorTypeId;

  /**
   * Returns `true` when the value is a `BundleFailedError`.
   */
  static is(u: unknown): u is BundleFailedError {
    return Predicate.hasProperty(u, BundleFailedErrorTypeId);
  }
}

const ImportFailedErrorTypeId = "~@confect/cli/BuildError/ImportFailedError";

export class ImportFailedError extends Schema.TaggedError<ImportFailedError>()(
  "ImportFailedError",
  {
    file: Schema.String,
    cause: Schema.Unknown,
  },
) {
  /**
   * Marks this value as a failed import error for runtime guards.
   */
  readonly [ImportFailedErrorTypeId] = ImportFailedErrorTypeId;

  /**
   * Returns `true` when the value is an `ImportFailedError`.
   */
  static is(u: unknown): u is ImportFailedError {
    return Predicate.hasProperty(u, ImportFailedErrorTypeId);
  }
}

export const BuildError = Schema.Union([BundleFailedError, ImportFailedError]);
export type BuildError = typeof BuildError.Type;

export const isBuildError = (error: unknown): error is BuildError =>
  Schema.is(BuildError)(error);

// --- Bundler adapter ---

const BundlerErrorTypeId = "~@confect/cli/BuildError/BundlerError";

/**
 * Internal failure produced by the esbuild bundle/import pipeline. Always
 * remapped to a {@link BuildError} (which carries enough context for the CLI to
 * render it) before reaching a user-surface boundary.
 */
export class BundlerError extends Schema.TaggedError<BundlerError>()(
  "BundlerError",
  {
    cause: Schema.Unknown,
  },
) {
  /**
   * Marks this value as a bundler error for runtime guards.
   */
  readonly [BundlerErrorTypeId] = BundlerErrorTypeId;

  /**
   * Returns `true` when the value is a `BundlerError`.
   */
  static is(u: unknown): u is BundlerError {
    return Predicate.hasProperty(u, BundlerErrorTypeId);
  }
}

export const fromBundlerError = (
  file: string,
  error: BundlerError,
): BuildError =>
  Predicate.hasProperty(error.cause, "errors") &&
  Array.isArray(error.cause.errors)
    ? BundleFailedError.make({ file, errors: error.cause.errors })
    : ImportFailedError.make({ file, cause: error.cause });
