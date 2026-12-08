/**
 * Alchemy resources, providers, and errors for Convex cloud projects,
 * deployments, deploy keys, environment variables, and code pushes.
 *
 * Import it in a stack, never in function code: it loads Alchemy's deployment
 * code, which a Convex function's bundle cannot include.
 *
 * @module
 */

export { providers, Providers } from "./Providers.js";
export {
  Project,
  ProjectProvider,
  type ProjectProps,
  type ProjectAttributes,
  TeamIdRequired,
  AmbiguousProject,
  ProjectTeamChanged,
} from "./Project.js";
export {
  Deployment,
  DeploymentProvider,
  type DeploymentProps,
  type DeploymentAttributes,
  DeploymentIdentityChanged,
  UnsupportedLocalDeployment,
} from "./Deployment.js";
export {
  DeployKey,
  DeployKeyProvider,
  type DeployKeyAction,
  type DeployKeyProps,
  type DeployKeyAttributes,
  DeployKeyRecoveryRequired,
  EmptyAllowedActions,
} from "./DeployKey.js";
export {
  Code,
  CodeProvider,
  type CodeProps,
  type CodeAttributes,
  type PrepareCommand,
  type MemoOptions,
  type TypeCheck,
  CommandFailure,
  CommandTimeout,
  EnvironmentRestoreFailure,
  InvalidTimeout,
  TypeCheckFailedError,
} from "./Code.js";
export {
  EnvironmentVariable,
  EnvironmentVariableProvider,
  type EnvironmentVariableProps,
  type EnvironmentVariableAttributes,
} from "./EnvironmentVariable.js";
export { InvalidTarget } from "./Target.js";
/**
 * The branded numeric ID of a deploy key, re-exported from `@confect/platform`.
 *
 * @category Re-exports
 */
export { AccessTokenId } from "@confect/platform";
/**
 * The branded readable name of a deployment, re-exported from
 * `@confect/platform`.
 *
 * @category Re-exports
 */
export { DeploymentName } from "@confect/platform";
/**
 * The branded reference that identifies a deployment within its project,
 * re-exported from `@confect/platform`.
 *
 * @category Re-exports
 */
export { DeploymentReference } from "@confect/platform";
/**
 * The branded numeric ID of a project, re-exported from `@confect/platform`.
 *
 * @category Re-exports
 */
export { ProjectId } from "@confect/platform";
/**
 * The branded slug of a project, re-exported from `@confect/platform`.
 *
 * @category Re-exports
 */
export { ProjectSlug } from "@confect/platform";
/**
 * The branded numeric ID of a team, re-exported from `@confect/platform`. Use
 * it to brand an explicit `teamId` for a `Convex.Project`.
 *
 * @category Re-exports
 */
export { TeamId } from "@confect/platform";
