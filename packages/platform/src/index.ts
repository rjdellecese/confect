/**
 * Event delivered by a Convex log stream, discriminated by `topic`. The type
 * describes payloads a destination receives; it does not subscribe to or
 * validate them.
 *
 * @category Models
 */
export type { LogStreamEvent as ConvexEventLog } from "./internal/_generated/LogStreamApi.js";
/**
 * Request and response types of the Convex deployment API, generated from the
 * pinned OpenAPI document.
 *
 * @category Re-exports
 */
export type * as DeploymentApi from "./internal/_generated/DeploymentApi.js";
/**
 * Request and response types of the Convex management API, generated from the
 * pinned OpenAPI document.
 *
 * @category Re-exports
 */
export type * as ManagementApi from "./internal/_generated/ManagementApi.js";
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
/**
 * Schemas for the branded IDs that platform clients take and return.
 *
 * @category Re-exports
 */
export * as PlatformId from "./PlatformId.js";
