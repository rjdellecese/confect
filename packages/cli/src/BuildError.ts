import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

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

const BatchEntryErrorTypeId = "~@confect/cli/BuildError/BatchEntryError";

/**
 * Ends a shared build early: `entry` is an entry point the shared build
 * reported an error in, and `error` is the failure of that entry's own build.
 * Remapped to a {@link BuildError} for `entry` by the caller that owns the
 * batch.
 */
export class BatchEntryError extends Schema.TaggedError<BatchEntryError>()(
  "BatchEntryError",
  {
    entry: Schema.String,
    error: BundlerError,
  },
) {
  /**
   * Marks this value as a batch entry error for runtime guards.
   */
  readonly [BatchEntryErrorTypeId] = BatchEntryErrorTypeId;

  /**
   * Returns `true` when the value is a `BatchEntryError`.
   */
  static is(u: unknown): u is BatchEntryError {
    return Predicate.hasProperty(u, BatchEntryErrorTypeId);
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

/**
 * Fails with the {@link BuildError} of the entry a shared build ended on.
 * `files` pairs each entry point with the name its caller reports it under.
 */
export const mapBatchEntryError =
  (files: ReadonlyArray<readonly [entry: string, file: string]>) =>
  <A, E, R>(effect: Effect.Effect<A, E | BatchEntryError, R>) =>
    Effect.catchIf(
      effect,
      (error): error is BatchEntryError => BatchEntryError.is(error),
      (error) =>
        Effect.fail(
          fromBundlerError(
            Option.match(
              Array.findFirst(files, ([entry]) => entry === error.entry),
              { onNone: () => error.entry, onSome: ([, file]) => file },
            ),
            error.error,
          ),
        ),
    );
