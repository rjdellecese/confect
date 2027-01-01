import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as DeploymentApi from "./internal/_generated/DeploymentApi.js";
import type * as Api from "./DeploymentApi.js";
import * as Client from "./internal/Client.js";
import type * as ErrorCode from "./internal/ErrorCode.js";
import * as Pagination from "./internal/Pagination.js";
import * as Selections from "./internal/Selection.js";
import * as SyncResponse from "./internal/SyncResponse.js";
import { InvalidRequest } from "./PlatformError.js";
import type * as PlatformError from "./PlatformError.js";
import type { LogStreamId, LogStreamType } from "./LogStreamId.js";

/**
 * Options for a deployment client.
 *
 * @category Configuration
 */
export interface Options {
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

type Secret = Redacted.Redacted<string>;
type WithSecretFields<T, Keys extends string> = {
  [K in keyof T]: K extends Keys ? T[K] | Secret : T[K];
};

/**
 * Selection of the components, tables, and columns that `syncData` or an S3
 * export includes.
 *
 * **Details**
 *
 * At each level, `default` applies to every name that is not listed, and
 * `components`, `tables`, or `columns` hold the overrides. The empty component
 * name `""` is the root component. A component or table is either `"excluded"`
 * or a nested selection; a column is `"included"` or `"excluded"`.
 *
 * **Gotchas**
 *
 * - A malformed selection, including one with an unknown key or the reserved name
 *   `_other`, fails the operation with `InvalidRequest` before a request is
 *   sent.
 * - Convex always exports a document's `_id`, so the `_id` column cannot be
 *   `"excluded"`.
 * - Only `syncData` supports column filters. Use {@link ExportSelection} for
 *   whole-document S3 exports.
 *
 * **Example** (Exporting one table without a private column)
 *
 * ```ts
 * import type { DeploymentClient } from "@confect/platform";
 *
 * const posts = {
 *   default: "excluded",
 *   components: {
 *     "": {
 *       default: "excluded",
 *       tables: {
 *         posts: {
 *           default: "included",
 *           columns: { draftNotes: "excluded" },
 *         },
 *       },
 *     },
 *   },
 * } satisfies DeploymentClient.Selection;
 * ```
 *
 * @category Models
 */
export interface Selection extends Selections.Selection {}
/**
 * Selection of whole documents for an S3 export. Use `"excluded"` to omit a
 * named table or `{ default: "included" }` to include every column. The client
 * normalizes redundant column inclusions to this form when reading an export.
 *
 * @category Models
 */
export interface ExportSelection extends Selections.ExportSelection {}
type WithSelection<T, Selected = Selection> = {
  [K in keyof T]: K extends "selection"
    ? Exclude<T[K], Api.Selection> | Selected
    : T[K];
};

/**
 * One page of a data sync, returned by `syncData`.
 *
 * **Details**
 *
 * Apply `truncates` before `values`: each entry names a table whose previously
 * synced documents must be dropped. Each `values[].value` holds a document's
 * fields, or only its `_id` when `deleted` is true, as a JSON object. The
 * revision timestamps `status.snapshotTs` and `values[].ts` are `bigint`
 * values, so consecutive revisions compare without losing precision.
 *
 * @category Models
 */
export type DataSyncPage = typeof SyncResponse.DataSyncResponse.Type;
/**
 * Progress of one active data sync, with the revision timestamp
 * `status.syncedTs` as a `bigint`. Convex considers a sync active for three
 * days after its most recent `syncData` call.
 *
 * @category Models
 */
export type ActiveDataSync = typeof SyncResponse.ActiveDataSync.Type;
/**
 * One page of active data syncs and its pagination metadata, returned by
 * `listActiveSyncs`.
 *
 * @category Models
 */
export type ActiveSyncsPage = typeof SyncResponse.ListActiveSyncsResponse.Type;

const text = Effect.flatMap(
  (response: HttpClientResponse.HttpClientResponse) => response.text,
);
const EnvironmentReport = Schema.fromJsonString(
  DeploymentApi.UpdateEnvVarsResponse,
);
const isUsageLimitConfig = Schema.is(DeploymentApi.UsageLimitConfigRequest);
const decodeDataSync = SyncResponse.decode(SyncResponse.DataSyncResponse);
const decodeActiveSync = SyncResponse.decode(SyncResponse.ActiveDataSync);
const decodeActiveSyncs = SyncResponse.decode(
  SyncResponse.ListActiveSyncsResponse,
);

/**
 * Changes that `updateEnvironmentVariables` applies in one request, keyed by
 * variable name. A string or `Redacted` value sets the variable, including to
 * the empty string, and `null` deletes it.
 *
 * @category Models
 */
export type UpdateEnvironmentVariablesInput = Readonly<
  Record<string, string | Secret | null>
>;

type LogStreamTopics = Array.NonEmptyReadonlyArray<
  Exclude<Api.LogTopic, "verification" | "exception">
>;
type WithTopics<T> = {
  [K in keyof T]: K extends "topics" ? LogStreamTopics | null : T[K];
};
type ClearableLogStreamField =
  | "service"
  | "topics"
  | "ingestUrl"
  | "tags"
  | "host"
  | "serviceName";
type WithoutKeepingNull<T> = {
  [K in keyof T]: K extends ClearableLogStreamField
    ? T[K]
    : Exclude<T[K], null>;
};
type LogStreamCredential =
  | "apiKey"
  | "ddApiKey"
  | "dsn"
  | "url"
  | "ingestUrl"
  | "host";
/**
 * Configuration for a new integration, a log stream or an S3 export,
 * discriminated by `logStreamType`. Credential and destination fields such as
 * `apiKey`, `dsn`, and a webhook `url` accept a plain string or a `Redacted`
 * value, and an `s3Export` accepts an {@link ExportSelection}.
 *
 * **Details**
 *
 * Omit `topics` or pass `null` for the default subscription, which excludes
 * `custom_audit` even on entitled deployments. To receive custom audit events,
 * list `custom_audit` and every other topic you want. The list cannot be empty.
 * `verification` always passes through and `exception` goes to exception
 * integrations; neither can be selected.
 *
 * @category Models
 */
export type CreateLogStreamInput = WithSecretFields<
  WithSelection<WithTopics<Api.CreateLogStreamArgs>, ExportSelection>,
  LogStreamCredential
>;
/**
 * Changes to an existing integration, discriminated by `logStreamType`, which
 * must match the integration's type. Omit a field to keep its current value.
 * Credential and destination fields accept a plain string or a `Redacted`
 * value.
 *
 * **Details**
 *
 * Only optional settings accept `null`, which unsets them: `service`,
 * `ingestUrl`, `tags`, `host`, and `serviceName`. Omit `topics` to keep the
 * current subscription. Set it to `null` to restore the default, which excludes
 * `custom_audit`. An explicit topic list replaces the current list.
 *
 * @category Models
 */
export type UpdateLogStreamInput = WithSecretFields<
  WithSelection<
    WithTopics<WithoutKeepingNull<Api.UpdateLogStreamArgs>>,
    ExportSelection
  >,
  LogStreamCredential
>;

type Revealed<A> = A extends Redacted.Redacted<infer V> ? V : A;
interface Reveal extends Struct.Lambda {
  <A>(value: A): Revealed<A>;
  readonly "~lambda.out": Revealed<this["~lambda.in"]>;
}
const reveal = Struct.lambda<Reveal>((value) =>
  Redacted.isRedacted(value) ? Redacted.value(value) : value,
);

const redactUrl = (url: string | null | undefined) =>
  typeof url === "string" ? Redacted.make(url) : null;

type LogStreamOutput<T> = {
  [K in keyof T]: K extends LogStreamCredential | "hmacSecret"
    ? Exclude<T[K], string> | Secret
    : T[K];
};
/**
 * An integration's configuration as the client returns it, discriminated by
 * `logStreamType`. Credential and destination fields that Convex returns, such
 * as a webhook's `url` and `hmacSecret`, are `Redacted`, and an S3 export's
 * `selection` is an {@link ExportSelection}.
 *
 * @category Models
 */
export type LogStream = LogStreamOutput<
  WithSelection<Api.LogStreamConfig, ExportSelection>
>;

const redactLogStream = Match.type<Api.LogStreamConfig>().pipe(
  Match.discriminatorsExhaustive("logStreamType")({
    webhook: (stream) =>
      Effect.succeed<LogStream>({
        ...stream,
        url: Redacted.make(stream.url),
        hmacSecret: Redacted.make(stream.hmacSecret),
      }),
    s3Export: (stream) =>
      Effect.map(
        Selections.decode(stream.selection),
        (selection): LogStream => ({ ...stream, selection }),
      ),
    axiom: (stream) =>
      Effect.succeed<LogStream>(
        Struct.evolve(stream, { ingestUrl: redactUrl }),
      ),
    postHogLogs: (stream) =>
      Effect.succeed<LogStream>(Struct.evolve(stream, { host: redactUrl })),
    postHogErrorTracking: (stream) =>
      Effect.succeed<LogStream>(Struct.evolve(stream, { host: redactUrl })),
    datadog: (stream) => Effect.succeed<LogStream>(stream),
    sentry: (stream) => Effect.succeed<LogStream>(stream),
  }),
);

type AuditLogQuery = Api.ListAuditLogEventsParams;
type ActiveSyncsQuery = Api.ListActiveSyncsParams;
type Operation<A, E = never> = Effect.Effect<
  A,
  PlatformError.DeploymentRequestFailure | E
>;
type ItemStream<A, E = never> = Stream.Stream<
  A,
  PlatformError.DeploymentRequestFailure | PlatformError.InvalidPagination | E
>;

function logStreamBody(
  input: CreateLogStreamInput,
  operation: "createIntegration",
): Result.Result<Api.CreateLogStreamArgs, InvalidRequest>;
function logStreamBody(
  input: UpdateLogStreamInput,
  operation: "updateIntegration",
): Result.Result<Api.UpdateLogStreamArgs, InvalidRequest>;
function logStreamBody(
  input: CreateLogStreamInput | UpdateLogStreamInput,
  operation: string,
): Result.Result<
  Api.CreateLogStreamArgs | Api.UpdateLogStreamArgs,
  InvalidRequest
> {
  if (input.logStreamType !== "s3Export") {
    if (
      "selection" in input &&
      input.selection !== null &&
      input.selection !== undefined
    ) {
      return Result.fail(InvalidRequest.make({ operation }));
    }
    return Result.succeed(Struct.map(input, reveal));
  }
  const { selection, ...rest } = input;
  const body = Struct.map(rest, reveal);
  if (selection === undefined) {
    return Result.succeed(body);
  }
  if (selection === null) {
    return Result.succeed({ ...body, selection: null });
  }
  return Selections.encodeExport(selection).pipe(
    Result.map((encoded) => ({ ...body, selection: encoded })),
    Result.mapError(() => InvalidRequest.make({ operation })),
  );
}

/**
 * Operations of the Convex deployment API for one deployment.
 *
 * **Details**
 *
 * Each operation is an Effect that sends its request when it runs, inside a
 * span named `ConvexPlatform.<operation>`, and validates a success response
 * against the schema generated from the pinned deployment API document.
 * Operations without inputs, such as `getDeploymentInfo`, are Effect values and
 * not methods; running one again sends another request. Interrupting the fiber
 * aborts the request or the wait before a retry.
 *
 * Operations that create something, issue a secret, or start a data sync send
 * their request once: `createUsageLimit`, `createIntegration`,
 * `rotateWebhookSecret`, and `syncData`. Every other operation reads, lists,
 * updates, deletes, or pauses, and retries a 429, 500, 502, 503, or 504
 * response or a `TransportError` as `Options.retry` configures. The `stream*`
 * operations retry each page.
 *
 * Every operation can fail with the errors in
 * `PlatformError.DeploymentRequestFailure`, and each lists the errors that name
 * the Convex error codes it is known to return, such as `UsageLimitNotFound`. A
 * known code an operation doesn't list arrives on a status-named error such as
 * `BadRequest`, as its `code`. The `stream*` operations can also fail with
 * `InvalidPagination`.
 *
 * **Gotchas**
 *
 * A failed attempt may still have taken effect, so a retry can fail where the
 * first attempt succeeded. A retried delete whose earlier attempt succeeded
 * fails with an error such as `UsageLimitNotFound`.
 *
 * @category Services
 *
 * @see {@link make} to create a client directly.
 * @see {@link layer} to provide a client as the {@link DeploymentClient} service.
 */
export interface Service {
  /**
   * Effect that reads the deployment's non-secret environment variables, with
   * each value `Redacted`. Convex omits write-only secrets.
   *
   * @category Environment variables
   */
  readonly listEnvironmentVariables: Operation<{
    environmentVariables: Record<string, Secret>;
  }>;
  /**
   * Sets and deletes environment variables in one request.
   *
   * **Details**
   *
   * `changes`: The variables to set or delete. `Redacted` values are revealed
   * only when the Effect runs. Only explicit `null` deletes a variable. A
   * missing lookup fails with `InvalidRequest` before any changes are sent.
   * Convex can return an empty success response or a change report. The client
   * validates any report and returns `void`.
   *
   * **Gotchas**
   *
   * Convex invalidates every query subscription of the deployment, because a
   * query result can depend on an environment variable.
   *
   * @category Environment variables
   */
  readonly updateEnvironmentVariables: (
    changes: UpdateEnvironmentVariablesInput,
  ) => Operation<
    void,
    | PlatformError.EnvironmentVariableNameInvalid
    | PlatformError.EnvironmentVariableValueTooLarge
    | PlatformError.EnvironmentVariableNameTooLong
    | PlatformError.EnvironmentVariableValueIsPlaceholder
    | PlatformError.EnvVarNameForbidden
    | PlatformError.EnvVarLimitMet
    | PlatformError.EnvVarTotalSizeLimitMet
    | PlatformError.RequiredEnvironmentVariable
    | PlatformError.InvalidEnvironmentVariable
    | PlatformError.AuthConfigMissingEnvironmentVariable
  >;
  /**
   * Lists one page of the deployment's audit log events at or after
   * `query.from`, from least to most recent.
   *
   * **Details**
   *
   * `query`: The start time `from` in milliseconds since the epoch, an optional
   * page size `limit`, and the `cursor` of a previous page. Pass the same
   * `from` for every page.
   *
   * @category Audit logs
   */
  readonly listAuditLogEvents: (
    query: AuditLogQuery,
  ) => Operation<
    Api.ListDeploymentAuditLogEventsResponse,
    | PlatformError.AuditLogsDisabled
    | PlatformError.AuditLogsTooOld
    | PlatformError.LimitOutOfRange
    | PlatformError.InvalidCursor
  >;
  /**
   * Streams the deployment's audit log events at or after `query.from` across
   * pages, requesting each page only when the consumer needs it.
   *
   * **Details**
   *
   * `query`: The same query as `listAuditLogEvents`. A `cursor` starts the
   * stream at that page, and `limit` sets the size of each request.
   *
   * @category Audit logs
   */
  readonly streamAuditLogEvents: (
    query: AuditLogQuery,
  ) => ItemStream<
    Api.DeploymentAuditLogEventResponse,
    | PlatformError.AuditLogsDisabled
    | PlatformError.AuditLogsTooOld
    | PlatformError.LimitOutOfRange
    | PlatformError.InvalidCursor
  >;
  /**
   * Effect that reads the deployment's identity. A cloud deployment reports its
   * team, project, deployment type, and reference; a self-hosted deployment
   * reports only its `kind`.
   *
   * @category Deployment
   */
  readonly getDeploymentInfo: Operation<Api.DeploymentInfoResponse>;
  /**
   * Effect that reads each usage metric's value for the current UTC day and
   * month.
   *
   * **Gotchas**
   *
   * The values cover the whole window only when `seedStatus` is `"complete"`.
   * With `"pending"` or `"partial"`, Convex is still backfilling and the values
   * may understate usage.
   *
   * @category Usage
   */
  readonly getCurrentUsage: Operation<Api.GetCurrentUsageResponse>;
  /**
   * Effect that reads every usage limit configured for the deployment.
   *
   * @category Usage
   */
  readonly listUsageLimits: Operation<Api.ListUsageLimitsResponse>;
  /**
   * Creates a usage limit for the deployment.
   *
   * **Details**
   *
   * `body`: The metric, window, limit type, limit, and whether the limit is
   * enabled. The limit must be a positive safe integer. Otherwise the client
   * fails with `InvalidRequest` before sending the request.
   *
   * @category Usage
   */
  readonly createUsageLimit: (
    body: Api.UsageLimitConfigRequest,
  ) => Operation<
    Api.UsageLimitResponse,
    | PlatformError.DuplicateUsageLimit
    | PlatformError.InvalidUsageLimit
    | PlatformError.UsageLimitWarningNotSupported
    | PlatformError.UsageLimitBelowCurrentUsage
  >;
  /**
   * Replaces an existing usage limit with a new configuration. As with
   * `createUsageLimit`, the client rejects a limit that isn't a positive safe
   * integer before sending the request.
   *
   * @category Usage
   */
  readonly updateUsageLimit: (
    id: Api.UsageLimitId,
    body: Api.UsageLimitConfigRequest,
  ) => Operation<
    Api.UsageLimitResponse,
    | PlatformError.InvalidUsageLimitId
    | PlatformError.UsageLimitNotFound
    | PlatformError.DuplicateUsageLimit
    | PlatformError.InvalidUsageLimit
    | PlatformError.UsageLimitWarningNotSupported
    | PlatformError.UsageLimitBelowCurrentUsage
  >;
  /**
   * Deletes a usage limit.
   *
   * @category Usage
   */
  readonly deleteUsageLimit: (
    id: Api.UsageLimitId,
  ) => Operation<
    void,
    PlatformError.InvalidUsageLimitId | PlatformError.UsageLimitNotFound
  >;
  /**
   * Sets or resets the canonical URL of the deployment's `convex.cloud` or
   * `convex.site` domain, which is the value its functions read from
   * `CONVEX_CLOUD_URL` or `CONVEX_SITE_URL`.
   *
   * **Details**
   *
   * `body`: The domain to change in `requestDestination` and the new `url`.
   * Omit `url` to restore the default.
   *
   * @category Canonical URLs
   */
  readonly updateCanonicalUrl: (
    body: Api.UpdateCanonicalUrlRequest,
  ) => Operation<void>;
  /**
   * Effect that reads the deployment's canonical `convex.cloud` and
   * `convex.site` URLs.
   *
   * @category Canonical URLs
   */
  readonly getCanonicalUrls: Operation<Api.GetCanonicalUrlsResponse>;
  /**
   * Effect that reads the configuration of every integration in the deployment:
   * its log streams and S3 exports.
   *
   * @category Integrations
   */
  readonly listIntegrations: Operation<ReadonlyArray<LogStream>>;
  /**
   * Reads the configuration of one integration.
   *
   * @category Integrations
   */
  readonly getIntegration: (
    id: LogStreamId,
  ) => Operation<
    LogStream,
    | PlatformError.InvalidLogStreamId
    | PlatformError.LogStreamDoesntExist
    | PlatformError.UnsupportedLogStreamType
  >;
  /**
   * Creates an integration that streams the deployment's logs, or exports its
   * data, to an external destination.
   *
   * **Details**
   *
   * Returns the new integration's `id` and `logStreamType`. A webhook also
   * returns its `hmacSecret` as a `Redacted` value, and an S3 export returns
   * the `roleExternalId` that its role's name and trust policy use.
   *
   * **Gotchas**
   *
   * - Convex rejects a second integration of a type the deployment already has.
   * - Only an `s3Export` accepts a `selection`. On any other type a `selection`
   *   fails the operation with `InvalidRequest` before a request is sent.
   * - An `s3Export` writes through an IAM role that Convex assumes. Without a
   *   `roleArn`, the export waits until `updateIntegration` sets one, so you
   *   can create the role from the returned `roleExternalId` first.
   *
   * @category Integrations
   */
  readonly createIntegration: (
    input: CreateLogStreamInput,
  ) => Operation<
    LogStreamOutput<Api.CreateLogStreamResponse>,
    | PlatformError.LogStreamingNotEnabled
    | PlatformError.StreamingExportNotEnabled
    | PlatformError.LogStreamAlreadyExists
    | PlatformError.LogSinkQuotaExceeded
    | PlatformError.InvalidWebhookUrl
    | PlatformError.InvalidAxiomIngestUrl
    | PlatformError.InvalidSentryDsn
    | PlatformError.InvalidPostHogHost
    | PlatformError.FieldFiltersUnsupported
    | PlatformError.CustomAuditLogsInLogStreamsNotEnabled
    | PlatformError.InvalidS3Bucket
    | PlatformError.InvalidS3Region
    | PlatformError.InvalidS3Prefix
  >;
  /**
   * Updates an existing integration, keeping the fields that `input` omits.
   *
   * **Details**
   *
   * `id`: The integration's `id`, which must belong to an integration of the
   * `logStreamType` that `input` names.
   *
   * @category Integrations
   */
  readonly updateIntegration: <Type extends LogStreamType>(
    id: LogStreamId<Type>,
    input: UpdateLogStreamInput & { readonly logStreamType: Type },
  ) => Operation<
    void,
    | PlatformError.InvalidLogStreamId
    | PlatformError.LogStreamDoesntExist
    | PlatformError.LogStreamingNotEnabled
    | PlatformError.StreamingExportNotEnabled
    | PlatformError.LogStreamTypeMismatch
    | PlatformError.UnsupportedLogStreamType
    | PlatformError.InvalidWebhookUrl
    | PlatformError.InvalidAxiomIngestUrl
    | PlatformError.InvalidSentryDsn
    | PlatformError.InvalidPostHogHost
    | PlatformError.FieldFiltersUnsupported
    | PlatformError.CustomAuditLogsInLogStreamsNotEnabled
    | PlatformError.S3ExportDestinationChanged
  >;
  /**
   * Deletes an integration.
   *
   * @category Integrations
   */
  readonly deleteIntegration: (
    id: LogStreamId,
  ) => Operation<
    void,
    | PlatformError.InvalidLogStreamId
    | PlatformError.LogStreamDoesntExist
    | PlatformError.LogStreamingNotEnabled
    | PlatformError.StreamingExportNotEnabled
  >;
  /**
   * Replaces the HMAC secret of a webhook integration.
   *
   * @category Integrations
   */
  readonly rotateWebhookSecret: (
    id: LogStreamId<"webhook">,
  ) => Operation<
    LogStreamOutput<Api.RotateLogStreamSecretResponse>,
    | PlatformError.InvalidLogStreamId
    | PlatformError.LogStreamDoesntExist
    | PlatformError.LogStreamingNotEnabled
    | PlatformError.NoSecretToRotate
  >;
  /**
   * Effect that disables the deployment without deleting its data.
   *
   * **Details**
   *
   * While the deployment is paused, function calls return an error, scheduled
   * functions queue until it is unpaused, and cron jobs are skipped.
   *
   * @category Deployment
   */
  readonly pauseDeployment: Operation<
    void,
    PlatformError.PauseDeploymentFailed
  >;
  /**
   * Effect that re-enables a paused deployment, which then runs the scheduled
   * functions that queued while it was paused.
   *
   * @category Deployment
   */
  readonly unpauseDeployment: Operation<
    void,
    PlatformError.UnpauseDeploymentFailed
  >;
  /**
   * Requests one page of a data sync: a paginated export of some or all of the
   * deployment's documents.
   *
   * **Details**
   *
   * Omit `cursor` on the first call, then pass each page's
   * `pagination.nextCursor` as the next `cursor`. For a one-time export,
   * continue until a page's `status.type` is `"upToDate"`. For a continuous
   * export, keep requesting pages and wait between `"upToDate"` pages.
   *
   * `body`: The `cursor` of the previous page and an optional `selection` that
   * limits the export. The selection may change between calls of one sync.
   *
   * Returns the page's documents, truncated tables, sync status, and pagination
   * metadata.
   *
   * **Gotchas**
   *
   * - The operation returns one page and never polls. Decide from the returned
   *   status and cursor when to request the next page.
   * - Decoding needs a runtime whose `JSON.parse` reviver receives each number's
   *   source text, such as Node.js 24 or later. Without it the operation fails
   *   with `InvalidResponse`.
   * - The credential needs the `deployment:data:view` permission.
   *
   * @category Data sync
   */
  readonly syncData: (
    body: WithSelection<Api.DataSyncArgs>,
  ) => Operation<
    DataSyncPage,
    | PlatformError.StreamingExportNotEnabled
    | PlatformError.InvalidDataSyncCursor
    | PlatformError.InvalidDataSyncSelection
    | PlatformError.DataSyncCursorExpired
  >;
  /**
   * Lists one page of the deployment's active data syncs with their progress.
   *
   * **Details**
   *
   * `query`: An optional page size `limit` and the `cursor` of a previous page.
   *
   * @category Data sync
   */
  readonly listActiveSyncs: (
    query?: ActiveSyncsQuery,
  ) => Operation<
    ActiveSyncsPage,
    | PlatformError.StreamingExportNotEnabled
    | PlatformError.LimitOutOfRange
    | PlatformError.InvalidCursor
  >;
  /**
   * Streams the deployment's active data syncs across pages, requesting each
   * page only when the consumer needs it.
   *
   * **Details**
   *
   * `query`: The same query as `listActiveSyncs`. A `cursor` starts the stream
   * at that page.
   *
   * @category Data sync
   */
  readonly streamActiveSyncs: (
    query?: ActiveSyncsQuery,
  ) => ItemStream<
    ActiveDataSync,
    | PlatformError.StreamingExportNotEnabled
    | PlatformError.LimitOutOfRange
    | PlatformError.InvalidCursor
  >;
  /**
   * Reads the progress of one active data sync.
   *
   * **Gotchas**
   *
   * A sync that is unknown or no longer active fails with `DataSyncNotFound`.
   *
   * @category Data sync
   */
  readonly getActiveSync: (
    syncId: Api.SyncId,
  ) => Operation<
    ActiveDataSync,
    PlatformError.StreamingExportNotEnabled | PlatformError.DataSyncNotFound
  >;
}

const operationRetryPolicies = {
  listEnvironmentVariables: "retryTransient",
  updateEnvironmentVariables: "retryTransient",
  listAuditLogEvents: "retryTransient",
  getDeploymentInfo: "retryTransient",
  getCurrentUsage: "retryTransient",
  listUsageLimits: "retryTransient",
  createUsageLimit: "sendOnce",
  updateUsageLimit: "retryTransient",
  deleteUsageLimit: "retryTransient",
  updateCanonicalUrl: "retryTransient",
  getCanonicalUrls: "retryTransient",
  listIntegrations: "retryTransient",
  getIntegration: "retryTransient",
  createIntegration: "sendOnce",
  updateIntegration: "retryTransient",
  deleteIntegration: "retryTransient",
  rotateWebhookSecret: "sendOnce",
  pauseDeployment: "retryTransient",
  unpauseDeployment: "retryTransient",
  syncData: "sendOnce",
  listActiveSyncs: "retryTransient",
  getActiveSync: "retryTransient",
} satisfies Record<
  Exclude<keyof Service, `stream${string}`>,
  Client.RetryPolicy
>;

/**
 * The codes a deployment answers a credential with before it looks at the
 * operation, which every operation therefore names.
 */
const clientCodes = [
  "MalformedAccessToken",
  "BadDeployKey",
  "InvalidHeaderFailure",
  "HeaderParseFailure",
  "LegacyAdminKeyDisabled",
  "LegacyAdminKeyObsolete",
  "OperationNotPermitted",
] as const satisfies ReadonlyArray<ErrorCode.ErrorCode>;

/**
 * The codes each operation names, beyond {@link clientCodes}. An entry is a code
 * that Convex's source or a response of the live API showed the operation
 * returning; `PlatformError` cites which for each code.
 */
const operationCodes = {
  listEnvironmentVariables: [],
  updateEnvironmentVariables: [
    "EnvironmentVariableNameInvalid",
    "EnvironmentVariableValueTooLarge",
    "EnvironmentVariableNameTooLong",
    "EnvironmentVariableValueIsPlaceholder",
    "EnvVarNameForbidden",
    "EnvVarLimitMet",
    "EnvVarTotalSizeLimitMet",
    "RequiredEnvironmentVariable",
    "InvalidEnvironmentVariable",
    "AuthConfigMissingEnvironmentVariable",
  ],
  listAuditLogEvents: [
    "AuditLogsDisabled",
    "AuditLogsTooOld",
    "LimitOutOfRange",
    "InvalidCursor",
  ],
  getDeploymentInfo: [],
  getCurrentUsage: [],
  listUsageLimits: [],
  createUsageLimit: [
    "DuplicateUsageLimit",
    "InvalidUsageLimit",
    "UsageLimitWarningNotSupported",
    "UsageLimitBelowCurrentUsage",
  ],
  updateUsageLimit: [
    "InvalidId",
    "UsageLimitNotFound",
    "DuplicateUsageLimit",
    "InvalidUsageLimit",
    "UsageLimitWarningNotSupported",
    "UsageLimitBelowCurrentUsage",
  ],
  deleteUsageLimit: ["InvalidId", "UsageLimitNotFound"],
  updateCanonicalUrl: [],
  getCanonicalUrls: [],
  listIntegrations: [],
  getIntegration: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "UnsupportedLogStreamType",
  ],
  createIntegration: [
    "LogStreamingNotEnabled",
    "StreamingExportNotEnabled",
    "LogStreamAlreadyExists",
    "LogSinkQuotaExceeded",
    "InvalidWebhookUrl",
    "InvalidAxiomIngestUrl",
    "InvalidSentryDsn",
    "InvalidPostHogHost",
    "FieldFiltersUnsupported",
    "CustomAuditLogsInLogStreamsNotEnabled",
    "InvalidS3Bucket",
    "InvalidS3Region",
    "InvalidS3Prefix",
  ],
  updateIntegration: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "LogStreamingNotEnabled",
    "StreamingExportNotEnabled",
    "LogStreamTypeMismatch",
    "UnsupportedLogStreamType",
    "InvalidWebhookUrl",
    "InvalidAxiomIngestUrl",
    "InvalidSentryDsn",
    "InvalidPostHogHost",
    "FieldFiltersUnsupported",
    "CustomAuditLogsInLogStreamsNotEnabled",
    "S3ExportDestinationChanged",
  ],
  deleteIntegration: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "LogStreamingNotEnabled",
    "StreamingExportNotEnabled",
  ],
  rotateWebhookSecret: [
    "InvalidLogStreamId",
    "LogStreamDoesntExist",
    "LogStreamingNotEnabled",
    "NoSecretToRotate",
  ],
  pauseDeployment: ["PauseDeploymentFailed"],
  unpauseDeployment: ["UnpauseDeploymentFailed"],
  syncData: [
    "StreamingExportNotEnabled",
    "InvalidDataSyncCursor",
    "InvalidDataSyncSelection",
    "DataSyncCursorExpired",
  ],
  listActiveSyncs: [
    "StreamingExportNotEnabled",
    "LimitOutOfRange",
    "InvalidCursor",
  ],
  getActiveSync: ["StreamingExportNotEnabled", "DataSyncNotFound"],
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

/**
 * Creates a client for one deployment's API without sending a request.
 *
 * **Details**
 *
 * A bare deployment name such as `happy-animal-123` selects
 * `https://happy-animal-123.convex.cloud`. For a deployment in another region,
 * pass the full URL that Convex reports for it. The client sends every request
 * through the `HttpClient` in context when `make` runs.
 *
 * **Gotchas**
 *
 * An unusable `nameOrUrl` does not throw. Every operation of the returned
 * client then fails with `InvalidRequest`. A URL must use HTTPS (HTTP only on
 * loopback) and have no credentials, query, or fragment.
 *
 * **Example** (Reading a deployment's identity with a deploy key)
 *
 * ```ts
 * import { DeploymentClient } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 * import * as FetchHttpClient from "effect/http/FetchHttpClient";
 *
 * const deploymentInfo = Effect.gen(function* () {
 *   const url = yield* Config.String("CONVEX_URL");
 *   const key = yield* Config.Redacted("CONVEX_DEPLOY_KEY");
 *   const client = yield* DeploymentClient.make(url, key);
 *   return yield* client.getDeploymentInfo;
 * }).pipe(Effect.provide(FetchHttpClient.layer));
 * ```
 *
 * @category Constructors
 *
 * @see {@link layer} to provide the client to Effects that require {@link DeploymentClient}.
 */
export const make = (
  nameOrUrl: string,
  token: Redacted.Redacted<string>,
  options?: Options,
): Effect.Effect<Service, never, HttpClient.HttpClient> =>
  HttpClient.HttpClient.pipe(
    Effect.service,
    Effect.map((httpClient): Service => {
      const address = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(nameOrUrl)
        ? `https://${nameOrUrl}.convex.cloud`
        : Client.normalizeBaseUrl(nameOrUrl);
      const request = Client.make(
        address === undefined ? undefined : `${address}/api/v1`,
        (baseUrl) =>
          DeploymentApi.make(
            Client.authorize(httpClient, baseUrl, "Convex", token),
          ),
        operationRetryPolicies,
        clientCodes,
        operationCodes,
        options?.retry,
      );
      const listAuditLogEvents = (query: AuditLogQuery) =>
        request("listAuditLogEvents", (api) =>
          api.listAuditLogEvents({ params: query }),
        );
      // The sync operations read the response text themselves to keep each
      // int64 timestamp exact.
      const listActiveSyncs = (query: ActiveSyncsQuery = {}) =>
        request("listActiveSyncs", (api) =>
          api.httpClient
            .get("/data/list_active_syncs", { urlParams: query })
            .pipe(text, Effect.flatMap(decodeActiveSyncs)),
        );
      return {
        listEnvironmentVariables: request("listEnvironmentVariables", (api) =>
          api.listEnvironmentVariables(undefined),
        ).pipe(
          Effect.map(({ environmentVariables }) => ({
            environmentVariables: Record.map(environmentVariables, (value) =>
              Redacted.make(value),
            ),
          })),
        ),
        updateEnvironmentVariables: (changes) =>
          request(
            "updateEnvironmentVariables",
            (api) => {
              const updates = Array.map(
                Record.toEntries(changes),
                ([name, value]) => ({
                  name,
                  value: reveal(value),
                }),
              );
              if (
                !Array.every(
                  updates,
                  ({ name, value }) =>
                    typeof value === "string" ||
                    (value === null && changes[name] === null),
                )
              ) {
                return Effect.fail(
                  InvalidRequest.make({
                    operation: "updateEnvironmentVariables",
                  }),
                );
              }
              return api.httpClient
                .execute(
                  HttpClientRequest.post("/update_environment_variables").pipe(
                    HttpClientRequest.bodyJsonUnsafe({
                      changes: updates,
                    } satisfies Api.UpdateEnvVarsRequest),
                  ),
                )
                .pipe(
                  text,
                  Effect.flatMap((body) =>
                    body === ""
                      ? Effect.undefined
                      : Schema.decodeEffect(EnvironmentReport)(body),
                  ),
                );
            },
            (report) => {
              if (report === undefined) {
                return true;
              }
              const updates = report.changes;
              const names = Array.dedupe(
                Array.map(updates, (update) => update.name),
              );
              return (
                names.length === updates.length &&
                names.length === Record.size(changes) &&
                Array.every(
                  updates,
                  (update) =>
                    Record.has(changes, update.name) &&
                    (update.after === null) === (changes[update.name] === null),
                )
              );
            },
          ).pipe(Effect.asVoid),
        listAuditLogEvents,
        streamAuditLogEvents: (query) =>
          Pagination.stream(
            "streamAuditLogEvents",
            query.cursor ?? undefined,
            (cursor) =>
              listAuditLogEvents(
                cursor === undefined ? query : { ...query, cursor },
              ),
            (page) => page.items,
          ),
        getDeploymentInfo: request("getDeploymentInfo", (api) =>
          api.getDeploymentInfo(undefined),
        ),
        getCurrentUsage: request("getCurrentUsage", (api) =>
          api.getCurrentUsage(undefined),
        ),
        listUsageLimits: request("listUsageLimits", (api) =>
          api.listUsageLimits(undefined),
        ),
        createUsageLimit: (body) =>
          request("createUsageLimit", (api) =>
            isUsageLimitConfig(body)
              ? api.createUsageLimit({ payload: body })
              : Effect.fail(
                  InvalidRequest.make({ operation: "createUsageLimit" }),
                ),
          ),
        updateUsageLimit: (id, body) =>
          request(
            "updateUsageLimit",
            (api) =>
              isUsageLimitConfig(body)
                ? api.updateUsageLimit(id, { payload: body })
                : Effect.fail(
                    InvalidRequest.make({ operation: "updateUsageLimit" }),
                  ),
            ({ usageLimit }) => usageLimit.id === id,
          ),
        deleteUsageLimit: (id) =>
          request("deleteUsageLimit", (api) =>
            api.deleteUsageLimit(id, undefined),
          ),
        updateCanonicalUrl: (body) =>
          request("updateCanonicalUrl", (api) =>
            api.updateCanonicalUrl({ payload: body }),
          ),
        getCanonicalUrls: request("getCanonicalUrls", (api) =>
          api.getCanonicalUrls(undefined),
        ),
        listIntegrations: request("listIntegrations", (api) =>
          api
            .listIntegrations(undefined)
            .pipe(
              Effect.flatMap(
                Effect.forEach(redactLogStream, { concurrency: "unbounded" }),
              ),
            ),
        ),
        getIntegration: (id) =>
          request(
            "getIntegration",
            (api) =>
              api
                .getIntegration(id, undefined)
                .pipe(Effect.flatMap(redactLogStream)),
            (integration) => integration.id === id,
          ),
        createIntegration: (input) =>
          request(
            "createIntegration",
            (api) =>
              Effect.fromResult(logStreamBody(input, "createIntegration")).pipe(
                Effect.flatMap((payload) => api.createIntegration({ payload })),
              ),
            (integration) => integration.logStreamType === input.logStreamType,
          ).pipe(
            Effect.map((stream) =>
              stream.logStreamType === "webhook"
                ? { ...stream, hmacSecret: Redacted.make(stream.hmacSecret) }
                : stream,
            ),
          ),
        updateIntegration: (id, input) =>
          request("updateIntegration", (api) =>
            Effect.fromResult(logStreamBody(input, "updateIntegration")).pipe(
              Effect.flatMap((payload) =>
                api.updateIntegration(id, { payload }),
              ),
            ),
          ),
        deleteIntegration: (id) =>
          request("deleteIntegration", (api) =>
            api.deleteIntegration(id, undefined),
          ),
        rotateWebhookSecret: (id) =>
          request("rotateWebhookSecret", (api) =>
            api.rotateIntegrationWebhookSecret(id, undefined),
          ).pipe(
            Effect.map(({ logStreamType, hmacSecret }) => ({
              logStreamType,
              hmacSecret: Redacted.make(hmacSecret),
            })),
          ),
        pauseDeployment: request("pauseDeployment", (api) =>
          api.pauseDeployment(undefined),
        ),
        unpauseDeployment: request("unpauseDeployment", (api) =>
          api.unpauseDeployment(undefined),
        ),
        syncData: ({ selection, ...rest }) =>
          request("syncData", (api) => {
            const encoded =
              selection === undefined
                ? Result.succeed(undefined)
                : Selections.encode(selection);
            if (Result.isFailure(encoded)) {
              return Effect.fail(
                InvalidRequest.make({ operation: "syncData" }),
              );
            }
            return api.httpClient
              .execute(
                HttpClientRequest.post("/data/sync").pipe(
                  HttpClientRequest.bodyJsonUnsafe({
                    ...rest,
                    selection: encoded.success,
                  }),
                ),
              )
              .pipe(text, Effect.flatMap(decodeDataSync));
          }),
        listActiveSyncs,
        streamActiveSyncs: (query = {}) =>
          Pagination.stream(
            "streamActiveSyncs",
            query.cursor ?? undefined,
            (cursor) =>
              listActiveSyncs(
                cursor === undefined ? query : { ...query, cursor },
              ),
            (page) => page.syncs,
          ),
        getActiveSync: (syncId) =>
          request(
            "getActiveSync",
            (api) =>
              // A sync ID that is empty or a dot segment would address another
              // route.
              /^\.{0,2}$/.test(syncId)
                ? Effect.fail(
                    InvalidRequest.make({ operation: "getActiveSync" }),
                  )
                : api.httpClient
                    .get(`/data/sync/${encodeURIComponent(syncId)}`)
                    .pipe(text, Effect.flatMap(decodeActiveSync)),
            (sync) => sync.syncId === syncId,
          ),
      };
    }),
  );

/**
 * Service tag for the deployment API client of one deployment. Yield it to use
 * the operations in {@link Service}, and supply it with {@link layer}.
 *
 * @category Tags
 */
export class DeploymentClient extends Context.Service<
  DeploymentClient,
  Service
>()("@confect/platform/DeploymentClient") {}

/**
 * Creates a layer that provides a {@link DeploymentClient} for one deployment.
 *
 * **Details**
 *
 * Building the layer constructs the client with {@link make}, over the
 * `HttpClient` the layer is given. It sends no request and has no finalizer.
 *
 * **Example** (Pausing a deployment through the service)
 *
 * ```ts
 * import { DeploymentClient } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as FetchHttpClient from "effect/http/FetchHttpClient";
 *
 * const pause = Effect.gen(function* () {
 *   const client = yield* DeploymentClient.DeploymentClient;
 *   yield* client.pauseDeployment;
 * });
 *
 * const program = Effect.gen(function* () {
 *   const url = yield* Config.String("CONVEX_URL");
 *   const key = yield* Config.Redacted("CONVEX_DEPLOY_KEY");
 *   yield* pause.pipe(
 *     Effect.provide(
 *       DeploymentClient.layer(url, key).pipe(
 *         Layer.provide(FetchHttpClient.layer),
 *       ),
 *     ),
 *   );
 * });
 * ```
 *
 * @category Layers
 */
export const layer = (
  nameOrUrl: string,
  token: Redacted.Redacted<string>,
  options?: Options,
): Layer.Layer<DeploymentClient, never, HttpClient.HttpClient> =>
  Layer.effect(DeploymentClient, make(nameOrUrl, token, options));
