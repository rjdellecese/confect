import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as String from "effect/String";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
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
 * @internal
 */
export const errorResponse = (
  operation: string,
  status: number,
  body?: typeof ErrorBody.Type,
): PlatformError.ErrorResponse => {
  const fields = { operation, ...body };
  switch (status) {
    case 400:
      return PlatformError.BadRequest.make({ ...fields, status });
    case 401:
      return PlatformError.Unauthorized.make({ ...fields, status });
    case 403:
      return PlatformError.Forbidden.make({ ...fields, status });
    case 404:
      return PlatformError.NotFound.make({ ...fields, status });
    case 408:
      return PlatformError.RequestTimeout.make({ ...fields, status });
    case 409:
      return PlatformError.Conflict.make({ ...fields, status });
    case 429:
      return PlatformError.TooManyRequests.make({ ...fields, status });
    case 500:
      return PlatformError.InternalServerError.make({ ...fields, status });
    case 503:
      return PlatformError.ServiceUnavailable.make({ ...fields, status });
    default:
      return PlatformError.HttpError.make({ ...fields, status });
  }
};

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
    switch (error.reason._tag) {
      case "TransportError":
        return Effect.fail(PlatformError.TransportError.make({ operation }));
      case "StatusCodeError":
        return rejected(operation, error.reason.response);
      case "DecodeError":
      case "EmptyBodyError":
        return Effect.fail(PlatformError.InvalidResponse.make({ operation }));
      case "EncodeError":
      case "InvalidUrlError":
        return Effect.fail(PlatformError.InvalidRequest.make({ operation }));
    }
  };

/**
 * @internal
 */
export const make = <Api>(
  baseUrl: string | undefined,
  build: (baseUrl: string) => Api,
) => {
  const api = baseUrl === undefined ? undefined : build(baseUrl);
  return <A>(
    operation: string,
    send: (api: Api) => Effect.Effect<A, Failure, Scope.Scope>,
  ): Effect.Effect<A, PlatformError.RequestFailure> => {
    if (api === undefined) {
      return Effect.fail(PlatformError.InvalidRequest.make({ operation }));
    }
    return Effect.try({
      try: () => send(api),
      catch: () => PlatformError.InvalidRequest.make({ operation }),
    }).pipe(
      Effect.flatMap(Effect.catch(toFailure(operation))),
      Effect.scoped,
      // `fetch` follows redirects itself, and a redirect can lead to another host.
      // Report it by its 3xx status in place of following it.
      (effect) =>
        Effect.flatMap(
          Effect.serviceOption(FetchHttpClient.RequestInit),
          (init) =>
            Effect.provideService(effect, FetchHttpClient.RequestInit, {
              ...Option.getOrUndefined(init),
              redirect: "manual",
            }),
        ),
      Effect.withSpan(`ConvexPlatform.${operation}`),
    );
  };
};

const bodyOf = (error: PlatformError.ErrorResponse) =>
  error.code === undefined ? {} : { code: error.code, message: error.message };

/**
 * @internal
 */
export const forCreateTeam = (error: PlatformError.RequestFailure) => {
  switch (error._tag) {
    case "BadRequest":
      return PlatformError.InvalidTeamConfiguration.make({
        ...bodyOf(error),
        operation: "createTeam",
        status: 400,
      });
    case "Forbidden":
      return PlatformError.TeamCreationForbidden.make({
        ...bodyOf(error),
        operation: "createTeam",
        status: 403,
      });
    default:
      return error;
  }
};

const codedFields = (error: PlatformError.RequestFailure) =>
  "code" in error && error.code !== undefined && error.message !== undefined
    ? {
        operation: error.operation,
        status: error.status,
        code: error.code,
        message: error.message,
      }
    : undefined;

/**
 * Names the codes that Convex's CLI expects after a project lookup by slug.
 *
 * @internal
 */
export const forProjectLookup = (error: PlatformError.RequestFailure) => {
  const fields = codedFields(error);
  switch (fields?.code) {
    case "TeamNotFound":
      return PlatformError.TeamNotFound.make({ ...fields, code: fields.code });
    case "ProjectNotFound":
      return PlatformError.ProjectNotFound.make({
        ...fields,
        code: fields.code,
      });
    default:
      return error;
  }
};

/**
 * Names the code that Convex's CLI expects after a deployment lookup within a
 * project.
 *
 * @internal
 */
export const forDeploymentLookup = (error: PlatformError.RequestFailure) => {
  const fields = codedFields(error);
  return fields?.code === "DeploymentNotFound"
    ? PlatformError.DeploymentNotFound.make({ ...fields, code: fields.code })
    : error;
};

/**
 * @internal
 */
export const forCreateTeamAccessToken = (error: PlatformError.RequestFailure) =>
  error._tag === "Forbidden"
    ? PlatformError.TeamAccessTokenForbidden.make({
        ...bodyOf(error),
        operation: "createTeamAccessToken",
        status: 403,
      })
    : error;
