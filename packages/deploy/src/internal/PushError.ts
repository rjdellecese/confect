import { Artifact } from "@confect/bundle";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const PreCommitStage = Schema.Literals(["evaluate", "start", "schema"]);
const Stage = Schema.Literals([...PreCommitStage.literals, "finish"]);

const InvalidTargetErrorTypeId =
  "~@confect/deploy/Deployment/InvalidTargetError";

/**
 * The deployment URL or redacted key is missing or unsafe.
 *
 * @category Errors
 */
export class InvalidTargetError extends Schema.TaggedError<InvalidTargetError>()(
  "InvalidTargetError",
  { field: Schema.Literals(["url", "adminKey"]) },
) {
  readonly [InvalidTargetErrorTypeId] = InvalidTargetErrorTypeId;
  static is(value: unknown): value is InvalidTargetError {
    return Predicate.hasProperty(value, InvalidTargetErrorTypeId);
  }
  override get message() {
    return `Invalid deployment ${this.field}`;
  }
}

const UnsupportedMountNameErrorTypeId =
  "~@confect/deploy/Deployment/UnsupportedMountNameError";

/**
 * The deployment client can't preserve a component mount named `__proto__`.
 * Rename the mount and rebuild the artifact. No upload was attempted.
 *
 * @category Errors
 */
export class UnsupportedMountNameError extends Schema.TaggedError<UnsupportedMountNameError>()(
  "UnsupportedMountNameError",
  { mountName: Schema.Literal("__proto__") },
) {
  readonly [UnsupportedMountNameErrorTypeId] = UnsupportedMountNameErrorTypeId;
  static is(value: unknown): value is UnsupportedMountNameError {
    return Predicate.hasProperty(value, UnsupportedMountNameErrorTypeId);
  }
  override get message() {
    return `Rename the unsupported component mount "${this.mountName}" before deploying`;
  }
}

const RequestRejectedErrorTypeId =
  "~@confect/deploy/Deployment/RequestRejectedError";

/**
 * The deployment refused a request. Only the stage and HTTP status are
 * retained.
 *
 * @category Errors
 */
export class RequestRejectedError extends Schema.TaggedError<RequestRejectedError>()(
  "RequestRejectedError",
  { stage: Stage, status: Schema.Int },
) {
  readonly [RequestRejectedErrorTypeId] = RequestRejectedErrorTypeId;
  static is(value: unknown): value is RequestRejectedError {
    return Predicate.hasProperty(value, RequestRejectedErrorTypeId);
  }
  override get message() {
    return `Deployment ${this.stage} rejected (HTTP ${this.status})`;
  }
}

const TransportErrorTypeId = "~@confect/deploy/Deployment/TransportError";

/**
 * The adapter couldn't exchange a request with the deployment before commit.
 *
 * @category Errors
 */
export class TransportError extends Schema.TaggedError<TransportError>()(
  "TransportError",
  { stage: PreCommitStage },
) {
  readonly [TransportErrorTypeId] = TransportErrorTypeId;
  static is(value: unknown): value is TransportError {
    return Predicate.hasProperty(value, TransportErrorTypeId);
  }
  override get message() {
    return `Deployment ${this.stage} request failed`;
  }
}

const InvalidResponseErrorTypeId =
  "~@confect/deploy/Deployment/InvalidResponseError";

/**
 * A response before commit didn't match the protocol or the submitted app.
 *
 * @category Errors
 */
export class InvalidResponseError extends Schema.TaggedError<InvalidResponseError>()(
  "InvalidResponseError",
  { stage: PreCommitStage },
) {
  readonly [InvalidResponseErrorTypeId] = InvalidResponseErrorTypeId;
  static is(value: unknown): value is InvalidResponseError {
    return Predicate.hasProperty(value, InvalidResponseErrorTypeId);
  }
  override get message() {
    return `Unexpected deployment ${this.stage} response`;
  }
}

const TimeoutErrorTypeId = "~@confect/deploy/Deployment/TimeoutError";

/**
 * The upload or schema wait exceeded its deadline before commit.
 *
 * @category Errors
 */
export class TimeoutError extends Schema.TaggedError<TimeoutError>()(
  "TimeoutError",
  { stage: PreCommitStage },
) {
  readonly [TimeoutErrorTypeId] = TimeoutErrorTypeId;
  static is(value: unknown): value is TimeoutError {
    return Predicate.hasProperty(value, TimeoutErrorTypeId);
  }
  override get message() {
    return `Deployment ${this.stage} timed out`;
  }
}

const SchemaValidationErrorTypeId =
  "~@confect/deploy/Deployment/SchemaValidationError";

/**
 * Existing data failed validation. Inspect the deployment's logs for details.
 *
 * @category Errors
 */
export class SchemaValidationError extends Schema.TaggedError<SchemaValidationError>()(
  "SchemaValidationError",
  {},
) {
  readonly [SchemaValidationErrorTypeId] = SchemaValidationErrorTypeId;
  static is(value: unknown): value is SchemaValidationError {
    return Predicate.hasProperty(value, SchemaValidationErrorTypeId);
  }
  override get message() {
    return `Schema validation failed; no commit attempted`;
  }
}

const InvalidatedErrorTypeId = "~@confect/deploy/Deployment/InvalidatedError";

/**
 * A competing change invalidated the staged push again after a fresh attempt.
 *
 * @category Errors
 */
export class InvalidatedError extends Schema.TaggedError<InvalidatedError>()(
  "InvalidatedError",
  { stage: Schema.Literals(["schema", "finish"]) },
) {
  readonly [InvalidatedErrorTypeId] = InvalidatedErrorTypeId;
  static is(value: unknown): value is InvalidatedError {
    return Predicate.hasProperty(value, InvalidatedErrorTypeId);
  }
  override get message() {
    return `Deployment invalidated during ${this.stage}; retry after other writers stop`;
  }
}

const UnknownCommitOutcomeErrorTypeId =
  "~@confect/deploy/Deployment/UnknownCommitOutcomeError";

/**
 * The commit might have succeeded. Check the target before pushing again.
 *
 * @category Errors
 */
export class UnknownCommitOutcomeError extends Schema.TaggedError<UnknownCommitOutcomeError>()(
  "UnknownCommitOutcomeError",
  { digest: Artifact.Digest },
) {
  readonly [UnknownCommitOutcomeErrorTypeId] = UnknownCommitOutcomeErrorTypeId;
  static is(value: unknown): value is UnknownCommitOutcomeError {
    return Predicate.hasProperty(value, UnknownCommitOutcomeErrorTypeId);
  }
  override get message() {
    return `Commit outcome unknown for ${this.digest}; check the deployment before retrying`;
  }
}
