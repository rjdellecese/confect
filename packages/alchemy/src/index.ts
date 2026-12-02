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
 * Schemas for the branded IDs that Convex resources take and return,
 * re-exported from `@confect/platform`. Use one to brand an ID read from
 * configuration, such as a project's `teamId`.
 *
 * @category Re-exports
 */
export { PlatformId } from "@confect/platform";
