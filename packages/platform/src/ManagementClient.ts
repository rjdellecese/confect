import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import type * as Schedule from "effect/Schedule";
import type * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as Api from "./internal/_generated/ManagementApi.js";
import * as Client from "./internal/Client.js";
import type * as ErrorCode from "./internal/ErrorCode.js";
import * as Pagination from "./internal/Pagination.js";
import * as PlatformError from "./PlatformError.js";

/**
 * Options for a management client.
 *
 * @category Configuration
 */
export interface Options {
  /**
   * The management API's base URL including its version path, such as
   * `https://api.convex.dev/v1`, which is the default.
   *
   * @category Configuration
   */
  readonly baseUrl?: string;
  /**
   * How the client retries an operation that is safe to repeat after a
   * transient failure: a 429, 500, 502, 503, or 504 response, or a
   * `TransportError`. By default it retries up to twice, waiting about 250
   * milliseconds and then 500 milliseconds, each varied by up to 20 percent,
   * and at least as long as a `Retry-After` header asks.
   *
   * @category Configuration
   */
  readonly retry?: {
    /**
     * The most retries after the first attempt. `0` sends every request once.
     *
     * @default 2
     */
    readonly times?: number;
    /**
     * The delays between attempts, in place of the default backoff. Its input
     * is the failure being retried, and retrying stops when it ends. A
     * `Retry-After` header still sets the shortest delay.
     */
    readonly schedule?: Schedule.Schedule<
      unknown,
      PlatformError.RequestFailure
    >;
  };
}

type ResponseEffect<A, E = never> = Effect.Effect<
  A,
  PlatformError.ManagementRequestFailure | E
>;
type ItemStream<A, E = never> = Stream.Stream<
  A,
  PlatformError.ManagementRequestFailure | PlatformError.InvalidPagination | E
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

type WithoutNull<T, Keys extends keyof T> = {
  [K in keyof T]: K extends Keys ? Exclude<T[K], null> : T[K];
};

/**
 * Input for `createProject`: the `projectName`, optional `tags`, and a
 * `deploymentType` of `"dev"` or `"prod"` to also provision that deployment,
 * optionally with its `deploymentClass` and `deploymentRegion`.
 *
 * @category Models
 */
export type CreateProjectInput = Pick<
  WithoutNull<Api.PlatformCreateProjectArgs, "tags">,
  "projectName" | "tags"
> &
  (
    | {
        readonly deploymentType?: never;
        readonly deploymentClass?: never;
        readonly deploymentRegion?: never;
      }
    | (Omit<
        Api.PlatformCreateProjectArgs,
        "projectName" | "tags" | "deploymentType"
      > & {
        readonly deploymentType: "dev" | "prod";
      })
  );

/**
 * Input for `updateProject`: a new `name`, `slug`, or set of `tags`. Omit a
 * field to keep its current value. `tags` replaces all of the project's tags,
 * so `[]` clears them.
 *
 * @category Models
 */
export type UpdateProjectInput = WithoutNull<
  Api.PlatformUpdateProjectArgs,
  "name" | "slug" | "tags"
>;

/**
 * Selects one deployment of a project for `getProjectDeployment` and
 * `getProjectDeploymentBySlug`: by its `reference`, as the project's default
 * production deployment with `defaultProd: true`, or as the calling member's
 * default development deployment with `defaultDev: true`.
 *
 * @category Models
 */
export type ProjectDeploymentQuery =
  | {
      readonly reference: Api.DeploymentReference;
      readonly defaultProd?: never;
      readonly defaultDev?: never;
    }
  | {
      readonly defaultProd: true;
      readonly reference?: never;
      readonly defaultDev?: never;
    }
  | {
      readonly defaultDev: true;
      readonly reference?: never;
      readonly defaultProd?: never;
    };

/**
 * Changes for `updateDeployment`. Omit a field to keep its current value.
 * `dashboardEditConfirmation` and `sendLogsToClient` accept `null` to restore
 * the deployment type's default, and `expiresAt` accepts `null` to clear the
 * expiration.
 *
 * @category Models
 */
export type UpdateDeploymentInput = WithoutNull<
  Api.PlatformUpdateDeploymentArgs,
  "reference" | "class" | "isDefault" | "deploymentType"
>;

/**
 * Query for `listTeamDeployments` and `streamTeamDeployments`: an optional page
 * size `limit` and `cursor`, a sort order, and filters.
 *
 * @category Models
 */
export type TeamDeploymentsQuery = Omit<
  Api.ListDeploymentsForTeamParams,
  "sortBy" | "sortOrder" | "deploymentType"
> & {
  readonly sortBy?: "createTime" | "lastDeployTime" | "reference";
  readonly sortOrder?: "asc" | "desc";
  readonly deploymentType?: Api.DeploymentType;
};

/**
 * Input for `mintAiGatewayJwt`.
 *
 * @category Models
 */
export interface MintAiGatewayJwtInput {
  /**
   * Claims that identify the function the token is minted for. Pass `{}` when
   * the caller is unknown. Otherwise `functionName` and `functionType` go
   * together, with a `componentPath` for a function outside the root
   * component.
   *
   * @category Models
   */
  readonly attribution:
    | {
        readonly componentPath?: never;
        readonly functionName?: never;
        readonly functionType?: never;
      }
    | {
        readonly componentPath?: string | null;
        readonly functionName: string;
        readonly functionType: string;
      };
}

/**
 * Changes that `updateDefaultEnvironmentVariables` applies in one request,
 * keyed by variable name and then by deployment type. A string or `Redacted`
 * value sets the default for that deployment type, and `null` deletes it if it
 * exists.
 *
 * **Example** (Setting and deleting defaults per deployment type)
 *
 * ```ts
 * import type { ManagementClient } from "@confect/platform";
 * import * as Redacted from "effect/Redacted";
 *
 * const changes = {
 *   API_URL: {
 *     prod: "https://api.example.com",
 *     dev: "http://localhost:3000",
 *   },
 *   API_KEY: { prod: Redacted.make("secret") },
 *   LEGACY_FLAG: { prod: null, dev: null },
 * } satisfies ManagementClient.UpdateDefaultEnvironmentVariablesInput;
 * ```
 *
 * @category Models
 */
export type UpdateDefaultEnvironmentVariablesInput = Readonly<
  Record<
    string,
    {
      readonly [Type in Api.DeploymentType]?:
        | string
        | Redacted.Redacted<string>
        | null;
    }
  >
>;

/**
 * Metadata of a deploy key as listed by `listDeployKeys` and
 * `listPreviewDeployKeys`. It never includes the key itself.
 *
 * **Details**
 *
 * `allowedActions` is typed as plain strings so that a key with an action newer
 * than the pinned management API document lists still decodes.
 *
 * @category Models
 */
export type DeployKey = Api.PlatformDeployKeyResponse;

/**
 * Operations of the Convex management API for the teams and projects an access
 * token can reach.
 *
 * **Details**
 *
 * Each operation is an Effect that sends its request when it runs, inside a
 * span named `ConvexPlatform.<operation>`, and validates a success response
 * against the schema generated from the pinned management API document.
 * `getTokenDetails` has no inputs, so it is an Effect value and not a method.
 * Interrupting the fiber aborts the request or the wait before a retry.
 *
 * Operations that create something or issue a credential send their request
 * once: `createProject`, `createDeployment`, `createDeployKey`,
 * `createPreviewDeployKey`, `createPersonalAccessToken`,
 * `createTeamAccessToken`, `createTeam`, `createCustomDomain`,
 * `createCustomRole`, `inviteTeamMember`, and `mintAiGatewayJwt`. Every other
 * operation reads, lists, updates, or deletes, and retries a 429, 500, 502,
 * 503, or 504 response or a `TransportError` as `Options.retry` configures. The
 * `stream*` operations retry each page.
 *
 * Every operation can fail with the errors in
 * `PlatformError.ManagementRequestFailure`, and each lists the errors that name
 * the Convex error codes it is known to return, such as `ProjectNotFound`. A
 * code an operation doesn't list arrives on a status-named error such as
 * `BadRequest`, as its `code`. The `stream*` operations can also fail with
 * `InvalidPagination`, and `createTeam` and `createTeamAccessToken` fail with
 * the errors Convex documents for them, whatever the code.
 *
 * Issued credentials, such as the `deployKey` from `createDeployKey`, are
 * `Redacted`. Inputs that identify a credential by its secret accept a
 * `Redacted` value.
 *
 * **Gotchas**
 *
 * A failed attempt may still have taken effect, so a retry can fail where the
 * first attempt succeeded. A retried delete whose earlier attempt succeeded
 * fails with an error such as `ProjectNotFound`.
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
   * @param body - The `projectName`, optional `tags`, and a `deploymentType`
   *   with optional class and region to also create that deployment.
   *
   * @returns An Effect of the project's `id` and `slug`. `deploymentName` and
   *   `deploymentUrl` are present only when a deployment was requested.
   */
  readonly createProject: (
    teamId: Api.TeamId,
    body: CreateProjectInput,
  ) => ResponseEffect<
    Api.PlatformCreateProjectResponse,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidSlug
    | PlatformError.InvalidProjectTag
    | PlatformError.TooManyProjectTags
    | PlatformError.InvalidDeploymentClass
  >;
  /**
   * Reads a project by its ID.
   *
   * @category Projects
   *
   * @param projectId - The project's ID.
   */
  readonly getProject: (
    projectId: Api.ProjectId,
  ) => ResponseEffect<Api.ProjectResponse, PlatformError.ProjectNotFound>;
  /**
   * Updates a project's name, slug, tags, or any of them.
   *
   * @category Projects
   *
   * @param projectId - The project's ID.
   * @param body - The new `name`, `slug`, and `tags`; omit a field to keep it.
   *
   * @returns An Effect of the updated project.
   */
  readonly updateProject: (
    projectId: Api.ProjectId,
    body: UpdateProjectInput,
  ) => ResponseEffect<
    Api.ProjectResponse,
    | PlatformError.ProjectNotFound
    | PlatformError.InvalidProjectName
    | PlatformError.InvalidSlug
    | PlatformError.SlugAlreadyTaken
    | PlatformError.InvalidProjectTag
    | PlatformError.TooManyProjectTags
  >;
  /**
   * Lists one page of a team's projects, ordered by descending project ID.
   *
   * @category Projects
   *
   * @param teamId - The team whose projects to list.
   * @param query - An optional page size `limit`, the `cursor` of a previous
   *   page, a search `q` over names and slugs, and `tag` to keep the projects
   *   that have any of those tags.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata.
   *
   * @see {@link Service.streamProjects} to consume projects without a pagination loop.
   */
  readonly listProjects: (
    teamId: Api.TeamId,
    query?: Api.ListProjectsParams,
  ) => ResponseEffect<
    Api.PlatformPaginatedProjectsResponse,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidCursor
    | PlatformError.InvalidPaginationLimit
  >;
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
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listProjects} for one page and its continuation cursor.
   */
  readonly streamProjects: (
    teamId: Api.TeamId,
    query?: Api.ListProjectsParams,
  ) => ItemStream<
    Api.ProjectResponse,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidCursor
    | PlatformError.InvalidPaginationLimit
  >;
  /**
   * Lists one page of the distinct tags on a team's projects, ordered by name.
   *
   * @category Projects
   *
   * @param teamId - The team whose project tags to list.
   * @param query - An optional page size `limit` and the `cursor` of a previous
   *   page.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata.
   *
   * @see {@link Service.streamProjectTags} to consume tags without a pagination loop.
   */
  readonly listProjectTags: (
    teamId: Api.TeamId,
    query?: Api.ListProjectTagsParams,
  ) => ResponseEffect<
    Api.ProjectTagsResponse,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidCursor
    | PlatformError.InvalidPaginationLimit
  >;
  /**
   * Streams the distinct tags on a team's projects across pages, requesting
   * each page only when the consumer needs it.
   *
   * @category Projects
   *
   * @param teamId - The team whose project tags to stream.
   * @param query - The same query as `listProjectTags`. A `cursor` starts the
   *   stream at that page, and `limit` sets the size of each request.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listProjectTags} for one page and its continuation cursor.
   */
  readonly streamProjectTags: (
    teamId: Api.TeamId,
    query?: Api.ListProjectTagsParams,
  ) => ItemStream<
    Api.ProjectTagResponse,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidCursor
    | PlatformError.InvalidPaginationLimit
  >;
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
    projectId: Api.ProjectId,
    query?: Api.ListDeploymentsParams,
  ) => ResponseEffect<
    ReadonlyArray<Api.PlatformDeploymentResponse>,
    PlatformError.ProjectNotFound
  >;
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
   *
   * @returns An Effect of the deployment. It fails with `DeploymentNotFound`
   *   when no deployment matches the query.
   */
  readonly getProjectDeployment: (
    projectId: Api.ProjectId,
    query: ProjectDeploymentQuery,
  ) => ResponseEffect<
    Api.PlatformDeploymentResponse,
    PlatformError.ProjectNotFound | PlatformError.DeploymentNotFound
  >;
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
   *
   * @returns An Effect of the deployment. It fails with `DeploymentNotFound`
   *   when no deployment matches the query.
   */
  readonly getProjectDeploymentBySlug: (
    teamIdOrSlug: Api.TeamId | Api.TeamSlug,
    projectSlug: Api.ProjectSlug,
    query: ProjectDeploymentQuery,
  ) => ResponseEffect<
    Api.PlatformDeploymentResponse,
    | PlatformError.TeamNotFound
    | PlatformError.ProjectNotFound
    | PlatformError.DeploymentNotFound
  >;
  /**
   * Deletes a project.
   *
   * **Details**
   *
   * Convex keeps a deleted project recoverable for seven days. Find it with
   * `listDeletedProjects` and restore it with `recoverProject`.
   *
   * **Gotchas**
   *
   * Convex also deletes every deployment in the project.
   *
   * @category Projects
   *
   * @param projectId - The project's ID.
   */
  readonly deleteProject: (
    projectId: Api.ProjectId,
  ) => ResponseEffect<void, PlatformError.ProjectNotFound>;
  /**
   * Lists one page of a team's deleted projects that can still be recovered,
   * newest first.
   *
   * @category Projects
   *
   * @param teamId - The team whose deleted projects to list.
   * @param query - An optional page size `limit` and the `cursor` of a previous
   *   page.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata. Each
   *   project's `recoverableUntil` is the last time `recoverProject` can
   *   restore it.
   *
   * @see {@link Service.streamDeletedProjects} to consume deleted projects without a pagination loop.
   */
  readonly listDeletedProjects: (
    teamId: Api.TeamId,
    query?: Api.ListDeletedProjectsParams,
  ) => ResponseEffect<
    Api.PaginatedDeletedProjectsResponse,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidCursor
    | PlatformError.InvalidPaginationLimit
  >;
  /**
   * Streams a team's recoverable deleted projects across pages, requesting each
   * page only when the consumer needs it.
   *
   * @category Projects
   *
   * @param teamId - The team whose deleted projects to stream.
   * @param query - The same query as `listDeletedProjects`. A `cursor` starts
   *   the stream at that page, and `limit` sets the size of each request.
   *
   * @returns A stream of items that also fails with `InvalidPagination` when a
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listDeletedProjects} for one page and its continuation cursor.
   */
  readonly streamDeletedProjects: (
    teamId: Api.TeamId,
    query?: Api.ListDeletedProjectsParams,
  ) => ItemStream<
    Api.DeletedProject,
    | PlatformError.TeamNotFound
    | PlatformError.InvalidCursor
    | PlatformError.InvalidPaginationLimit
  >;
  /**
   * Recovers a deleted project and its eligible deployments.
   *
   * @category Projects
   *
   * @param teamId - The team the project belonged to.
   * @param projectId - The deleted project's ID.
   */
  readonly recoverProject: (
    teamId: Api.TeamId,
    projectId: Api.ProjectId,
  ) => ResponseEffect<void, PlatformError.ProjectNotFound>;
  /**
   * Reads a project by its team and slug.
   *
   * @category Projects
   *
   * @param teamIdOrSlug - The team's ID or slug.
   * @param projectSlug - The project's slug.
   *
   * @returns An Effect of the project. It fails with `TeamNotFound` or
   *   `ProjectNotFound` when Convex finds no such team or project.
   */
  readonly getProjectBySlug: (
    teamIdOrSlug: Api.TeamId | Api.TeamSlug,
    projectSlug: Api.ProjectSlug,
  ) => ResponseEffect<
    Api.ProjectResponse,
    PlatformError.TeamNotFound | PlatformError.ProjectNotFound
  >;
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
    projectId: Api.ProjectId,
    body: CreateDeploymentInput,
  ) => ResponseEffect<
    Api.PlatformDeploymentResponse,
    | PlatformError.ProjectNotFound
    | PlatformError.DeploymentAlreadyExists
    | PlatformError.DeploymentReferenceAlreadyExists
    | PlatformError.InvalidDeploymentReference
    | PlatformError.InvalidDeploymentClass
    | PlatformError.InvalidExpiresAt
  >;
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
  readonly deleteDeployment: (
    name: Api.DeploymentName,
  ) => ResponseEffect<
    void,
    PlatformError.DeploymentNotFound | PlatformError.InvalidDeploymentName
  >;
  /**
   * Reads a cloud deployment by its name.
   *
   * @category Deployments
   *
   * @param name - The deployment's name, such as `happy-animal-123`.
   */
  readonly getDeployment: (
    name: Api.DeploymentName,
  ) => ResponseEffect<
    Api.PlatformDeploymentResponse,
    PlatformError.DeploymentNotFound | PlatformError.InvalidDeploymentName
  >;
  /**
   * Updates properties of a deployment, such as its reference or expiration,
   * leaving the fields that `body` omits unchanged.
   *
   * @category Deployments
   *
   * @param name - The deployment's name.
   * @param body - The fields to change.
   */
  readonly updateDeployment: (
    name: Api.DeploymentName,
    body: UpdateDeploymentInput,
  ) => ResponseEffect<
    void,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.DeploymentReferenceAlreadyExists
    | PlatformError.InvalidDeploymentReference
    | PlatformError.InvalidDeploymentClass
    | PlatformError.InvalidExpiresAt
    | PlatformError.InvalidIsDefault
    | PlatformError.IsDefaultRequired
  >;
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
    name: Api.DeploymentName,
    body: Api.PlatformTransferDeploymentArgs,
  ) => ResponseEffect<
    void,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.ProjectNotFound
  >;
  /**
   * Lists the deployment classes available to a team.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   */
  readonly listDeploymentClasses: (
    teamId: Api.TeamId,
  ) => ResponseEffect<
    Api.ListDeploymentClassesResponse,
    PlatformError.TeamNotFound | PlatformError.ServiceAccountCannotManageTeam
  >;
  /**
   * Lists the deployment regions available to a team.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   */
  readonly listDeploymentRegions: (
    teamId: Api.TeamId,
  ) => ResponseEffect<
    Api.ListDeploymentRegionsResponse,
    PlatformError.TeamNotFound
  >;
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
    teamId: Api.TeamId,
    query?: TeamDeploymentsQuery,
  ) => ResponseEffect<
    Api.PaginatedDeploymentsResponse,
    PlatformError.TeamNotFound | PlatformError.InvalidCursor
  >;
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
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listTeamDeployments} for one page and its continuation cursor.
   */
  readonly streamTeamDeployments: (
    teamId: Api.TeamId,
    query?: TeamDeploymentsQuery,
  ) => ItemStream<
    Api.PlatformDeploymentResponse,
    PlatformError.TeamNotFound | PlatformError.InvalidCursor
  >;
  /**
   * Lists a team's local deployments.
   *
   * @category Deployments
   *
   * @param teamId - The team's ID.
   */
  readonly listLocalTeamDeployments: (
    teamId: Api.TeamId,
  ) => ResponseEffect<
    Api.ListLocalDeploymentsResponse,
    PlatformError.TeamNotFound
  >;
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
    name: Api.DeploymentName,
    body: MintAiGatewayJwtInput,
  ) => ResponseEffect<
    WithSecret<Api.MintLocalAiGatewayJwtResponse, "token">,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.NotALocalDeployment
  >;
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
    name: Api.DeploymentName,
    body: Api.PlatformCreateDeployKeyArgs,
  ) => ResponseEffect<
    WithSecret<Api.PlatformCreateDeployKeyResponse, "deployKey">,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.InvalidAllowedOperations
  >;
  /**
   * Lists the metadata of every deploy key of a deployment.
   *
   * @category Deploy keys
   *
   * @param name - The deployment's name.
   */
  readonly listDeployKeys: (
    name: Api.DeploymentName,
  ) => ResponseEffect<
    ReadonlyArray<DeployKey>,
    PlatformError.DeploymentNotFound | PlatformError.InvalidDeploymentName
  >;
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
    name: Api.DeploymentName,
    body: SecretInput<Api.PlatformDeleteDeployKeyArgs, "id">,
  ) => ResponseEffect<
    void,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.DeployKeyNotFound
  >;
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
    projectId: Api.ProjectId,
    body: Api.PlatformCreatePreviewDeployKeyArgs,
  ) => ResponseEffect<
    WithSecret<Api.PlatformCreatePreviewDeployKeyResponse, "previewDeployKey">,
    PlatformError.ProjectNotFound | PlatformError.InvalidExpiresAt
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
    projectId: Api.ProjectId,
    query?: Api.ListPreviewDeployKeysParams,
  ) => ResponseEffect<
    Api.PlatformListPreviewDeployKeysResponse,
    PlatformError.ProjectNotFound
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
    projectId: Api.ProjectId,
    body: SecretInput<Api.PlatformDeletePreviewDeployKeyArgs, "id">,
  ) => ResponseEffect<
    void,
    PlatformError.ProjectNotFound | PlatformError.PreviewDeployKeyNotFound
  >;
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
    query?: Api.ListPersonalAccessTokensParams,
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
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listPersonalAccessTokens} for one page and its continuation cursor.
   */
  readonly streamPersonalAccessTokens: (
    query?: Api.ListPersonalAccessTokensParams,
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
    teamId: Api.TeamId,
    query?: Api.ListTeamAccessTokensParams,
  ) => ResponseEffect<
    Api.ListTeamAccessTokensResponse,
    PlatformError.TeamNotFound | PlatformError.InvalidCursor
  >;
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
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listTeamAccessTokens} for one page and its continuation cursor.
   */
  readonly streamTeamAccessTokens: (
    teamId: Api.TeamId,
    query?: Api.ListTeamAccessTokensParams,
  ) => ItemStream<
    Api.TeamAccessTokenResponse,
    PlatformError.TeamNotFound | PlatformError.InvalidCursor
  >;
  /**
   * Deletes a team access token.
   *
   * @category Access tokens
   *
   * @param teamId - The team's ID.
   * @param body - The token to delete in `id`: its secret value or its name.
   */
  readonly deleteTeamAccessToken: (
    teamId: Api.TeamId,
    body: SecretInput<Api.DeleteTeamAccessTokenArgs, "id">,
  ) => ResponseEffect<void>;
  /**
   * Effect that reads the details of the client's own access token,
   * discriminated by `type`. Use it to find the `teamId` of a team token, for
   * example one received from an OAuth flow.
   *
   * @category Access tokens
   */
  readonly getTokenDetails: ResponseEffect<
    Api.PlatformTokenDetailsResponse,
    PlatformError.NotOAuthTeamToken
  >;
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
    name: Api.DeploymentName,
    body: Api.PlatformDeleteCustomDomainArgs,
  ) => ResponseEffect<
    void,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.VanityDomainsDisabled
  >;
  /**
   * Removes a custom domain from a deployment.
   *
   * @category Custom domains
   *
   * @param name - The deployment's name.
   * @param body - The `domain` and its `requestDestination`.
   */
  readonly deleteCustomDomain: (
    name: Api.DeploymentName,
    body: Api.PlatformDeleteCustomDomainArgs,
  ) => ResponseEffect<
    void,
    PlatformError.DeploymentNotFound | PlatformError.InvalidDeploymentName
  >;
  /**
   * Lists the custom domains configured for a deployment.
   *
   * @category Custom domains
   *
   * @param name - The deployment's name.
   */
  readonly listCustomDomains: (
    name: Api.DeploymentName,
  ) => ResponseEffect<
    Api.PlatformListCustomDomainsResponse,
    | PlatformError.DeploymentNotFound
    | PlatformError.InvalidDeploymentName
    | PlatformError.VanityDomainsDisabled
  >;
  /**
   * Lists the members of a team.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   */
  readonly listTeamMembers: (
    teamId: Api.TeamId,
  ) => ResponseEffect<
    Api.PlatformListTeamMembersResponse,
    PlatformError.TeamNotFound
  >;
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
    teamId: Api.TeamId,
    body?: Api.CreateTeamAccessTokenArgs | null,
  ) => ResponseEffect<
    WithSecret<Api.CreateTeamAccessTokenResponse, "accessToken">,
    PlatformError.TeamNotFound | PlatformError.TeamAccessTokenForbidden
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
    teamId: Api.TeamId,
    query: Api.ListAuditLogEventsParams,
  ) => ResponseEffect<
    Api.ListAuditLogEventsResponse,
    PlatformError.TeamNotFound | PlatformError.AuditLogsDisabled
  >;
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
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listAuditLogEvents} for one page and its continuation cursor.
   */
  readonly streamAuditLogEvents: (
    teamId: Api.TeamId,
    query: Api.ListAuditLogEventsParams,
  ) => ItemStream<
    Api.AuditLogEventResponse,
    PlatformError.TeamNotFound | PlatformError.AuditLogsDisabled
  >;
  /**
   * Invites a person to a team by email with a built-in or custom role.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   * @param body - The invitee's `email` and role assignment.
   */
  readonly inviteTeamMember: (
    teamId: Api.TeamId,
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
    teamId: Api.TeamId,
  ) => ResponseEffect<
    Api.PlatformListInvitationsResponse,
    PlatformError.TeamNotFound
  >;
  /**
   * Cancels a pending invitation to a team.
   *
   * @category Teams
   *
   * @param teamId - The team's ID.
   * @param body - The invitee's `email`.
   */
  readonly cancelTeamMemberInvite: (
    teamId: Api.TeamId,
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
    projectId: Api.ProjectId,
    query?: Api.ListDefaultEnvironmentVariablesParams,
  ) => ResponseEffect<
    Omit<Api.PaginatedDefaultEnvironmentVariablesResponse, "items"> & {
      items: Array<WithSecret<Api.DefaultEnvironmentVariableResponse, "value">>;
    },
    PlatformError.ProjectNotFound
  >;
  /**
   * Sets and deletes default environment variables of a project in one request.
   *
   * @category Environment variables
   *
   * @param projectId - The project's ID.
   * @param changes - The defaults to set or delete. `Redacted` values are
   *   revealed only when the Effect runs.
   * @param options - `applyToExistingDeployments: true` also sets or deletes
   *   each variable on every existing cloud deployment of its type. Convex
   *   applies that part after the Effect succeeds.
   */
  readonly updateDefaultEnvironmentVariables: (
    projectId: Api.ProjectId,
    changes: UpdateDefaultEnvironmentVariablesInput,
    options?: { readonly applyToExistingDeployments?: boolean },
  ) => ResponseEffect<
    void,
    | PlatformError.ProjectNotFound
    | PlatformError.EnvironmentVariableNameInvalid
    | PlatformError.EnvironmentVariableValueTooLarge
  >;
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
    teamId: Api.TeamId,
    body: Api.CreateCustomRoleArgs,
  ) => ResponseEffect<
    Api.CustomRoleResponse,
    PlatformError.TeamNotFound | PlatformError.CustomRolesNotEnabled
  >;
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
    teamId: Api.TeamId,
    query?: Api.ListCustomRolesParams,
  ) => ResponseEffect<
    Api.ListCustomRolesResponse,
    PlatformError.TeamNotFound | PlatformError.CustomRolesNotEnabled
  >;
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
   *   page repeats a cursor the stream already followed.
   *
   * @see {@link Service.listCustomRoles} for one page and its continuation cursor.
   */
  readonly streamCustomRoles: (
    teamId: Api.TeamId,
    query?: Api.ListCustomRolesParams,
  ) => ItemStream<
    Api.CustomRoleResponse,
    PlatformError.TeamNotFound | PlatformError.CustomRolesNotEnabled
  >;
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
    teamId: Api.TeamId,
    body: Api.UpdateCustomRoleArgs,
  ) => ResponseEffect<
    Api.CustomRoleResponse,
    PlatformError.TeamNotFound | PlatformError.CustomRolesNotEnabled
  >;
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
    teamId: Api.TeamId,
    body: Api.DeleteCustomRoleArgs,
  ) => ResponseEffect<
    void,
    PlatformError.TeamNotFound | PlatformError.CustomRolesNotEnabled
  >;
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
    teamId: Api.TeamId,
    body: UpdateTeamMemberRoleInput,
  ) => ResponseEffect<void>;
}

const operationRetryPolicies = {
  createProject: "sendOnce",
  getProject: "retryTransient",
  updateProject: "retryTransient",
  listProjects: "retryTransient",
  listProjectTags: "retryTransient",
  listDeployments: "retryTransient",
  getProjectDeployment: "retryTransient",
  getProjectDeploymentBySlug: "retryTransient",
  deleteProject: "retryTransient",
  listDeletedProjects: "retryTransient",
  recoverProject: "retryTransient",
  getProjectBySlug: "retryTransient",
  createDeployment: "sendOnce",
  deleteDeployment: "retryTransient",
  getDeployment: "retryTransient",
  updateDeployment: "retryTransient",
  transferDeployment: "retryTransient",
  listDeploymentClasses: "retryTransient",
  listDeploymentRegions: "retryTransient",
  listTeamDeployments: "retryTransient",
  listLocalTeamDeployments: "retryTransient",
  mintAiGatewayJwt: "sendOnce",
  createDeployKey: "sendOnce",
  listDeployKeys: "retryTransient",
  deleteDeployKey: "retryTransient",
  createPreviewDeployKey: "sendOnce",
  listPreviewDeployKeys: "retryTransient",
  deletePreviewDeployKey: "retryTransient",
  listPersonalAccessTokens: "retryTransient",
  createPersonalAccessToken: "sendOnce",
  deletePersonalAccessToken: "retryTransient",
  listTeamAccessTokens: "retryTransient",
  deleteTeamAccessToken: "retryTransient",
  getTokenDetails: "retryTransient",
  createCustomDomain: "sendOnce",
  deleteCustomDomain: "retryTransient",
  listCustomDomains: "retryTransient",
  listTeamMembers: "retryTransient",
  createTeam: "sendOnce",
  createTeamAccessToken: "sendOnce",
  listAuditLogEvents: "retryTransient",
  inviteTeamMember: "sendOnce",
  listPendingTeamInvites: "retryTransient",
  cancelTeamMemberInvite: "retryTransient",
  listDefaultEnvironmentVariables: "retryTransient",
  updateDefaultEnvironmentVariables: "retryTransient",
  createCustomRole: "sendOnce",
  listCustomRoles: "retryTransient",
  updateCustomRole: "retryTransient",
  deleteCustomRole: "retryTransient",
  updateTeamMemberRole: "retryTransient",
} satisfies Record<
  Exclude<keyof Service, `stream${string}`>,
  Client.RetryPolicy
>;

/**
 * The codes Convex's management API answers a credential with before it looks
 * at the operation, which every operation therefore names.
 */
const clientCodes = [
  "AccessTokenInvalid",
  "MissingAccessToken",
  "UnexpectedAuthHeaderFormat",
  "NotAllowed",
  "OperationNotPermitted",
] as const satisfies ReadonlyArray<ErrorCode.ErrorCode>;

/**
 * The codes each operation names, beyond {@link clientCodes}. An entry is a code
 * that Convex's source or a response of the live API showed the operation
 * returning; `PlatformError` cites which for each code.
 */
const operationCodes = {
  createProject: [
    "TeamNotFound",
    "InvalidSlug",
    "InvalidProjectTag",
    "TooManyProjectTags",
    "InvalidDeploymentClass",
  ],
  getProject: ["ProjectNotFound"],
  updateProject: [
    "ProjectNotFound",
    "InvalidProjectName",
    "InvalidSlug",
    "SlugAlreadyTaken",
    "InvalidProjectTag",
    "TooManyProjectTags",
  ],
  listProjects: ["TeamNotFound", "InvalidCursor", "InvalidPaginationLimit"],
  listProjectTags: ["TeamNotFound", "InvalidCursor", "InvalidPaginationLimit"],
  listDeployments: ["ProjectNotFound"],
  getProjectDeployment: ["ProjectNotFound", "DeploymentNotFound"],
  getProjectDeploymentBySlug: [
    "TeamNotFound",
    "ProjectNotFound",
    "DeploymentNotFound",
  ],
  deleteProject: ["ProjectNotFound"],
  listDeletedProjects: [
    "TeamNotFound",
    "InvalidCursor",
    "InvalidPaginationLimit",
  ],
  recoverProject: ["ProjectNotFound"],
  getProjectBySlug: ["TeamNotFound", "ProjectNotFound"],
  createDeployment: [
    "ProjectNotFound",
    "DeploymentAlreadyExists",
    "DeploymentReferenceAlreadyExists",
    "InvalidDeploymentReference",
    "InvalidDeploymentClass",
    "InvalidExpiresAt",
  ],
  deleteDeployment: ["DeploymentNotFound", "InvalidDeploymentName"],
  getDeployment: ["DeploymentNotFound", "InvalidDeploymentName"],
  updateDeployment: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "DeploymentReferenceAlreadyExists",
    "InvalidDeploymentReference",
    "InvalidDeploymentClass",
    "InvalidExpiresAt",
    "InvalidIsDefault",
    "IsDefaultRequired",
  ],
  transferDeployment: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "ProjectNotFound",
  ],
  listDeploymentClasses: ["TeamNotFound", "ServiceAccountCannotManageTeam"],
  listDeploymentRegions: ["TeamNotFound"],
  listTeamDeployments: ["TeamNotFound", "InvalidCursor"],
  listLocalTeamDeployments: ["TeamNotFound"],
  mintAiGatewayJwt: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "NotALocalDeployment",
  ],
  createDeployKey: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "InvalidAllowedOperations",
  ],
  listDeployKeys: ["DeploymentNotFound", "InvalidDeploymentName"],
  deleteDeployKey: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "DeployKeyNotFound",
  ],
  createPreviewDeployKey: ["ProjectNotFound", "InvalidExpiresAt"],
  listPreviewDeployKeys: ["ProjectNotFound"],
  deletePreviewDeployKey: ["ProjectNotFound", "PreviewDeployKeyNotFound"],
  listPersonalAccessTokens: [],
  createPersonalAccessToken: [],
  deletePersonalAccessToken: [],
  listTeamAccessTokens: ["TeamNotFound", "InvalidCursor"],
  deleteTeamAccessToken: [],
  getTokenDetails: ["NotOAuthTeamToken"],
  createCustomDomain: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "VanityDomainsDisabled",
  ],
  deleteCustomDomain: ["DeploymentNotFound", "InvalidDeploymentName"],
  listCustomDomains: [
    "DeploymentNotFound",
    "InvalidDeploymentName",
    "VanityDomainsDisabled",
  ],
  listTeamMembers: ["TeamNotFound"],
  createTeam: [],
  createTeamAccessToken: ["TeamNotFound"],
  listAuditLogEvents: ["TeamNotFound", "AuditLogsDisabled"],
  inviteTeamMember: [],
  listPendingTeamInvites: ["TeamNotFound"],
  cancelTeamMemberInvite: [],
  listDefaultEnvironmentVariables: ["ProjectNotFound"],
  updateDefaultEnvironmentVariables: [
    "ProjectNotFound",
    "EnvironmentVariableNameInvalid",
    "EnvironmentVariableValueTooLarge",
  ],
  createCustomRole: ["TeamNotFound", "CustomRolesNotEnabled"],
  listCustomRoles: ["TeamNotFound", "CustomRolesNotEnabled"],
  updateCustomRole: ["TeamNotFound", "CustomRolesNotEnabled"],
  deleteCustomRole: ["TeamNotFound", "CustomRolesNotEnabled"],
  updateTeamMemberRole: [],
} as const satisfies Record<
  Exclude<keyof Service, `stream${string}`>,
  ReadonlyArray<ErrorCode.ErrorCode>
>;

// Each signature lists its errors by hand, for readers. This fails to compile,
// naming the members, when a signature declares other error codes than
// `clientCodes` and `operationCodes` give it.
true satisfies Client.DeclaresOperationCodes<
  Service,
  (typeof clientCodes)[number],
  typeof operationCodes
>;

const codeAndMessage = (error: {
  readonly code?: string;
  readonly message?: string;
}) =>
  error.code === undefined || error.message === undefined
    ? {}
    : { code: error.code, message: error.message };

/**
 * Names the 400 and 403 responses of `createTeam`, which Convex documents,
 * whatever code they carry.
 */
const nameCreateTeamRefusal =
  Match.type<PlatformError.ManagementRequestFailure>().pipe(
    Match.tag("BadRequest", "UnexpectedAuthHeaderFormat", (refused) =>
      PlatformError.InvalidTeamConfiguration.make({
        ...codeAndMessage(refused),
        operation: "createTeam",
        status: 400,
      }),
    ),
    Match.tag("Forbidden", "NotAllowed", "OperationNotPermitted", (refused) =>
      PlatformError.TeamCreationForbidden.make({
        ...codeAndMessage(refused),
        operation: "createTeam",
        status: 403,
      }),
    ),
    Match.orElse((other) => other),
  );

/**
 * Names the 403 response of `createTeamAccessToken`, which Convex documents,
 * whatever code it carries.
 */
const nameCreateTeamAccessTokenRefusal = Match.type<
  PlatformError.ManagementRequestFailure | PlatformError.TeamNotFound
>().pipe(
  Match.tag("Forbidden", "NotAllowed", "OperationNotPermitted", (refused) =>
    PlatformError.TeamAccessTokenForbidden.make({
      ...codeAndMessage(refused),
      operation: "createTeamAccessToken",
      status: 403,
    }),
  ),
  Match.orElse((other) => other),
);

const reveal = (value: string | Redacted.Redacted<string>) =>
  Redacted.isRedacted(value) ? Redacted.value(value) : value;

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
 * **Details**
 *
 * The client sends every request through the `HttpClient` in context when
 * `make` runs.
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
 * import { ManagementClient, TeamId } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 * import * as FetchHttpClient from "effect/http/FetchHttpClient";
 *
 * const firstPage = Effect.gen(function* () {
 *   const token = yield* Config.Redacted("CONVEX_ACCESS_TOKEN");
 *   const teamId = yield* Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID");
 *   const client = yield* ManagementClient.make(token);
 *   const page = yield* client.listProjects(teamId, { limit: 20 });
 *   return page.items;
 * }).pipe(Effect.provide(FetchHttpClient.layer));
 * ```
 *
 * @category Constructors
 *
 * @param token - A Convex access token, such as a team access token. Read it
 *   from a server or CI secret store; don't put it in browser code.
 * @param options - The base URL to send requests to and how to retry transient
 *   failures.
 *
 * @returns An Effect that yields the management API's operations.
 *
 * @see {@link layer} to provide the client to Effects that require {@link ManagementClient}.
 */
export const make = (
  token: Redacted.Redacted<string>,
  options?: Options,
): Effect.Effect<Service, never, HttpClient.HttpClient> =>
  HttpClient.HttpClient.pipe(
    Effect.service,
    Effect.map((httpClient) => {
      const request = Client.make(
        options?.baseUrl === undefined
          ? "https://api.convex.dev/v1"
          : Client.normalizeBaseUrl(options.baseUrl),
        (baseUrl) =>
          Api.make(Client.authorize(httpClient, baseUrl, "Bearer", token)),
        operationRetryPolicies,
        clientCodes,
        operationCodes,
        options?.retry,
      );
      const listProjects: Service["listProjects"] = (teamId, query) =>
        request("listProjects", (api) =>
          api.listProjects(String(teamId), { params: query }),
        );
      const listTeamDeployments: Service["listTeamDeployments"] = (
        teamId,
        query,
      ) =>
        request("listTeamDeployments", (api) =>
          api.listDeploymentsForTeam(String(teamId), { params: query }),
        );
      const listPersonalAccessTokens: Service["listPersonalAccessTokens"] = (
        query,
      ) =>
        request("listPersonalAccessTokens", (api) =>
          api.listPersonalAccessTokens({ params: query }),
        );
      const listTeamAccessTokens: Service["listTeamAccessTokens"] = (
        teamId,
        query,
      ) =>
        request("listTeamAccessTokens", (api) =>
          api.listTeamAccessTokens(String(teamId), { params: query }),
        );
      const listAuditLogEvents: Service["listAuditLogEvents"] = (
        teamId,
        query,
      ) =>
        request("listAuditLogEvents", (api) =>
          api.listAuditLogEvents(String(teamId), { params: query }),
        );
      const listProjectTags: Service["listProjectTags"] = (teamId, query) =>
        request("listProjectTags", (api) =>
          api.listProjectTags(String(teamId), { params: query }),
        );
      const listDeletedProjects: Service["listDeletedProjects"] = (
        teamId,
        query,
      ) =>
        request("listDeletedProjects", (api) =>
          api.listDeletedProjects(String(teamId), { params: query }),
        );
      const listCustomRoles: Service["listCustomRoles"] = (teamId, query) =>
        request("listCustomRoles", (api) =>
          api.listCustomRoles(String(teamId), { params: query }),
        );
      return {
        createProject: (teamId, body) =>
          request("createProject", (api) =>
            api.createProject(String(teamId), { payload: body }),
          ),
        getProject: (projectId) =>
          request("getProject", (api) =>
            api.getProjectById(String(projectId), undefined),
          ),
        updateProject: (projectId, body) =>
          request("updateProject", (api) =>
            api.updateProject(String(projectId), { payload: body }),
          ),
        listProjects,
        streamProjects: (teamId, query = {}) =>
          streamItems("listProjects", query, (next) =>
            listProjects(teamId, next),
          ),
        listProjectTags,
        streamProjectTags: (teamId, query = {}) =>
          streamItems("listProjectTags", query, (next) =>
            listProjectTags(teamId, next),
          ),
        listDeployments: (projectId, query) =>
          request("listDeployments", (api) =>
            api.listDeployments(String(projectId), { params: query }),
          ),
        getProjectDeployment: (projectId, query) =>
          request("getProjectDeployment", (api) =>
            api.getDeploymentInProjectByProjectId(String(projectId), {
              params: query,
            }),
          ),
        getProjectDeploymentBySlug: (teamIdOrSlug, projectSlug, query) =>
          request("getProjectDeploymentBySlug", (api) =>
            api.getDeploymentInProjectByProjectSlug(
              String(teamIdOrSlug),
              projectSlug,
              { params: query },
            ),
          ),
        deleteProject: (projectId) =>
          request("deleteProject", (api) =>
            api.deleteProject(String(projectId), undefined),
          ),
        listDeletedProjects,
        streamDeletedProjects: (teamId, query = {}) =>
          streamItems("listDeletedProjects", query, (next) =>
            listDeletedProjects(teamId, next),
          ),
        recoverProject: (teamId, projectId) =>
          request("recoverProject", (api) =>
            api.recoverProject(String(teamId), String(projectId), undefined),
          ),
        getProjectBySlug: (teamIdOrSlug, projectSlug) =>
          request("getProjectBySlug", (api) =>
            api.getProjectBySlug(String(teamIdOrSlug), projectSlug, undefined),
          ),
        createDeployment: (projectId, body) =>
          request("createDeployment", (api) =>
            api.createDeployment(String(projectId), { payload: body }),
          ),
        deleteDeployment: (name) =>
          request("deleteDeployment", (api) =>
            api.deleteDeployment(name, undefined),
          ),
        getDeployment: (name) =>
          request("getDeployment", (api) =>
            api.platformGetDeployment(name, undefined),
          ),
        updateDeployment: (name, body) =>
          request("updateDeployment", (api) =>
            api.updateDeployment(name, { payload: body }),
          ),
        transferDeployment: (name, body) =>
          request("transferDeployment", (api) =>
            api.transferDeployment(name, { payload: body }),
          ),
        listDeploymentClasses: (teamId) =>
          request("listDeploymentClasses", (api) =>
            api.listDeploymentClasses(String(teamId), undefined),
          ),
        listDeploymentRegions: (teamId) =>
          request("listDeploymentRegions", (api) =>
            api.listDeploymentRegions(String(teamId), undefined),
          ),
        listTeamDeployments,
        streamTeamDeployments: (teamId, query = {}) =>
          streamItems("listTeamDeployments", query, (next) =>
            listTeamDeployments(teamId, next),
          ),
        listLocalTeamDeployments: (teamId) =>
          request("listLocalTeamDeployments", (api) =>
            api.listLocalDeploymentsForTeam(String(teamId), undefined),
          ),
        mintAiGatewayJwt: (name, body) =>
          request("mintAiGatewayJwt", (api) =>
            api.mintAiGatewayJwt(name, { payload: body }),
          ).pipe(
            Effect.map(({ token: jwt }) => ({ token: Redacted.make(jwt) })),
          ),
        createDeployKey: (name, body) =>
          request("createDeployKey", (api) =>
            api.createDeployKey(name, { payload: body }),
          ).pipe(
            Effect.map(({ deployKey }) => ({
              deployKey: Redacted.make(deployKey),
            })),
          ),
        listDeployKeys: (name) =>
          request("listDeployKeys", (api) =>
            api.listDeployKeys(name, undefined),
          ),
        deleteDeployKey: (name, body) =>
          request("deleteDeployKey", (api) =>
            api.deleteDeployKey(name, { payload: { id: reveal(body.id) } }),
          ),
        createPreviewDeployKey: (projectId, body) =>
          request("createPreviewDeployKey", (api) =>
            api.createPreviewDeployKey(String(projectId), { payload: body }),
          ).pipe(
            Effect.map(({ previewDeployKey }) => ({
              previewDeployKey: Redacted.make(previewDeployKey),
            })),
          ),
        listPreviewDeployKeys: (projectId, query) =>
          request("listPreviewDeployKeys", (api) =>
            api.listPreviewDeployKeys(String(projectId), { params: query }),
          ),
        deletePreviewDeployKey: (projectId, body) =>
          request("deletePreviewDeployKey", (api) =>
            api.deletePreviewDeployKey(String(projectId), {
              payload: { id: reveal(body.id) },
            }),
          ),
        listPersonalAccessTokens,
        streamPersonalAccessTokens: (query = {}) =>
          streamItems(
            "listPersonalAccessTokens",
            query,
            listPersonalAccessTokens,
          ),
        createPersonalAccessToken: (body) =>
          request("createPersonalAccessToken", (api) =>
            api.createPersonalAccessToken({ payload: body }),
          ).pipe(
            Effect.map(({ accessToken }) => ({
              accessToken: Redacted.make(accessToken),
            })),
          ),
        deletePersonalAccessToken: (body) =>
          request("deletePersonalAccessToken", (api) =>
            api.deletePersonalAccessToken({ payload: { id: reveal(body.id) } }),
          ),
        listTeamAccessTokens,
        streamTeamAccessTokens: (teamId, query = {}) =>
          streamItems("listTeamAccessTokens", query, (next) =>
            listTeamAccessTokens(teamId, next),
          ),
        deleteTeamAccessToken: (teamId, body) =>
          request("deleteTeamAccessToken", (api) =>
            api.deleteTeamAccessToken(String(teamId), {
              payload: { id: reveal(body.id) },
            }),
          ),
        getTokenDetails: request("getTokenDetails", (api) =>
          api.getTokenDetails(undefined),
        ),
        createCustomDomain: (name, body) =>
          request("createCustomDomain", (api) =>
            api.createCustomDomain(name, { payload: body }),
          ),
        deleteCustomDomain: (name, body) =>
          request("deleteCustomDomain", (api) =>
            api.deleteCustomDomain(name, { payload: body }),
          ),
        listCustomDomains: (name) =>
          request("listCustomDomains", (api) =>
            api.listCustomDomains(name, undefined),
          ),
        listTeamMembers: (teamId) =>
          request("listTeamMembers", (api) =>
            api.listTeamMembers(String(teamId), undefined),
          ),
        createTeam: (body) =>
          request("createTeam", (api) =>
            api.createTeam({ payload: body }),
          ).pipe(Effect.mapError(nameCreateTeamRefusal)),
        createTeamAccessToken: (teamId, body) =>
          request("createTeamAccessToken", (api) =>
            api.createTeamAccessToken(String(teamId), { payload: body ?? {} }),
          ).pipe(
            Effect.mapBoth({
              onFailure: nameCreateTeamAccessTokenRefusal,
              onSuccess: ({ accessToken, tokenType }) => ({
                accessToken: Redacted.make(accessToken),
                tokenType,
              }),
            }),
          ),
        listAuditLogEvents,
        streamAuditLogEvents: (teamId, query) =>
          streamItems("listAuditLogEvents", query, (next) =>
            listAuditLogEvents(teamId, next),
          ),
        inviteTeamMember: (teamId, body) =>
          request("inviteTeamMember", (api) =>
            api.inviteTeamMember(String(teamId), { payload: body }),
          ),
        listPendingTeamInvites: (teamId) =>
          request("listPendingTeamInvites", (api) =>
            api.listPendingTeamInvites(String(teamId), undefined),
          ),
        cancelTeamMemberInvite: (teamId, body) =>
          request("cancelTeamMemberInvite", (api) =>
            api.cancelTeamMemberInvite(String(teamId), { payload: body }),
          ),
        listDefaultEnvironmentVariables: (projectId, query) =>
          request("listDefaultEnvironmentVariables", (api) =>
            api.listDefaultEnvironmentVariables(String(projectId), {
              params: query,
            }),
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
        updateDefaultEnvironmentVariables: (projectId, changes, settings) =>
          request("updateDefaultEnvironmentVariables", (api) =>
            api.updateDefaultEnvironmentVariables(String(projectId), {
              payload: {
                changes: Array.flatMap(
                  Record.toEntries(changes),
                  ([name, values]) =>
                    Array.flatMap(
                      Api.DeploymentType.literals,
                      (deploymentType) => {
                        const value = values[deploymentType];
                        return value === undefined
                          ? []
                          : [
                              {
                                ...settings,
                                name,
                                deploymentType,
                                value: value === null ? null : reveal(value),
                              },
                            ];
                      },
                    ),
                ),
              },
            }),
          ),
        createCustomRole: (teamId, body) =>
          request("createCustomRole", (api) =>
            api.createCustomRole(String(teamId), { payload: body }),
          ),
        listCustomRoles,
        streamCustomRoles: (teamId, query = {}) =>
          streamItems("listCustomRoles", query, (next) =>
            listCustomRoles(teamId, next),
          ),
        updateCustomRole: (teamId, body) =>
          request("updateCustomRole", (api) =>
            api.updateCustomRole(String(teamId), { payload: body }),
          ),
        deleteCustomRole: (teamId, body) =>
          request("deleteCustomRole", (api) =>
            api.deleteCustomRole(String(teamId), { payload: body }),
          ),
        updateTeamMemberRole: (teamId, body) =>
          request("updateTeamMemberRole", (api) =>
            api.updateTeamMemberRole(String(teamId), { payload: body }),
          ),
      };
    }),
  );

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
 * Building the layer constructs the client with {@link make}, over the
 * `HttpClient` the layer is given. It sends no request and has no finalizer.
 *
 * **Example** (Collecting project names through the service)
 *
 * ```ts
 * import { ManagementClient, TeamId } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as Match from "effect/Match";
 * import * as Stream from "effect/Stream";
 * import * as FetchHttpClient from "effect/http/FetchHttpClient";
 *
 * const firstTenNames = (teamId: TeamId.TeamId) =>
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
 *   const teamId = yield* Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID");
 *   return yield* firstTenNames(teamId).pipe(
 *     Effect.provide(
 *       ManagementClient.layer(token).pipe(
 *         Layer.provide(FetchHttpClient.layer),
 *       ),
 *     ),
 *   );
 * });
 * ```
 *
 * @category Layers
 *
 * @param token - A Convex access token, such as a team access token.
 * @param options - The base URL to send requests to and how to retry transient
 *   failures.
 *
 * @returns A layer providing {@link ManagementClient}.
 */
export const layer = (
  token: Redacted.Redacted<string>,
  options?: Options,
): Layer.Layer<ManagementClient, never, HttpClient.HttpClient> =>
  Layer.effect(ManagementClient, make(token, options));
