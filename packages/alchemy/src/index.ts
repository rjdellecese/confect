/**
 * Resources for a Confect backend. `Confect.Backend` runs Confect codegen and
 * then pushes the backend to a Convex deployment.
 *
 * @category Re-exports
 */
export * as Confect from "./Confect.js";
/**
 * Alchemy resources, providers, and errors for Convex cloud projects,
 * deployments, deploy keys, environment variables, and code pushes.
 *
 * @category Re-exports
 */
export * as Convex from "./Convex.js";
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
 * it to brand the team ID that a project's `teamId` reads from configuration.
 *
 * @category Re-exports
 */
export { TeamId } from "@confect/platform";
