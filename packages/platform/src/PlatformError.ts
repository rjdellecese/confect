import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

const operation = {
  /**
   * The client operation that failed, such as `"getProject"`.
   *
   * @category Errors
   */
  operation: Schema.String,
};
const body = {
  /**
   * Convex's error code from the response body, such as `"ProjectNotFound"`. It
   * is absent when the body isn't Convex's JSON error shape. Convex keeps a
   * code stable when a message's wording changes, but doesn't document the set
   * of codes, so compare it as an open string.
   *
   * @category Errors
   */
  code: Schema.String.pipe(Schema.optionalKey),
  /**
   * Convex's explanation from the response body, which also becomes the error's
   * `message`. It is present exactly when `code` is, and it is developer-facing
   * text that can change between Convex releases.
   *
   * @category Errors
   */
  message: Schema.String.pipe(Schema.optionalKey),
};
const response = <const Status extends number>(status: Status) => ({
  ...operation,
  /**
   * The HTTP status code of the response.
   *
   * @category Errors
   */
  status: Schema.Literal(status),
  ...body,
});

const InvalidRequestTypeId = "~@confect/platform/PlatformError/InvalidRequest";

/**
 * A request that could not be built, so nothing was sent. Handle it with
 * `Effect.catchTag("InvalidRequest", ...)`.
 *
 * **Details**
 *
 * The client reports it when it was created with an unusable deployment or base
 * URL, when an input such as a data selection is malformed, or when a
 * `Redacted` credential can no longer be read.
 *
 * @category Errors
 */
export class InvalidRequest extends Schema.TaggedError<InvalidRequest>()(
  "InvalidRequest",
  operation,
) {
  /**
   * Marks this value as an `InvalidRequest` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidRequestTypeId] = InvalidRequestTypeId;

  /**
   * Returns `true` when the value is an `InvalidRequest`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidRequest {
    return Predicate.hasProperty(u, InvalidRequestTypeId);
  }
}

const TransportErrorTypeId = "~@confect/platform/PlatformError/TransportError";

/**
 * A request that failed before a response arrived, for example because of a
 * network or TLS failure.
 *
 * **Gotchas**
 *
 * Convex may still have received the request. Check the resource before
 * repeating an operation that changes it.
 *
 * @category Errors
 */
export class TransportError extends Schema.TaggedError<TransportError>()(
  "TransportError",
  operation,
) {
  /**
   * Marks this value as a `TransportError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TransportErrorTypeId] = TransportErrorTypeId;

  /**
   * Returns `true` when the value is a `TransportError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is TransportError {
    return Predicate.hasProperty(u, TransportErrorTypeId);
  }
}

const BadRequestTypeId = "~@confect/platform/PlatformError/BadRequest";

/**
 * A 400 response: Convex rejected the request's input, for example a malformed
 * body or an argument outside its allowed range.
 *
 * @category Errors
 */
export class BadRequest extends Schema.TaggedError<BadRequest>()(
  "BadRequest",
  response(400),
) {
  /**
   * Marks this value as a `BadRequest` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [BadRequestTypeId] = BadRequestTypeId;

  /**
   * Returns `true` when the value is a `BadRequest`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is BadRequest {
    return Predicate.hasProperty(u, BadRequestTypeId);
  }
}

const UnauthorizedTypeId = "~@confect/platform/PlatformError/Unauthorized";

/**
 * A 401 response: Convex couldn't authenticate the credential, for example
 * because it is malformed, expired, or revoked.
 *
 * @category Errors
 */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
  "Unauthorized",
  response(401),
) {
  /**
   * Marks this value as an `Unauthorized` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnauthorizedTypeId] = UnauthorizedTypeId;

  /**
   * Returns `true` when the value is an `Unauthorized`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is Unauthorized {
    return Predicate.hasProperty(u, UnauthorizedTypeId);
  }
}

const ForbiddenTypeId = "~@confect/platform/PlatformError/Forbidden";

/**
 * A 403 response: the credential is valid but doesn't permit the operation. The
 * deployment API also returns it when a request has no credential.
 *
 * @category Errors
 */
export class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Forbidden",
  response(403),
) {
  /**
   * Marks this value as a `Forbidden` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ForbiddenTypeId] = ForbiddenTypeId;

  /**
   * Returns `true` when the value is a `Forbidden`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is Forbidden {
    return Predicate.hasProperty(u, ForbiddenTypeId);
  }
}

const NotFoundTypeId = "~@confect/platform/PlatformError/NotFound";

/**
 * A 404 response: the resource doesn't exist, or the credential can't see it.
 *
 * **Example** (Treating a missing project as absent)
 *
 * ```ts
 * import { ManagementClient, type ProjectId } from "@confect/platform";
 * import * as Effect from "effect/Effect";
 * import * as Option from "effect/Option";
 *
 * const findProject = (projectId: ProjectId.ProjectId) =>
 *   Effect.gen(function* () {
 *     const client = yield* ManagementClient.ManagementClient;
 *     return yield* client.getProject(projectId).pipe(
 *       Effect.map(Option.some),
 *       Effect.catchTag("NotFound", () => Effect.succeedNone),
 *     );
 *   });
 * ```
 *
 * @category Errors
 */
export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  response(404),
) {
  /**
   * Marks this value as a `NotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [NotFoundTypeId] = NotFoundTypeId;

  /**
   * Returns `true` when the value is a `NotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is NotFound {
    return Predicate.hasProperty(u, NotFoundTypeId);
  }
}

const RequestTimeoutTypeId = "~@confect/platform/PlatformError/RequestTimeout";

/**
 * A 408 response: Convex stopped waiting for the request to finish.
 *
 * @category Errors
 */
export class RequestTimeout extends Schema.TaggedError<RequestTimeout>()(
  "RequestTimeout",
  response(408),
) {
  /**
   * Marks this value as a `RequestTimeout` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [RequestTimeoutTypeId] = RequestTimeoutTypeId;

  /**
   * Returns `true` when the value is a `RequestTimeout`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is RequestTimeout {
    return Predicate.hasProperty(u, RequestTimeoutTypeId);
  }
}

const ConflictTypeId = "~@confect/platform/PlatformError/Conflict";

/**
 * A 409 response: the request conflicts with the resource's current state, for
 * example a name that is already taken.
 *
 * @category Errors
 */
export class Conflict extends Schema.TaggedError<Conflict>()(
  "Conflict",
  response(409),
) {
  /**
   * Marks this value as a `Conflict` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ConflictTypeId] = ConflictTypeId;

  /**
   * Returns `true` when the value is a `Conflict`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is Conflict {
    return Predicate.hasProperty(u, ConflictTypeId);
  }
}

const TooManyRequestsTypeId =
  "~@confect/platform/PlatformError/TooManyRequests";

/**
 * A 429 response: Convex is limiting the rate of the caller's requests.
 *
 * @category Errors
 */
export class TooManyRequests extends Schema.TaggedError<TooManyRequests>()(
  "TooManyRequests",
  response(429),
) {
  /**
   * Marks this value as a `TooManyRequests` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TooManyRequestsTypeId] = TooManyRequestsTypeId;

  /**
   * Returns `true` when the value is a `TooManyRequests`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is TooManyRequests {
    return Predicate.hasProperty(u, TooManyRequestsTypeId);
  }
}

const InternalServerErrorTypeId =
  "~@confect/platform/PlatformError/InternalServerError";

/**
 * A 500 response: Convex failed while handling the request.
 *
 * **Gotchas**
 *
 * The request may or may not have taken effect. Check the resource before
 * repeating an operation that changes it.
 *
 * @category Errors
 */
export class InternalServerError extends Schema.TaggedError<InternalServerError>()(
  "InternalServerError",
  response(500),
) {
  /**
   * Marks this value as an `InternalServerError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InternalServerErrorTypeId] = InternalServerErrorTypeId;

  /**
   * Returns `true` when the value is an `InternalServerError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InternalServerError {
    return Predicate.hasProperty(u, InternalServerErrorTypeId);
  }
}

const ServiceUnavailableTypeId =
  "~@confect/platform/PlatformError/ServiceUnavailable";

/**
 * A 503 response: Convex is overloaded or temporarily unable to handle the
 * request. It also reports a write that lost a concurrency conflict this way,
 * so the request can be retried.
 *
 * @category Errors
 */
export class ServiceUnavailable extends Schema.TaggedError<ServiceUnavailable>()(
  "ServiceUnavailable",
  response(503),
) {
  /**
   * Marks this value as a `ServiceUnavailable` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ServiceUnavailableTypeId] = ServiceUnavailableTypeId;

  /**
   * Returns `true` when the value is a `ServiceUnavailable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ServiceUnavailable {
    return Predicate.hasProperty(u, ServiceUnavailableTypeId);
  }
}

const HttpErrorTypeId = "~@confect/platform/PlatformError/HttpError";

/**
 * A non-success response whose status has no named error, such as a redirect or
 * a 502 from a proxy in front of Convex. Inspect `status` to decide how to
 * recover.
 *
 * **Details**
 *
 * The clients tell `fetch` not to follow redirects, so a redirect is reported
 * with its 3xx status.
 *
 * @category Errors
 */
export class HttpError extends Schema.TaggedError<HttpError>()("HttpError", {
  ...operation,
  /**
   * The HTTP status code of the response.
   *
   * @category Errors
   */
  status: Schema.Int,
  ...body,
}) {
  /**
   * Marks this value as an `HttpError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [HttpErrorTypeId] = HttpErrorTypeId;

  /**
   * Returns `true` when the value is an `HttpError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is HttpError {
    return Predicate.hasProperty(u, HttpErrorTypeId);
  }
}

const InvalidResponseTypeId =
  "~@confect/platform/PlatformError/InvalidResponse";

/**
 * A response with a success status whose body does not match the operation's
 * response schema in the pinned Convex API documents.
 *
 * **Gotchas**
 *
 * Convex accepted the request, so an operation that changes a resource has
 * already taken effect.
 *
 * @category Errors
 */
export class InvalidResponse extends Schema.TaggedError<InvalidResponse>()(
  "InvalidResponse",
  operation,
) {
  /**
   * Marks this value as an `InvalidResponse` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidResponseTypeId] = InvalidResponseTypeId;

  /**
   * Returns `true` when the value is an `InvalidResponse`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidResponse {
    return Predicate.hasProperty(u, InvalidResponseTypeId);
  }
}

const InvalidPaginationTypeId =
  "~@confect/platform/PlatformError/InvalidPagination";

/**
 * A cursor stream that stopped because a page returned a cursor the stream had
 * already followed, which would repeat pages without end. A page that promises
 * more results without a cursor fails to decode as `InvalidResponse`.
 *
 * @category Errors
 */
export class InvalidPagination extends Schema.TaggedError<InvalidPagination>()(
  "InvalidPagination",
  operation,
) {
  /**
   * Marks this value as an `InvalidPagination` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidPaginationTypeId] = InvalidPaginationTypeId;

  /**
   * Returns `true` when the value is an `InvalidPagination`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidPagination {
    return Predicate.hasProperty(u, InvalidPaginationTypeId);
  }
}

const InvalidTeamConfigurationTypeId =
  "~@confect/platform/PlatformError/InvalidTeamConfiguration";

/**
 * The 400 response of `createTeam`, which Convex documents for an invalid team
 * name or deployment region.
 *
 * **Example** (Recovering from an invalid team name)
 *
 * ```ts
 * import { ManagementClient } from "@confect/platform";
 * import * as Effect from "effect/Effect";
 *
 * const tryCreateTeam = (name: string) =>
 *   Effect.gen(function* () {
 *     const client = yield* ManagementClient.ManagementClient;
 *     return yield* client
 *       .createTeam({ name, defaultRegion: "aws-us-east-1" })
 *       .pipe(
 *         Effect.map((team) => team.slug),
 *         Effect.catchTag("InvalidTeamConfiguration", () =>
 *           Effect.succeed(null),
 *         ),
 *       );
 *   });
 * ```
 *
 * @category Errors
 */
export class InvalidTeamConfiguration extends Schema.TaggedError<InvalidTeamConfiguration>()(
  "InvalidTeamConfiguration",
  {
    ...response(400),
    operation: Schema.Literal("createTeam"),
  },
) {
  /**
   * Marks this value as an `InvalidTeamConfiguration` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidTeamConfigurationTypeId] = InvalidTeamConfigurationTypeId;

  /**
   * Returns `true` when the value is an `InvalidTeamConfiguration`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidTeamConfiguration {
    return Predicate.hasProperty(u, InvalidTeamConfigurationTypeId);
  }
}

const TeamCreationForbiddenTypeId =
  "~@confect/platform/PlatformError/TeamCreationForbidden";

/**
 * The 403 response of `createTeam`, which Convex documents for a caller that is
 * not authorized to create teams. Convex reserves team creation for
 * integrations it has approved.
 *
 * @category Errors
 */
export class TeamCreationForbidden extends Schema.TaggedError<TeamCreationForbidden>()(
  "TeamCreationForbidden",
  {
    ...response(403),
    operation: Schema.Literal("createTeam"),
  },
) {
  /**
   * Marks this value as a `TeamCreationForbidden` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TeamCreationForbiddenTypeId] = TeamCreationForbiddenTypeId;

  /**
   * Returns `true` when the value is a `TeamCreationForbidden`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is TeamCreationForbidden {
    return Predicate.hasProperty(u, TeamCreationForbiddenTypeId);
  }
}

const TeamAccessTokenForbiddenTypeId =
  "~@confect/platform/PlatformError/TeamAccessTokenForbidden";

/**
 * The 403 response of `createTeamAccessToken`, which Convex documents for a
 * caller that is not authorized to create team access tokens.
 *
 * @category Errors
 */
export class TeamAccessTokenForbidden extends Schema.TaggedError<TeamAccessTokenForbidden>()(
  "TeamAccessTokenForbidden",
  {
    ...response(403),
    operation: Schema.Literal("createTeamAccessToken"),
  },
) {
  /**
   * Marks this value as a `TeamAccessTokenForbidden` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TeamAccessTokenForbiddenTypeId] = TeamAccessTokenForbiddenTypeId;

  /**
   * Returns `true` when the value is a `TeamAccessTokenForbidden`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is TeamAccessTokenForbidden {
    return Predicate.hasProperty(u, TeamAccessTokenForbiddenTypeId);
  }
}

const coded = <const Code extends string>(code: Code) => ({
  ...operation,
  /**
   * The HTTP status code of the response, usually 404.
   *
   * @category Errors
   */
  status: Schema.Int,
  /**
   * Convex's error code from the response body.
   *
   * @category Errors
   */
  code: Schema.Literal(code),
  /**
   * Convex's explanation from the response body, which also becomes the error's
   * `message`.
   *
   * @category Errors
   */
  message: Schema.String,
});

const TeamNotFoundTypeId = "~@confect/platform/PlatformError/TeamNotFound";

/**
 * A response with Convex's `TeamNotFound` code, which `getProjectBySlug`
 * returns for a team that doesn't exist or that the caller can't access.
 *
 * **Details**
 *
 * Convex's documents don't list error codes, but Convex's own CLI relies on
 * this one after the same lookup, so the client names it there. Other
 * operations report the code on their status-named error.
 *
 * @category Errors
 */
export class TeamNotFound extends Schema.TaggedError<TeamNotFound>()(
  "TeamNotFound",
  coded("TeamNotFound"),
) {
  /**
   * Marks this value as a `TeamNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TeamNotFoundTypeId] = TeamNotFoundTypeId;

  /**
   * Returns `true` when the value is a `TeamNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is TeamNotFound {
    return Predicate.hasProperty(u, TeamNotFoundTypeId);
  }
}

const ProjectNotFoundTypeId =
  "~@confect/platform/PlatformError/ProjectNotFound";

/**
 * A response with Convex's `ProjectNotFound` code, which `getProjectBySlug`
 * returns for a project that doesn't exist or that the caller can't access.
 *
 * **Details**
 *
 * Convex's documents don't list error codes, but Convex's own CLI relies on
 * this one after the same lookup, so the client names it there. Other
 * operations report the code on their status-named error.
 *
 * **Example** (Treating a missing project as absent)
 *
 * ```ts
 * import {
 *   ManagementClient,
 *   type ProjectSlug,
 *   type TeamSlug,
 * } from "@confect/platform";
 * import * as Effect from "effect/Effect";
 *
 * const findProject = (
 *   team: TeamSlug.TeamSlug,
 *   project: ProjectSlug.ProjectSlug,
 * ) =>
 *   Effect.gen(function* () {
 *     const client = yield* ManagementClient.ManagementClient;
 *     return yield* client
 *       .getProjectBySlug(team, project)
 *       .pipe(
 *         Effect.catchTag(["TeamNotFound", "ProjectNotFound"], () =>
 *           Effect.succeed(null),
 *         ),
 *       );
 *   });
 * ```
 *
 * @category Errors
 */
export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()(
  "ProjectNotFound",
  coded("ProjectNotFound"),
) {
  /**
   * Marks this value as a `ProjectNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ProjectNotFoundTypeId] = ProjectNotFoundTypeId;

  /**
   * Returns `true` when the value is a `ProjectNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ProjectNotFound {
    return Predicate.hasProperty(u, ProjectNotFoundTypeId);
  }
}

const DeploymentNotFoundTypeId =
  "~@confect/platform/PlatformError/DeploymentNotFound";

/**
 * A response with Convex's `DeploymentNotFound` code, which
 * `getProjectDeployment` and `getProjectDeploymentBySlug` return when no
 * deployment in the project has the requested reference or default.
 *
 * **Details**
 *
 * Convex's documents don't list error codes, but Convex's own CLI relies on
 * this one after the same lookup, so the client names it there. Other
 * operations report the code on their status-named error.
 *
 * @category Errors
 */
export class DeploymentNotFound extends Schema.TaggedError<DeploymentNotFound>()(
  "DeploymentNotFound",
  coded("DeploymentNotFound"),
) {
  /**
   * Marks this value as a `DeploymentNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeploymentNotFoundTypeId] = DeploymentNotFoundTypeId;

  /**
   * Returns `true` when the value is a `DeploymentNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeploymentNotFound {
    return Predicate.hasProperty(u, DeploymentNotFoundTypeId);
  }
}

/**
 * A response with a non-success status, named by its status when Convex uses it
 * deliberately and `HttpError` otherwise.
 *
 * **Details**
 *
 * When the response's `Content-Type` is JSON, the client reads the body before
 * failing. If the body has Convex's `{ code, message }` shape, the error
 * carries both fields; any other body is discarded. A body of another type is
 * not read.
 *
 * @category Errors
 */
export type ErrorResponse =
  | BadRequest
  | Unauthorized
  | Forbidden
  | NotFound
  | RequestTimeout
  | Conflict
  | TooManyRequests
  | InternalServerError
  | ServiceUnavailable
  | HttpError;

/**
 * Failures that any single request of a platform client can produce.
 *
 * @category Errors
 */
export type RequestFailure =
  | InvalidRequest
  | TransportError
  | ErrorResponse
  | InvalidResponse;

/**
 * Every failure a platform client can produce, including the cursor-stream and
 * operation-specific errors. Each operation's signature lists the subset it can
 * fail with.
 *
 * @category Errors
 */
export type PlatformError =
  | RequestFailure
  | InvalidPagination
  | InvalidTeamConfiguration
  | TeamCreationForbidden
  | TeamAccessTokenForbidden
  | TeamNotFound
  | ProjectNotFound
  | DeploymentNotFound;
