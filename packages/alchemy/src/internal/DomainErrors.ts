import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
const ProjectTeamChangeTypeId =
  "~@confect/alchemy/internal/DomainErrors/ProjectTeamChange";

/**
 * A `Convex.Project` whose `teamId` no longer matches the team that owns the
 * project. The resource refuses the change because it would move the project to
 * another team; declare a separate project instead.
 *
 * @category Errors
 */
export class ProjectTeamChange extends Schema.TaggedError<ProjectTeamChange>()(
  "ProjectTeamChange",
  {
    projectId: Schema.Int,
    teamId: Schema.Int,
    requestedTeamId: Schema.Int,
  },
) {
  /**
   * Marks this value as a `ProjectTeamChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ProjectTeamChangeTypeId] = ProjectTeamChangeTypeId;

  /**
   * Returns `true` when the value is a `ProjectTeamChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ProjectTeamChange {
    return Predicate.hasProperty(u, ProjectTeamChangeTypeId);
  }

  override get message() {
    return `Changing teamId would move the project to a different team.`;
  }
}

const AmbiguousProjectTypeId =
  "~@confect/alchemy/internal/DomainErrors/AmbiguousProject";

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
export class AmbiguousProject extends Schema.TaggedError<AmbiguousProject>()(
  "AmbiguousProject",
  {
    teamId: Schema.Int,
    projectName: Schema.String,
    projectIds: Schema.Array(Schema.Int),
  },
) {
  /**
   * Marks this value as an `AmbiguousProject` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AmbiguousProjectTypeId] = AmbiguousProjectTypeId;

  /**
   * Returns `true` when the value is an `AmbiguousProject`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AmbiguousProject {
    return Predicate.hasProperty(u, AmbiguousProjectTypeId);
  }

  override get message() {
    return `More than one project matches the requested name.`;
  }
}

const DeploymentIdentityChangeTypeId =
  "~@confect/alchemy/internal/DomainErrors/DeploymentIdentityChange";

/**
 * A `Convex.Deployment` whose requested `field` differs from the existing
 * deployment's `current` value in a way that would move or replace its data.
 * Create a separate deployment and plan a migration instead.
 *
 * @category Errors
 */
export class DeploymentIdentityChange extends Schema.TaggedError<DeploymentIdentityChange>()(
  "DeploymentIdentityChange",
  {
    deploymentName: Schema.String,
    field: Schema.String,
    current: Schema.String,
    requested: Schema.String,
  },
) {
  /**
   * Marks this value as a `DeploymentIdentityChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeploymentIdentityChangeTypeId] = DeploymentIdentityChangeTypeId;

  /**
   * Returns `true` when the value is a `DeploymentIdentityChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeploymentIdentityChange {
    return Predicate.hasProperty(u, DeploymentIdentityChangeTypeId);
  }

  override get message() {
    return `Cannot reconcile deployment: conflicting ${this.field}.`;
  }
}

const UnsupportedLocalDeploymentTypeId =
  "~@confect/alchemy/internal/DomainErrors/UnsupportedLocalDeployment";

/**
 * A `Convex.Deployment` that resolved to a local deployment. The resources
 * manage Convex cloud deployments only.
 *
 * @category Errors
 */
export class UnsupportedLocalDeployment extends Schema.TaggedError<UnsupportedLocalDeployment>()(
  "UnsupportedLocalDeployment",
  { deploymentName: Schema.String },
) {
  /**
   * Marks this value as an `UnsupportedLocalDeployment` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnsupportedLocalDeploymentTypeId] =
    UnsupportedLocalDeploymentTypeId;

  /**
   * Returns `true` when the value is an `UnsupportedLocalDeployment`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnsupportedLocalDeployment {
    return Predicate.hasProperty(u, UnsupportedLocalDeploymentTypeId);
  }

  override get message() {
    return `Local deployments are not supported.`;
  }
}

const AmbiguousDeploymentTypeId =
  "~@confect/alchemy/internal/DomainErrors/AmbiguousDeployment";

/**
 * A `Convex.Deployment` lookup by reference that matched more than one
 * deployment in the project.
 *
 * @category Errors
 */
export class AmbiguousDeployment extends Schema.TaggedError<AmbiguousDeployment>()(
  "AmbiguousDeployment",
  {
    projectId: Schema.Int,
    reference: Schema.String,
  },
) {
  /**
   * Marks this value as an `AmbiguousDeployment` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AmbiguousDeploymentTypeId] = AmbiguousDeploymentTypeId;

  /**
   * Returns `true` when the value is an `AmbiguousDeployment`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AmbiguousDeployment {
    return Predicate.hasProperty(u, AmbiguousDeploymentTypeId);
  }

  override get message() {
    return `More than one deployment matches the requested reference.`;
  }
}

const DeployKeyRecoveryRequiredTypeId =
  "~@confect/alchemy/internal/DomainErrors/DeployKeyRecoveryRequired";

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
export class DeployKeyRecoveryRequired extends Schema.TaggedError<DeployKeyRecoveryRequired>()(
  "DeployKeyRecoveryRequired",
  {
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
  },
) {
  /**
   * Marks this value as a `DeployKeyRecoveryRequired` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeployKeyRecoveryRequiredTypeId] = DeployKeyRecoveryRequiredTypeId;

  /**
   * Returns `true` when the value is a `DeployKeyRecoveryRequired`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeployKeyRecoveryRequired {
    return Predicate.hasProperty(u, DeployKeyRecoveryRequiredTypeId);
  }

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

const DeployKeyChangeRequiresNewResourceTypeId =
  "~@confect/alchemy/internal/DomainErrors/DeployKeyChangeRequiresNewResource";

/**
 * A `Convex.DeployKey` whose `deploymentName`, `name`, or `allowedActions`
 * changed after the key was issued. Convex cannot edit an issued key; declare a
 * separate `Convex.DeployKey` for the new settings.
 *
 * @category Errors
 */
export class DeployKeyChangeRequiresNewResource extends Schema.TaggedError<DeployKeyChangeRequiresNewResource>()(
  "DeployKeyChangeRequiresNewResource",
  {
    deploymentName: Schema.String,
    keyId: Schema.Int,
    field: Schema.String,
  },
) {
  /**
   * Marks this value as a `DeployKeyChangeRequiresNewResource` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [DeployKeyChangeRequiresNewResourceTypeId] =
    DeployKeyChangeRequiresNewResourceTypeId;

  /**
   * Returns `true` when the value is a `DeployKeyChangeRequiresNewResource`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeployKeyChangeRequiresNewResource {
    return Predicate.hasProperty(u, DeployKeyChangeRequiresNewResourceTypeId);
  }

  override get message() {
    return `Changing deploy-key ${this.field} requires a separate resource.`;
  }
}

const ConflictingEnvironmentNamesTypeId =
  "~@confect/alchemy/internal/DomainErrors/ConflictingEnvironmentNames";

/**
 * An environment map that declares both `Type` and `FQN`. Alchemy would read
 * such a map as a reference to another resource, so declare the two names on
 * separate `Convex.EnvironmentVariables` resources.
 *
 * @category Errors
 */
export class ConflictingEnvironmentNames extends Schema.TaggedError<ConflictingEnvironmentNames>()(
  "ConflictingEnvironmentNames",
  {
    names: Schema.Tuple([Schema.Literal("Type"), Schema.Literal("FQN")]),
  },
) {
  /**
   * Marks this value as a `ConflictingEnvironmentNames` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ConflictingEnvironmentNamesTypeId] =
    ConflictingEnvironmentNamesTypeId;

  /**
   * Returns `true` when the value is a `ConflictingEnvironmentNames`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ConflictingEnvironmentNames {
    return Predicate.hasProperty(u, ConflictingEnvironmentNamesTypeId);
  }

  override get message() {
    return `Declare Type and FQN on separate environment resources.`;
  }
}

const ReservedEnvironmentVariableNameTypeId =
  "~@confect/alchemy/internal/DomainErrors/ReservedEnvironmentVariableName";

/**
 * An environment map that declares `__proto__`, `__redacted__`, `__date__`, or
 * `__bytes__`, which Alchemy cannot preserve as a key in its state. Manage that
 * name directly in Convex or with a `Convex.AuthoritativeEnvironmentVariable`.
 *
 * @category Errors
 */
export class ReservedEnvironmentVariableName extends Schema.TaggedError<ReservedEnvironmentVariableName>()(
  "ReservedEnvironmentVariableName",
  { variableName: Schema.String },
) {
  /**
   * Marks this value as a `ReservedEnvironmentVariableName` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ReservedEnvironmentVariableNameTypeId] =
    ReservedEnvironmentVariableNameTypeId;

  /**
   * Returns `true` when the value is a `ReservedEnvironmentVariableName`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ReservedEnvironmentVariableName {
    return Predicate.hasProperty(u, ReservedEnvironmentVariableNameTypeId);
  }

  override get message() {
    return `Cannot manage environment variables: unsafe state key.`;
  }
}

const UnreadableEnvironmentVariableTypeId =
  "~@confect/alchemy/internal/DomainErrors/UnreadableEnvironmentVariable";

/**
 * An environment map with a requested or managed name that the Convex list API
 * did not return. The variable may be absent or a hidden secret, so the
 * resource refuses the whole map. To overwrite the name either way, use a
 * `Convex.AuthoritativeEnvironmentVariable`.
 *
 * @category Errors
 */
export class UnreadableEnvironmentVariable extends Schema.TaggedError<UnreadableEnvironmentVariable>()(
  "UnreadableEnvironmentVariable",
  { variableName: Schema.String },
) {
  /**
   * Marks this value as an `UnreadableEnvironmentVariable` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnreadableEnvironmentVariableTypeId] =
    UnreadableEnvironmentVariableTypeId;

  /**
   * Returns `true` when the value is an `UnreadableEnvironmentVariable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnreadableEnvironmentVariable {
    return Predicate.hasProperty(u, UnreadableEnvironmentVariableTypeId);
  }

  override get message() {
    return `Cannot manage environment variables: unreadable name.`;
  }
}

const UnresolvedEnvironmentVariableNamesTypeId =
  "~@confect/alchemy/internal/DomainErrors/UnresolvedEnvironmentVariableNames";

/**
 * A `Convex.EnvironmentVariables` declaration whose `variables` map is not a
 * plain object, for example an `Output` or an Effect. The resource checks the
 * names when it is declared, so resolve the map in the stack first.
 *
 * @category Errors
 */
export class UnresolvedEnvironmentVariableNames extends Schema.TaggedError<UnresolvedEnvironmentVariableNames>()(
  "UnresolvedEnvironmentVariableNames",
  {},
) {
  /**
   * Marks this value as an `UnresolvedEnvironmentVariableNames` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [UnresolvedEnvironmentVariableNamesTypeId] =
    UnresolvedEnvironmentVariableNamesTypeId;

  /**
   * Returns `true` when the value is an `UnresolvedEnvironmentVariableNames`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnresolvedEnvironmentVariableNames {
    return Predicate.hasProperty(u, UnresolvedEnvironmentVariableNamesTypeId);
  }

  override get message() {
    return `Environment variable names must be known when declaring the resource.`;
  }
}

const EnvironmentTargetChangeTypeId =
  "~@confect/alchemy/internal/DomainErrors/EnvironmentTargetChange";

/**
 * A `Convex.EnvironmentVariables` resource whose deployment URL changed. Moving
 * it would strand the original values on the previous deployment; declare a
 * separate resource for the new target.
 *
 * @category Errors
 */
export class EnvironmentTargetChange extends Schema.TaggedError<EnvironmentTargetChange>()(
  "EnvironmentTargetChange",
  { url: Schema.String },
) {
  /**
   * Marks this value as an `EnvironmentTargetChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentTargetChangeTypeId] = EnvironmentTargetChangeTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentTargetChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvironmentTargetChange {
    return Predicate.hasProperty(u, EnvironmentTargetChangeTypeId);
  }

  override get message() {
    return `A change of environment target requires a separate resource.`;
  }
}

const AuthoritativeEnvironmentVariableIdentityChangeTypeId =
  "~@confect/alchemy/internal/DomainErrors/AuthoritativeEnvironmentVariableIdentityChange";

/**
 * A `Convex.AuthoritativeEnvironmentVariable` whose `name` or deployment URL
 * changed. Declare a separate resource for the new name or target.
 *
 * @category Errors
 */
export class AuthoritativeEnvironmentVariableIdentityChange extends Schema.TaggedError<AuthoritativeEnvironmentVariableIdentityChange>()(
  "AuthoritativeEnvironmentVariableIdentityChange",
  {
    field: Schema.Literals(["name", "url"]),
  },
) {
  /**
   * Marks this value as an `AuthoritativeEnvironmentVariableIdentityChange` for
   * runtime guards.
   *
   * @category Type IDs
   */
  readonly [AuthoritativeEnvironmentVariableIdentityChangeTypeId] =
    AuthoritativeEnvironmentVariableIdentityChangeTypeId;

  /**
   * Returns `true` when the value is an
   * `AuthoritativeEnvironmentVariableIdentityChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AuthoritativeEnvironmentVariableIdentityChange {
    return Predicate.hasProperty(
      u,
      AuthoritativeEnvironmentVariableIdentityChangeTypeId,
    );
  }

  override get message() {
    return `A change of variable ${this.field} requires a separate resource.`;
  }
}
