import {
  createManagementClient,
  productionProvisionHost,
  provisionHost,
} from "@convex-dev/platform";
import type * as Api from "@convex-dev/platform/managementApi";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Stream from "effect/Stream";
import * as Client from "./internal/Client.js";
import * as Pagination from "./internal/Pagination.js";
import { management } from "./internal/ManagementResponses.js";
import type * as PlatformError from "./PlatformError.js";

/**
 * Transport options for a management client.
 *
 * @category Configuration
 */
export interface Options {
  /**
   * The management API's base URL including its version path, such as
   * `https://api.convex.dev/v1`. When omitted, the client uses the pinned SDK's
   * provision host, which is `https://api.convex.dev` unless
   * `CONVEX_PROVISION_HOST` overrides it, followed by `/v1`.
   *
   * **Gotchas**
   *
   * The URL receives the access token, so pass only a host you trust.
   *
   * @category Configuration
   */
  readonly baseUrl?: string;
  /**
   * Sends each request in place of the global `fetch`, for example to add
   * tracing or to stub the network in a test.
   *
   * **Gotchas**
   *
   * The function receives every request with its `Authorization` header. Pass
   * only an implementation you trust with the access token.
   *
   * @category Configuration
   */
  readonly fetch?: (request: Request) => Promise<Response>;
}

type Query<Operation extends keyof Api.operations> = NonNullable<
  Api.operations[Operation]["parameters"]["query"]
>;

type ResponseEffect<A, E = never> = Effect.Effect<
  A,
  PlatformError.RequestFailure | E
>;
type ItemStream<A> = Stream.Stream<
  A,
  PlatformError.RequestFailure | PlatformError.InvalidPagination
>;
type WithSecret<A, Field extends keyof A> = {
  [K in keyof A]: K extends Field ? Redacted.Redacted<A[K]> : A[K];
};
type SecretInput<A, Field extends keyof A> = {
  [K in keyof A]: K extends Field ? A[K] | Redacted.Redacted<string> : A[K];
};

type BuiltInRoleAssignment = {
  readonly role: Exclude<Api.Role, "custom">;
  readonly customRoles?: never;
};
type CustomRoleIds = Array.NonEmptyReadonlyArray<Api.CustomRoleId>;

/**
 * Input for `inviteTeamMember`: the invitee's `email` with either a built-in
 * `role` (`"admin"` or `"developer"`) and no `customRoles`, or `role: "custom"`
 * with a non-empty `customRoles` list.
 *
 * @category Models
 */
export type InviteTeamMemberInput = Omit<
  Api.CreateInvitationArgs,
  "role" | "customRoles"
> &
  (
    | BuiltInRoleAssignment
    | { readonly role: "custom"; readonly customRoles: CustomRoleIds }
  );

/**
 * Input for `updateTeamMemberRole`: the `memberId` with either a built-in
 * `role`, or a non-empty `customRoles` list and no `role`.
 *
 * @category Models
 */
export type UpdateTeamMemberRoleInput = Omit<
  Api.UpdateTeamMemberRoleArgs,
  "role" | "customRoles"
> &
  (
    | BuiltInRoleAssignment
    | { readonly role?: never; readonly customRoles: CustomRoleIds }
  );

/**
 * Input for `createDeployment`. Only `"dev"` and `"prod"` deployments accept
 * `isDefault`; omit it for any other type, even when you would set it to
 * `false`.
 *
 * @category Models
 */
export type CreateDeploymentInput = Omit<
  Api.PlatformCreateDeploymentArgs,
  "isDefault"
> &
  (
    | { readonly isDefault?: never }
    | { readonly type: "dev" | "prod"; readonly isDefault?: boolean | null }
  );

/**
 * Changes that `updateDefaultEnvironmentVariables` applies in one request.
 *
 * @category Models
 */
export interface UpdateDefaultEnvironmentVariablesInput {
  /**
   * The default variables to change, each identified by its `name` and
   * `deploymentType`. A string or `Redacted` `value` sets the variable; `null`
   * deletes it if it exists.
   *
   * @category Models
   */
  readonly changes: ReadonlyArray<
    SecretInput<Api.DefaultEnvironmentVariableChangeArgs, "value">
  >;
}

/**
 * Metadata of a deploy key as listed by `listDeployKeys` and
 * `listPreviewDeployKeys`. It never includes the key itself.
 *
 * **Details**
 *
 * `allowedActions` is typed as plain strings so that a key with an action newer
 * than the pinned `@convex-dev/platform` release still decodes.
 *
 * @category Models
 */
export type DeployKey = Omit<
  Api.PlatformDeployKeyResponse,
  "allowedActions"
> & { readonly allowedActions: ReadonlyArray<string> };

/**
 * Operations of the Convex management API for the teams and projects an access
 * token can reach.
 *
 * **Details**
 *
 * Each operation is an Effect that sends one request when it runs, inside a
 * span named `ConvexPlatform.<operation>`, and validates a success response
 * against the pinned `@convex-dev/platform` release. `getTokenDetails` has no
 * inputs, so it is an Effect value and not a method. Interrupting the fiber
 * aborts the request. The client does not follow redirects or retry.
 *
 * Every operation can fail with the errors in `PlatformError.RequestFailure`.
 * The `stream*` operations can also fail with `InvalidPagination`, and
 * `createTeam` and `createTeamAccessToken` add the errors Convex documents for
 * them.
 *
 * Issued credentials, such as the `deployKey` from `createDeployKey`, are
 * `Redacted`. Inputs that identify a credential by its secret accept a
 * `Redacted` value.
 *
 * @category Services
 *
 * @see {@link make} to create a client directly.
 * @see {@link layer} to provide a client as the {@link ManagementClient} service.
 */
export interface Service {
  /**
   * Creates a project in a team, optionally provisioning its first deployment.
   *
   * @category Projects
   *
   * @param teamId - The team that owns the project.
   * @param body - The `projectName`, and a `deploymentType` with optional class
   *   and region to also create a deployment.
   *
   * @returns An Effect of the project's `id` and `slug`. `deploymentName` and
   *   `deploymentUrl` are present only when a deployment was requested.
   */
  readonly createProject: (
    teamId: number,
    body: Api.PlatformCreateProjectArgs,
  ) => ResponseEffect<Api.PlatformCreateProjectResponse>;
  /**
   * Reads a project by its ID.
   *
   * @category Projects
   *
   * @param projectId - The project's ID.
   */
  readonly getProject: (
    projectId: number,
  ) => ResponseEffect<Api.ProjectResponse>;
  /**
   * Updates a project's name, slug, or both.
   *
   * @category Projects
   *
   * @param projectId - The project's ID.
   * @param body - The new `name` and `slug`; omit a field to keep it.
   *
   * @returns An Effect of the updated project.
   */
  readonly updateProject: (
    projectId: number,
    body: Api.PlatformUpdateProjectArgs,
  ) => ResponseEffect<Api.ProjectResponse>;
  /**
   * Lists one page of a team's projects, ordered by descending project ID.
   *
   * @category Projects
   *
   * @param teamId - The team whose projects to list.
   * @param query - An optional page size `limit`, the `cursor` of a previous
   *   page, and a search `q` over names and slugs.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata.
   *
   * @see {@link Service.streamProjects} to consume projects without a pagination loop.
   */
  readonly listProjects: (
    teamId: number,
    query?: Query<"list projects">,
  ) => ResponseEffect<Api.PlatformPaginatedProjectsResponse>;
  /**
   * Streams a team's projects across pages, requesting each page only when the
   * consumer needs it.
   *
   * @category Projects
   *
   * @param teamId - The team whose projects to stream.
   * @param query - The same query as `listProjects`. A `cursor` starts the
   *   stream at that page, and `limit` sets the size of each request.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   *
   * @see {@link Service.listProjects} for one page and its continuation cursor.
   */
  readonly streamProjects: (
    teamId: number,
    query?: Query<"list projects">,
  ) => ItemStream<Api.ProjectResponse>;
  /**
   * Lists a project's deployments in one response.
   *
   * @category Deployments
   *
   * @param projectId - The project's ID.
   * @param query - Optional filters: `deploymentType`, `isDefault`, and
   *   `includeLocal` to add the caller's local deployments.
   */
  readonly listDeployments: (
    projectId: number,
    query?: Query<"list deployments">,
  ) => ResponseEffect<Array<Api.PlatformDeploymentResponse>>;
  /**
   * Reads one deployment of a project, selected by its reference or as the
   * project's default.
   *
   * @category Deployments
   *
   * @param projectId - The project's ID.
   * @param query - A `reference`, `defaultProd: true` for the default
   *   production deployment, or `defaultDev: true` for the calling member's
   *   default development deployment.
   */
  readonly getProjectDeployment: (
    projectId: number,
    query?: Query<"get deployment in project by project id">,
  ) => ResponseEffect<Api.PlatformDeploymentResponse>;
  /**
   * Reads one deployment of a project identified by team and project slug,
   * selected by its reference or as the project's default.
   *
   * @category Deployments
   *
   * @param teamIdOrSlug - The team's ID or slug.
   * @param projectSlug - The project's slug.
   * @param query - A `reference`, `defaultProd: true`, or `defaultDev: true`,
   *   as for `getProjectDeployment`.
   */
  readonly getProjectDeploymentBySlug: (
    teamIdOrSlug: string,
    projectSlug: string,
    query?: Query<"get deployment in project by project slug">,
  ) => ResponseEffect<Api.PlatformDeploymentResponse>;
  /**
   * Deletes a project.
   *
   * **Gotchas**
   *
   * Convex also deletes every deployment in the project.
   *
   * @category Projects
   *
   * @param projectId - The project's ID.
   */
  readonly deleteProject: (projectId: number) => ResponseEffect<void>;
  /**
   * Reads a project by its team and slug.
   *
   * @category Projects
   *
   * @param teamIdOrSlug - The team's ID or slug.
   * @param projectSlug - The project's slug.
   */
  readonly getProjectBySlug: (
    teamIdOrSlug: string,
    projectSlug: string,
  ) => ResponseEffect<Api.ProjectResponse>;
  /**
   * Creates a deployment in a project.
   *
   * **Details**
   *
   * Without a `reference`, Convex creates the project's default production
   * deployment, or the calling member's default development deployment, and
   * generates a reference. Pass a `reference` to create additional
   * deployments.
   *
   * @category Deployments
   *
   * @param projectId - The project's ID.
   * @param body - The deployment `type`, with an optional `reference`, `class`,
   *   `region`, and `isDefault`.
   *
   * @returns An Effect of the new deployment, including its `name`.
   */
  readonly createDeployment: (
    projectId: number,
    body: CreateDeploymentInput,
  ) => ResponseEffect<Api.PlatformDeploymentResponse>;
  /**
   * Deletes a deployment, leaving its project in place.
   *
   * **Gotchas**
   *
   * Convex deletes all of the deployment's data and files. Export a backup
   * first if you need them.
   *
   * @category Deployments
   *
   * @param name - The deployment's name, such as `happy-animal-123`.
   */
  readonly deleteDeployment: (name: string) => ResponseEffect<void>;
  /**
   * Reads a cloud deployment by its name.
   *
   * @category Deployments
   *
   * @param name - The deployment's name, such as `happy-animal-123`.
   */
  readonly getDeployment: (
    name: string,
  ) => ResponseEffect<Api.PlatformDeploymentResponse>;
  /**
   * Updates properties of a deployment, such as its reference or expiration,
   * leaving the fields that `body` omits unchanged.
   *
   * @category Deployments
   *
   * @param name - The deployment's name.
   * @param body - The fields to change. Several accept `null` to restore their
   *   default.
   */
  readonly updateDeployment: (
    name: string,
    body: Api.PlatformUpdateDeploymentArgs,
  ) => ResponseEffect<void>;
  /**
   * Moves a deployment to another project in the same team.
   *
   * **Details**
   *
   * For a production deployment, the caller must be a project admin of both
   * projects. For other types, a team member can transfer a deployment they
   * created, and a project admin can transfer any.
   *
   * @category Deployments
   *
   * @param name - The deployment's name.
   * @param body - The `destinationProjectId`.
   */
  readonly transferDeployment: (
    name: string,
    body: Api.PlatformTransferDeploymentArgs,
  ) => ResponseEffect<void>;
  /**
   * Lists the deployment classes available to a team.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   */
  readonly listDeploymentClasses: (
    teamId: number,
  ) => ResponseEffect<Api.ListDeploymentClassesResponse>;
  /**
   * Lists the deployment regions available to a team.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   */
  readonly listDeploymentRegions: (
    teamId: number,
  ) => ResponseEffect<Api.ListDeploymentRegionsResponse>;
  /**
   * Lists one page of a team's deployments across its projects, with optional
   * sorting and filtering.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   * @param query - An optional page size `limit` and `cursor`, sorting by
   *   `sortBy` and `sortOrder`, and filters such as `projectId`,
   *   `deploymentType`, and a search `q`.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata.
   *
   * @see {@link Service.streamTeamDeployments} to consume deployments without a pagination loop.
   */
  readonly listTeamDeployments: (
    teamId: number,
    query?: Query<"list deployments for team">,
  ) => ResponseEffect<Api.PaginatedDeploymentsResponse>;
  /**
   * Streams a team's deployments across pages, requesting each page only when
   * the consumer needs it.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   * @param query - The same query as `listTeamDeployments`. A `cursor` starts
   *   the stream at that page.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   *
   * @see {@link Service.listTeamDeployments} for one page and its continuation cursor.
   */
  readonly streamTeamDeployments: (
    teamId: number,
    query?: Query<"list deployments for team">,
  ) => ItemStream<Api.PlatformDeploymentResponse>;
  /**
   * Lists a team's local deployments.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   */
  readonly listLocalTeamDeployments: (
    teamId: number,
  ) => ResponseEffect<Api.ListLocalDeploymentsResponse>;
  /**
   * Mints a short-lived AI gateway JWT for a local deployment.
   *
   * @category Deployments
   *
   * @param name - The local deployment's name.
   * @param body - The `attribution` claims to embed in the token.
   *
   * @returns An Effect of the JWT in `token` as a `Redacted` value.
   */
  readonly mintAiGatewayJwt: (
    name: string,
    body: Api.MintLocalAiGatewayJwtArgs,
  ) => ResponseEffect<WithSecret<Api.MintLocalAiGatewayJwtResponse, "token">>;
  /**
   * Creates a deploy key that the Convex CLI or a `DeploymentClient` can use
   * for one deployment.
   *
   * @category Deploy keys
   *
   * @param name - The deployment's name.
   * @param body - The key's `name`, with optional `allowedActions` and an
   *   `expiresAt` time in milliseconds since the epoch, at least 30 minutes
   *   ahead.
   *
   * @returns An Effect of the `deployKey` as a `Redacted` value. Convex does
   *   not return the key again.
   */
  readonly createDeployKey: (
    name: string,
    body: Api.PlatformCreateDeployKeyArgs,
  ) => ResponseEffect<
    WithSecret<Api.PlatformCreateDeployKeyResponse, "deployKey">
  >;
  /**
   * Lists the metadata of every deploy key of a deployment.
   *
   * @category Deploy keys
   *
   * @param name - The deployment's name.
   */
  readonly listDeployKeys: (name: string) => ResponseEffect<Array<DeployKey>>;
  /**
   * Deletes a deploy key of a deployment.
   *
   * @category Deploy keys
   *
   * @param name - The deployment's name.
   * @param body - The key to delete in `id`: the full deploy key, its encoded
   *   token, or its name. A `Redacted` value is revealed only when the Effect
   *   runs.
   */
  readonly deleteDeployKey: (
    name: string,
    body: SecretInput<Api.PlatformDeleteDeployKeyArgs, "id">,
  ) => ResponseEffect<void>;
  /**
   * Creates a preview deploy key that the Convex CLI can use to create and
   * manage preview deployments in a project.
   *
   * @category Deploy keys
   *
   * @param projectId - The project's ID.
   * @param body - The key's `name` and an optional `expiresAt` time in
   *   milliseconds since the epoch, at least 30 minutes ahead.
   *
   * @returns An Effect of the `previewDeployKey` as a `Redacted` value. Convex
   *   does not return the key again.
   */
  readonly createPreviewDeployKey: (
    projectId: number,
    body: Api.PlatformCreatePreviewDeployKeyArgs,
  ) => ResponseEffect<
    WithSecret<Api.PlatformCreatePreviewDeployKeyResponse, "previewDeployKey">
  >;
  /**
   * Lists the metadata of a project's preview deploy keys.
   *
   * @category Deploy keys
   *
   * @param projectId - The project's ID.
   * @param query - Pass `includeManaged: true` to include keys created by
   *   external integrations.
   */
  readonly listPreviewDeployKeys: (
    projectId: number,
    query?: Query<"list preview deploy keys">,
  ) => ResponseEffect<
    Omit<Api.PlatformListPreviewDeployKeysResponse, "items"> & {
      items: Array<DeployKey>;
    }
  >;
  /**
   * Deletes a preview deploy key of a project.
   *
   * @category Deploy keys
   *
   * @param projectId - The project's ID.
   * @param body - The key to delete in `id`: the full preview deploy key, its
   *   encoded token, or its name.
   */
  readonly deletePreviewDeployKey: (
    projectId: number,
    body: SecretInput<Api.PlatformDeletePreviewDeployKeyArgs, "id">,
  ) => ResponseEffect<void>;
  /**
   * Lists one page of the authenticated user's personal access tokens.
   *
   * @category Access tokens
   *
   * @param query - An optional page size `limit` and the `cursor` of a previous
   *   page.
   *
   * @see {@link Service.streamPersonalAccessTokens} to consume tokens without a pagination loop.
   */
  readonly listPersonalAccessTokens: (
    query?: Query<"list personal access tokens">,
  ) => ResponseEffect<Api.PaginatedPersonalAccessTokensResponse>;
  /**
   * Streams the authenticated user's personal access tokens across pages,
   * requesting each page only when the consumer needs it.
   *
   * @category Access tokens
   *
   * @param query - The same query as `listPersonalAccessTokens`.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   *
   * @see {@link Service.listPersonalAccessTokens} for one page and its continuation cursor.
   */
  readonly streamPersonalAccessTokens: (
    query?: Query<"list personal access tokens">,
  ) => ItemStream<Api.PersonalAccessTokenResponse>;
  /**
   * Creates a personal access token for the authenticated user.
   *
   * @category Access tokens
   *
   * @param body - The token's `name` and an optional `expiresAt` time in
   *   milliseconds since the epoch, at least 30 minutes ahead.
   *
   * @returns An Effect of the `accessToken` as a `Redacted` value.
   */
  readonly createPersonalAccessToken: (
    body: Api.CreatePersonalAccessTokenArgs,
  ) => ResponseEffect<
    WithSecret<Api.CreatePersonalAccessTokenResponse, "accessToken">
  >;
  /**
   * Deletes one of the authenticated user's personal access tokens.
   *
   * @category Access tokens
   *
   * @param body - The token to delete in `id`: its secret value or its name.
   */
  readonly deletePersonalAccessToken: (
    body: SecretInput<Api.DeletePersonalAccessTokenArgs, "id">,
  ) => ResponseEffect<void>;
  /**
   * Lists one page of the team access tokens that the authenticated member
   * created for a team.
   *
   * @category Access tokens
   *
   * @param teamId - The team's ID.
   * @param query - An optional page size `limit` and the `cursor` of a previous
   *   page.
   *
   * @see {@link Service.streamTeamAccessTokens} to consume tokens without a pagination loop.
   */
  readonly listTeamAccessTokens: (
    teamId: number,
    query?: Query<"list team access tokens">,
  ) => ResponseEffect<Api.ListTeamAccessTokensResponse>;
  /**
   * Streams the team access tokens that the authenticated member created for a
   * team across pages, requesting each page only when the consumer needs it.
   *
   * @category Access tokens
   *
   * @param teamId - The team's ID.
   * @param query - The same query as `listTeamAccessTokens`.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   *
   * @see {@link Service.listTeamAccessTokens} for one page and its continuation cursor.
   */
  readonly streamTeamAccessTokens: (
    teamId: number,
    query?: Query<"list team access tokens">,
  ) => ItemStream<Api.TeamAccessTokenResponse>;
  /**
   * Deletes a team access token.
   *
   * @category Access tokens
   *
   * @param teamId - The team's ID.
   * @param body - The token to delete in `id`: its secret value or its name.
   */
  readonly deleteTeamAccessToken: (
    teamId: number,
    body: SecretInput<Api.DeleteTeamAccessTokenArgs, "id">,
  ) => ResponseEffect<void>;
  /**
   * Effect that reads the details of the client's own access token,
   * discriminated by `type`. Use it to find the `teamId` of a team token, for
   * example one received from an OAuth flow.
   *
   * @category Access tokens
   */
  readonly getTokenDetails: ResponseEffect<Api.PlatformTokenDetailsResponse>;
  /**
   * Adds a custom domain to a deployment.
   *
   * @category Custom domains
   *
   * @param name - The deployment's name.
   * @param body - The `domain` and the `requestDestination` it serves: the
   *   deployment's `convex.cloud` or `convex.site` traffic.
   */
  readonly createCustomDomain: (
    name: string,
    body: Api.PlatformDeleteCustomDomainArgs,
  ) => ResponseEffect<void>;
  /**
   * Removes a custom domain from a deployment.
   *
   * @category Custom domains
   *
   * @param name - The deployment's name.
   * @param body - The `domain` and its `requestDestination`.
   */
  readonly deleteCustomDomain: (
    name: string,
    body: Api.PlatformDeleteCustomDomainArgs,
  ) => ResponseEffect<void>;
  /**
   * Lists the custom domains configured for a deployment.
   *
   * @category Custom domains
   *
   * @param name - The deployment's name.
   */
  readonly listCustomDomains: (
    name: string,
  ) => ResponseEffect<Api.PlatformListCustomDomainsResponse>;
  /**
   * Lists the members of a team.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   */
  readonly listTeamMembers: (
    teamId: number,
  ) => ResponseEffect<Api.PlatformListTeamMembersResponse>;
  /**
   * Creates a team on behalf of a user.
   *
   * **Gotchas**
   *
   * Convex reserves this operation for integrations it has approved. An
   * ordinary access token fails with `TeamCreationForbidden`.
   *
   * @category Teams
   *
   * @param body - The team's `name` and `defaultRegion`.
   *
   * @returns An Effect of the new team. It also fails with
   *   `InvalidTeamConfiguration` for an invalid name or region and
   *   `TeamCreationForbidden` for an unauthorized caller.
   */
  readonly createTeam: (
    body: Api.PlatformCreateTeamArgs,
  ) => ResponseEffect<
    Api.TeamResponse,
    PlatformError.InvalidTeamConfiguration | PlatformError.TeamCreationForbidden
  >;
  /**
   * Creates an access token for a team.
   *
   * @category Access tokens
   *
   * @param teamId - The team's ID.
   * @param body - An optional `name` and `expiresAt` time in milliseconds since
   *   the epoch, at least 30 minutes ahead. Without `expiresAt` the token does
   *   not expire.
   *
   * @returns An Effect of the `accessToken` as a `Redacted` value. It also
   *   fails with `TeamAccessTokenForbidden` when the caller may not create team
   *   access tokens.
   */
  readonly createTeamAccessToken: (
    teamId: number,
    body?: Api.CreateTeamAccessTokenArgs | null,
  ) => ResponseEffect<
    WithSecret<Api.CreateTeamAccessTokenResponse, "accessToken">,
    PlatformError.TeamAccessTokenForbidden
  >;
  /**
   * Lists one page of a team's audit log events within a time range.
   *
   * @category Audit logs
   *
   * @param teamId - The team's ID.
   * @param query - The range `from` and `to` in milliseconds since the epoch,
   *   with optional `memberId` and `action` filters, a page size `limit`, and
   *   the `cursor` of a previous page.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata.
   *
   * @see {@link Service.streamAuditLogEvents} to consume events without a pagination loop.
   */
  readonly listAuditLogEvents: (
    teamId: number,
    query: Query<"list audit log events">,
  ) => ResponseEffect<Api.ListAuditLogEventsResponse>;
  /**
   * Streams a team's audit log events within a time range across pages,
   * requesting each page only when the consumer needs it.
   *
   * @category Audit logs
   *
   * @param teamId - The team's ID.
   * @param query - The same query as `listAuditLogEvents`. A `cursor` starts
   *   the stream at that page.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   *
   * @see {@link Service.listAuditLogEvents} for one page and its continuation cursor.
   */
  readonly streamAuditLogEvents: (
    teamId: number,
    query: Query<"list audit log events">,
  ) => ItemStream<Api.AuditLogEventResponse>;
  /**
   * Invites a person to a team by email with a built-in or custom role.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   * @param body - The invitee's `email` and role assignment.
   */
  readonly inviteTeamMember: (
    teamId: number,
    body: InviteTeamMemberInput,
  ) => ResponseEffect<void>;
  /**
   * Lists a team's pending invitations.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   */
  readonly listPendingTeamInvites: (
    teamId: number,
  ) => ResponseEffect<Api.PlatformListInvitationsResponse>;
  /**
   * Cancels a pending invitation to a team.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   * @param body - The invitee's `email`.
   */
  readonly cancelTeamMemberInvite: (
    teamId: number,
    body: Api.CancelInvitationArgs,
  ) => ResponseEffect<void>;
  /**
   * Lists a project's default environment variables, with each value
   * `Redacted`.
   *
   * @category Environment variables
   *
   * @param projectId - The project's ID.
   * @param query - Optional filters: an exact `name` and a `deploymentType`.
   */
  readonly listDefaultEnvironmentVariables: (
    projectId: number,
    query?: Query<"list default environment variables">,
  ) => ResponseEffect<
    Omit<Api.PaginatedDefaultEnvironmentVariablesResponse, "items"> & {
      items: Array<WithSecret<Api.DefaultEnvironmentVariableResponse, "value">>;
    }
  >;
  /**
   * Sets and deletes default environment variables of a project in one request.
   *
   * @category Environment variables
   *
   * @param projectId - The project's ID.
   * @param body - The changes to apply. `Redacted` values are revealed only
   *   when the Effect runs.
   */
  readonly updateDefaultEnvironmentVariables: (
    projectId: number,
    body: UpdateDefaultEnvironmentVariablesInput,
  ) => ResponseEffect<void>;
  /**
   * Creates a custom role for a team.
   *
   * @category Custom roles
   *
   * @param teamId - The team's ID.
   * @param body - The role's `name`, optional `description`, and permission
   *   `statements`.
   *
   * @returns An Effect of the created role, including its `id`.
   */
  readonly createCustomRole: (
    teamId: number,
    body: Api.CreateCustomRoleArgs,
  ) => ResponseEffect<Api.CustomRoleResponse>;
  /**
   * Lists one page of a team's custom roles.
   *
   * @category Custom roles
   *
   * @param teamId - The team's ID.
   * @param query - An optional page size `limit` and the `cursor` of a previous
   *   page.
   *
   * @see {@link Service.streamCustomRoles} to consume roles without a pagination loop.
   */
  readonly listCustomRoles: (
    teamId: number,
    query?: Query<"list custom roles">,
  ) => ResponseEffect<Api.ListCustomRolesResponse>;
  /**
   * Streams a team's custom roles across pages, requesting each page only when
   * the consumer needs it.
   *
   * @category Custom roles
   *
   * @param teamId - The team's ID.
   * @param query - The same query as `listCustomRoles`.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   *
   * @see {@link Service.listCustomRoles} for one page and its continuation cursor.
   */
  readonly streamCustomRoles: (
    teamId: number,
    query?: Query<"list custom roles">,
  ) => ItemStream<Api.CustomRoleResponse>;
  /**
   * Replaces a custom role's name, description, and permission statements.
   *
   * @category Custom roles
   *
   * @param teamId - The team's ID.
   * @param body - The role's `id` with its new `name`, `description`, and
   *   `statements`.
   *
   * @returns An Effect of the updated role.
   */
  readonly updateCustomRole: (
    teamId: number,
    body: Api.UpdateCustomRoleArgs,
  ) => ResponseEffect<Api.CustomRoleResponse>;
  /**
   * Deletes a custom role from a team.
   *
   * **Gotchas**
   *
   * Convex rejects the deletion while the role is attached to a team member.
   * Reassign those members with `updateTeamMemberRole` first.
   *
   * @category Custom roles
   *
   * @param teamId - The team's ID.
   * @param body - The role's `id`.
   */
  readonly deleteCustomRole: (
    teamId: number,
    body: Api.DeleteCustomRoleArgs,
  ) => ResponseEffect<void>;
  /**
   * Assigns a team member either a built-in role or a set of custom roles.
   *
   * **Details**
   *
   * Setting a built-in `role` clears the member's custom roles. Setting
   * `customRoles` gives the member the `custom` role.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   * @param body - The `memberId` and the new role assignment.
   */
  readonly updateTeamMemberRole: (
    teamId: number,
    body: UpdateTeamMemberRoleInput,
  ) => ResponseEffect<void>;
}

const credentialBody = (input: {
  readonly id: string | Redacted.Redacted<string>;
}) => ({
  get id() {
    return Redacted.isRedacted(input.id) ? Redacted.value(input.id) : input.id;
  },
});

const streamItems = <Q extends { cursor?: string | null }, A, E>(
  operation: string,
  query: Q,
  list: (
    query: Q,
  ) => Effect.Effect<
    { items: ReadonlyArray<A>; pagination: Api.PaginationMetadata },
    E
  >,
) =>
  Pagination.stream(
    operation,
    query.cursor ?? undefined,
    (cursor) => list(cursor === undefined ? query : { ...query, cursor }),
    (page) => page.items,
  );

/**
 * Creates a client for the Convex management API without sending a request.
 *
 * **Gotchas**
 *
 * An unusable `options.baseUrl` does not throw. Every operation of the returned
 * client then fails with `InvalidRequest`. The URL must use `http` or `https`
 * and have no credentials, query, or fragment.
 *
 * **Example** (Listing the first page of a team's projects)
 *
 * ```ts
 * import { ManagementClient } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 *
 * const firstPage = Effect.gen(function* () {
 *   const token = yield* Config.Redacted("CONVEX_ACCESS_TOKEN");
 *   const teamId = yield* Config.Number("CONVEX_TEAM_ID");
 *   const client = ManagementClient.make(token);
 *   const page = yield* client.listProjects(teamId, { limit: 20 });
 *   return page.items;
 * });
 * ```
 *
 * @category Constructors
 *
 * @param token - A Convex access token, such as a team access token. Read it
 *   from a server or CI secret store; don't put it in browser code.
 * @param options - Transport options.
 *
 * @returns The management API's operations.
 *
 * @see {@link layer} to provide the client to Effects that require {@link ManagementClient}.
 */
export const make = (
  token: Redacted.Redacted<string>,
  options?: Options,
): Service => {
  const defaultBaseUrl =
    typeof provisionHost === "string" ? provisionHost : productionProvisionHost;
  const baseUrl = Client.normalizeBaseUrl(options?.baseUrl ?? defaultBaseUrl);
  const { request } = Client.make<Api.paths>(
    baseUrl === undefined
      ? undefined
      : () => {
          // oxlint-disable-next-line typescript/no-unsafe-assignment -- The SDK's CommonJS declarations leave its client type unresolved; Client.make checks this binding against openapi-fetch's own Client type.
          const sdk: Client.Sdk<Api.paths> = token.pipe(
            Redacted.value,
            createManagementClient,
          );
          return sdk;
        },
    management,
    options?.fetch,
    options?.baseUrl === undefined && baseUrl !== undefined
      ? `${baseUrl}/v1`
      : baseUrl,
  );

  const listProjects: Service["listProjects"] = (teamId, query = {}) =>
    request("listProjects", "get", "/teams/{team_id}/projects", {
      params: { path: { team_id: teamId }, query },
    });

  const listTeamDeployments: Service["listTeamDeployments"] = (
    teamId,
    query = {},
  ) =>
    request("listTeamDeployments", "get", "/teams/{team_id}/list_deployments", {
      params: { path: { team_id: teamId }, query },
    });

  const listPersonalAccessTokens: Service["listPersonalAccessTokens"] = (
    query = {},
  ) =>
    request("listPersonalAccessTokens", "get", "/list_personal_access_tokens", {
      params: { query },
    });

  const listTeamAccessTokens: Service["listTeamAccessTokens"] = (
    teamId,
    query = {},
  ) =>
    request(
      "listTeamAccessTokens",
      "get",
      "/teams/{team_id}/list_access_tokens",
      { params: { path: { team_id: teamId }, query } },
    );

  const listAuditLogEvents: Service["listAuditLogEvents"] = (teamId, query) =>
    request(
      "listAuditLogEvents",
      "get",
      "/teams/{team_id}/list_audit_log_events",
      { params: { path: { team_id: teamId }, query } },
    );

  const listCustomRoles: Service["listCustomRoles"] = (teamId, query = {}) =>
    request("listCustomRoles", "get", "/teams/{team_id}/list_custom_roles", {
      params: { path: { team_id: teamId }, query },
    });

  return {
    createProject: (teamId, body) =>
      request("createProject", "post", "/teams/{team_id}/create_project", {
        params: { path: { team_id: teamId } },
        body,
      }),
    getProject: (projectId) =>
      request("getProject", "get", "/projects/{project_id}", {
        params: { path: { project_id: projectId } },
      }),
    updateProject: (projectId, body) =>
      request("updateProject", "patch", "/projects/{project_id}", {
        params: { path: { project_id: projectId } },
        body,
      }),
    listProjects,
    streamProjects: (teamId, query = {}) =>
      streamItems("listProjects", query, (next) => listProjects(teamId, next)),
    listDeployments: (projectId, query = {}) =>
      request(
        "listDeployments",
        "get",
        "/projects/{project_id}/list_deployments",
        { params: { path: { project_id: projectId }, query } },
      ),
    getProjectDeployment: (projectId, query = {}) =>
      request(
        "getProjectDeployment",
        "get",
        "/projects/{project_id}/deployment",
        { params: { path: { project_id: projectId }, query } },
      ),
    getProjectDeploymentBySlug: (teamIdOrSlug, projectSlug, query = {}) =>
      request(
        "getProjectDeploymentBySlug",
        "get",
        "/teams/{team_id_or_slug}/projects/{project_slug}/deployment",
        {
          params: {
            path: { team_id_or_slug: teamIdOrSlug, project_slug: projectSlug },
            query,
          },
        },
      ),
    deleteProject: (projectId) =>
      request("deleteProject", "post", "/projects/{project_id}/delete", {
        params: { path: { project_id: projectId } },
      }),
    getProjectBySlug: (teamIdOrSlug, projectSlug) =>
      request(
        "getProjectBySlug",
        "get",
        "/teams/{team_id_or_slug}/projects/{project_slug}",
        {
          params: {
            path: { team_id_or_slug: teamIdOrSlug, project_slug: projectSlug },
          },
        },
      ),
    createDeployment: (projectId, body) =>
      request(
        "createDeployment",
        "post",
        "/projects/{project_id}/create_deployment",
        { params: { path: { project_id: projectId } }, body },
      ),
    deleteDeployment: (name) =>
      request(
        "deleteDeployment",
        "post",
        "/deployments/{deployment_name}/delete",
        { params: { path: { deployment_name: name } } },
      ),
    getDeployment: (name) =>
      request("getDeployment", "get", "/deployments/{deployment_name}", {
        params: { path: { deployment_name: name } },
      }),
    updateDeployment: (name, body) =>
      request("updateDeployment", "patch", "/deployments/{deployment_name}", {
        params: { path: { deployment_name: name } },
        body,
      }),
    transferDeployment: (name, body) =>
      request(
        "transferDeployment",
        "post",
        "/deployments/{deployment_name}/transfer",
        { params: { path: { deployment_name: name } }, body },
      ),
    listDeploymentClasses: (teamId) =>
      request(
        "listDeploymentClasses",
        "get",
        "/teams/{team_id}/list_deployment_classes",
        { params: { path: { team_id: String(teamId) } } },
      ),
    listDeploymentRegions: (teamId) =>
      request(
        "listDeploymentRegions",
        "get",
        "/teams/{team_id}/list_deployment_regions",
        { params: { path: { team_id: String(teamId) } } },
      ),
    listTeamDeployments,
    streamTeamDeployments: (teamId, query = {}) =>
      streamItems("listTeamDeployments", query, (next) =>
        listTeamDeployments(teamId, next),
      ),
    listLocalTeamDeployments: (teamId) =>
      request(
        "listLocalTeamDeployments",
        "get",
        "/teams/{team_id}/list_local_deployments",
        { params: { path: { team_id: teamId } } },
      ),
    mintAiGatewayJwt: (name, body) =>
      request(
        "mintAiGatewayJwt",
        "post",
        "/deployments/{deployment_name}/mint_ai_gateway_jwt",
        { params: { path: { deployment_name: name } }, body },
      ).pipe(Effect.map(({ token: jwt }) => ({ token: Redacted.make(jwt) }))),
    createDeployKey: (name, body) =>
      request(
        "createDeployKey",
        "post",
        "/deployments/{deployment_name}/create_deploy_key",
        { params: { path: { deployment_name: name } }, body },
      ).pipe(
        Effect.map(({ deployKey }) => ({
          deployKey: Redacted.make(deployKey),
        })),
      ),
    listDeployKeys: (name) =>
      request(
        "listDeployKeys",
        "get",
        "/deployments/{deployment_name}/list_deploy_keys",
        { params: { path: { deployment_name: name } } },
      ),
    deleteDeployKey: (name, body) =>
      request(
        "deleteDeployKey",
        "post",
        "/deployments/{deployment_name}/delete_deploy_key",
        {
          params: { path: { deployment_name: name } },
          body: credentialBody(body),
        },
      ),
    createPreviewDeployKey: (projectId, body) =>
      request(
        "createPreviewDeployKey",
        "post",
        "/projects/{project_id}/create_preview_deploy_key",
        { params: { path: { project_id: projectId } }, body },
      ).pipe(
        Effect.map(({ previewDeployKey }) => ({
          previewDeployKey: Redacted.make(previewDeployKey),
        })),
      ),
    listPreviewDeployKeys: (projectId, query = {}) =>
      request(
        "listPreviewDeployKeys",
        "get",
        "/projects/{project_id}/list_preview_deploy_keys",
        { params: { path: { project_id: projectId }, query } },
      ),
    deletePreviewDeployKey: (projectId, body) =>
      request(
        "deletePreviewDeployKey",
        "post",
        "/projects/{project_id}/delete_preview_deploy_key",
        {
          params: { path: { project_id: projectId } },
          body: credentialBody(body),
        },
      ),
    listPersonalAccessTokens,
    streamPersonalAccessTokens: (query = {}) =>
      streamItems("listPersonalAccessTokens", query, listPersonalAccessTokens),
    createPersonalAccessToken: (body) =>
      request(
        "createPersonalAccessToken",
        "post",
        "/create_personal_access_token",
        { body },
      ).pipe(
        Effect.map(({ accessToken }) => ({
          accessToken: Redacted.make(accessToken),
        })),
      ),
    deletePersonalAccessToken: (body) =>
      request(
        "deletePersonalAccessToken",
        "post",
        "/delete_personal_access_token",
        { body: credentialBody(body) },
      ),
    listTeamAccessTokens,
    streamTeamAccessTokens: (teamId, query = {}) =>
      streamItems("listTeamAccessTokens", query, (next) =>
        listTeamAccessTokens(teamId, next),
      ),
    deleteTeamAccessToken: (teamId, body) =>
      request(
        "deleteTeamAccessToken",
        "post",
        "/teams/{team_id}/delete_access_token",
        { params: { path: { team_id: teamId } }, body: credentialBody(body) },
      ),
    getTokenDetails: request("getTokenDetails", "get", "/token_details"),
    createCustomDomain: (name, body) =>
      request(
        "createCustomDomain",
        "post",
        "/deployments/{deployment_name}/create_custom_domain",
        { params: { path: { deployment_name: name } }, body },
      ),
    deleteCustomDomain: (name, body) =>
      request(
        "deleteCustomDomain",
        "post",
        "/deployments/{deployment_name}/delete_custom_domain",
        { params: { path: { deployment_name: name } }, body },
      ),
    listCustomDomains: (name) =>
      request(
        "listCustomDomains",
        "get",
        "/deployments/{deployment_name}/custom_domains",
        { params: { path: { deployment_name: name } } },
      ),
    listTeamMembers: (teamId) =>
      request("listTeamMembers", "get", "/teams/{team_id}/list_members", {
        params: { path: { team_id: String(teamId) } },
      }),
    createTeam: (body) =>
      request("createTeam", "post", "/teams/create_team", { body }).pipe(
        Effect.mapError(Client.forCreateTeam),
      ),
    createTeamAccessToken: (teamId, body) => {
      const params = { path: { team_id: teamId } };
      return request(
        "createTeamAccessToken",
        "post",
        "/teams/{team_id}/create_access_token",
        body === undefined ? { params } : { params, body },
      ).pipe(
        Effect.mapBoth({
          onFailure: Client.forCreateTeamAccessToken,
          onSuccess: ({ accessToken, tokenType }) => ({
            accessToken: Redacted.make(accessToken),
            tokenType,
          }),
        }),
      );
    },
    listAuditLogEvents,
    streamAuditLogEvents: (teamId, query) =>
      streamItems("listAuditLogEvents", query, (next) =>
        listAuditLogEvents(teamId, next),
      ),
    inviteTeamMember: (teamId, body) =>
      request(
        "inviteTeamMember",
        "post",
        "/teams/{team_id}/invite_team_member",
        { params: { path: { team_id: String(teamId) } }, body },
      ),
    listPendingTeamInvites: (teamId) =>
      request(
        "listPendingTeamInvites",
        "get",
        "/teams/{team_id}/list_pending_invites",
        { params: { path: { team_id: String(teamId) } } },
      ),
    cancelTeamMemberInvite: (teamId, body) =>
      request(
        "cancelTeamMemberInvite",
        "post",
        "/teams/{team_id}/cancel_team_member_invite",
        { params: { path: { team_id: String(teamId) } }, body },
      ),
    listDefaultEnvironmentVariables: (projectId, query = {}) =>
      request(
        "listDefaultEnvironmentVariables",
        "get",
        "/projects/{project_id}/list_default_environment_variables",
        { params: { path: { project_id: projectId }, query } },
      ).pipe(
        Effect.map(({ items, pagination }) => ({
          items: Array.map(items, ({ name, value, deploymentTypes }) => ({
            name,
            value: Redacted.make(value),
            deploymentTypes,
          })),
          pagination,
        })),
      ),
    updateDefaultEnvironmentVariables: (projectId, body) =>
      request(
        "updateDefaultEnvironmentVariables",
        "post",
        "/projects/{project_id}/update_default_environment_variables",
        {
          params: { path: { project_id: projectId } },
          get body() {
            return {
              changes: Array.map(body.changes, ({ value, ...change }) =>
                value === undefined
                  ? change
                  : {
                      ...change,
                      value: Redacted.isRedacted(value)
                        ? Redacted.value(value)
                        : value,
                    },
              ),
            };
          },
        },
      ),
    createCustomRole: (teamId, body) =>
      request(
        "createCustomRole",
        "post",
        "/teams/{team_id}/create_custom_role",
        { params: { path: { team_id: teamId } }, body },
      ),
    listCustomRoles,
    streamCustomRoles: (teamId, query = {}) =>
      streamItems("listCustomRoles", query, (next) =>
        listCustomRoles(teamId, next),
      ),
    updateCustomRole: (teamId, body) =>
      request(
        "updateCustomRole",
        "post",
        "/teams/{team_id}/update_custom_role",
        { params: { path: { team_id: teamId } }, body },
      ),
    deleteCustomRole: (teamId, body) =>
      request(
        "deleteCustomRole",
        "post",
        "/teams/{team_id}/delete_custom_role",
        { params: { path: { team_id: teamId } }, body },
      ),
    updateTeamMemberRole: (teamId, body) =>
      request(
        "updateTeamMemberRole",
        "post",
        "/teams/{team_id}/update_team_member_role",
        { params: { path: { team_id: teamId } }, body },
      ),
  };
};

/**
 * Service tag for the management API client. Yield it to use the operations in
 * {@link Service}, and supply it with {@link layer}.
 *
 * @category Tags
 */
export class ManagementClient extends Context.Service<
  ManagementClient,
  Service
>()("@confect/platform/ManagementClient") {}

/**
 * Creates a layer that provides a {@link ManagementClient} for one access
 * token.
 *
 * **Details**
 *
 * Building the layer constructs the client with {@link make}. It sends no
 * request and has no finalizer.
 *
 * **Example** (Collecting project names through the service)
 *
 * ```ts
 * import { ManagementClient } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 * import * as Stream from "effect/Stream";
 *
 * const firstTenNames = (teamId: number) =>
 *   Effect.gen(function* () {
 *     const client = yield* ManagementClient.ManagementClient;
 *     return yield* client.streamProjects(teamId).pipe(
 *       Stream.map((project) => project.name),
 *       Stream.take(10),
 *       Stream.runCollect,
 *     );
 *   });
 *
 * const program = Effect.gen(function* () {
 *   const token = yield* Config.Redacted("CONVEX_ACCESS_TOKEN");
 *   const teamId = yield* Config.Number("CONVEX_TEAM_ID");
 *   return yield* firstTenNames(teamId).pipe(
 *     Effect.provide(ManagementClient.layer(token)),
 *   );
 * });
 * ```
 *
 * @category Layers
 *
 * @param token - A Convex access token, such as a team access token.
 * @param options - Transport options.
 *
 * @returns A layer providing {@link ManagementClient}.
 */
export const layer = (token: Redacted.Redacted<string>, options?: Options) =>
  Layer.sync(ManagementClient, () => make(token, options));
