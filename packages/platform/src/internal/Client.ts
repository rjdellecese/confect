import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as String from "effect/String";
import * as HttpHeaders from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as PlatformError from "../PlatformError.js";

/**
 * @internal
 */
export type Transport = HttpClient.HttpClient.With<
  HttpClientError.HttpClientError,
  Scope.Scope
>;

/**
 * @internal
 */
export type Failure =
  | HttpClientError.HttpClientError
  | Schema.SchemaError
  | PlatformError.InvalidRequest
  | {
      readonly _tag: `${number}`;
      readonly response: HttpClientResponse.HttpClientResponse;
    };

const parseUrl = Option.liftThrowable((value: string) => new URL(value));

/**
 * @internal
 */
export const normalizeBaseUrl = (value: string): string | undefined => {
  if (!/^https?:\/\//i.test(value)) {
    return undefined;
  }
  const parsed = parseUrl(value);
  if (Option.isNone(parsed)) {
    return undefined;
  }
  const url = parsed.value;
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return undefined;
  }
  return url.origin + String.replace(/\/+$/, "")(url.pathname);
};

/**
 * @internal
 */
export const authorize = (
  httpClient: HttpClient.HttpClient,
  baseUrl: string,
  scheme: "Bearer" | "Convex",
  token: Redacted.Redacted<string>,
): Transport =>
  httpClient.pipe(
    HttpClient.mapRequestEffect((request) =>
      Effect.try({
        // Building the header here rejects a wiped credential, or one that
        // cannot form a header, before anything is sent.
        try: () =>
          request.pipe(
            HttpClientRequest.prependUrl(baseUrl),
            HttpClientRequest.setHeaders(
              new Headers({
                authorization: `${scheme} ${Redacted.value(token)}`,
              }),
            ),
          ),
        catch: () =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.EncodeError({ request }),
          }),
      }),
    ),
    HttpClient.filterStatusOk,
    // Closing the operation's scope aborts the request, which releases a
    // response body nothing read.
    HttpClient.withScope,
  );

const ErrorBody = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
});

/**
 * Names a non-success response by its status, keeping Convex's error code and
 * message when the body had them.
 *
 * **Details**
 *
 * Only the statuses Convex uses deliberately get a name. Convex documents
 * neither its codes nor which operations return them, so `code` stays an open
 * string here. `make` then names the codes that the operation lists.
 *
 * @internal
 */
export const errorResponse = (
  operation: string,
  status: number,
  body?: typeof ErrorBody.Type,
): PlatformError.ErrorResponse =>
  Match.value({ operation, ...body, status }).pipe(
    Match.when({ status: 400 }, (fields) =>
      PlatformError.BadRequest.make(fields),
    ),
    Match.when({ status: 401 }, (fields) =>
      PlatformError.Unauthorized.make(fields),
    ),
    Match.when({ status: 403 }, (fields) =>
      PlatformError.Forbidden.make(fields),
    ),
    Match.when({ status: 404 }, (fields) =>
      PlatformError.NotFound.make(fields),
    ),
    Match.when({ status: 408 }, (fields) =>
      PlatformError.RequestTimeout.make(fields),
    ),
    Match.when({ status: 409 }, (fields) =>
      PlatformError.Conflict.make(fields),
    ),
    Match.when({ status: 429 }, (fields) =>
      PlatformError.TooManyRequests.make(fields),
    ),
    Match.when({ status: 500 }, (fields) =>
      PlatformError.InternalServerError.make(fields),
    ),
    Match.when({ status: 503 }, (fields) =>
      PlatformError.ServiceUnavailable.make(fields),
    ),
    Match.orElse((fields) => PlatformError.HttpError.make(fields)),
  );

// Only a JSON body is read: Convex sends its errors as JSON, and a body of
// another type, such as a proxy's, could otherwise hold the operation open.
const rejected = (
  operation: string,
  response: HttpClientResponse.HttpClientResponse,
) =>
  (String.startsWith("application/json")(response.headers["content-type"] ?? "")
    ? response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(ErrorBody)),
        Effect.option,
      )
    : Effect.succeedNone
  ).pipe(
    Effect.flatMap((body) =>
      Effect.fail(
        errorResponse(operation, response.status, Option.getOrUndefined(body)),
      ),
    ),
  );

/**
 * @internal
 */
export const toFailure =
  (operation: string) =>
  (error: Failure): Effect.Effect<never, PlatformError.RequestFailure> => {
    if (error._tag === "InvalidRequest") {
      return Effect.fail(error);
    }
    if (error._tag === "SchemaError") {
      return Effect.fail(PlatformError.InvalidResponse.make({ operation }));
    }
    if (error._tag !== "HttpClientError") {
      return rejected(operation, error.response);
    }
    return Match.value(error.reason).pipe(
      Match.tag("TransportError", () =>
        Effect.fail(PlatformError.TransportError.make({ operation })),
      ),
      Match.tag("StatusCodeError", (reason) =>
        rejected(operation, reason.response),
      ),
      Match.tag("DecodeError", "EmptyBodyError", () =>
        Effect.fail(PlatformError.InvalidResponse.make({ operation })),
      ),
      Match.tag("EncodeError", "InvalidUrlError", () =>
        Effect.fail(PlatformError.InvalidRequest.make({ operation })),
      ),
      Match.exhaustive,
    );
  };

/**
 * Whether an operation repeats its request after a transient failure:
 * `"retryTransient"` for an operation that is safe to repeat, and `"sendOnce"`
 * for one that creates something or issues a credential.
 *
 * @internal
 */
export type RetryPolicy = "retryTransient" | "sendOnce";

/**
 * @internal
 */
export interface RetryOptions {
  readonly times?: number;
  readonly schedule?: Schedule.Schedule<unknown, PlatformError.RequestFailure>;
}

/**
 * Returns `true` for a failure that a later attempt can avoid: a 429, 500, 502,
 * 503, or 504 response, or a request that received no response.
 *
 * @internal
 */
export const isTransient = Match.type<PlatformError.RequestFailure>().pipe(
  Match.tag(
    "TransportError",
    "TooManyRequests",
    "InternalServerError",
    "ServiceUnavailable",
    () => true,
  ),
  Match.tag(
    "HttpError",
    (error) => error.status === 502 || error.status === 504,
  ),
  Match.orElse(() => false),
);

interface Rejection {
  readonly failure: PlatformError.RequestFailure;
  readonly retryAfter: HttpHeaders.RetryAfter | undefined;
}

const readRetryAfter = (
  failure: Failure,
): HttpHeaders.RetryAfter | undefined => {
  const response =
    failure._tag === "HttpClientError"
      ? failure.response
      : "response" in failure
        ? failure.response
        : undefined;
  const retryAfterHeader = response?.headers["retry-after"];
  return retryAfterHeader === undefined
    ? undefined
    : Result.getOrUndefined(HttpHeaders.parseRetryAfter(retryAfterHeader));
};

const rejectWithRetryAfter =
  (operation: string) =>
  (failure: Failure): Effect.Effect<never, Rejection> =>
    toFailure(operation)(failure).pipe(
      Effect.mapError((requestFailure): Rejection => ({
        failure: requestFailure,
        retryAfter: readRetryAfter(failure),
      })),
    );

const honorRetryAfter = (
  backoff: Schedule.Schedule<unknown, PlatformError.RequestFailure>,
) =>
  Schedule.toStep(backoff).pipe(
    Effect.map(
      (step) => (now: number, rejection: Rejection) =>
        step(now, rejection.failure).pipe(
          Effect.map(([output, delay]): [unknown, Duration.Duration] => [
            output,
            rejection.retryAfter === undefined
              ? delay
              : Duration.max(
                  delay,
                  HttpHeaders.retryAfterDelay(rejection.retryAfter, now),
                ),
          ]),
        ),
    ),
    Schedule.fromStep,
  );

const transientRetryOptions = (options: RetryOptions | undefined) => ({
  schedule: honorRetryAfter(
    options?.schedule ??
      Schedule.exponential("250 millis").pipe(Schedule.jittered),
  ),
  times: options?.times ?? 2,
  while: (rejection: Rejection) => isTransient(rejection.failure),
});

interface CodedFields {
  readonly operation: string;
  readonly status: number;
  readonly message: string;
}

const of =
  <const C extends string, E>(
    code: C,
    error: {
      readonly make: (fields: CodedFields & { readonly code: C }) => E;
    },
  ) =>
  (fields: CodedFields): E =>
    error.make({ ...fields, code });

/**
 * The errors that name one of Convex's codes, by the code. Convex documents no
 * codes, so each entry comes from Convex's source or from a response of the
 * live API, which the error's documentation cites.
 */
const coded = {
  TeamNotFound: of("TeamNotFound", PlatformError.TeamNotFound),
  ProjectNotFound: of("ProjectNotFound", PlatformError.ProjectNotFound),
  DeploymentNotFound: of(
    "DeploymentNotFound",
    PlatformError.DeploymentNotFound,
  ),
  AccessTokenInvalid: of(
    "AccessTokenInvalid",
    PlatformError.AccessTokenInvalid,
  ),
  MissingAccessToken: of(
    "MissingAccessToken",
    PlatformError.MissingAccessToken,
  ),
  UnexpectedAuthHeaderFormat: of(
    "UnexpectedAuthHeaderFormat",
    PlatformError.UnexpectedAuthHeaderFormat,
  ),
  NotAllowed: of("NotAllowed", PlatformError.NotAllowed),
  OperationNotPermitted: of(
    "OperationNotPermitted",
    PlatformError.OperationNotPermitted,
  ),
  NotOAuthTeamToken: of("NotOAuthTeamToken", PlatformError.NotOAuthTeamToken),
  ServiceAccountCannotManageTeam: of(
    "ServiceAccountCannotManageTeam",
    PlatformError.ServiceAccountCannotManageTeam,
  ),
  DeployKeyNotFound: of("DeployKeyNotFound", PlatformError.DeployKeyNotFound),
  PreviewDeployKeyNotFound: of(
    "PreviewDeployKeyNotFound",
    PlatformError.PreviewDeployKeyNotFound,
  ),
  DeploymentAlreadyExists: of(
    "DeploymentAlreadyExists",
    PlatformError.DeploymentAlreadyExists,
  ),
  DeploymentReferenceAlreadyExists: of(
    "DeploymentReferenceAlreadyExists",
    PlatformError.DeploymentReferenceAlreadyExists,
  ),
  InvalidDeploymentReference: of(
    "InvalidDeploymentReference",
    PlatformError.InvalidDeploymentReference,
  ),
  InvalidProjectTag: of("InvalidProjectTag", PlatformError.InvalidProjectTag),
  TooManyProjectTags: of(
    "TooManyProjectTags",
    PlatformError.TooManyProjectTags,
  ),
  InvalidProjectName: of(
    "InvalidProjectName",
    PlatformError.InvalidProjectName,
  ),
  InvalidSlug: of("InvalidSlug", PlatformError.InvalidSlug),
  SlugAlreadyTaken: of("SlugAlreadyTaken", PlatformError.SlugAlreadyTaken),
  InvalidDeploymentClass: of(
    "InvalidDeploymentClass",
    PlatformError.InvalidDeploymentClass,
  ),
  InvalidDeploymentName: of(
    "InvalidDeploymentName",
    PlatformError.InvalidDeploymentName,
  ),
  InvalidExpiresAt: of("InvalidExpiresAt", PlatformError.InvalidExpiresAt),
  InvalidIsDefault: of("InvalidIsDefault", PlatformError.InvalidIsDefault),
  IsDefaultRequired: of("IsDefaultRequired", PlatformError.IsDefaultRequired),
  NotALocalDeployment: of(
    "NotALocalDeployment",
    PlatformError.NotALocalDeployment,
  ),
  InvalidAllowedOperations: of(
    "InvalidAllowedOperations",
    PlatformError.InvalidAllowedOperations,
  ),
  VanityDomainsDisabled: of(
    "VanityDomainsDisabled",
    PlatformError.VanityDomainsDisabled,
  ),
  CustomRolesNotEnabled: of(
    "CustomRolesNotEnabled",
    PlatformError.CustomRolesNotEnabled,
  ),
  AuditLogsDisabled: of("AuditLogsDisabled", PlatformError.AuditLogsDisabled),
  InvalidCursor: of("InvalidCursor", PlatformError.InvalidCursor),
  InvalidPaginationLimit: of(
    "InvalidPaginationLimit",
    PlatformError.InvalidPaginationLimit,
  ),
  EnvironmentVariableNameInvalid: of(
    "EnvironmentVariableNameInvalid",
    PlatformError.EnvironmentVariableNameInvalid,
  ),
  EnvironmentVariableNameTooLong: of(
    "EnvironmentVariableNameTooLong",
    PlatformError.EnvironmentVariableNameTooLong,
  ),
  EnvironmentVariableValueTooLarge: of(
    "EnvironmentVariableValueTooLarge",
    PlatformError.EnvironmentVariableValueTooLarge,
  ),
  EnvironmentVariableValueIsPlaceholder: of(
    "EnvironmentVariableValueIsPlaceholder",
    PlatformError.EnvironmentVariableValueIsPlaceholder,
  ),
  EnvVarNameForbidden: of(
    "EnvVarNameForbidden",
    PlatformError.EnvVarNameForbidden,
  ),
  EnvVarLimitMet: of("EnvVarLimitMet", PlatformError.EnvVarLimitMet),
  EnvVarTotalSizeLimitMet: of(
    "EnvVarTotalSizeLimitMet",
    PlatformError.EnvVarTotalSizeLimitMet,
  ),
  RequiredEnvironmentVariable: of(
    "RequiredEnvironmentVariable",
    PlatformError.RequiredEnvironmentVariable,
  ),
  InvalidEnvironmentVariable: of(
    "InvalidEnvironmentVariable",
    PlatformError.InvalidEnvironmentVariable,
  ),
  AuthConfigMissingEnvironmentVariable: of(
    "AuthConfigMissingEnvironmentVariable",
    PlatformError.AuthConfigMissingEnvironmentVariable,
  ),
  MalformedAccessToken: of(
    "MalformedAccessToken",
    PlatformError.MalformedAccessToken,
  ),
  BadDeployKey: of("BadDeployKey", PlatformError.BadDeployKey),
  InvalidHeaderFailure: of(
    "InvalidHeaderFailure",
    PlatformError.InvalidHeaderFailure,
  ),
  HeaderParseFailure: of(
    "HeaderParseFailure",
    PlatformError.HeaderParseFailure,
  ),
  LegacyAdminKeyDisabled: of(
    "LegacyAdminKeyDisabled",
    PlatformError.LegacyAdminKeyDisabled,
  ),
  LegacyAdminKeyObsolete: of(
    "LegacyAdminKeyObsolete",
    PlatformError.LegacyAdminKeyObsolete,
  ),
  UsageLimitNotFound: of(
    "UsageLimitNotFound",
    PlatformError.UsageLimitNotFound,
  ),
  InvalidId: of("InvalidId", PlatformError.InvalidUsageLimitId),
  DuplicateUsageLimit: of(
    "DuplicateUsageLimit",
    PlatformError.DuplicateUsageLimit,
  ),
  InvalidUsageLimit: of("InvalidUsageLimit", PlatformError.InvalidUsageLimit),
  UsageLimitWarningNotSupported: of(
    "UsageLimitWarningNotSupported",
    PlatformError.UsageLimitWarningNotSupported,
  ),
  UsageLimitBelowCurrentUsage: of(
    "UsageLimitBelowCurrentUsage",
    PlatformError.UsageLimitBelowCurrentUsage,
  ),
  AuditLogsTooOld: of("AuditLogsTooOld", PlatformError.AuditLogsTooOld),
  LimitOutOfRange: of("LimitOutOfRange", PlatformError.LimitOutOfRange),
  PauseDeploymentFailed: of(
    "PauseDeploymentFailed",
    PlatformError.PauseDeploymentFailed,
  ),
  UnpauseDeploymentFailed: of(
    "UnpauseDeploymentFailed",
    PlatformError.UnpauseDeploymentFailed,
  ),
  LogStreamingNotEnabled: of(
    "LogStreamingNotEnabled",
    PlatformError.LogStreamingNotEnabled,
  ),
  StreamingExportNotEnabled: of(
    "StreamingExportNotEnabled",
    PlatformError.StreamingExportNotEnabled,
  ),
  CustomAuditLogsInLogStreamsNotEnabled: of(
    "CustomAuditLogsInLogStreamsNotEnabled",
    PlatformError.CustomAuditLogsInLogStreamsNotEnabled,
  ),
  LogStreamAlreadyExists: of(
    "LogStreamAlreadyExists",
    PlatformError.LogStreamAlreadyExists,
  ),
  LogSinkQuotaExceeded: of(
    "LogSinkQuotaExceeded",
    PlatformError.LogSinkQuotaExceeded,
  ),
  InvalidLogStreamId: of(
    "InvalidLogStreamId",
    PlatformError.InvalidLogStreamId,
  ),
  LogStreamDoesntExist: of(
    "LogStreamDoesntExist",
    PlatformError.LogStreamDoesntExist,
  ),
  UnsupportedLogStreamType: of(
    "UnsupportedLogStreamType",
    PlatformError.UnsupportedLogStreamType,
  ),
  LogStreamTypeMismatch: of(
    "LogStreamTypeMismatch",
    PlatformError.LogStreamTypeMismatch,
  ),
  NoSecretToRotate: of("NoSecretToRotate", PlatformError.NoSecretToRotate),
  InvalidWebhookUrl: of("InvalidWebhookUrl", PlatformError.InvalidWebhookUrl),
  InvalidAxiomIngestUrl: of(
    "InvalidAxiomIngestUrl",
    PlatformError.InvalidAxiomIngestUrl,
  ),
  InvalidSentryDsn: of("InvalidSentryDsn", PlatformError.InvalidSentryDsn),
  InvalidPostHogHost: of(
    "InvalidPostHogHost",
    PlatformError.InvalidPostHogHost,
  ),
  FieldFiltersUnsupported: of(
    "FieldFiltersUnsupported",
    PlatformError.FieldFiltersUnsupported,
  ),
  S3ExportDestinationChanged: of(
    "S3ExportDestinationChanged",
    PlatformError.S3ExportDestinationChanged,
  ),
  InvalidS3Bucket: of("InvalidS3Bucket", PlatformError.InvalidS3Bucket),
  InvalidS3Region: of("InvalidS3Region", PlatformError.InvalidS3Region),
  InvalidS3Prefix: of("InvalidS3Prefix", PlatformError.InvalidS3Prefix),
  InvalidDataSyncCursor: of(
    "InvalidDataSyncCursor",
    PlatformError.InvalidDataSyncCursor,
  ),
  InvalidDataSyncSelection: of(
    "InvalidDataSyncSelection",
    PlatformError.InvalidDataSyncSelection,
  ),
  DataSyncCursorExpired: of(
    "DataSyncCursorExpired",
    PlatformError.DataSyncCursorExpired,
  ),
  DataSyncNotFound: of("DataSyncNotFound", PlatformError.DataSyncNotFound),
};

/**
 * A Convex error code that has its own error.
 *
 * @internal
 */
export type Code = keyof typeof coded;

/**
 * The error that names `C`.
 *
 * @internal
 */
export type Coded<C extends Code> = ReturnType<(typeof coded)[C]>;

const nameCode = <C extends Code>(
  failure: PlatformError.RequestFailure,
  named: ReadonlyArray<C>,
): PlatformError.RequestFailure | Coded<C> => {
  if (
    !("code" in failure) ||
    failure.code === undefined ||
    failure.message === undefined
  ) {
    return failure;
  }
  const { code, message, operation, status } = failure;
  const match = Array.findFirst(named, (candidate) => candidate === code);
  // Indexing `coded` by a generic code yields every entry's error, so the
  // result is narrowed to the entry that `match` selected.
  return Option.isNone(match)
    ? failure
    : (coded[match.value]({ operation, status, message }) as Coded<C>);
};

/**
 * Creates the request function of a client whose operations are classified in
 * `operationRetryPolicies` and `operationCodes`, so that an operation without a
 * classification does not compile.
 *
 * **Details**
 *
 * A response whose code is in `clientCodes`, or in the operation's entry of
 * `operationCodes`, fails with the error that names the code. Any other
 * response keeps its status-named error, so a code that Convex adds, or that an
 * operation isn't known to return, still reaches the caller.
 *
 * @internal
 */
export const make = <
  Api,
  Operation extends string,
  const ClientCode extends Code,
  const OperationCodes extends Readonly<Record<Operation, ReadonlyArray<Code>>>,
>(
  baseUrl: string | undefined,
  build: (baseUrl: string) => Api,
  operationRetryPolicies: Readonly<Record<Operation, RetryPolicy>>,
  clientCodes: ReadonlyArray<ClientCode>,
  operationCodes: OperationCodes,
  retryOptions: RetryOptions | undefined,
) => {
  const api = baseUrl === undefined ? undefined : build(baseUrl);
  const transientRetry = transientRetryOptions(retryOptions);
  return <const Name extends Operation, A>(
    operation: Name,
    send: (api: Api) => Effect.Effect<A, Failure, Scope.Scope>,
  ): Effect.Effect<
    A,
    | PlatformError.RequestFailure
    | Coded<ClientCode | OperationCodes[Name][number]>
  > => {
    if (api === undefined) {
      return Effect.fail(PlatformError.InvalidRequest.make({ operation }));
    }
    const named: ReadonlyArray<ClientCode | OperationCodes[Name][number]> = [
      ...clientCodes,
      ...operationCodes[operation],
    ];
    const attempt = Effect.try({
      try: () => send(api),
      catch: (): Rejection => ({
        failure: PlatformError.InvalidRequest.make({ operation }),
        retryAfter: undefined,
      }),
    }).pipe(
      Effect.flatMap(Effect.catch(rejectWithRetryAfter(operation))),
      Effect.scoped,
    );
    return (
      operationRetryPolicies[operation] === "retryTransient"
        ? Effect.retry(attempt, transientRetry)
        : attempt
    ).pipe(
      Effect.mapError((rejection) => nameCode(rejection.failure, named)),
      Effect.withSpan(`ConvexPlatform.${operation}`),
    );
  };
};

const bodyOf = (error: { readonly code?: string; readonly message?: string }) =>
  error.code === undefined || error.message === undefined
    ? {}
    : { code: error.code, message: error.message };

/**
 * Names the 400 and 403 responses of `createTeam`, which Convex documents,
 * whatever code they carry.
 *
 * @internal
 */
export const forCreateTeam =
  Match.type<PlatformError.ManagementRequestFailure>().pipe(
    Match.tag("BadRequest", "UnexpectedAuthHeaderFormat", (refused) =>
      PlatformError.InvalidTeamConfiguration.make({
        ...bodyOf(refused),
        operation: "createTeam",
        status: 400,
      }),
    ),
    Match.tag("Forbidden", "NotAllowed", "OperationNotPermitted", (refused) =>
      PlatformError.TeamCreationForbidden.make({
        ...bodyOf(refused),
        operation: "createTeam",
        status: 403,
      }),
    ),
    Match.orElse((other) => other),
  );

/**
 * Names the 403 response of `createTeamAccessToken`, which Convex documents,
 * whatever code it carries.
 *
 * @internal
 */
export const forCreateTeamAccessToken = Match.type<
  PlatformError.ManagementRequestFailure | PlatformError.TeamNotFound
>().pipe(
  Match.tag("Forbidden", "NotAllowed", "OperationNotPermitted", (refused) =>
    PlatformError.TeamAccessTokenForbidden.make({
      ...bodyOf(refused),
      operation: "createTeamAccessToken",
      status: 403,
    }),
  ),
  Match.orElse((other) => other),
);
