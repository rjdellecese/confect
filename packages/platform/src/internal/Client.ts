import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";
import * as String from "effect/String";
import * as Headers from "effect/http/Headers";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as PlatformError from "../PlatformError.js";
import * as ErrorCode from "./ErrorCode.js";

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

const BaseUrl = Schema.String.pipe(Schema.brand("@confect/platform/BaseUrl"));

/**
 * @internal
 */
export type BaseUrl = typeof BaseUrl.Type;

/**
 * @internal
 */
export const normalizeBaseUrl = (value: string): BaseUrl | undefined => {
  if (!/^https?:\/\/[^/]/i.test(value) || /[?#\\@\s\p{Control}]/u.test(value)) {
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
    (url.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return undefined;
  }
  return BaseUrl.make(url.origin + String.replace(/\/+$/, "")(url.pathname));
};

/**
 * @internal
 */
export const deploymentBaseUrl = (nameOrUrl: string): BaseUrl | undefined => {
  const address = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(nameOrUrl)
    ? `https://${nameOrUrl}.convex.cloud`
    : normalizeBaseUrl(nameOrUrl);
  return address === undefined ? undefined : BaseUrl.make(`${address}/api/v1`);
};

/**
 * @internal
 */
export const isCredential = (value: string) => /^[!-~]+$/.test(value);

/**
 * @internal
 */
export const authorize = (
  httpClient: HttpClient.HttpClient,
  baseUrl: BaseUrl,
  scheme: "Bearer" | "Convex",
  token: Redacted.Redacted<string>,
): Transport =>
  httpClient.pipe(
    HttpClient.mapRequestEffect((request) =>
      Effect.try({
        // Building the header here rejects a wiped credential, or one that
        // cannot form a header, before anything is sent.
        try: () => {
          const credential = Redacted.value(token);
          if (!isCredential(credential)) {
            return undefined;
          }
          return request.pipe(
            HttpClientRequest.prependUrl(baseUrl),
            HttpClientRequest.setHeaders(
              new globalThis.Headers({
                authorization: `${scheme} ${credential}`,
              }),
            ),
          );
        },
        catch: () =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.EncodeError({ request }),
          }),
      }).pipe(
        Effect.filterOrFail(
          (authorized) => authorized !== undefined,
          () =>
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.EncodeError({ request }),
            }),
        ),
      ),
    ),
    HttpClient.transformResponse((response) =>
      response.pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "manual",
        }),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      ),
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
 * Names a non-success response by its status without retaining arbitrary
 * response text, which can contain credentials or other request data.
 *
 * **Details**
 *
 * Only the statuses Convex uses deliberately get a name. `make` then names the
 * codes that the operation lists.
 *
 * @internal
 */
export const errorResponse = (
  operation: string,
  status: number,
  body?: typeof ErrorBody.Type,
): PlatformError.ErrorResponse =>
  Match.value({
    operation,
    status,
    ...(body !== undefined && ErrorCode.isKnown(body.code)
      ? { code: body.code, message: `${operation}: ${body.code}` }
      : null),
  }).pipe(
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
    if (PlatformError.InvalidRequest.is(error)) {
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
  readonly retryAfter: Headers.RetryAfter | undefined;
}

const readRetryAfter = (failure: Failure): Headers.RetryAfter | undefined => {
  const response =
    failure._tag === "HttpClientError"
      ? failure.response
      : "response" in failure
        ? failure.response
        : undefined;
  const retryAfterHeader = response?.headers["retry-after"];
  return retryAfterHeader === undefined
    ? undefined
    : Result.getOrUndefined(Headers.parseRetryAfter(retryAfterHeader));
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
                  Headers.retryAfterDelay(rejection.retryAfter, now),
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

/**
 * The errors that a client's member declares in its signature, whether the
 * member is an Effect, a stream, or a function returning either.
 */
type DeclaredError<Member> = Member extends (...args: never) => infer Returned
  ? DeclaredError<Returned>
  : Member extends Effect.Effect<unknown, infer E, unknown>
    ? E
    : Member extends Stream.Stream<unknown, infer E, unknown>
      ? E
      : never;

/**
 * The operation whose requests the member named `Member` sends, which is the
 * one `operationCodes` has an entry for: a cursor stream sends the requests of
 * the operation that lists one page, and every other member sends its own.
 */
type RequestOperation<Member> = Member extends `stream${infer Listed}`
  ? `list${Listed}`
  : Member;

/**
 * The members of `Service` whose signature declares other error codes than
 * `ClientCode` and the entry of `OperationCodes` for the member's operation:
 * `never` when every signature agrees with `OperationCodes`.
 */
type MismatchedMembers<
  Service,
  ClientCode extends ErrorCode.ErrorCode,
  OperationCodes extends Readonly<
    Record<string, ReadonlyArray<ErrorCode.ErrorCode>>
  >,
> = {
  [
    Member in keyof Service
  ]: RequestOperation<Member> extends infer Operation extends
    keyof OperationCodes
    ? [ErrorCode.Named<DeclaredError<Service[Member]>>] extends [
        ClientCode | OperationCodes[Operation][number],
      ]
      ? [ClientCode | OperationCodes[Operation][number]] extends [
          ErrorCode.Named<DeclaredError<Service[Member]>>,
        ]
        ? never
        : Member
      : Member
    : Member;
}[keyof Service];

/**
 * `true` when the signature of every member of `Service` declares exactly the
 * error codes in `ClientCode` and in `OperationCodes`; otherwise the names of
 * the members that don't, which `true` does not satisfy.
 *
 * @internal
 */
export type DeclaresOperationCodes<
  Service,
  ClientCode extends ErrorCode.ErrorCode,
  OperationCodes extends Readonly<
    Record<string, ReadonlyArray<ErrorCode.ErrorCode>>
  >,
> = [MismatchedMembers<Service, ClientCode, OperationCodes>] extends [never]
  ? true
  : MismatchedMembers<Service, ClientCode, OperationCodes>;

/**
 * Creates the request function of a client whose operations are classified in
 * `operationRetryPolicies` and `operationCodes`, so that an operation without a
 * classification does not compile.
 *
 * **Details**
 *
 * A response whose code is in `clientCodes`, or in the operation's entry of
 * `operationCodes`, fails with the error that names the code. Any other
 * response keeps its status-named error.
 *
 * @internal
 */
export const make = <
  Api,
  Operation extends string,
  const ClientCode extends ErrorCode.ErrorCode,
  const OperationCodes extends Readonly<
    Record<Operation, ReadonlyArray<ErrorCode.ErrorCode>>
  >,
>(
  baseUrl: BaseUrl | undefined,
  build: (baseUrl: BaseUrl) => Api,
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
    matches?: (response: NoInfer<A>) => boolean,
  ): Effect.Effect<
    A,
    | PlatformError.RequestFailure
    | ErrorCode.NamedError<ClientCode | OperationCodes[Name][number]>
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
      Effect.mapError((rejection) => ErrorCode.name(rejection.failure, named)),
      Effect.filterOrFail(
        (response) => matches === undefined || matches(response),
        () => PlatformError.InvalidResponse.make({ operation }),
      ),
      Effect.withSpan(`ConvexPlatform.${operation}`),
    );
  };
};
