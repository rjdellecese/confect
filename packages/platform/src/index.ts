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
export type * as DeploymentApi from "./DeploymentApi.js";
/**
 * Request and response types of the Convex management API, generated from the
 * pinned OpenAPI document.
 *
 * @category Re-exports
 */
export type * as ManagementApi from "./ManagementApi.js";
/**
 * The branded numeric ID of an access token, deploy key, or other issued
 * credential.
 *
 * @category Re-exports
 */
export * as AccessTokenId from "./AccessTokenId.js";
/**
 * The branded numeric ID of a custom role.
 *
 * @category Re-exports
 */
export * as CustomRoleId from "./CustomRoleId.js";
/**
 * Client service, constructor, and layer for one deployment's API: environment
 * variables, log streams, usage limits, audit logs, and data sync.
 *
 * @category Re-exports
 */
export * as DeploymentClient from "./DeploymentClient.js";
/**
 * The branded numeric ID of a deployment.
 *
 * @category Re-exports
 */
export * as DeploymentId from "./DeploymentId.js";
/**
 * The branded readable name of a deployment, such as `playful-otter-123`.
 *
 * @category Re-exports
 */
export * as DeploymentName from "./DeploymentName.js";
/**
 * The branded reference that identifies a deployment within its project.
 *
 * @category Re-exports
 */
export * as DeploymentReference from "./DeploymentReference.js";
/**
 * The type of a cloud deployment: `"dev"`, `"prod"`, `"preview"`, or
 * `"custom"`.
 *
 * @category Re-exports
 */
export * as DeploymentType from "./DeploymentType.js";
/**
 * The branded `id` of a log stream, with a separate brand for each destination
 * type.
 *
 * @category Re-exports
 */
export * as LogStreamId from "./LogStreamId.js";
/**
 * Client service, constructor, and layer for the management API: teams,
 * projects, deployments, and credentials.
 *
 * @category Re-exports
 */
export * as ManagementClient from "./ManagementClient.js";
/**
 * The branded numeric ID of a team member.
 *
 * @category Re-exports
 */
export * as MemberId from "./MemberId.js";
/**
 * Tagged errors that platform client operations fail with.
 *
 * @category Re-exports
 */
export * as PlatformError from "./PlatformError.js";
/**
 * The branded numeric ID of a project.
 *
 * @category Re-exports
 */
export * as ProjectId from "./ProjectId.js";
/**
 * The branded slug of a project, as in Convex Dashboard URLs.
 *
 * @category Re-exports
 */
export * as ProjectSlug from "./ProjectSlug.js";
/**
 * The name of a region that hosts cloud deployments, such as `"aws-us-east-1"`.
 *
 * @category Re-exports
 */
export * as RegionName from "./RegionName.js";
/**
 * The branded `syncId` of a data sync.
 *
 * @category Re-exports
 */
export * as SyncId from "./SyncId.js";
/**
 * The branded numeric ID of a team.
 *
 * @category Re-exports
 */
export * as TeamId from "./TeamId.js";
/**
 * The branded slug of a team, as in Convex Dashboard URLs.
 *
 * @category Re-exports
 */
export * as TeamSlug from "./TeamSlug.js";
/**
 * The branded `id` of a deployment's usage limit.
 *
 * @category Re-exports
 */
export * as UsageLimitId from "./UsageLimitId.js";
/**
 * A project's display name.
 *
 * @category Re-exports
 */
export * as ProjectName from "./ProjectName.js";
/**
 * A name proposed for a new team.
 *
 * @category Re-exports
 */
export * as ProposedTeamName from "./ProposedTeamName.js";
/**
 * An existing team's name.
 *
 * @category Re-exports
 */
export * as TeamName from "./TeamName.js";
/**
 * A device name.
 *
 * @category Re-exports
 */
export * as DeviceName from "./DeviceName.js";
/**
 * A preview identifier without the deployment reference prefix.
 *
 * @category Re-exports
 */
export * as PreviewDeploymentIdentifier from "./PreviewDeploymentIdentifier.js";
/**
 * The non-secret name of a deploy key.
 *
 * @category Re-exports
 */
export * as DeployKeyName from "./DeployKeyName.js";
/**
 * A continuation cursor for a data sync.
 *
 * @category Re-exports
 */
export * as SyncCursor from "./SyncCursor.js";
/**
 * A deployment's cloud URL.
 *
 * @category Re-exports
 */
export * as DeploymentUrl from "./DeploymentUrl.js";
/**
 * A deployment's HTTP actions URL.
 *
 * @category Re-exports
 */
export * as SiteUrl from "./SiteUrl.js";
/**
 * A timestamp in milliseconds since the Unix epoch.
 *
 * @category Re-exports
 */
export * as TimestampMillis from "./TimestampMillis.js";
