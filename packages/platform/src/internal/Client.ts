import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
  HttpClient.makeWith(
    // `fetch` follows redirects itself, and a redirect can lead to another
    // host, so it is reported by its 3xx status instead. `FetchHttpClient`
    // reads `RequestInit` where the transport runs its request effect, after
    // its layer's context is merged under the caller's, so this sets
    // `redirect` there and keeps the other options from either context.
    (request) =>
      httpClient.postprocess(
        Effect.tap(request, () =>
          Effect.withFiber((fiber) => {
            fiber.setContext(
              Context.add(fiber.context, FetchHttpClient.RequestInit, {
                ...Context.getOrUndefined(
                  fiber.context,
                  FetchHttpClient.RequestInit,
                ),
                redirect: "manual",
              }),
            );
            return Effect.void;
          }),
        ),
      ),
    httpClient.preprocess,
  ).pipe(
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
 * string. The mappers below name a code only on the operations where Convex's
 * published CLI branches on it, never from examples of server responses.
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
      Effect.withSpan(`ConvexPlatform.${operation}`),
    );
  };
};

const bodyOf = (error: PlatformError.ErrorResponse) =>
  error.code === undefined ? {} : { code: error.code, message: error.message };

/**
 * @internal
 */
export const forCreateTeam = Match.type<PlatformError.RequestFailure>().pipe(
  Match.tag("BadRequest", (error) =>
    PlatformError.InvalidTeamConfiguration.make({
      ...bodyOf(error),
      operation: "createTeam",
      status: 400,
    }),
  ),
  Match.tag("Forbidden", (error) =>
    PlatformError.TeamCreationForbidden.make({
      ...bodyOf(error),
      operation: "createTeam",
      status: 403,
    }),
  ),
  Match.orElse((error) => error),
);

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
  const coded = codedFields(error);
  return Match.value(coded).pipe(
    Match.when({ code: "TeamNotFound" }, (fields) =>
      PlatformError.TeamNotFound.make(fields),
    ),
    Match.when({ code: "ProjectNotFound" }, (fields) =>
      PlatformError.ProjectNotFound.make(fields),
    ),
    Match.orElse(() => error),
  );
};

/**
 * Names the code that Convex's CLI expects after a deployment lookup within a
 * project.
 *
 * @internal
 */
export const forDeploymentLookup = (error: PlatformError.RequestFailure) => {
  const coded = codedFields(error);
  return Match.value(coded).pipe(
    Match.when({ code: "DeploymentNotFound" }, (fields) =>
      PlatformError.DeploymentNotFound.make(fields),
    ),
    Match.orElse(() => error),
  );
};

/**
 * @internal
 */
export const forCreateTeamAccessToken =
  Match.type<PlatformError.RequestFailure>().pipe(
    Match.tag("Forbidden", (error) =>
      PlatformError.TeamAccessTokenForbidden.make({
        ...bodyOf(error),
        operation: "createTeamAccessToken",
        status: 403,
      }),
    ),
    Match.orElse((error) => error),
  );
