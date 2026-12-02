/**
 * Schemas for the IDs, slugs, and deployment references that platform clients
 * brand. Each kind has its own brand, so a project ID can't be passed where a
 * team ID is expected, a project slug can't be passed as a team slug, and a
 * webhook log stream's ID can't be passed where a Datadog stream's is.
 *
 * Client responses already carry branded values. Use these schemas to brand one
 * that comes from elsewhere: `Config.schema` reads one from configuration, and
 * a schema's `make` checks and brands a value in code.
 *
 * **Example** (Reading a team ID from the environment)
 *
 * ```ts
 * import { PlatformId } from "@confect/platform";
 * import * as Config from "effect/Config";
 *
 * const teamId = Config.schema(PlatformId.TeamId, "CONVEX_TEAM_ID");
 * const projectId = PlatformId.ProjectId.make(42);
 * ```
 */
import type * as Schema from "effect/Schema";
import * as DeploymentApi from "./internal/_generated/DeploymentApi.js";
import * as ManagementApi from "./internal/_generated/ManagementApi.js";

/**
 * Schema for a team's numeric ID.
 *
 * @category Schemas
 */
export const TeamId = ManagementApi.TeamId;

/**
 * A team's numeric ID.
 *
 * @category Models
 */
export type TeamId = ManagementApi.TeamId;

/**
 * Schema for a project's numeric ID.
 *
 * @category Schemas
 */
export const ProjectId = ManagementApi.ProjectId;

/**
 * A project's numeric ID.
 *
 * @category Models
 */
export type ProjectId = ManagementApi.ProjectId;

/**
 * Schema for a deployment's numeric ID.
 *
 * @category Schemas
 */
export const DeploymentId = ManagementApi.DeploymentId;

/**
 * A deployment's numeric ID. Management operations address a deployment by its
 * {@link DeploymentName} instead.
 *
 * @category Models
 */
export type DeploymentId = ManagementApi.DeploymentId;

/**
 * Schema for a deployment's readable name, such as `playful-otter-123`.
 *
 * @category Schemas
 */
export const DeploymentName = ManagementApi.DeploymentName;

/**
 * A deployment's readable name, such as `playful-otter-123`.
 *
 * @category Models
 */
export type DeploymentName = ManagementApi.DeploymentName;

/**
 * Schema for a deployment's reference, which identifies it within its project.
 *
 * **Gotchas**
 *
 * Creating a deployment or changing its reference takes a plain string, since
 * the caller chooses a new reference there; only lookups require this brand.
 *
 * @category Schemas
 */
export const DeploymentReference = ManagementApi.DeploymentReference;

/**
 * A deployment's reference, which identifies it within its project.
 *
 * @category Models
 */
export type DeploymentReference = ManagementApi.DeploymentReference;

/**
 * Schema for a team's slug, the shortened team name in Convex Dashboard URLs.
 *
 * @category Schemas
 */
export const TeamSlug = ManagementApi.TeamSlug;

/**
 * A team's slug, the shortened team name in Convex Dashboard URLs.
 *
 * @category Models
 */
export type TeamSlug = ManagementApi.TeamSlug;

/**
 * Schema for a project's slug, the shortened project name in Convex Dashboard
 * URLs.
 *
 * **Gotchas**
 *
 * `updateProject` takes a new slug as a plain string, since the caller chooses
 * it there; only lookups require this brand.
 *
 * @category Schemas
 */
export const ProjectSlug = ManagementApi.ProjectSlug;

/**
 * A project's slug, the shortened project name in Convex Dashboard URLs.
 *
 * @category Models
 */
export type ProjectSlug = ManagementApi.ProjectSlug;

/**
 * Schema for a team member's numeric ID.
 *
 * @category Schemas
 */
export const MemberId = ManagementApi.MemberId;

/**
 * A team member's numeric ID.
 *
 * @category Models
 */
export type MemberId = ManagementApi.MemberId;

/**
 * Schema for a custom role's numeric ID.
 *
 * @category Schemas
 */
export const CustomRoleId = ManagementApi.CustomRoleId;

/**
 * A custom role's numeric ID.
 *
 * @category Models
 */
export type CustomRoleId = ManagementApi.CustomRoleId;

/**
 * Schema for the numeric ID of an access token, deploy key, or other issued
 * credential.
 *
 * @category Schemas
 */
export const AccessTokenId = ManagementApi.AccessTokenId;

/**
 * The numeric ID of an access token, deploy key, or other issued credential.
 *
 * @category Models
 */
export type AccessTokenId = ManagementApi.AccessTokenId;

/**
 * Schema for the `id` of a deployment's usage limit.
 *
 * @category Schemas
 */
export const UsageLimitId = DeploymentApi.UsageLimitId;

/**
 * The `id` of a deployment's usage limit.
 *
 * @category Models
 */
export type UsageLimitId = DeploymentApi.UsageLimitId;

/**
 * Schema for the `syncId` that identifies a data sync for its lifetime.
 *
 * @category Schemas
 */
export const SyncId = DeploymentApi.SyncId;

/**
 * The `syncId` that identifies a data sync for its lifetime.
 *
 * @category Models
 */
export type SyncId = DeploymentApi.SyncId;

/**
 * A log stream's destination type, such as `"webhook"` or `"datadog"`.
 *
 * @category Models
 */
export type LogStreamType = DeploymentApi.LogStreamConfig["logStreamType"];

/**
 * The `id` of a log stream of type `Type`, or of any type when `Type` is
 * omitted.
 *
 * @category Models
 */
export type LogStreamId<Type extends LogStreamType = LogStreamType> = Extract<
  DeploymentApi.LogStreamConfig,
  { readonly logStreamType: Type }
>["id"];

const logStreamIds = {
  webhook: DeploymentApi.WebhookLogStreamId,
  datadog: DeploymentApi.DatadogLogStreamId,
  axiom: DeploymentApi.AxiomLogStreamId,
  sentry: DeploymentApi.SentryLogStreamId,
  postHogLogs: DeploymentApi.PostHogLogsLogStreamId,
  postHogErrorTracking: DeploymentApi.PostHogErrorTrackingLogStreamId,
  s3Export: DeploymentApi.S3ExportLogStreamId,
} satisfies {
  readonly [Type in LogStreamType]: Schema.Codec<LogStreamId<Type>, string>;
};

/**
 * Returns the schema for the `id` of a log stream of type `type`.
 *
 * @category Schemas
 *
 * @param type - The log stream's destination type.
 */
export const logStreamId = <Type extends LogStreamType>(
  type: Type,
): (typeof logStreamIds)[Type] => logStreamIds[type];
