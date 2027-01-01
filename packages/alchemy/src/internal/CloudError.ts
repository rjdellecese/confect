import { DeployKeyName } from "@confect/platform";
import * as ResourceName from "./ResourceName";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const ConflictingDeploymentErrorTypeId =
  "~@confect/alchemy/Cloud/ConflictingDeploymentError";

/**
 * The same deployment name was declared for different projects or deployment
 * types in one namespace.
 *
 * @category Errors
 */
export class ConflictingDeploymentError extends Schema.TaggedError<ConflictingDeploymentError>()(
  "ConflictingDeploymentError",
  { resourceName: ResourceName.ResourceName },
) {
  readonly [ConflictingDeploymentErrorTypeId] =
    ConflictingDeploymentErrorTypeId;
  static is(value: unknown): value is ConflictingDeploymentError {
    return Predicate.hasProperty(value, ConflictingDeploymentErrorTypeId);
  }
  override get message() {
    return `Conflicting declarations for ${this.resourceName}; use one project and deployment type per logical ID`;
  }
}

const ManagementErrorTypeId = "~@confect/alchemy/Cloud/ManagementError";

/**
 * A management operation failed. The error omits the response body and
 * credentials. Inspect the account before retrying an interrupted creation.
 *
 * @category Errors
 */
export class ManagementError extends Schema.TaggedError<ManagementError>()(
  "ManagementError",
  { operation: Schema.String, reason: Schema.String },
) {
  readonly [ManagementErrorTypeId] = ManagementErrorTypeId;
  static is(value: unknown): value is ManagementError {
    return Predicate.hasProperty(value, ManagementErrorTypeId);
  }
  override get message() {
    return `Convex ${this.operation} failed (${this.reason})`;
  }
}

const IdentityErrorTypeId = "~@confect/alchemy/Cloud/IdentityError";

/**
 * A resource does not match its expected cloud identity. Confect refuses to
 * claim an existing name, switch teams or recreate missing durable data.
 *
 * @category Errors
 */
export class IdentityError extends Schema.TaggedError<IdentityError>()(
  "IdentityError",
  {
    field: Schema.Literals([
      "team",
      "project",
      "deployment",
      "project name",
      "deployment reference",
    ]),
  },
) {
  readonly [IdentityErrorTypeId] = IdentityErrorTypeId;
  static is(value: unknown): value is IdentityError {
    return Predicate.hasProperty(value, IdentityErrorTypeId);
  }
  override get message() {
    return `Cannot verify the Convex ${this.field}; check the deployment and stack state before retrying`;
  }
}

const IssuanceErrorTypeId = "~@confect/alchemy/Cloud/IssuanceError";

/**
 * Confect couldn't verify that Convex issued one short-lived, deploy-only
 * credential. No code was uploaded.
 *
 * @category Errors
 */
export class IssuanceError extends Schema.TaggedError<IssuanceError>()(
  "IssuanceError",
  { keyName: DeployKeyName.DeployKeyName },
) {
  readonly [IssuanceErrorTypeId] = IssuanceErrorTypeId;
  static is(value: unknown): value is IssuanceError {
    return Predicate.hasProperty(value, IssuanceErrorTypeId);
  }
  override get message() {
    return `Cannot verify issuance of ${this.keyName}; check temporary deploy keys before retrying`;
  }
}
