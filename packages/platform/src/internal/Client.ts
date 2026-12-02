import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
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
    // Fail on the status alone. An error body has no documented format, and
    // waiting for one would let a stalled response hold the operation open.
    HttpClient.filterStatusOk,
    // Closing the operation's scope aborts the request, which releases a
    // response body nothing read.
    HttpClient.withScope,
  );

/**
 * @internal
 */
export const toFailure =
  (operation: string) =>
  (error: Failure): PlatformError.RequestFailure => {
    if (error._tag === "InvalidRequest") {
      return error;
    }
    if (error._tag === "SchemaError") {
      return PlatformError.InvalidResponse.make({ operation });
    }
    if (error._tag !== "HttpClientError") {
      return PlatformError.HttpError.make({
        operation,
        status: error.response.status,
      });
    }
    switch (error.reason._tag) {
      case "TransportError":
        return PlatformError.TransportError.make({ operation });
      case "StatusCodeError":
        return PlatformError.HttpError.make({
          operation,
          status: error.reason.response.status,
        });
      case "DecodeError":
      case "EmptyBodyError":
        return PlatformError.InvalidResponse.make({ operation });
      case "EncodeError":
      case "InvalidUrlError":
        return PlatformError.InvalidRequest.make({ operation });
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
      Effect.flatMap(Effect.mapError(toFailure(operation))),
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

/**
 * @internal
 */
export const forCreateTeam = (error: PlatformError.RequestFailure) => {
  if (error._tag !== "HttpError") {
    return error;
  }
  if (error.status === 400) {
    return PlatformError.InvalidTeamConfiguration.make({
      operation: "createTeam",
      status: 400,
    });
  }
  if (error.status === 403) {
    return PlatformError.TeamCreationForbidden.make({
      operation: "createTeam",
      status: 403,
    });
  }
  return error;
};

/**
 * @internal
 */
export const forCreateTeamAccessToken = (error: PlatformError.RequestFailure) =>
  error._tag === "HttpError" && error.status === 403
    ? PlatformError.TeamAccessTokenForbidden.make({
        operation: "createTeamAccessToken",
        status: 403,
      })
    : error;
