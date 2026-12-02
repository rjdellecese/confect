/**
 * Event delivered by a Convex log stream, discriminated by `topic`. The type
 * describes payloads a destination receives; it does not subscribe to or
 * validate them.
 *
 * @category Models
 */
export type { LogStreamEvent as ConvexEventLog } from "@convex-dev/platform/logStreamApi";
/**
 * Request and response types of the Convex deployment API, from the pinned
 * `@convex-dev/platform` release.
 *
 * @category Re-exports
 */
export type * as DeploymentApi from "@convex-dev/platform/deploymentApi";
/**
 * Request and response types of the Convex management API, from the pinned
 * `@convex-dev/platform` release.
 *
 * @category Re-exports
 */
export type * as ManagementApi from "@convex-dev/platform/managementApi";
/**
 * Client service, constructor, and layer for one deployment's API: environment
 * variables, log streams, usage limits, audit logs, and data sync.
 *
 * @category Re-exports
 */
export * as DeploymentClient from "./DeploymentClient.js";
/**
 * Client service, constructor, and layer for the management API: teams,
 * projects, deployments, and credentials.
 *
 * @category Re-exports
 */
export * as ManagementClient from "./ManagementClient.js";
/**
 * Tagged errors that platform client operations fail with.
 *
 * @category Re-exports
 */
export * as PlatformError from "./PlatformError.js";
