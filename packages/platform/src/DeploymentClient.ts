import { createDeploymentClient } from "@convex-dev/platform";
import type * as Api from "@convex-dev/platform/deploymentApi";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as Client from "./internal/Client.js";
import {
  ActiveDataSync as ActiveDataSyncSchema,
  DataSyncResponse,
  deployment,
  ListActiveSyncsResponse,
} from "./internal/DeploymentResponses.js";
import * as Pagination from "./internal/Pagination.js";
import * as Selections from "./internal/Selection.js";
import * as SyncResponse from "./internal/SyncResponse.js";
import { InvalidRequest } from "./PlatformError.js";
import type { InvalidPagination, RequestFailure } from "./PlatformError.js";

/**
 * Transport options for a deployment client.
 *
 * @category Configuration
 */
export interface Options {
  /**
   * Sends each request in place of the global `fetch`, for example to add
   * tracing or to stub the network in a test.
   *
   * **Gotchas**
   *
   * The function receives every request with its `Authorization` header. Pass
   * only an implementation you trust with the deployment credential.
   *
   * @category Configuration
   */
  readonly fetch?: (request: Request) => Promise<Response>;
}

type Secret = Redacted.Redacted<string>;
type WithSecretFields<T, Keys extends string> = {
  [K in keyof T]: K extends Keys ? T[K] | Secret : T[K];
};

/**
 * Selection of the components, tables, and columns that `syncData` or an S3
 * export log stream includes.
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
export type Selection = Selections.Selection;
type WithSelection<T> = {
  [K in keyof T]: K extends "selection"
    ? Exclude<T[K], Api.Selection> | Selection
    : T[K];
};

type WithSyncTimestamps<T> = {
  [K in keyof T]: K extends "ts" | "snapshotTs" | "syncedTs" ? bigint : T[K];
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
export type DataSyncPage = Omit<
  Api.DataSyncResponse,
  "status" | "values" | "truncates"
> & {
  readonly status: WithSyncTimestamps<Api.DataSyncStatus>;
  readonly values: ReadonlyArray<
    Omit<WithSyncTimestamps<Api.DataSyncValue>, "value"> & {
      readonly value: Schema.JsonObject;
    }
  >;
  readonly truncates: ReadonlyArray<Api.DataSyncTruncate>;
};
/**
 * Progress of one active data sync, with the revision timestamp
 * `status.syncedTs` as a `bigint`. Convex considers a sync active for three
 * days after its most recent `syncData` call.
 *
 * @category Models
 */
export type ActiveDataSync = Omit<Api.ActiveDataSync, "status"> & {
  readonly status: WithSyncTimestamps<Api.ActiveDataSyncStatus>;
};
/**
 * One page of active data syncs and its pagination metadata, returned by
 * `listActiveSyncs`.
 *
 * @category Models
 */
export type ActiveSyncsPage = Omit<Api.ListActiveSyncsResponse, "syncs"> & {
  readonly syncs: ReadonlyArray<ActiveDataSync>;
};

const decodeDataSync = SyncResponse.decode("page", DataSyncResponse);
const decodeActiveSync = SyncResponse.decode("active", ActiveDataSyncSchema);
const decodeActiveSyncs = SyncResponse.decode("list", ListActiveSyncsResponse);

/**
 * Changes that `updateEnvironmentVariables` applies in one request.
 *
 * @category Models
 */
export interface UpdateEnvironmentVariablesInput {
  /**
   * The variables to change. A string or `Redacted` `value` sets the variable,
   * including to the empty string; `null` or an omitted `value` deletes it.
   *
   * @category Models
   */
  readonly changes: ReadonlyArray<
    WithSecretFields<Api.UpdateEnvVarRequest, "value">
  >;
}

type LogStreamCredential =
  | "apiKey"
  | "ddApiKey"
  | "accessKeyId"
  | "secretAccessKey"
  | "dsn"
  | "url"
  | "ingestUrl"
  | "host";
/**
 * Configuration for a new log stream, discriminated by `logStreamType`.
 * Credential and destination fields such as `apiKey`, `secretAccessKey`, and a
 * webhook `url` accept a plain string or a `Redacted` value, and an `s3Export`
 * stream accepts a {@link Selection}.
 *
 * @category Models
 */
export type CreateLogStreamInput = WithSecretFields<
  WithSelection<Api.CreateLogStreamArgs>,
  LogStreamCredential
>;
/**
 * Changes to an existing log stream, discriminated by `logStreamType`. Omit a
 * field to keep its current value and pass `null` to unset it. Credential and
 * destination fields accept a plain string or a `Redacted` value.
 *
 * @category Models
 */
export type UpdateLogStreamInput = WithSecretFields<
  WithSelection<Api.UpdateLogStreamArgs>,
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
 * A log stream's configuration as the client returns it, discriminated by
 * `logStreamType`. Credential and destination fields that Convex returns, such
 * as a webhook's `url` and `hmacSecret` or an S3 export's `accessKeyId`, are
 * `Redacted`, and an S3 export's `selection` is a {@link Selection}.
 *
 * @category Models
 */
export type LogStream = LogStreamOutput<WithSelection<Api.LogStreamConfig>>;

const redactLogStream = (stream: Api.LogStreamConfig): LogStream => {
  switch (stream.logStreamType) {
    case "webhook":
      return {
        ...stream,
        url: Redacted.make(stream.url),
        hmacSecret: Redacted.make(stream.hmacSecret),
      };
    case "s3Export":
      return {
        ...stream,
        accessKeyId: Redacted.make(stream.accessKeyId),
        selection: Selections.decode(stream.selection),
      };
    case "axiom":
      return Struct.evolve(stream, { ingestUrl: redactUrl });
    case "postHogLogs":
      return Struct.evolve(stream, { host: redactUrl });
    case "postHogErrorTracking":
      return Struct.evolve(stream, { host: redactUrl });
    case "datadog":
    case "sentry":
      return stream;
  }
};

type AuditLogQuery =
  Api.operations["list_audit_log_events"]["parameters"]["query"];
type ActiveSyncsQuery = NonNullable<
  Api.operations["list_active_syncs"]["parameters"]["query"]
>;
type Operation<A> = Effect.Effect<A, RequestFailure>;
type ItemStream<A> = Stream.Stream<A, RequestFailure | InvalidPagination>;

const encodeSelection = (selection: Selection) =>
  Result.getOrThrow(Selections.encode(selection));

function logStreamBody(
  input: CreateLogStreamInput,
  operation: "createLogStream",
): Api.CreateLogStreamArgs;
function logStreamBody(
  input: UpdateLogStreamInput,
  operation: "updateLogStream",
): Api.UpdateLogStreamArgs;
function logStreamBody(
  input: CreateLogStreamInput | UpdateLogStreamInput,
  operation: string,
) {
  if (input.logStreamType !== "s3Export") {
    if (
      "selection" in input &&
      input.selection !== null &&
      input.selection !== undefined
    ) {
      throw InvalidRequest.make({ operation });
    }
    return Struct.map(input, reveal);
  }
  const { selection, ...rest } = input;
  const body = Struct.map(rest, reveal);
  return selection === undefined
    ? body
    : {
        ...body,
        selection: selection === null ? null : encodeSelection(selection),
      };
}

/**
 * Operations of the Convex deployment API for one deployment.
 *
 * **Details**
 *
 * Each operation is an Effect that sends one request when it runs, inside a
 * span named `ConvexPlatform.<operation>`, and validates a success response
 * against the pinned `@convex-dev/platform` release. Operations without inputs,
 * such as `getDeploymentInfo`, are Effect values and not methods; running one
 * again sends another request. Interrupting the fiber aborts the request. The
 * client does not follow redirects or retry.
 *
 * Every operation can fail with the errors in `PlatformError.RequestFailure`.
 * The `stream*` operations can also fail with `InvalidPagination`.
 *
 * @category Services
 *
 * @see {@link make} to create a client directly.
 * @see {@link layer} to provide a client as the {@link DeploymentClient} service.
 */
export interface Service {
  /**
   * Effect that reads every environment variable of the deployment, with each
   * value `Redacted`.
   *
   * @category Environment variables
   */
  readonly listEnvironmentVariables: Operation<{
    environmentVariables: Record<string, Secret>;
  }>;
  /**
   * Sets and deletes environment variables in one request.
   *
   * **Gotchas**
   *
   * Convex invalidates every query subscription of the deployment, because a
   * query result can depend on an environment variable.
   *
   * @category Environment variables
   *
   * @param input - The changes to apply. `Redacted` values are revealed only
   *   when the Effect runs.
   */
  readonly updateEnvironmentVariables: (
    input: UpdateEnvironmentVariablesInput,
  ) => Operation<void>;
  /**
   * Lists one page of the deployment's audit log events at or after
   * `query.from`, from least to most recent.
   *
   * @category Audit logs
   *
   * @param query - The start time `from` in milliseconds since the epoch, an
   *   optional page size `limit`, and the `cursor` of a previous page. Pass the
   *   same `from` for every page.
   *
   * @returns An Effect of the page's `items` and `pagination` metadata.
   */
  readonly listAuditLogEvents: (
    query: AuditLogQuery,
  ) => Operation<Api.ListDeploymentAuditLogEventsResponse>;
  /**
   * Streams the deployment's audit log events at or after `query.from` across
   * pages, requesting each page only when the consumer needs it.
   *
   * @category Audit logs
   *
   * @param query - The same query as `listAuditLogEvents`. A `cursor` starts
   *   the stream at that page, and `limit` sets the size of each request.
   *
   * @returns A stream of events that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   */
  readonly streamAuditLogEvents: (
    query: AuditLogQuery,
  ) => ItemStream<Api.DeploymentAuditLogEventResponse>;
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
   * @category Usage
   *
   * @param body - The metric, window, limit type, limit, and whether the limit
   *   is enabled.
   *
   * @returns An Effect of the created limit, including its `id`.
   */
  readonly createUsageLimit: (
    body: Api.UsageLimitConfigRequest,
  ) => Operation<Api.UsageLimitResponse>;
  /**
   * Replaces an existing usage limit with a new configuration.
   *
   * @category Usage
   *
   * @param id - The `id` of the limit to replace.
   * @param body - The complete replacement configuration.
   *
   * @returns An Effect of the updated limit.
   */
  readonly updateUsageLimit: (
    id: string,
    body: Api.UsageLimitConfigRequest,
  ) => Operation<Api.UsageLimitResponse>;
  /**
   * Deletes a usage limit.
   *
   * @category Usage
   *
   * @param id - The `id` of the limit to delete.
   */
  readonly deleteUsageLimit: (id: string) => Operation<void>;
  /**
   * Sets or resets the canonical URL of the deployment's `convex.cloud` or
   * `convex.site` domain, which is the value its functions read from
   * `CONVEX_CLOUD_URL` or `CONVEX_SITE_URL`.
   *
   * @category Canonical URLs
   *
   * @param body - The domain to change in `requestDestination` and the new
   *   `url`. Omit `url` to restore the default.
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
   * Effect that reads the configuration of every log stream in the deployment.
   *
   * @category Log streams
   */
  readonly listLogStreams: Operation<Array<LogStream>>;
  /**
   * Reads the configuration of one log stream.
   *
   * @category Log streams
   *
   * @param id - The log stream's `id`.
   */
  readonly getLogStream: (id: string) => Operation<LogStream>;
  /**
   * Creates a log stream that delivers the deployment's logs to an external
   * destination.
   *
   * **Gotchas**
   *
   * - Convex rejects a second log stream of a type the deployment already has.
   * - Only an `s3Export` stream accepts a `selection`. On any other type a
   *   `selection` fails the operation with `InvalidRequest` before a request is
   *   sent.
   *
   * @category Log streams
   *
   * @param input - The destination's configuration.
   *
   * @returns An Effect of the new stream's `id` and `logStreamType`. A webhook
   *   stream also returns its `hmacSecret` as a `Redacted` value.
   */
  readonly createLogStream: (
    input: CreateLogStreamInput,
  ) => Operation<LogStreamOutput<Api.CreateLogStreamResponse>>;
  /**
   * Updates an existing log stream, keeping the fields that `input` omits.
   *
   * @category Log streams
   *
   * @param id - The log stream's `id`.
   * @param input - The fields to change; pass `null` to unset a field.
   */
  readonly updateLogStream: (
    id: string,
    input: UpdateLogStreamInput,
  ) => Operation<void>;
  /**
   * Deletes a log stream.
   *
   * @category Log streams
   *
   * @param id - The log stream's `id`.
   */
  readonly deleteLogStream: (id: string) => Operation<void>;
  /**
   * Replaces the HMAC secret of a webhook log stream.
   *
   * @category Log streams
   *
   * @param id - The webhook log stream's `id`.
   *
   * @returns An Effect of the new `hmacSecret` as a `Redacted` value.
   */
  readonly rotateWebhookSecret: (
    id: string,
  ) => Operation<LogStreamOutput<Api.RotateLogStreamSecretResponse>>;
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
  readonly pauseDeployment: Operation<void>;
  /**
   * Effect that re-enables a paused deployment, which then runs the scheduled
   * functions that queued while it was paused.
   *
   * @category Deployment
   */
  readonly unpauseDeployment: Operation<void>;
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
   *
   * @param body - The `cursor` of the previous page and an optional `selection`
   *   that limits the export. The selection may change between calls of one
   *   sync.
   *
   * @returns An Effect of the page's documents, truncated tables, sync status,
   *   and pagination metadata.
   */
  readonly syncData: (
    body: WithSelection<Api.DataSyncArgs>,
  ) => Operation<DataSyncPage>;
  /**
   * Lists one page of the deployment's active data syncs with their progress.
   *
   * @category Data sync
   *
   * @param query - An optional page size `limit` and the `cursor` of a previous
   *   page.
   */
  readonly listActiveSyncs: (
    query?: ActiveSyncsQuery,
  ) => Operation<ActiveSyncsPage>;
  /**
   * Streams the deployment's active data syncs across pages, requesting each
   * page only when the consumer needs it.
   *
   * @category Data sync
   *
   * @param query - The same query as `listActiveSyncs`. A `cursor` starts the
   *   stream at that page.
   *
   * @returns A stream of syncs that also fails with `InvalidPagination` when a
   *   page promises more results without a new cursor.
   */
  readonly streamActiveSyncs: (
    query?: ActiveSyncsQuery,
  ) => ItemStream<ActiveDataSync>;
  /**
   * Reads the progress of one active data sync.
   *
   * **Gotchas**
   *
   * A sync that is unknown or no longer active fails with an `HttpError` whose
   * `status` is 404.
   *
   * @category Data sync
   *
   * @param syncId - The `syncId` that `syncData` returned.
   */
  readonly getActiveSync: (syncId: Api.SyncId) => Operation<ActiveDataSync>;
}

/**
 * Creates a client for one deployment's API without sending a request.
 *
 * **Details**
 *
 * A bare deployment name such as `happy-animal-123` selects
 * `https://happy-animal-123.convex.cloud`. For a deployment in another region,
 * pass the full URL that Convex reports for it.
 *
 * **Gotchas**
 *
 * An unusable `nameOrUrl` does not throw. Every operation of the returned
 * client then fails with `InvalidRequest`. A URL must use `http` or `https` and
 * have no credentials, query, or fragment.
 *
 * **Example** (Reading a deployment's identity with a deploy key)
 *
 * ```ts
 * import { DeploymentClient } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 *
 * const deploymentInfo = Effect.gen(function* () {
 *   const url = yield* Config.String("CONVEX_URL");
 *   const key = yield* Config.Redacted("CONVEX_DEPLOY_KEY");
 *   const client = DeploymentClient.make(url, key);
 *   return yield* client.getDeploymentInfo;
 * });
 * ```
 *
 * @category Constructors
 *
 * @param nameOrUrl - A deployment name or the deployment's full URL.
 * @param token - A deploy key or other deployment credential that permits the
 *   operations you call. Don't put an administrative credential in browser
 *   code.
 * @param options - Transport options.
 *
 * @returns The deployment's operations.
 *
 * @see {@link layer} to provide the client to Effects that require {@link DeploymentClient}.
 */
export const make = (
  nameOrUrl: string,
  token: Redacted.Redacted<string>,
  options?: Options,
): Service => {
  const address = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(nameOrUrl)
    ? `https://${nameOrUrl}.convex.cloud`
    : Client.normalizeBaseUrl(nameOrUrl);
  const { request } = Client.make<Api.paths>(
    address === undefined
      ? undefined
      : () => {
          // oxlint-disable-next-line typescript/no-unsafe-assignment -- The SDK's CommonJS declarations leave its client type unresolved; Client.make checks this binding against openapi-fetch's own Client type.
          const sdk: Client.Sdk<Api.paths> = createDeploymentClient(
            address,
            Redacted.value(token),
          );
          return sdk;
        },
    deployment,
    options?.fetch,
  );
  const listAuditLogEvents = (query: AuditLogQuery) =>
    request("listAuditLogEvents", "get", "/list_audit_log_events", {
      params: { query },
    });
  const listActiveSyncs = (query: ActiveSyncsQuery = {}) =>
    request("listActiveSyncs", "get", "/data/list_active_syncs", {
      params: { query },
      decodeText: decodeActiveSyncs,
    });
  return {
    listEnvironmentVariables: request(
      "listEnvironmentVariables",
      "get",
      "/list_environment_variables",
    ).pipe(
      Effect.map(({ environmentVariables }) => ({
        environmentVariables: Record.map(environmentVariables, (value) =>
          Redacted.make(value),
        ),
      })),
    ),
    updateEnvironmentVariables: (input) =>
      request(
        "updateEnvironmentVariables",
        "post",
        "/update_environment_variables",
        {
          get body() {
            return {
              changes: Array.map(input.changes, (change) =>
                Struct.map(change, reveal),
              ),
            };
          },
        },
      ),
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
    getDeploymentInfo: request("getDeploymentInfo", "get", "/deployment_info"),
    getCurrentUsage: request("getCurrentUsage", "get", "/get_current_usage"),
    listUsageLimits: request("listUsageLimits", "get", "/list_usage_limits"),
    createUsageLimit: (body) =>
      request("createUsageLimit", "post", "/create_usage_limit", { body }),
    updateUsageLimit: (id, body) =>
      request("updateUsageLimit", "post", "/update_usage_limit/{id}", {
        params: { path: { id } },
        body,
      }),
    deleteUsageLimit: (id) =>
      request("deleteUsageLimit", "post", "/delete_usage_limit/{id}", {
        params: { path: { id } },
      }),
    updateCanonicalUrl: (body) =>
      request("updateCanonicalUrl", "post", "/update_canonical_url", { body }),
    getCanonicalUrls: request("getCanonicalUrls", "get", "/get_canonical_urls"),
    listLogStreams: request("listLogStreams", "get", "/list_log_streams").pipe(
      Effect.map(Array.map(redactLogStream)),
    ),
    getLogStream: (id) =>
      request("getLogStream", "get", "/get_log_stream/{id}", {
        params: { path: { id } },
      }).pipe(Effect.map(redactLogStream)),
    createLogStream: (input) =>
      request("createLogStream", "post", "/create_log_stream", {
        get body() {
          return logStreamBody(input, "createLogStream");
        },
      }).pipe(
        Effect.map((stream) =>
          stream.logStreamType === "webhook"
            ? { ...stream, hmacSecret: Redacted.make(stream.hmacSecret) }
            : stream,
        ),
      ),
    updateLogStream: (id, input) =>
      request("updateLogStream", "post", "/update_log_stream/{id}", {
        params: { path: { id } },
        get body() {
          return logStreamBody(input, "updateLogStream");
        },
      }),
    deleteLogStream: (id) =>
      request("deleteLogStream", "post", "/delete_log_stream/{id}", {
        params: { path: { id } },
      }),
    rotateWebhookSecret: (id) =>
      request("rotateWebhookSecret", "post", "/rotate_webhook_secret/{id}", {
        params: { path: { id } },
      }).pipe(
        Effect.map(({ logStreamType, hmacSecret }) => ({
          logStreamType,
          hmacSecret: Redacted.make(hmacSecret),
        })),
      ),
    pauseDeployment: request("pauseDeployment", "post", "/pause_deployment"),
    unpauseDeployment: request(
      "unpauseDeployment",
      "post",
      "/unpause_deployment",
    ),
    syncData: (body) =>
      request("syncData", "post", "/data/sync", {
        get body() {
          const { selection, ...rest } = body;
          return selection === undefined
            ? rest
            : { ...rest, selection: encodeSelection(selection) };
        },
        decodeText: decodeDataSync,
      }),
    listActiveSyncs,
    streamActiveSyncs: (query = {}) =>
      Pagination.stream(
        "streamActiveSyncs",
        query.cursor ?? undefined,
        (cursor) =>
          listActiveSyncs(cursor === undefined ? query : { ...query, cursor }),
        (page) => page.syncs,
      ),
    getActiveSync: (syncId) =>
      request("getActiveSync", "get", "/data/sync/{sync_id}", {
        params: { path: { sync_id: syncId } },
        decodeText: decodeActiveSync,
      }),
  };
};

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
 * Building the layer constructs the client with {@link make}. It sends no
 * request and has no finalizer.
 *
 * **Example** (Pausing a deployment through the service)
 *
 * ```ts
 * import { DeploymentClient } from "@confect/platform";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 *
 * const pause = Effect.gen(function* () {
 *   const client = yield* DeploymentClient.DeploymentClient;
 *   yield* client.pauseDeployment;
 * });
 *
 * const program = Effect.gen(function* () {
 *   const url = yield* Config.String("CONVEX_URL");
 *   const key = yield* Config.Redacted("CONVEX_DEPLOY_KEY");
 *   yield* pause.pipe(Effect.provide(DeploymentClient.layer(url, key)));
 * });
 * ```
 *
 * @category Layers
 *
 * @param nameOrUrl - A deployment name or the deployment's full URL.
 * @param token - A deploy key or other deployment credential.
 * @param options - Transport options.
 *
 * @returns A layer providing {@link DeploymentClient}.
 */
export const layer = (
  nameOrUrl: string,
  token: Redacted.Redacted<string>,
  options?: Options,
) => Layer.sync(DeploymentClient, () => make(nameOrUrl, token, options));
