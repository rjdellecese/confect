import type {
  AccessTokenId,
  DeploymentName,
  DeploymentReference,
  ManagementApi,
  ProjectId,
  ProjectSlug,
  TeamId,
} from "@confect/platform";
import { ProviderCollection } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import type { PropsInput } from "alchemy/Input";
import * as Effect from "effect/Effect";
import * as Effectable from "effect/Effectable";
import { declarationNames } from "./VariableNames.js";
import { UnresolvedEnvironmentVariableNames } from "./DomainErrors.js";
import type * as Redacted from "effect/Redacted";

/**
 * Service tag for the collection of Convex resource providers. Every resource
 * in this package requires it, and `Convex.providers()` supplies it to a
 * stack.
 *
 * @category Tags
 */
export class Providers extends ProviderCollection<Providers>()(
  "@confect/alchemy/Providers",
) {}

/**
 * Desired state of a `Convex.Project`.
 *
 * @category Models
 */
export interface ProjectProps {
  /**
   * The team that owns the project. Changing it fails with `ProjectTeamChange`,
   * because the resource never moves a project to another team.
   *
   * @category Models
   */
  readonly teamId: TeamId.TeamId;
  /**
   * The project's name in the Convex dashboard. When omitted, the resource
   * generates a stable name that starts with `alchemy-project-`. Changing it
   * renames the project.
   *
   * @category Models
   */
  readonly name?: string;
}
/**
 * Observed state of a `Convex.Project`.
 *
 * @category Models
 */
export interface ProjectAttributes {
  /**
   * The project's ID. Pass it to a `Convex.Deployment` as `projectId`.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The team that owns the project.
   *
   * @category Models
   */
  readonly teamId: TeamId.TeamId;
  /**
   * The project's current name.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The name this resource applied. A later deploy restores it if the project
   * was renamed outside the stack.
   *
   * @category Models
   */
  readonly managedName?: string;
  /**
   * The project's slug in Convex dashboard URLs.
   *
   * @category Models
   */
  readonly slug: ProjectSlug.ProjectSlug;
}
/**
 * Desired state of a `Convex.Deployment`.
 *
 * **Gotchas**
 *
 * Changing `projectId`, `type`, or `region` after the deployment exists fails
 * with `DeploymentIdentityChange`, because each change would move or replace
 * the deployment's data.
 *
 * @category Models
 */
export interface DeploymentProps {
  /**
   * The project that contains the deployment, usually a `Convex.Project`'s
   * `projectId`.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The deployment type, such as `"prod"` or `"dev"`.
   *
   * @category Models
   */
  readonly type: ManagementApi.CreateDeploymentType;
  /**
   * An identifier that is unique among the project's deployments. When omitted,
   * the resource generates a stable reference that starts with
   * `alchemy-deployment-`. Changing it updates the deployment's reference in
   * place.
   *
   * @category Models
   */
  readonly reference?: string;
  /**
   * The region to create the deployment in. When omitted, Convex selects the
   * region.
   *
   * @category Models
   */
  readonly region?: ManagementApi.RegionName;
}
/**
 * Observed state of a `Convex.Deployment`.
 *
 * @category Models
 */
export interface DeploymentAttributes {
  /**
   * The project that contains the deployment.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The deployment's name, such as `happy-animal-123`.
   *
   * @category Models
   */
  readonly name: DeploymentName.DeploymentName;
  /**
   * The deployment's current reference.
   *
   * @category Models
   */
  readonly reference: DeploymentReference.DeploymentReference;
  /**
   * The reference this resource applied. A later deploy restores it if the
   * reference was changed outside the stack.
   *
   * @category Models
   */
  readonly managedReference?: string;
  /**
   * The deployment type.
   *
   * @category Models
   */
  readonly type: ManagementApi.CreateDeploymentType;
  /**
   * The deployment's Convex cloud URL, such as
   * `https://happy-animal-123.convex.cloud`.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * The region that hosts the deployment.
   *
   * @category Models
   */
  readonly region: ManagementApi.RegionName;
}
/**
 * Desired state of a `Convex.DeployKey`.
 *
 * **Gotchas**
 *
 * Convex cannot edit an issued key. Changing any property after the key exists
 * fails with `DeployKeyChangeRequiresNewResource`; declare another
 * `Convex.DeployKey` instead.
 *
 * @category Models
 */
export interface DeployKeyProps {
  /**
   * The name of the deployment the key grants access to.
   *
   * @category Models
   */
  readonly deploymentName: DeploymentName.DeploymentName;
  /**
   * The key's name in Convex. When omitted, the resource generates a stable
   * name that starts with `alchemy-key-`. Convex can append a ` (<uuid>)`
   * suffix to keep the name unique.
   *
   * @category Models
   */
  readonly name?: string;
  /**
   * The actions the key permits, such as `"deployment:deploy"`. When omitted,
   * Convex applies its default permissions. An empty list is rejected.
   *
   * @category Models
   */
  readonly allowedActions?: ReadonlyArray<
    NonNullable<
      ManagementApi.PlatformCreateDeployKeyArgs["allowedActions"]
    >[number]
  >;
}
/**
 * Observed state of a `Convex.DeployKey`.
 *
 * @category Models
 */
export interface DeployKeyAttributes {
  /**
   * The name of the deployment the key grants access to.
   *
   * @category Models
   */
  readonly deploymentName: DeploymentName.DeploymentName;
  /**
   * The key's stable ID in Convex.
   *
   * @category Models
   */
  readonly keyId: AccessTokenId.AccessTokenId;
  /**
   * The key's name in Convex, including any suffix Convex appended.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The issued deploy key. Convex returns it only once, so Alchemy persists it
   * in the stack's state.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The actions Convex granted the key.
   *
   * @category Models
   */
  readonly allowedActions: ReadonlyArray<string>;
}
/**
 * A command that `Convex.Code` runs in its `cwd` before pushing, such as a code
 * generator.
 *
 * **Details**
 *
 * The commands `confect` and `convex` resolve to the `@confect/cli` and
 * `convex` packages installed in the backend workspace. Any other command is
 * looked up on `PATH`. The command runs with a minimal environment that
 * excludes the deploy key, and its output is discarded.
 *
 * @category Models
 */
export interface PrepareCommand {
  /**
   * The executable to run.
   *
   * @category Models
   */
  readonly command: string;
  /**
   * The command's arguments, passed without a shell.
   *
   * @category Models
   */
  readonly args: ReadonlyArray<string>;
}
/**
 * Desired state of a `Convex.Code` push.
 *
 * @category Models
 */
export interface CodeProps {
  /**
   * The target deployment's name and Convex cloud URL, which must refer to the
   * same deployment.
   *
   * @category Models
   */
  readonly deployment: { readonly name: string; readonly url: string };
  /**
   * A deploy key issued for this deployment. A project-level preview key is
   * rejected because the deployment must already exist.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The backend workspace directory, where the `convex` package is installed.
   *
   * @category Models
   *
   * @default "."
   */
  readonly cwd?: string;
  /**
   * A command to run before the push. A failing command prevents the push.
   *
   * @category Models
   */
  readonly prepare?: PrepareCommand;
}
/**
 * Observed state of a `Convex.Code` push.
 *
 * @category Models
 */
export interface CodeAttributes {
  /**
   * The name of the deployment that received the push.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The Convex cloud URL of the deployment that received the push. Pass it to a
   * resource that must wait for the push.
   *
   * @category Models
   */
  readonly url: string;
}
/**
 * Desired state of a `Convex.EnvironmentVariables` map.
 *
 * @category Models
 */
export interface EnvironmentVariablesProps {
  /**
   * The deployment's name. When given, it must match the deployment in `url`.
   *
   * @category Models
   */
  readonly deploymentName?: string;
  /**
   * The deployment's Convex cloud URL. Changing it fails with
   * `EnvironmentTargetChange`.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * A deploy key that permits both `deployment:env:view` and
   * `deployment:env:write`.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The values to apply, by variable name. The names must be literal keys known
   * when the resource is declared; a value may be `Redacted`.
   *
   * @category Models
   */
  readonly variables: Readonly<
    Record<string, string | Redacted.Redacted<string>>
  >;
}
/**
 * Observed state of a `Convex.EnvironmentVariables` map.
 *
 * @category Models
 */
export interface EnvironmentVariablesAttributes {
  /**
   * The deployment's Convex cloud URL. Pass it to a resource that must wait for
   * the values.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * The deploy key that later restores the original values.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The variable names the resource currently manages.
   *
   * @category Models
   */
  readonly ownedNames: ReadonlyArray<string>;
  /**
   * The values the resource applied.
   *
   * @category Models
   */
  readonly variables: Readonly<Record<string, Redacted.Redacted<string>>>;
  /**
   * The values the managed names held before the resource adopted them. The
   * resource writes them back when a name is released.
   *
   * @category Models
   */
  readonly originals: Readonly<Record<string, Redacted.Redacted<string>>>;
}
/**
 * Desired state of a `Convex.AuthoritativeEnvironmentVariable`.
 *
 * @category Models
 */
export interface AuthoritativeEnvironmentVariableProps {
  /**
   * The target deployment's name and Convex cloud URL. Changing the URL fails
   * with `AuthoritativeEnvironmentVariableIdentityChange`.
   *
   * @category Models
   */
  readonly deployment: { readonly name: string; readonly url: string };
  /**
   * A deploy key that permits `deployment:env:write`.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The variable's name. Changing it fails with
   * `AuthoritativeEnvironmentVariableIdentityChange`.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The value to write on every deploy. Passing a `Redacted` value keeps it out
   * of logs but does not make the variable write-only in Convex.
   *
   * @category Models
   */
  readonly value: string | Redacted.Redacted<string>;
}
/**
 * Observed state of a `Convex.AuthoritativeEnvironmentVariable`.
 *
 * @category Models
 */
export interface AuthoritativeEnvironmentVariableAttributes {
  /**
   * The variable's name.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The deployment's Convex cloud URL. Pass it to a resource that must wait for
   * the write.
   *
   * @category Models
   */
  readonly url: string;
}
/**
 * A Convex project managed by a stack, with {@link ProjectProps} as its input
 * and {@link ProjectAttributes} as its output.
 *
 * @category Resources
 */
export type Project = Resource<
  "Convex.Project",
  ProjectProps,
  ProjectAttributes,
  never,
  Providers
>;
/**
 * Declares a Convex project in a team.
 *
 * **Details**
 *
 * The first deploy creates the project. When the team already has a project
 * with the requested name, the resource manages it only with Alchemy adoption,
 * such as `adopt(true)` or `--adopt`. Removing the resource keeps the project
 * in Convex by default.
 *
 * **Gotchas**
 *
 * - With `RemovalPolicy.destroy()`, removing the resource deletes the project,
 *   its deployments, and their data.
 * - Two projects with the requested name fail with `AmbiguousProject`.
 * - One stack should own each project. For a project shared by several stages,
 *   pass its ID to each stage's deployment.
 *
 * @category Resources
 */
export const Project = Resource<Project>("Convex.Project", {
  defaultRemovalPolicy: "retain",
});
/**
 * A Convex cloud deployment managed by a stack, with {@link DeploymentProps} as
 * its input and {@link DeploymentAttributes} as its output.
 *
 * @category Resources
 */
export type Deployment = Resource<
  "Convex.Deployment",
  DeploymentProps,
  DeploymentAttributes,
  never,
  Providers
>;
/**
 * Declares a Convex cloud deployment in a project.
 *
 * **Details**
 *
 * The first deploy creates the deployment. When the project already has a
 * deployment with the requested reference, the resource manages it only with
 * Alchemy adoption. Removing the resource keeps the deployment in Convex by
 * default.
 *
 * **Gotchas**
 *
 * - With `RemovalPolicy.destroy()`, removing the resource deletes the deployment
 *   and all of its data and files.
 * - Two deployments with the requested reference fail with `AmbiguousDeployment`,
 *   and a local deployment fails with `UnsupportedLocalDeployment`.
 *
 * **Example** (Provisioning a project, deployment, and deploy key)
 *
 * ```ts
 * import { Convex, TeamId } from "@confect/alchemy";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 *
 * const infrastructure = Effect.gen(function* () {
 *   const project = yield* Convex.Project("Project", {
 *     teamId: yield* Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID"),
 *     name: "notes-production",
 *   });
 *   const deployment = yield* Convex.Deployment("Deployment", {
 *     projectId: project.projectId,
 *     type: "prod",
 *     reference: "notes-production",
 *   });
 *   const key = yield* Convex.DeployKey("DeployKey", {
 *     deploymentName: deployment.name,
 *     allowedActions: ["deployment:deploy", "deployment:env:write"],
 *   });
 *   return { deployment, key };
 * });
 * ```
 *
 * @category Resources
 */
export const Deployment = Resource<Deployment>("Convex.Deployment", {
  defaultRemovalPolicy: "retain",
});
/**
 * A deploy key issued for one deployment and managed by a stack, with
 * {@link DeployKeyProps} as its input and {@link DeployKeyAttributes} as its
 * output.
 *
 * @category Resources
 */
export type DeployKey = Resource<
  "Convex.DeployKey",
  DeployKeyProps,
  DeployKeyAttributes,
  never,
  Providers
>;
/**
 * Declares a deploy key for a deployment and exposes it as the `Redacted`
 * `deployKey` attribute.
 *
 * **Details**
 *
 * The first deploy issues the key. Removing the resource revokes it.
 *
 * **Gotchas**
 *
 * - Convex returns a key only when it is issued, so the key lives in Alchemy
 *   state. Protect that state and never return the key as a stack output.
 * - The resource never rotates a key silently. When it cannot prove which key it
 *   owns, the deploy fails with `DeployKeyRecoveryRequired`, whose `reason`
 *   says what to check.
 *
 * @category Resources
 */
export const DeployKey = Resource<DeployKey>("Convex.DeployKey");
/**
 * A code push to one deployment, with {@link CodeProps} as its input and
 * {@link CodeAttributes} as its output.
 *
 * @category Resources
 */
export type Code = Resource<
  "Convex.Code",
  CodeProps,
  CodeAttributes,
  never,
  Providers
>;
/**
 * Declares a push of a plain Convex backend: runs the optional `prepare`
 * command, then `convex deploy` from `cwd`.
 *
 * **When to use**
 *
 * Use for a Convex application without Confect codegen. For a Confect backend,
 * use `Confect.Backend`.
 *
 * **Details**
 *
 * The push uses the `convex` package installed in the backend workspace and
 * selects its target from the deploy key, independently of the workspace's
 * environment files. A failed command reports its phase and exit status; its
 * output is suppressed so that it cannot leak credentials.
 *
 * **Gotchas**
 *
 * - The code is pushed on every `alchemy deploy`, even when the properties are
 *   unchanged, and `alchemy drift` skips it.
 * - Removing the resource does not erase the deployed functions or data.
 * - Declaration order creates no dependency. To push after an environment change,
 *   pass that resource's `url` as `deployment.url`.
 *
 * @category Resources
 */
export const Code = Resource<Code>("Convex.Code");
/**
 * A map of borrowed environment variables on one deployment, with
 * {@link EnvironmentVariablesProps} as its input and
 * {@link EnvironmentVariablesAttributes} as its output.
 *
 * @category Resources
 */
export type EnvironmentVariables = Resource<
  "Convex.EnvironmentVariables",
  EnvironmentVariablesProps,
  EnvironmentVariablesAttributes,
  never,
  Providers
>;
const environmentClass = Resource<EnvironmentVariables>(
  "Convex.EnvironmentVariables",
);
function checkedEnvironment<R = never>(
  id: string,
  props:
    | PropsInput<EnvironmentVariablesProps>
    | Effect.Effect<PropsInput<EnvironmentVariablesProps>, never, R>,
): Effect.Effect<EnvironmentVariables, never, Providers | R>;
function checkedEnvironment<
  const Methods extends { readonly [key: string]: any },
>(methods: Methods): typeof environmentClass & Methods;
function checkedEnvironment<
  Methods extends { readonly [key: string]: any },
  R = never,
>(
  id: string | Methods,
  props?:
    | PropsInput<EnvironmentVariablesProps>
    | Effect.Effect<PropsInput<EnvironmentVariablesProps>, never, R>,
) {
  if (typeof id !== "string") {
    return Object.assign(EnvironmentVariables, id);
  }
  if (props === undefined) {
    return Effect.die(UnresolvedEnvironmentVariableNames.make({}));
  }
  return environmentClass(
    id,
    Effect.gen(function* () {
      const input = Effect.isEffect(props) ? yield* props : props;
      yield* Effect.fromResult(declarationNames(input)).pipe(Effect.orDie);
      return input;
    }),
  );
}
/**
 * Declares environment variables that a stack borrows: it sets existing,
 * readable variables to the declared values and restores their original values
 * when it releases them.
 *
 * **When to use**
 *
 * Use when the previous values must come back after the stack stops managing
 * them. To create a variable or overwrite one without restoring it, use
 * {@link AuthoritativeEnvironmentVariable}.
 *
 * **Details**
 *
 * A new resource must be authorized with Alchemy adoption, such as
 * `adopt(true)`, before it takes over the declared names. Setting `variables`
 * to `{}` releases every name and restores its original value.
 *
 * **Gotchas**
 *
 * - A name that the Convex list API does not return may be absent or a hidden
 *   secret. The resource then refuses the whole map with
 *   `UnreadableEnvironmentVariable`, even with adoption.
 * - Adoption applies to a new resource. To manage another name later, declare a
 *   separate `Convex.EnvironmentVariables`.
 * - A map with both `Type` and `FQN` fails with `ConflictingEnvironmentNames`,
 *   and the names `__proto__`, `__redacted__`, `__date__`, and `__bytes__` fail
 *   with `ReservedEnvironmentVariableName`.
 * - The names must be known when the resource is declared. A `variables` map that
 *   is itself an `Output` or Effect fails with
 *   `UnresolvedEnvironmentVariableNames`.
 *
 * @category Resources
 */
export const EnvironmentVariables: typeof environmentClass = Object.assign(
  checkedEnvironment,
  environmentClass,
  Effectable.Prototype<Effect.Effect<typeof environmentClass>>({
    label: "Convex.EnvironmentVariables",
    evaluate: () => Effect.succeed(EnvironmentVariables),
  }),
);
/**
 * One environment variable that a stack overwrites on every deploy, with
 * {@link AuthoritativeEnvironmentVariableProps} as its input and
 * {@link AuthoritativeEnvironmentVariableAttributes} as its output.
 *
 * @category Resources
 */
export type AuthoritativeEnvironmentVariable = Resource<
  "Convex.AuthoritativeEnvironmentVariable",
  AuthoritativeEnvironmentVariableProps,
  AuthoritativeEnvironmentVariableAttributes,
  never,
  Providers
>;
/**
 * Declares one environment variable whose declared value the stack writes on
 * every deploy, whether or not the name already exists.
 *
 * **When to use**
 *
 * Use to create a variable or to overwrite one, including a hidden secret. To
 * restore the previous value when the stack releases a variable, use
 * {@link EnvironmentVariables}.
 *
 * **Details**
 *
 * The resource needs only the `deployment:env:write` permission and no
 * adoption. It never reads the previous value. Removing the resource leaves the
 * value in Convex by default; with `RemovalPolicy.destroy()` it unsets the
 * variable.
 *
 * **Gotchas**
 *
 * - `alchemy drift` skips the resource because it cannot read a write-only value.
 * - Don't let another resource or stack manage the same name. Convex offers no
 *   conditional environment write.
 *
 * @category Resources
 */
export const AuthoritativeEnvironmentVariable =
  Resource<AuthoritativeEnvironmentVariable>(
    "Convex.AuthoritativeEnvironmentVariable",
    { defaultRemovalPolicy: "retain" },
  );
