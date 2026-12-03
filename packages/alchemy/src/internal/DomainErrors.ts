import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
/**
 * A `Convex.Project` whose `teamId` no longer matches the team that owns the
 * project. The resource refuses the change because it would move the project to
 * another team; declare a separate project instead.
 *
 * @category Errors
 */
export class ProjectTeamChange extends Schema.TaggedError<
  ProjectTeamChange,
  { readonly brand: unique symbol }
>()("ProjectTeamChange", {
  projectId: Schema.Int,
  teamId: Schema.Int,
  requestedTeamId: Schema.Int,
}) {
  override get message() {
    return `Changing teamId would move the project to a different team.`;
  }
}

/**
 * A `Convex.Project` lookup by name that matched more than one project in the
 * team.
 *
 * **Gotchas**
 *
 * Discovery stops at the second match, so `projectIds` holds two matching
 * projects and not necessarily every project with that name.
 *
 * @category Errors
 */
export class AmbiguousProject extends Schema.TaggedError<
  AmbiguousProject,
  { readonly brand: unique symbol }
>()("AmbiguousProject", {
  teamId: Schema.Int,
  projectName: Schema.String,
  projectIds: Schema.Array(Schema.Int),
}) {
  override get message() {
    return `More than one project matches the requested name.`;
  }
}

/**
 * A `Convex.Deployment` whose requested `field` differs from the existing
 * deployment's `current` value in a way that would move or replace its data.
 * Create a separate deployment and plan a migration instead.
 *
 * @category Errors
 */
export class DeploymentIdentityChange extends Schema.TaggedError<
  DeploymentIdentityChange,
  { readonly brand: unique symbol }
>()("DeploymentIdentityChange", {
  deploymentName: Schema.String,
  field: Schema.String,
  current: Schema.String,
  requested: Schema.String,
}) {
  override get message() {
    return `Cannot reconcile deployment: conflicting ${this.field}.`;
  }
}

/**
 * A `Convex.Deployment` that resolved to a local deployment. The resources
 * manage Convex cloud deployments only.
 *
 * @category Errors
 */
export class UnsupportedLocalDeployment extends Schema.TaggedError<
  UnsupportedLocalDeployment,
  { readonly brand: unique symbol }
>()("UnsupportedLocalDeployment", { deploymentName: Schema.String }) {
  override get message() {
    return `Local deployments are not supported.`;
  }
}

/**
 * A `Convex.Deployment` lookup by reference that matched more than one
 * deployment in the project.
 *
 * @category Errors
 */
export class AmbiguousDeployment extends Schema.TaggedError<
  AmbiguousDeployment,
  { readonly brand: unique symbol }
>()("AmbiguousDeployment", {
  projectId: Schema.Int,
  reference: Schema.String,
}) {
  override get message() {
    return `More than one deployment matches the requested reference.`;
  }
}

/**
 * A `Convex.DeployKey` that the resource cannot safely create, verify, or
 * revoke without a person's decision. The resource never rotates the credential
 * on its own.
 *
 * **Details**
 *
 * Use `reason` and the matching `keyIds` to decide what to do:
 *
 * - `"missing saved secret"`: restore the protected state, or provision a
 *   replacement.
 * - `"key not found"`: verify the deployment and key ID before provisioning a
 *   replacement.
 * - `"key name already exists"`: restore the state that owns the key, or choose
 *   another name.
 * - `"issuance uncertain"`: Convex may have issued a key whose secret was never
 *   saved. Inspect the deployment's keys and revoke the untracked one before
 *   retrying.
 * - `"unverifiable issuance metadata"`: the key list did not identify the new key
 *   unambiguously. Check for keys with a matching name.
 * - `"issued permissions differ"`: the new key lacks the requested actions. Check
 *   the request and the issuing token's permissions.
 *
 * @category Errors
 */
export class DeployKeyRecoveryRequired extends Schema.TaggedError<
  DeployKeyRecoveryRequired,
  { readonly brand: unique symbol }
>()("DeployKeyRecoveryRequired", {
  deploymentName: Schema.String,
  keyName: Schema.String,
  keyIds: Schema.Array(Schema.Int),
  reason: Schema.Literals([
    "missing saved secret",
    "key not found",
    "key name already exists",
    "issuance uncertain",
    "unverifiable issuance metadata",
    "issued permissions differ",
  ]),
}) {
  override get message(): string {
    return Match.value(this.reason).pipe(
      Match.literalsExhaustive({
        "missing saved secret": () =>
          "Cannot recover the deploy key: missing saved secret. Restore its protected state or provision a replacement.",
        "key not found": () =>
          "Tracked deploy key not found in Convex. Verify the deployment and key ID before provisioning a replacement.",
        "key name already exists": () =>
          "A matching deploy-key name already exists. Restore its protected state to manage it, or choose a different name for a new key.",
        "issuance uncertain": () =>
          "Convex may have issued a deploy key before its secret was saved. Check the deployment's keys and restore the state or revoke the untracked key before provisioning a replacement.",
        "unverifiable issuance metadata": () =>
          "The key list did not identify the newly issued deploy key unambiguously. Check for matching key names before retrying.",
        "issued permissions differ": () =>
          "The newly issued deploy key did not have the requested permissions. Verify the requested actions and the issuing token's permissions before retrying.",
      }),
    );
  }
}

/**
 * A `Convex.DeployKey` whose `deploymentName`, `name`, or `allowedActions`
 * changed after the key was issued. Convex cannot edit an issued key; declare a
 * separate `Convex.DeployKey` for the new settings.
 *
 * @category Errors
 */
export class DeployKeyChangeRequiresNewResource extends Schema.TaggedError<
  DeployKeyChangeRequiresNewResource,
  { readonly brand: unique symbol }
>()("DeployKeyChangeRequiresNewResource", {
  deploymentName: Schema.String,
  keyId: Schema.Int,
  field: Schema.String,
}) {
  override get message() {
    return `Changing deploy-key ${this.field} requires a separate resource.`;
  }
}

/**
 * An environment map that declares both `Type` and `FQN`. Alchemy would read
 * such a map as a reference to another resource, so declare the two names on
 * separate `Convex.EnvironmentVariables` resources.
 *
 * @category Errors
 */
export class ConflictingEnvironmentNames extends Schema.TaggedError<
  ConflictingEnvironmentNames,
  { readonly brand: unique symbol }
>()("ConflictingEnvironmentNames", {
  names: Schema.Tuple([Schema.Literal("Type"), Schema.Literal("FQN")]),
}) {
  override get message() {
    return `Declare Type and FQN on separate environment resources.`;
  }
}

/**
 * An environment map that declares `__proto__`, `__redacted__`, `__date__`, or
 * `__bytes__`, which Alchemy cannot preserve as a key in its state. Manage that
 * name directly in Convex or with a `Convex.AuthoritativeEnvironmentVariable`.
 *
 * @category Errors
 */
export class ReservedEnvironmentVariableName extends Schema.TaggedError<
  ReservedEnvironmentVariableName,
  { readonly brand: unique symbol }
>()("ReservedEnvironmentVariableName", { variableName: Schema.String }) {
  override get message() {
    return `Cannot manage environment variables: unsafe state key.`;
  }
}

/**
 * An environment map with a requested or managed name that the Convex list API
 * did not return. The variable may be absent or a hidden secret, so the
 * resource refuses the whole map. To overwrite the name either way, use a
 * `Convex.AuthoritativeEnvironmentVariable`.
 *
 * @category Errors
 */
export class UnreadableEnvironmentVariable extends Schema.TaggedError<
  UnreadableEnvironmentVariable,
  { readonly brand: unique symbol }
>()("UnreadableEnvironmentVariable", { variableName: Schema.String }) {
  override get message() {
    return `Cannot manage environment variables: unreadable name.`;
  }
}

/**
 * A `Convex.EnvironmentVariables` declaration whose `variables` map is not a
 * plain object, for example an `Output` or an Effect. The resource checks the
 * names when it is declared, so resolve the map in the stack first.
 *
 * @category Errors
 */
export class UnresolvedEnvironmentVariableNames extends Schema.TaggedError<
  UnresolvedEnvironmentVariableNames,
  { readonly brand: unique symbol }
>()("UnresolvedEnvironmentVariableNames", {}) {
  override get message() {
    return `Environment variable names must be known when declaring the resource.`;
  }
}

/**
 * A `Convex.EnvironmentVariables` resource whose deployment URL changed. Moving
 * it would strand the original values on the previous deployment; declare a
 * separate resource for the new target.
 *
 * @category Errors
 */
export class EnvironmentTargetChange extends Schema.TaggedError<
  EnvironmentTargetChange,
  { readonly brand: unique symbol }
>()("EnvironmentTargetChange", { url: Schema.String }) {
  override get message() {
    return `A change of environment target requires a separate resource.`;
  }
}

/**
 * A `Convex.AuthoritativeEnvironmentVariable` whose `name` or deployment URL
 * changed. Declare a separate resource for the new name or target.
 *
 * @category Errors
 */
export class AuthoritativeEnvironmentVariableIdentityChange extends Schema.TaggedError<
  AuthoritativeEnvironmentVariableIdentityChange,
  { readonly brand: unique symbol }
>()("AuthoritativeEnvironmentVariableIdentityChange", {
  field: Schema.Literals(["name", "url"]),
}) {
  override get message() {
    return `A change of variable ${this.field} requires a separate resource.`;
  }
}
