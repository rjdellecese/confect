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
   * Convex's error code from the response body, such as `"BadJsonBody"`. It is
   * absent when the body isn't Convex's JSON error shape. Convex keeps a code
   * stable when a message's wording changes, but doesn't document the set of
   * codes, so compare it as an open string. A code that the operation's
   * signature names arrives as that error instead of on this one.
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
 * A 403 response that carries no code the operation names: the credential is
 * valid but doesn't permit the operation. A deployment answers a deploy key
 * issued for another deployment this way, with the code `"Unauthorized"`.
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
 * A 404 response that carries no code the operation names: the resource doesn't
 * exist, or the credential can't see it. A deployment that has been deleted
 * answers its deployment client this way, with no code at all.
 *
 * **Example** (Treating a deleted deployment as absent)
 *
 * ```ts
 * import { DeploymentClient } from "@confect/platform";
 * import * as Effect from "effect/Effect";
 * import * as Option from "effect/Option";
 *
 * const findDeploymentInfo = Effect.gen(function* () {
 *   const client = yield* DeploymentClient.DeploymentClient;
 *   return yield* client.getDeploymentInfo.pipe(
 *     Effect.map(Option.some),
 *     Effect.catchTag("NotFound", () => Effect.succeedNone),
 *   );
 * });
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
 * A non-success response whose status has no named error, such as a 502 from a
 * proxy in front of Convex. Inspect `status` to decide how to recover.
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
   * The HTTP status code of the response.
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
 * A 404 response with Convex's `TeamNotFound` code: the team doesn't exist, or
 * the credential can't access it.
 *
 * **Details**
 *
 * The operations of a management client that list it in their signatures can
 * fail with it: most of those that take a team ID or slug. Convex's CLI relies
 * on it after a project lookup by slug, and it was observed on the live API on
 * 2026-12-07 from `listProjects` and `getProjectBySlug` with another team's ID
 * and with an unknown slug. Convex checks the credential's permission first on
 * the member, invitation, and token operations, so those answer a team access
 * token with `NotAllowed` whatever the team.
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
 * A 404 response with Convex's `ProjectNotFound` code: the project doesn't
 * exist, or the credential can't access it.
 *
 * **Details**
 *
 * Every operation of a management client that takes a project ID or slug can
 * fail with it. Convex's CLI relies on it after a project lookup by slug, and
 * it was observed on the live API on 2026-12-07 from `getProject` with an
 * unknown ID.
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
 * A 404 response with Convex's `DeploymentNotFound` code: no deployment has the
 * requested name, or none in the project has the requested reference or
 * default.
 *
 * **Details**
 *
 * Every operation of a management client that takes a deployment name can fail
 * with it, as can `getProjectDeployment` and `getProjectDeploymentBySlug`.
 * Convex's CLI relies on it after a deployment lookup, and it was observed on
 * the live API on 2026-12-07 from `getDeployment` with an unknown name.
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

const AccessTokenInvalidTypeId =
  "~@confect/platform/PlatformError/AccessTokenInvalid";

/**
 * A 401 response with Convex's `AccessTokenInvalid` code: the access token
 * can't be decoded, for example because it is mistyped, expired, or revoked.
 *
 * **Details**
 *
 * Every operation of a management client can fail with it. Observed on the live
 * API on 2026-12-07: `getTokenDetails` with an undecodable bearer token.
 *
 * @category Errors
 */
export class AccessTokenInvalid extends Schema.TaggedError<AccessTokenInvalid>()(
  "AccessTokenInvalid",
  coded("AccessTokenInvalid"),
) {
  /**
   * Marks this value as an `AccessTokenInvalid` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AccessTokenInvalidTypeId] = AccessTokenInvalidTypeId;

  /**
   * Returns `true` when the value is an `AccessTokenInvalid`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AccessTokenInvalid {
    return Predicate.hasProperty(u, AccessTokenInvalidTypeId);
  }
}

const MissingAccessTokenTypeId =
  "~@confect/platform/PlatformError/MissingAccessToken";

/**
 * A 401 response with Convex's `MissingAccessToken` code: the request carried
 * no access token, which is what an empty token amounts to.
 *
 * **Details**
 *
 * Every operation of a management client can fail with it. Observed on the live
 * API on 2026-12-07: `getTokenDetails` with an empty bearer token.
 *
 * @category Errors
 */
export class MissingAccessToken extends Schema.TaggedError<MissingAccessToken>()(
  "MissingAccessToken",
  coded("MissingAccessToken"),
) {
  /**
   * Marks this value as a `MissingAccessToken` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [MissingAccessTokenTypeId] = MissingAccessTokenTypeId;

  /**
   * Returns `true` when the value is a `MissingAccessToken`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is MissingAccessToken {
    return Predicate.hasProperty(u, MissingAccessTokenTypeId);
  }
}

const UnexpectedAuthHeaderFormatTypeId =
  "~@confect/platform/PlatformError/UnexpectedAuthHeaderFormat";

/**
 * A 400 response with Convex's `UnexpectedAuthHeaderFormat` code: the
 * credential is a deploy key, which the management API doesn't accept.
 *
 * **Details**
 *
 * Every operation of a management client can fail with it. Observed on the live
 * API on 2026-12-07: `getDeployment` with a deployment's own deploy key.
 *
 * @category Errors
 */
export class UnexpectedAuthHeaderFormat extends Schema.TaggedError<UnexpectedAuthHeaderFormat>()(
  "UnexpectedAuthHeaderFormat",
  coded("UnexpectedAuthHeaderFormat"),
) {
  /**
   * Marks this value as an `UnexpectedAuthHeaderFormat` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnexpectedAuthHeaderFormatTypeId] =
    UnexpectedAuthHeaderFormatTypeId;

  /**
   * Returns `true` when the value is an `UnexpectedAuthHeaderFormat`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnexpectedAuthHeaderFormat {
    return Predicate.hasProperty(u, UnexpectedAuthHeaderFormatTypeId);
  }
}

const NotAllowedTypeId = "~@confect/platform/PlatformError/NotAllowed";

/**
 * A 403 response with Convex's `NotAllowed` code: the credential's kind or role
 * doesn't permit the operation, such as a team access token on an operation
 * that needs a personal access token, or a preview deploy key outside its
 * project's preview deployments.
 *
 * **Details**
 *
 * Every operation of a management client can fail with it. Observed on the live
 * API on 2026-12-07: `listTeamAccessTokens`, `listTeamMembers`, and
 * `listPendingTeamInvites` with a team access token.
 *
 * @category Errors
 */
export class NotAllowed extends Schema.TaggedError<NotAllowed>()(
  "NotAllowed",
  coded("NotAllowed"),
) {
  /**
   * Marks this value as a `NotAllowed` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [NotAllowedTypeId] = NotAllowedTypeId;

  /**
   * Returns `true` when the value is a `NotAllowed`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is NotAllowed {
    return Predicate.hasProperty(u, NotAllowedTypeId);
  }
}

const OperationNotPermittedTypeId =
  "~@confect/platform/PlatformError/OperationNotPermitted";

/**
 * A 403 response with Convex's `OperationNotPermitted` code: the credential
 * lacks the action the operation requires, such as a deploy key created without
 * `deployment:env:write`.
 *
 * **Details**
 *
 * Every operation of a management client can fail with it. Every operation of a
 * deployment client can fail with it. Observed on the live API on 2026-12-07
 * (`updateEnvironmentVariables` with a deploy key limited to
 * `deployment:env:view`), and in Convex's backend source at convex 1.51.1,
 * `crates/roles/src/eval.rs`.
 *
 * @category Errors
 */
export class OperationNotPermitted extends Schema.TaggedError<OperationNotPermitted>()(
  "OperationNotPermitted",
  coded("OperationNotPermitted"),
) {
  /**
   * Marks this value as an `OperationNotPermitted` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [OperationNotPermittedTypeId] = OperationNotPermittedTypeId;

  /**
   * Returns `true` when the value is an `OperationNotPermitted`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is OperationNotPermitted {
    return Predicate.hasProperty(u, OperationNotPermittedTypeId);
  }
}

const NotOAuthTeamTokenTypeId =
  "~@confect/platform/PlatformError/NotOAuthTeamToken";

/**
 * A 403 response with Convex's `NotOAuthTeamToken` code: the credential is not
 * a team token, for example a preview deploy key.
 *
 * **Details**
 *
 * On a management client, `getTokenDetails` can fail with it. Observed on the
 * live API on 2026-12-07: `getTokenDetails` with a preview deploy key.
 *
 * @category Errors
 */
export class NotOAuthTeamToken extends Schema.TaggedError<NotOAuthTeamToken>()(
  "NotOAuthTeamToken",
  coded("NotOAuthTeamToken"),
) {
  /**
   * Marks this value as a `NotOAuthTeamToken` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [NotOAuthTeamTokenTypeId] = NotOAuthTeamTokenTypeId;

  /**
   * Returns `true` when the value is a `NotOAuthTeamToken`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is NotOAuthTeamToken {
    return Predicate.hasProperty(u, NotOAuthTeamTokenTypeId);
  }
}

const ServiceAccountCannotManageTeamTypeId =
  "~@confect/platform/PlatformError/ServiceAccountCannotManageTeam";

/**
 * A 403 response with Convex's `ServiceAccountCannotManageTeam` code: the
 * credential is a team access token, which acts as a service account and can't
 * read what a team may provision.
 *
 * **Details**
 *
 * On a management client, `listDeploymentClasses` can fail with it. Observed on
 * the live API on 2026-12-07: `listDeploymentClasses` with a team access
 * token.
 *
 * @category Errors
 */
export class ServiceAccountCannotManageTeam extends Schema.TaggedError<ServiceAccountCannotManageTeam>()(
  "ServiceAccountCannotManageTeam",
  coded("ServiceAccountCannotManageTeam"),
) {
  /**
   * Marks this value as a `ServiceAccountCannotManageTeam` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ServiceAccountCannotManageTeamTypeId] =
    ServiceAccountCannotManageTeamTypeId;

  /**
   * Returns `true` when the value is a `ServiceAccountCannotManageTeam`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ServiceAccountCannotManageTeam {
    return Predicate.hasProperty(u, ServiceAccountCannotManageTeamTypeId);
  }
}

const DeployKeyNotFoundTypeId =
  "~@confect/platform/PlatformError/DeployKeyNotFound";

/**
 * A 404 response with Convex's `DeployKeyNotFound` code: the deployment has no
 * deploy key with the given ID.
 *
 * **Details**
 *
 * On a management client, `deleteDeployKey` can fail with it. Observed on the
 * live API on 2026-12-07: `deleteDeployKey` with an unknown ID.
 *
 * @category Errors
 */
export class DeployKeyNotFound extends Schema.TaggedError<DeployKeyNotFound>()(
  "DeployKeyNotFound",
  coded("DeployKeyNotFound"),
) {
  /**
   * Marks this value as a `DeployKeyNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeployKeyNotFoundTypeId] = DeployKeyNotFoundTypeId;

  /**
   * Returns `true` when the value is a `DeployKeyNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeployKeyNotFound {
    return Predicate.hasProperty(u, DeployKeyNotFoundTypeId);
  }
}

const PreviewDeployKeyNotFoundTypeId =
  "~@confect/platform/PlatformError/PreviewDeployKeyNotFound";

/**
 * A 404 response with Convex's `PreviewDeployKeyNotFound` code: the project has
 * no preview deploy key with the given ID.
 *
 * **Details**
 *
 * On a management client, `deletePreviewDeployKey` can fail with it. Observed
 * on the live API on 2026-12-07: `deletePreviewDeployKey` with an unknown ID.
 *
 * @category Errors
 */
export class PreviewDeployKeyNotFound extends Schema.TaggedError<PreviewDeployKeyNotFound>()(
  "PreviewDeployKeyNotFound",
  coded("PreviewDeployKeyNotFound"),
) {
  /**
   * Marks this value as a `PreviewDeployKeyNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [PreviewDeployKeyNotFoundTypeId] = PreviewDeployKeyNotFoundTypeId;

  /**
   * Returns `true` when the value is a `PreviewDeployKeyNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is PreviewDeployKeyNotFound {
    return Predicate.hasProperty(u, PreviewDeployKeyNotFoundTypeId);
  }
}

const DeploymentAlreadyExistsTypeId =
  "~@confect/platform/PlatformError/DeploymentAlreadyExists";

/**
 * A 400 response with Convex's `DeploymentAlreadyExists` code: the project
 * already has a default deployment of the requested type.
 *
 * **Details**
 *
 * On a management client, `createDeployment` can fail with it. Observed on the
 * live API on 2026-12-07: `createDeployment` of a second default `prod`
 * deployment.
 *
 * @category Errors
 */
export class DeploymentAlreadyExists extends Schema.TaggedError<DeploymentAlreadyExists>()(
  "DeploymentAlreadyExists",
  coded("DeploymentAlreadyExists"),
) {
  /**
   * Marks this value as a `DeploymentAlreadyExists` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeploymentAlreadyExistsTypeId] = DeploymentAlreadyExistsTypeId;

  /**
   * Returns `true` when the value is a `DeploymentAlreadyExists`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeploymentAlreadyExists {
    return Predicate.hasProperty(u, DeploymentAlreadyExistsTypeId);
  }
}

const DeploymentReferenceAlreadyExistsTypeId =
  "~@confect/platform/PlatformError/DeploymentReferenceAlreadyExists";

/**
 * A 400 response with Convex's `DeploymentReferenceAlreadyExists` code: another
 * deployment in the project already has the reference.
 *
 * **Details**
 *
 * On a management client, `createDeployment` and `updateDeployment` can fail
 * with it. Observed on the live API on 2026-12-07: `createDeployment` and
 * `updateDeployment` with a reference in use.
 *
 * @category Errors
 */
export class DeploymentReferenceAlreadyExists extends Schema.TaggedError<DeploymentReferenceAlreadyExists>()(
  "DeploymentReferenceAlreadyExists",
  coded("DeploymentReferenceAlreadyExists"),
) {
  /**
   * Marks this value as a `DeploymentReferenceAlreadyExists` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [DeploymentReferenceAlreadyExistsTypeId] =
    DeploymentReferenceAlreadyExistsTypeId;

  /**
   * Returns `true` when the value is a `DeploymentReferenceAlreadyExists`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeploymentReferenceAlreadyExists {
    return Predicate.hasProperty(u, DeploymentReferenceAlreadyExistsTypeId);
  }
}

const InvalidDeploymentReferenceTypeId =
  "~@confect/platform/PlatformError/InvalidDeploymentReference";

/**
 * A 400 response with Convex's `InvalidDeploymentReference` code: the reference
 * is malformed, for example shorter than three characters or with characters
 * other than lowercase letters, digits, `-`, and `/`.
 *
 * **Details**
 *
 * On a management client, `createDeployment` and `updateDeployment` can fail
 * with it. Observed on the live API on 2026-12-07: `createDeployment` and
 * `updateDeployment` with the reference `Bad Ref!`.
 *
 * @category Errors
 */
export class InvalidDeploymentReference extends Schema.TaggedError<InvalidDeploymentReference>()(
  "InvalidDeploymentReference",
  coded("InvalidDeploymentReference"),
) {
  /**
   * Marks this value as an `InvalidDeploymentReference` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidDeploymentReferenceTypeId] =
    InvalidDeploymentReferenceTypeId;

  /**
   * Returns `true` when the value is an `InvalidDeploymentReference`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidDeploymentReference {
    return Predicate.hasProperty(u, InvalidDeploymentReferenceTypeId);
  }
}

const InvalidProjectTagTypeId =
  "~@confect/platform/PlatformError/InvalidProjectTag";

/**
 * A 400 response with Convex's `InvalidProjectTag` code: a tag has characters
 * other than letters, digits, `-`, and `_`.
 *
 * **Details**
 *
 * On a management client, `createProject` and `updateProject` can fail with it.
 * Observed on the live API on 2026-12-07: `createProject` and `updateProject`
 * with the tag `Bad Tag!`.
 *
 * @category Errors
 */
export class InvalidProjectTag extends Schema.TaggedError<InvalidProjectTag>()(
  "InvalidProjectTag",
  coded("InvalidProjectTag"),
) {
  /**
   * Marks this value as an `InvalidProjectTag` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidProjectTagTypeId] = InvalidProjectTagTypeId;

  /**
   * Returns `true` when the value is an `InvalidProjectTag`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidProjectTag {
    return Predicate.hasProperty(u, InvalidProjectTagTypeId);
  }
}

const TooManyProjectTagsTypeId =
  "~@confect/platform/PlatformError/TooManyProjectTags";

/**
 * A 400 response with Convex's `TooManyProjectTags` code: the project would
 * have more than five tags.
 *
 * **Details**
 *
 * On a management client, `createProject` and `updateProject` can fail with it.
 * Observed on the live API on 2026-12-07: `createProject` and `updateProject`
 * with six tags.
 *
 * @category Errors
 */
export class TooManyProjectTags extends Schema.TaggedError<TooManyProjectTags>()(
  "TooManyProjectTags",
  coded("TooManyProjectTags"),
) {
  /**
   * Marks this value as a `TooManyProjectTags` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TooManyProjectTagsTypeId] = TooManyProjectTagsTypeId;

  /**
   * Returns `true` when the value is a `TooManyProjectTags`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is TooManyProjectTags {
    return Predicate.hasProperty(u, TooManyProjectTagsTypeId);
  }
}

const InvalidProjectNameTypeId =
  "~@confect/platform/PlatformError/InvalidProjectName";

/**
 * A 400 response with Convex's `InvalidProjectName` code: the project name is
 * shorter than 3 or longer than 128 characters.
 *
 * **Details**
 *
 * On a management client, `updateProject` can fail with it. Observed on the
 * live API on 2026-12-07: `updateProject` with an empty name.
 *
 * @category Errors
 */
export class InvalidProjectName extends Schema.TaggedError<InvalidProjectName>()(
  "InvalidProjectName",
  coded("InvalidProjectName"),
) {
  /**
   * Marks this value as an `InvalidProjectName` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidProjectNameTypeId] = InvalidProjectNameTypeId;

  /**
   * Returns `true` when the value is an `InvalidProjectName`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidProjectName {
    return Predicate.hasProperty(u, InvalidProjectNameTypeId);
  }
}

const InvalidSlugTypeId = "~@confect/platform/PlatformError/InvalidSlug";

/**
 * A 400 response with Convex's `InvalidSlug` code: the slug, or the slug Convex
 * derives from a new project's name, is shorter than 3 or longer than 64
 * characters or has characters other than letters, digits, and `-`.
 *
 * **Details**
 *
 * On a management client, `createProject` and `updateProject` can fail with it.
 * Observed on the live API on 2026-12-07: `createProject` with a two-character
 * name and `updateProject` with the slug `Bad Slug!`.
 *
 * @category Errors
 */
export class InvalidSlug extends Schema.TaggedError<InvalidSlug>()(
  "InvalidSlug",
  coded("InvalidSlug"),
) {
  /**
   * Marks this value as an `InvalidSlug` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidSlugTypeId] = InvalidSlugTypeId;

  /**
   * Returns `true` when the value is an `InvalidSlug`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidSlug {
    return Predicate.hasProperty(u, InvalidSlugTypeId);
  }
}

const SlugAlreadyTakenTypeId =
  "~@confect/platform/PlatformError/SlugAlreadyTaken";

/**
 * A 400 response with Convex's `SlugAlreadyTaken` code: another project in the
 * team already has the slug.
 *
 * **Details**
 *
 * On a management client, `updateProject` can fail with it. Observed on the
 * live API on 2026-12-07: `updateProject` with another project's slug.
 *
 * @category Errors
 */
export class SlugAlreadyTaken extends Schema.TaggedError<SlugAlreadyTaken>()(
  "SlugAlreadyTaken",
  coded("SlugAlreadyTaken"),
) {
  /**
   * Marks this value as a `SlugAlreadyTaken` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [SlugAlreadyTakenTypeId] = SlugAlreadyTakenTypeId;

  /**
   * Returns `true` when the value is a `SlugAlreadyTaken`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is SlugAlreadyTaken {
    return Predicate.hasProperty(u, SlugAlreadyTakenTypeId);
  }
}

const InvalidDeploymentClassTypeId =
  "~@confect/platform/PlatformError/InvalidDeploymentClass";

/**
 * A 400 response with Convex's `InvalidDeploymentClass` code: the deployment
 * class isn't one Convex offers the team.
 *
 * **Details**
 *
 * On a management client, `createProject`, `createDeployment`, and
 * `updateDeployment` can fail with it. Observed on the live API on 2026-12-07:
 * `createProject`, `createDeployment`, and `updateDeployment` with the class
 * `nope`.
 *
 * @category Errors
 */
export class InvalidDeploymentClass extends Schema.TaggedError<InvalidDeploymentClass>()(
  "InvalidDeploymentClass",
  coded("InvalidDeploymentClass"),
) {
  /**
   * Marks this value as an `InvalidDeploymentClass` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidDeploymentClassTypeId] = InvalidDeploymentClassTypeId;

  /**
   * Returns `true` when the value is an `InvalidDeploymentClass`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidDeploymentClass {
    return Predicate.hasProperty(u, InvalidDeploymentClassTypeId);
  }
}

const InvalidDeploymentNameTypeId =
  "~@confect/platform/PlatformError/InvalidDeploymentName";

/**
 * A 400 response with Convex's `InvalidDeploymentName` code: the deployment
 * name can't be parsed.
 *
 * **Details**
 *
 * On a management client, `deleteDeployment`, `getDeployment`,
 * `updateDeployment`, `transferDeployment`, `mintAiGatewayJwt`,
 * `createDeployKey`, `listDeployKeys`, `deleteDeployKey`, `createCustomDomain`,
 * `deleteCustomDomain`, and `listCustomDomains` can fail with it. Observed on
 * the live API on 2026-12-07: every operation that takes a deployment name,
 * with the name `Bad Name!`.
 *
 * @category Errors
 */
export class InvalidDeploymentName extends Schema.TaggedError<InvalidDeploymentName>()(
  "InvalidDeploymentName",
  coded("InvalidDeploymentName"),
) {
  /**
   * Marks this value as an `InvalidDeploymentName` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidDeploymentNameTypeId] = InvalidDeploymentNameTypeId;

  /**
   * Returns `true` when the value is an `InvalidDeploymentName`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidDeploymentName {
    return Predicate.hasProperty(u, InvalidDeploymentNameTypeId);
  }
}

const InvalidExpiresAtTypeId =
  "~@confect/platform/PlatformError/InvalidExpiresAt";

/**
 * A 400 response with Convex's `InvalidExpiresAt` code: the expiration time is
 * in the past, too soon, or set on a production deployment.
 *
 * **Details**
 *
 * On a management client, `createDeployment`, `updateDeployment`, and
 * `createPreviewDeployKey` can fail with it. Observed on the live API on
 * 2026-12-07: `createDeployment` with a past `expiresAt`, `updateDeployment`
 * with `expiresAt` on a `prod` deployment, and `createPreviewDeployKey` with a
 * past `expiresAt`.
 *
 * @category Errors
 */
export class InvalidExpiresAt extends Schema.TaggedError<InvalidExpiresAt>()(
  "InvalidExpiresAt",
  coded("InvalidExpiresAt"),
) {
  /**
   * Marks this value as an `InvalidExpiresAt` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidExpiresAtTypeId] = InvalidExpiresAtTypeId;

  /**
   * Returns `true` when the value is an `InvalidExpiresAt`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidExpiresAt {
    return Predicate.hasProperty(u, InvalidExpiresAtTypeId);
  }
}

const InvalidIsDefaultTypeId =
  "~@confect/platform/PlatformError/InvalidIsDefault";

/**
 * A 400 response with Convex's `InvalidIsDefault` code: `isDefault` was set for
 * a deployment type that has no default, such as `preview`.
 *
 * **Details**
 *
 * On a management client, `updateDeployment` can fail with it. Observed on the
 * live API on 2026-12-07: `updateDeployment` to `preview` with `isDefault:
 * true`.
 *
 * @category Errors
 */
export class InvalidIsDefault extends Schema.TaggedError<InvalidIsDefault>()(
  "InvalidIsDefault",
  coded("InvalidIsDefault"),
) {
  /**
   * Marks this value as an `InvalidIsDefault` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidIsDefaultTypeId] = InvalidIsDefaultTypeId;

  /**
   * Returns `true` when the value is an `InvalidIsDefault`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidIsDefault {
    return Predicate.hasProperty(u, InvalidIsDefaultTypeId);
  }
}

const IsDefaultRequiredTypeId =
  "~@confect/platform/PlatformError/IsDefaultRequired";

/**
 * A 400 response with Convex's `IsDefaultRequired` code: the type of a default
 * deployment was changed without saying whether it stays the default.
 *
 * **Details**
 *
 * On a management client, `updateDeployment` can fail with it. Observed on the
 * live API on 2026-12-07: `updateDeployment` of a default `prod` deployment
 * with only `deploymentType`.
 *
 * @category Errors
 */
export class IsDefaultRequired extends Schema.TaggedError<IsDefaultRequired>()(
  "IsDefaultRequired",
  coded("IsDefaultRequired"),
) {
  /**
   * Marks this value as an `IsDefaultRequired` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [IsDefaultRequiredTypeId] = IsDefaultRequiredTypeId;

  /**
   * Returns `true` when the value is an `IsDefaultRequired`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is IsDefaultRequired {
    return Predicate.hasProperty(u, IsDefaultRequiredTypeId);
  }
}

const NotALocalDeploymentTypeId =
  "~@confect/platform/PlatformError/NotALocalDeployment";

/**
 * A 400 response with Convex's `NotALocalDeployment` code: the deployment is a
 * cloud deployment, and Convex mints AI gateway tokens only for local ones.
 *
 * **Details**
 *
 * On a management client, `mintAiGatewayJwt` can fail with it. Observed on the
 * live API on 2026-12-07: `mintAiGatewayJwt` for a cloud deployment.
 *
 * @category Errors
 */
export class NotALocalDeployment extends Schema.TaggedError<NotALocalDeployment>()(
  "NotALocalDeployment",
  coded("NotALocalDeployment"),
) {
  /**
   * Marks this value as a `NotALocalDeployment` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [NotALocalDeploymentTypeId] = NotALocalDeploymentTypeId;

  /**
   * Returns `true` when the value is a `NotALocalDeployment`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is NotALocalDeployment {
    return Predicate.hasProperty(u, NotALocalDeploymentTypeId);
  }
}

const InvalidAllowedOperationsTypeId =
  "~@confect/platform/PlatformError/InvalidAllowedOperations";

/**
 * A 400 response with Convex's `InvalidAllowedOperations` code:
 * `allowedActions` is an empty list.
 *
 * **Details**
 *
 * On a management client, `createDeployKey` can fail with it. Observed on the
 * live API on 2026-12-07: `createDeployKey` with `allowedActions: []`.
 *
 * @category Errors
 */
export class InvalidAllowedOperations extends Schema.TaggedError<InvalidAllowedOperations>()(
  "InvalidAllowedOperations",
  coded("InvalidAllowedOperations"),
) {
  /**
   * Marks this value as an `InvalidAllowedOperations` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidAllowedOperationsTypeId] = InvalidAllowedOperationsTypeId;

  /**
   * Returns `true` when the value is an `InvalidAllowedOperations`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidAllowedOperations {
    return Predicate.hasProperty(u, InvalidAllowedOperationsTypeId);
  }
}

const VanityDomainsDisabledTypeId =
  "~@confect/platform/PlatformError/VanityDomainsDisabled";

/**
 * A 403 response with Convex's `VanityDomainsDisabled` code: the team's plan
 * doesn't include custom domains.
 *
 * **Details**
 *
 * On a management client, `createCustomDomain` and `listCustomDomains` can fail
 * with it. Observed on the live API on 2026-12-07: `listCustomDomains` and
 * `createCustomDomain` on a free-plan team.
 *
 * @category Errors
 */
export class VanityDomainsDisabled extends Schema.TaggedError<VanityDomainsDisabled>()(
  "VanityDomainsDisabled",
  coded("VanityDomainsDisabled"),
) {
  /**
   * Marks this value as a `VanityDomainsDisabled` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [VanityDomainsDisabledTypeId] = VanityDomainsDisabledTypeId;

  /**
   * Returns `true` when the value is a `VanityDomainsDisabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is VanityDomainsDisabled {
    return Predicate.hasProperty(u, VanityDomainsDisabledTypeId);
  }
}

const CustomRolesNotEnabledTypeId =
  "~@confect/platform/PlatformError/CustomRolesNotEnabled";

/**
 * A 403 response with Convex's `CustomRolesNotEnabled` code: the team's plan
 * doesn't include custom roles.
 *
 * **Details**
 *
 * On a management client, `createCustomRole`, `listCustomRoles`,
 * `updateCustomRole`, and `deleteCustomRole` can fail with it. Observed on the
 * live API on 2026-12-07: `listCustomRoles`, `createCustomRole`,
 * `updateCustomRole`, and `deleteCustomRole` on a free-plan team.
 *
 * @category Errors
 */
export class CustomRolesNotEnabled extends Schema.TaggedError<CustomRolesNotEnabled>()(
  "CustomRolesNotEnabled",
  coded("CustomRolesNotEnabled"),
) {
  /**
   * Marks this value as a `CustomRolesNotEnabled` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [CustomRolesNotEnabledTypeId] = CustomRolesNotEnabledTypeId;

  /**
   * Returns `true` when the value is a `CustomRolesNotEnabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is CustomRolesNotEnabled {
    return Predicate.hasProperty(u, CustomRolesNotEnabledTypeId);
  }
}

const AuditLogsDisabledTypeId =
  "~@confect/platform/PlatformError/AuditLogsDisabled";

/**
 * A 403 response with Convex's `AuditLogsDisabled` code: the plan doesn't
 * include audit logs.
 *
 * **Details**
 *
 * On a management client, `listAuditLogEvents` can fail with it. On a
 * deployment client, `listAuditLogEvents` can fail with it. Observed on the
 * live API on 2026-12-07 (the management client's `listAuditLogEvents` on a
 * free-plan team), and in Convex's backend source at convex 1.51.1,
 * `crates/application/src/lib.rs`.
 *
 * @category Errors
 */
export class AuditLogsDisabled extends Schema.TaggedError<AuditLogsDisabled>()(
  "AuditLogsDisabled",
  coded("AuditLogsDisabled"),
) {
  /**
   * Marks this value as an `AuditLogsDisabled` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AuditLogsDisabledTypeId] = AuditLogsDisabledTypeId;

  /**
   * Returns `true` when the value is an `AuditLogsDisabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AuditLogsDisabled {
    return Predicate.hasProperty(u, AuditLogsDisabledTypeId);
  }
}

const InvalidCursorTypeId = "~@confect/platform/PlatformError/InvalidCursor";

/**
 * A 400 response with Convex's `InvalidCursor` code: the pagination cursor
 * isn't one Convex issued for this listing.
 *
 * **Details**
 *
 * On a management client, `listProjects`, `listProjectTags`,
 * `listDeletedProjects`, `listTeamDeployments`, and `listTeamAccessTokens` can
 * fail with it. On a deployment client, `listAuditLogEvents` and
 * `listActiveSyncs` can fail with it. Observed on the live API on 2026-12-07
 * (`listProjects` with the cursor `garbage`), and in Convex's backend source at
 * convex 1.51.1, `crates/keybroker/src/broker.rs`.
 *
 * @category Errors
 */
export class InvalidCursor extends Schema.TaggedError<InvalidCursor>()(
  "InvalidCursor",
  coded("InvalidCursor"),
) {
  /**
   * Marks this value as an `InvalidCursor` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidCursorTypeId] = InvalidCursorTypeId;

  /**
   * Returns `true` when the value is an `InvalidCursor`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidCursor {
    return Predicate.hasProperty(u, InvalidCursorTypeId);
  }
}

const InvalidPaginationLimitTypeId =
  "~@confect/platform/PlatformError/InvalidPaginationLimit";

/**
 * A 400 response with Convex's `InvalidPaginationLimit` code: the page size is
 * outside 1 to 100.
 *
 * **Details**
 *
 * On a management client, `listProjects`, `listProjectTags`, and
 * `listDeletedProjects` can fail with it. Observed on the live API on
 * 2026-12-07: `listProjects` with `limit: 100000`.
 *
 * @category Errors
 */
export class InvalidPaginationLimit extends Schema.TaggedError<InvalidPaginationLimit>()(
  "InvalidPaginationLimit",
  coded("InvalidPaginationLimit"),
) {
  /**
   * Marks this value as an `InvalidPaginationLimit` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidPaginationLimitTypeId] = InvalidPaginationLimitTypeId;

  /**
   * Returns `true` when the value is an `InvalidPaginationLimit`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidPaginationLimit {
    return Predicate.hasProperty(u, InvalidPaginationLimitTypeId);
  }
}

const EnvironmentVariableNameInvalidTypeId =
  "~@confect/platform/PlatformError/EnvironmentVariableNameInvalid";

/**
 * A 400 response with Convex's `EnvironmentVariableNameInvalid` code: a
 * variable name doesn't begin with a letter or has characters other than
 * letters, digits, and `_`.
 *
 * **Details**
 *
 * On a management client, `updateDefaultEnvironmentVariables` can fail with it.
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` and
 * `updateDefaultEnvironmentVariables` with the name `bad name!`), and in
 * Convex's backend source at convex 1.51.1,
 * `crates/common/src/types/environment_variables.rs`.
 *
 * @category Errors
 */
export class EnvironmentVariableNameInvalid extends Schema.TaggedError<EnvironmentVariableNameInvalid>()(
  "EnvironmentVariableNameInvalid",
  coded("EnvironmentVariableNameInvalid"),
) {
  /**
   * Marks this value as an `EnvironmentVariableNameInvalid` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentVariableNameInvalidTypeId] =
    EnvironmentVariableNameInvalidTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentVariableNameInvalid`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvironmentVariableNameInvalid {
    return Predicate.hasProperty(u, EnvironmentVariableNameInvalidTypeId);
  }
}

const EnvironmentVariableNameTooLongTypeId =
  "~@confect/platform/PlatformError/EnvironmentVariableNameTooLong";

/**
 * A 400 response with Convex's `EnvironmentVariableNameTooLong` code: a
 * variable name is longer than Convex allows.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` with a
 * 300-character name), and in Convex's backend source at convex 1.51.1,
 * `crates/common/src/types/environment_variables.rs`.
 *
 * @category Errors
 */
export class EnvironmentVariableNameTooLong extends Schema.TaggedError<EnvironmentVariableNameTooLong>()(
  "EnvironmentVariableNameTooLong",
  coded("EnvironmentVariableNameTooLong"),
) {
  /**
   * Marks this value as an `EnvironmentVariableNameTooLong` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentVariableNameTooLongTypeId] =
    EnvironmentVariableNameTooLongTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentVariableNameTooLong`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvironmentVariableNameTooLong {
    return Predicate.hasProperty(u, EnvironmentVariableNameTooLongTypeId);
  }
}

const EnvironmentVariableValueTooLargeTypeId =
  "~@confect/platform/PlatformError/EnvironmentVariableValueTooLarge";

/**
 * A 400 response with Convex's `EnvironmentVariableValueTooLarge` code: a
 * variable's value is larger than 8192 bytes.
 *
 * **Details**
 *
 * On a management client, `updateDefaultEnvironmentVariables` can fail with it.
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` and
 * `updateDefaultEnvironmentVariables` with a 70000-byte value), and in Convex's
 * backend source at convex 1.51.1,
 * `crates/common/src/types/environment_variables.rs`.
 *
 * @category Errors
 */
export class EnvironmentVariableValueTooLarge extends Schema.TaggedError<EnvironmentVariableValueTooLarge>()(
  "EnvironmentVariableValueTooLarge",
  coded("EnvironmentVariableValueTooLarge"),
) {
  /**
   * Marks this value as an `EnvironmentVariableValueTooLarge` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentVariableValueTooLargeTypeId] =
    EnvironmentVariableValueTooLargeTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentVariableValueTooLarge`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvironmentVariableValueTooLarge {
    return Predicate.hasProperty(u, EnvironmentVariableValueTooLargeTypeId);
  }
}

const EnvironmentVariableValueIsPlaceholderTypeId =
  "~@confect/platform/PlatformError/EnvironmentVariableValueIsPlaceholder";

/**
 * A 400 response with Convex's `EnvironmentVariableValueIsPlaceholder` code: a
 * value is `[Secret omitted]`, the placeholder Convex lists in place of a
 * secret's value, and the variable isn't a secret that would keep its value.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` setting
 * a new variable to the placeholder), and in Convex's backend source at convex
 * 1.51.1, `crates/application/src/lib.rs`.
 *
 * @category Errors
 */
export class EnvironmentVariableValueIsPlaceholder extends Schema.TaggedError<EnvironmentVariableValueIsPlaceholder>()(
  "EnvironmentVariableValueIsPlaceholder",
  coded("EnvironmentVariableValueIsPlaceholder"),
) {
  /**
   * Marks this value as an `EnvironmentVariableValueIsPlaceholder` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentVariableValueIsPlaceholderTypeId] =
    EnvironmentVariableValueIsPlaceholderTypeId;

  /**
   * Returns `true` when the value is an
   * `EnvironmentVariableValueIsPlaceholder`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvironmentVariableValueIsPlaceholder {
    return Predicate.hasProperty(
      u,
      EnvironmentVariableValueIsPlaceholderTypeId,
    );
  }
}

const EnvVarNameForbiddenTypeId =
  "~@confect/platform/PlatformError/EnvVarNameForbidden";

/**
 * A 400 response with Convex's `EnvVarNameForbidden` code: the name belongs to
 * a variable Convex defines itself, such as `CONVEX_SITE_URL`.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` with the
 * name `CONVEX_SITE_URL`), and in Convex's backend source at convex 1.51.1,
 * `crates/common/src/types/environment_variables.rs`.
 *
 * @category Errors
 */
export class EnvVarNameForbidden extends Schema.TaggedError<EnvVarNameForbidden>()(
  "EnvVarNameForbidden",
  coded("EnvVarNameForbidden"),
) {
  /**
   * Marks this value as an `EnvVarNameForbidden` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvVarNameForbiddenTypeId] = EnvVarNameForbiddenTypeId;

  /**
   * Returns `true` when the value is an `EnvVarNameForbidden`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvVarNameForbidden {
    return Predicate.hasProperty(u, EnvVarNameForbiddenTypeId);
  }
}

const EnvVarLimitMetTypeId = "~@confect/platform/PlatformError/EnvVarLimitMet";

/**
 * A 400 response with Convex's `EnvVarLimitMet` code: the deployment would have
 * more variables than Convex allows, 512 by default.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` with
 * 1200 new variables), and in Convex's backend source at convex 1.51.1,
 * `crates/common/src/types/environment_variables.rs`.
 *
 * @category Errors
 */
export class EnvVarLimitMet extends Schema.TaggedError<EnvVarLimitMet>()(
  "EnvVarLimitMet",
  coded("EnvVarLimitMet"),
) {
  /**
   * Marks this value as an `EnvVarLimitMet` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvVarLimitMetTypeId] = EnvVarLimitMetTypeId;

  /**
   * Returns `true` when the value is an `EnvVarLimitMet`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvVarLimitMet {
    return Predicate.hasProperty(u, EnvVarLimitMetTypeId);
  }
}

const EnvVarTotalSizeLimitMetTypeId =
  "~@confect/platform/PlatformError/EnvVarTotalSizeLimitMet";

/**
 * A 400 response with Convex's `EnvVarTotalSizeLimitMet` code: the deployment's
 * variables together would be larger than Convex allows, 512 KiB by default.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it.
 * Observed on the live API on 2026-12-07 (`updateEnvironmentVariables` with 80
 * values of 8000 bytes), and in Convex's backend source at convex 1.51.1,
 * `crates/common/src/types/environment_variables.rs`.
 *
 * @category Errors
 */
export class EnvVarTotalSizeLimitMet extends Schema.TaggedError<EnvVarTotalSizeLimitMet>()(
  "EnvVarTotalSizeLimitMet",
  coded("EnvVarTotalSizeLimitMet"),
) {
  /**
   * Marks this value as an `EnvVarTotalSizeLimitMet` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvVarTotalSizeLimitMetTypeId] = EnvVarTotalSizeLimitMetTypeId;

  /**
   * Returns `true` when the value is an `EnvVarTotalSizeLimitMet`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvVarTotalSizeLimitMet {
    return Predicate.hasProperty(u, EnvVarTotalSizeLimitMetTypeId);
  }
}

const RequiredEnvironmentVariableTypeId =
  "~@confect/platform/PlatformError/RequiredEnvironmentVariable";

/**
 * A 400 response with Convex's `RequiredEnvironmentVariable` code: the change
 * deletes a variable that the deployed app declares as required.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it. From
 * Convex's backend source at convex 1.51.1, `crates/application/src/lib.rs`;
 * not provoked live, which takes a deployed app that declares one.
 *
 * @category Errors
 */
export class RequiredEnvironmentVariable extends Schema.TaggedError<RequiredEnvironmentVariable>()(
  "RequiredEnvironmentVariable",
  coded("RequiredEnvironmentVariable"),
) {
  /**
   * Marks this value as a `RequiredEnvironmentVariable` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [RequiredEnvironmentVariableTypeId] =
    RequiredEnvironmentVariableTypeId;

  /**
   * Returns `true` when the value is a `RequiredEnvironmentVariable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is RequiredEnvironmentVariable {
    return Predicate.hasProperty(u, RequiredEnvironmentVariableTypeId);
  }
}

const InvalidEnvironmentVariableTypeId =
  "~@confect/platform/PlatformError/InvalidEnvironmentVariable";

/**
 * A 400 response with Convex's `InvalidEnvironmentVariable` code: a value
 * doesn't satisfy the validator the deployed app declares for the variable.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it. From
 * Convex's backend source at convex 1.51.1, `crates/application/src/lib.rs`;
 * not provoked live, which takes a deployed app that declares one.
 *
 * @category Errors
 */
export class InvalidEnvironmentVariable extends Schema.TaggedError<InvalidEnvironmentVariable>()(
  "InvalidEnvironmentVariable",
  coded("InvalidEnvironmentVariable"),
) {
  /**
   * Marks this value as an `InvalidEnvironmentVariable` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidEnvironmentVariableTypeId] =
    InvalidEnvironmentVariableTypeId;

  /**
   * Returns `true` when the value is an `InvalidEnvironmentVariable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidEnvironmentVariable {
    return Predicate.hasProperty(u, InvalidEnvironmentVariableTypeId);
  }
}

const AuthConfigMissingEnvironmentVariableTypeId =
  "~@confect/platform/PlatformError/AuthConfigMissingEnvironmentVariable";

/**
 * A 400 response with Convex's `AuthConfigMissingEnvironmentVariable` code: the
 * change deletes a variable that the deployment's `auth.config.ts` reads.
 *
 * **Details**
 *
 * On a deployment client, `updateEnvironmentVariables` can fail with it. From
 * Convex's backend source at convex 1.51.1,
 * `crates/isolate/src/environment/auth_config.rs`; Convex's CLI branches on it;
 * not provoked live, which takes a deployed auth config.
 *
 * @category Errors
 */
export class AuthConfigMissingEnvironmentVariable extends Schema.TaggedError<AuthConfigMissingEnvironmentVariable>()(
  "AuthConfigMissingEnvironmentVariable",
  coded("AuthConfigMissingEnvironmentVariable"),
) {
  /**
   * Marks this value as an `AuthConfigMissingEnvironmentVariable` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [AuthConfigMissingEnvironmentVariableTypeId] =
    AuthConfigMissingEnvironmentVariableTypeId;

  /**
   * Returns `true` when the value is an `AuthConfigMissingEnvironmentVariable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AuthConfigMissingEnvironmentVariable {
    return Predicate.hasProperty(u, AuthConfigMissingEnvironmentVariableTypeId);
  }
}

const MalformedAccessTokenTypeId =
  "~@confect/platform/PlatformError/MalformedAccessToken";

/**
 * A 401 response with Convex's `MalformedAccessToken` code: the credential
 * isn't a deploy key or access token Convex can parse.
 *
 * **Details**
 *
 * Every operation of a deployment client can fail with it. Observed on the live
 * API on 2026-12-07: `getDeploymentInfo` with the credential `garbage`.
 *
 * @category Errors
 */
export class MalformedAccessToken extends Schema.TaggedError<MalformedAccessToken>()(
  "MalformedAccessToken",
  coded("MalformedAccessToken"),
) {
  /**
   * Marks this value as a `MalformedAccessToken` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [MalformedAccessTokenTypeId] = MalformedAccessTokenTypeId;

  /**
   * Returns `true` when the value is a `MalformedAccessToken`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is MalformedAccessToken {
    return Predicate.hasProperty(u, MalformedAccessTokenTypeId);
  }
}

const BadDeployKeyTypeId = "~@confect/platform/PlatformError/BadDeployKey";

/**
 * A 403 response with Convex's `BadDeployKey` code: the request carried no
 * credential, or the deploy key isn't valid for the deployment.
 *
 * **Details**
 *
 * Every operation of a deployment client can fail with it. Observed on the live
 * API on 2026-12-07 (a `/deployment_info` request sent without an
 * `Authorization` header, which the client never sends), and in Convex's
 * backend source at convex 1.51.1, `crates/keybroker/src/operations.rs`.
 *
 * @category Errors
 */
export class BadDeployKey extends Schema.TaggedError<BadDeployKey>()(
  "BadDeployKey",
  coded("BadDeployKey"),
) {
  /**
   * Marks this value as a `BadDeployKey` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [BadDeployKeyTypeId] = BadDeployKeyTypeId;

  /**
   * Returns `true` when the value is a `BadDeployKey`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is BadDeployKey {
    return Predicate.hasProperty(u, BadDeployKeyTypeId);
  }
}

const InvalidHeaderFailureTypeId =
  "~@confect/platform/PlatformError/InvalidHeaderFailure";

/**
 * A 400 response with Convex's `InvalidHeaderFailure` code: the credential is
 * empty or too short to be one.
 *
 * **Details**
 *
 * Every operation of a deployment client can fail with it. Observed on the live
 * API on 2026-12-07 (`getDeploymentInfo` with an empty credential), and in
 * Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/authentication.rs`.
 *
 * @category Errors
 */
export class InvalidHeaderFailure extends Schema.TaggedError<InvalidHeaderFailure>()(
  "InvalidHeaderFailure",
  coded("InvalidHeaderFailure"),
) {
  /**
   * Marks this value as an `InvalidHeaderFailure` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidHeaderFailureTypeId] = InvalidHeaderFailureTypeId;

  /**
   * Returns `true` when the value is an `InvalidHeaderFailure`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidHeaderFailure {
    return Predicate.hasProperty(u, InvalidHeaderFailureTypeId);
  }
}

const HeaderParseFailureTypeId =
  "~@confect/platform/PlatformError/HeaderParseFailure";

/**
 * A 400 response with Convex's `HeaderParseFailure` code: the credential names
 * a user to act as, after a `:`, that Convex can't decode.
 *
 * **Details**
 *
 * Every operation of a deployment client can fail with it. Observed on the live
 * API on 2026-12-07 (`getDeploymentInfo` with a deploy key followed by `:!!!`),
 * and in Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/authentication.rs`.
 *
 * @category Errors
 */
export class HeaderParseFailure extends Schema.TaggedError<HeaderParseFailure>()(
  "HeaderParseFailure",
  coded("HeaderParseFailure"),
) {
  /**
   * Marks this value as a `HeaderParseFailure` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [HeaderParseFailureTypeId] = HeaderParseFailureTypeId;

  /**
   * Returns `true` when the value is a `HeaderParseFailure`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is HeaderParseFailure {
    return Predicate.hasProperty(u, HeaderParseFailureTypeId);
  }
}

const LegacyAdminKeyDisabledTypeId =
  "~@confect/platform/PlatformError/LegacyAdminKeyDisabled";

/**
 * A 401 response with Convex's `LegacyAdminKeyDisabled` code: the credential is
 * a legacy admin key, which the deployment's team has disabled.
 *
 * **Details**
 *
 * Every operation of a deployment client can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/keybroker/src/operations.rs`; not
 * provoked live, which takes a legacy admin key.
 *
 * @category Errors
 */
export class LegacyAdminKeyDisabled extends Schema.TaggedError<LegacyAdminKeyDisabled>()(
  "LegacyAdminKeyDisabled",
  coded("LegacyAdminKeyDisabled"),
) {
  /**
   * Marks this value as a `LegacyAdminKeyDisabled` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LegacyAdminKeyDisabledTypeId] = LegacyAdminKeyDisabledTypeId;

  /**
   * Returns `true` when the value is a `LegacyAdminKeyDisabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LegacyAdminKeyDisabled {
    return Predicate.hasProperty(u, LegacyAdminKeyDisabledTypeId);
  }
}

const LegacyAdminKeyObsoleteTypeId =
  "~@confect/platform/PlatformError/LegacyAdminKeyObsolete";

/**
 * A 401 response with Convex's `LegacyAdminKeyObsolete` code: the credential is
 * a legacy admin key, which Convex no longer supports.
 *
 * **Details**
 *
 * Every operation of a deployment client can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/keybroker/src/operations.rs`; not
 * provoked live, which takes a legacy admin key.
 *
 * @category Errors
 */
export class LegacyAdminKeyObsolete extends Schema.TaggedError<LegacyAdminKeyObsolete>()(
  "LegacyAdminKeyObsolete",
  coded("LegacyAdminKeyObsolete"),
) {
  /**
   * Marks this value as a `LegacyAdminKeyObsolete` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LegacyAdminKeyObsoleteTypeId] = LegacyAdminKeyObsoleteTypeId;

  /**
   * Returns `true` when the value is a `LegacyAdminKeyObsolete`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LegacyAdminKeyObsolete {
    return Predicate.hasProperty(u, LegacyAdminKeyObsoleteTypeId);
  }
}

const UsageLimitNotFoundTypeId =
  "~@confect/platform/PlatformError/UsageLimitNotFound";

/**
 * A 404 response with Convex's `UsageLimitNotFound` code: the deployment has no
 * usage limit with the given ID.
 *
 * **Details**
 *
 * On a deployment client, `updateUsageLimit` and `deleteUsageLimit` can fail
 * with it. Observed on the live API on 2026-12-07 (`updateUsageLimit` and
 * `deleteUsageLimit` with the ID of a deleted limit), and in Convex's backend
 * source at convex 1.51.1, `crates/local_backend/src/usage_limits.rs`.
 *
 * @category Errors
 */
export class UsageLimitNotFound extends Schema.TaggedError<UsageLimitNotFound>()(
  "UsageLimitNotFound",
  coded("UsageLimitNotFound"),
) {
  /**
   * Marks this value as an `UsageLimitNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UsageLimitNotFoundTypeId] = UsageLimitNotFoundTypeId;

  /**
   * Returns `true` when the value is an `UsageLimitNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UsageLimitNotFound {
    return Predicate.hasProperty(u, UsageLimitNotFoundTypeId);
  }
}

const InvalidUsageLimitIdTypeId =
  "~@confect/platform/PlatformError/InvalidUsageLimitId";

/**
 * A 400 response with Convex's `InvalidId` code: the usage limit ID is
 * malformed.
 *
 * **Details**
 *
 * On a deployment client, `updateUsageLimit` and `deleteUsageLimit` can fail
 * with it. Observed on the live API on 2026-12-07 (`updateUsageLimit` and
 * `deleteUsageLimit` with the ID `nope`), and in Convex's backend source at
 * convex 1.51.1, `crates/local_backend/src/parse.rs`.
 *
 * @category Errors
 */
export class InvalidUsageLimitId extends Schema.TaggedError<InvalidUsageLimitId>()(
  "InvalidUsageLimitId",
  coded("InvalidId"),
) {
  /**
   * Marks this value as an `InvalidUsageLimitId` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidUsageLimitIdTypeId] = InvalidUsageLimitIdTypeId;

  /**
   * Returns `true` when the value is an `InvalidUsageLimitId`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidUsageLimitId {
    return Predicate.hasProperty(u, InvalidUsageLimitIdTypeId);
  }
}

const DuplicateUsageLimitTypeId =
  "~@confect/platform/PlatformError/DuplicateUsageLimit";

/**
 * A 400 response with Convex's `DuplicateUsageLimit` code: the deployment
 * already has a limit for the same metric, window, and limit type.
 *
 * **Details**
 *
 * On a deployment client, `createUsageLimit` and `updateUsageLimit` can fail
 * with it. Observed on the live API on 2026-12-07 (`createUsageLimit` twice
 * with one configuration, and `updateUsageLimit` to another limit's
 * configuration), and in Convex's backend source at convex 1.51.1,
 * `crates/model/src/usage_limits/mod.rs`.
 *
 * @category Errors
 */
export class DuplicateUsageLimit extends Schema.TaggedError<DuplicateUsageLimit>()(
  "DuplicateUsageLimit",
  coded("DuplicateUsageLimit"),
) {
  /**
   * Marks this value as a `DuplicateUsageLimit` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DuplicateUsageLimitTypeId] = DuplicateUsageLimitTypeId;

  /**
   * Returns `true` when the value is a `DuplicateUsageLimit`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DuplicateUsageLimit {
    return Predicate.hasProperty(u, DuplicateUsageLimitTypeId);
  }
}

const InvalidUsageLimitTypeId =
  "~@confect/platform/PlatformError/InvalidUsageLimit";

/**
 * A 400 response with Convex's `InvalidUsageLimit` code: the limit isn't
 * positive.
 *
 * **Details**
 *
 * On a deployment client, `createUsageLimit` and `updateUsageLimit` can fail
 * with it. Observed on the live API on 2026-12-07 (`createUsageLimit` and
 * `updateUsageLimit` with `limit: 0`), and in Convex's backend source at convex
 * 1.51.1, `crates/model/src/usage_limits/types.rs`.
 *
 * @category Errors
 */
export class InvalidUsageLimit extends Schema.TaggedError<InvalidUsageLimit>()(
  "InvalidUsageLimit",
  coded("InvalidUsageLimit"),
) {
  /**
   * Marks this value as an `InvalidUsageLimit` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidUsageLimitTypeId] = InvalidUsageLimitTypeId;

  /**
   * Returns `true` when the value is an `InvalidUsageLimit`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidUsageLimit {
    return Predicate.hasProperty(u, InvalidUsageLimitTypeId);
  }
}

const UsageLimitWarningNotSupportedTypeId =
  "~@confect/platform/PlatformError/UsageLimitWarningNotSupported";

/**
 * A 400 response with Convex's `UsageLimitWarningNotSupported` code: a
 * `warning` limit was requested on a development deployment, which sends no
 * usage emails.
 *
 * **Details**
 *
 * On a deployment client, `createUsageLimit` and `updateUsageLimit` can fail
 * with it. Observed on the live API on 2026-12-07 (`createUsageLimit` with
 * `limitType: "warning"` on a `dev` deployment), and in Convex's backend source
 * at convex 1.51.1, `crates/model/src/usage_limits/mod.rs`.
 *
 * @category Errors
 */
export class UsageLimitWarningNotSupported extends Schema.TaggedError<UsageLimitWarningNotSupported>()(
  "UsageLimitWarningNotSupported",
  coded("UsageLimitWarningNotSupported"),
) {
  /**
   * Marks this value as an `UsageLimitWarningNotSupported` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UsageLimitWarningNotSupportedTypeId] =
    UsageLimitWarningNotSupportedTypeId;

  /**
   * Returns `true` when the value is an `UsageLimitWarningNotSupported`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UsageLimitWarningNotSupported {
    return Predicate.hasProperty(u, UsageLimitWarningNotSupportedTypeId);
  }
}

const UsageLimitBelowCurrentUsageTypeId =
  "~@confect/platform/PlatformError/UsageLimitBelowCurrentUsage";

/**
 * A 400 response with Convex's `UsageLimitBelowCurrentUsage` code: the limit is
 * below what the deployment has already used in the current window.
 *
 * **Details**
 *
 * On a deployment client, `createUsageLimit` and `updateUsageLimit` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/usage_limits.rs`; not provoked live, which takes a
 * deployment with recorded usage.
 *
 * @category Errors
 */
export class UsageLimitBelowCurrentUsage extends Schema.TaggedError<UsageLimitBelowCurrentUsage>()(
  "UsageLimitBelowCurrentUsage",
  coded("UsageLimitBelowCurrentUsage"),
) {
  /**
   * Marks this value as an `UsageLimitBelowCurrentUsage` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UsageLimitBelowCurrentUsageTypeId] =
    UsageLimitBelowCurrentUsageTypeId;

  /**
   * Returns `true` when the value is an `UsageLimitBelowCurrentUsage`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UsageLimitBelowCurrentUsage {
    return Predicate.hasProperty(u, UsageLimitBelowCurrentUsageTypeId);
  }
}

const AuditLogsTooOldTypeId =
  "~@confect/platform/PlatformError/AuditLogsTooOld";

/**
 * A 403 response with Convex's `AuditLogsTooOld` code: `from` is earlier than
 * the plan keeps audit logs.
 *
 * **Details**
 *
 * On a deployment client, `listAuditLogEvents` can fail with it. Observed on
 * the live API on 2026-12-07 (the deployment client's `listAuditLogEvents` on a
 * free-plan deployment, which keeps none), and in Convex's backend source at
 * convex 1.51.1, `crates/application/src/lib.rs`.
 *
 * @category Errors
 */
export class AuditLogsTooOld extends Schema.TaggedError<AuditLogsTooOld>()(
  "AuditLogsTooOld",
  coded("AuditLogsTooOld"),
) {
  /**
   * Marks this value as an `AuditLogsTooOld` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AuditLogsTooOldTypeId] = AuditLogsTooOldTypeId;

  /**
   * Returns `true` when the value is an `AuditLogsTooOld`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is AuditLogsTooOld {
    return Predicate.hasProperty(u, AuditLogsTooOldTypeId);
  }
}

const LimitOutOfRangeTypeId =
  "~@confect/platform/PlatformError/LimitOutOfRange";

/**
 * A 400 response with Convex's `LimitOutOfRange` code: the page size is outside
 * the range the listing allows.
 *
 * **Details**
 *
 * On a deployment client, `listAuditLogEvents` and `listActiveSyncs` can fail
 * with it. Observed on the live API on 2026-12-07 (the deployment client's
 * `listAuditLogEvents` with `limit: 100000`), and in Convex's backend source at
 * convex 1.51.1, `crates/application/src/lib.rs`.
 *
 * @category Errors
 */
export class LimitOutOfRange extends Schema.TaggedError<LimitOutOfRange>()(
  "LimitOutOfRange",
  coded("LimitOutOfRange"),
) {
  /**
   * Marks this value as a `LimitOutOfRange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LimitOutOfRangeTypeId] = LimitOutOfRangeTypeId;

  /**
   * Returns `true` when the value is a `LimitOutOfRange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LimitOutOfRange {
    return Predicate.hasProperty(u, LimitOutOfRangeTypeId);
  }
}

const PauseDeploymentFailedTypeId =
  "~@confect/platform/PlatformError/PauseDeploymentFailed";

/**
 * A 400 response with Convex's `PauseDeploymentFailed` code: Convex has
 * disabled or suspended the deployment, so it can't be paused.
 *
 * **Details**
 *
 * On a deployment client, `pauseDeployment` can fail with it. From Convex's
 * backend source at convex 1.51.1,
 * `crates/local_backend/src/deployment_state.rs`; not provoked live, which
 * takes a deployment Convex has suspended.
 *
 * @category Errors
 */
export class PauseDeploymentFailed extends Schema.TaggedError<PauseDeploymentFailed>()(
  "PauseDeploymentFailed",
  coded("PauseDeploymentFailed"),
) {
  /**
   * Marks this value as a `PauseDeploymentFailed` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [PauseDeploymentFailedTypeId] = PauseDeploymentFailedTypeId;

  /**
   * Returns `true` when the value is a `PauseDeploymentFailed`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is PauseDeploymentFailed {
    return Predicate.hasProperty(u, PauseDeploymentFailedTypeId);
  }
}

const UnpauseDeploymentFailedTypeId =
  "~@confect/platform/PlatformError/UnpauseDeploymentFailed";

/**
 * A 400 response with Convex's `UnpauseDeploymentFailed` code: the deployment
 * isn't paused, or Convex has disabled or suspended it.
 *
 * **Details**
 *
 * On a deployment client, `unpauseDeployment` can fail with it. Observed on the
 * live API on 2026-12-07 (`unpauseDeployment` on a running deployment), and in
 * Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/deployment_state.rs`.
 *
 * @category Errors
 */
export class UnpauseDeploymentFailed extends Schema.TaggedError<UnpauseDeploymentFailed>()(
  "UnpauseDeploymentFailed",
  coded("UnpauseDeploymentFailed"),
) {
  /**
   * Marks this value as an `UnpauseDeploymentFailed` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnpauseDeploymentFailedTypeId] = UnpauseDeploymentFailedTypeId;

  /**
   * Returns `true` when the value is an `UnpauseDeploymentFailed`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnpauseDeploymentFailed {
    return Predicate.hasProperty(u, UnpauseDeploymentFailedTypeId);
  }
}

const LogStreamingNotEnabledTypeId =
  "~@confect/platform/PlatformError/LogStreamingNotEnabled";

/**
 * A 403 response with Convex's `LogStreamingNotEnabled` code: the plan doesn't
 * include log streaming.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration`, `updateIntegration`,
 * `deleteIntegration`, and `rotateWebhookSecret` can fail with it. Observed on
 * the live API on 2026-12-07 (`createIntegration` of a webhook and
 * `rotateWebhookSecret` on a free-plan deployment), and in Convex's backend
 * source at convex 1.51.1, `crates/model/src/backend_info/mod.rs`.
 *
 * @category Errors
 */
export class LogStreamingNotEnabled extends Schema.TaggedError<LogStreamingNotEnabled>()(
  "LogStreamingNotEnabled",
  coded("LogStreamingNotEnabled"),
) {
  /**
   * Marks this value as a `LogStreamingNotEnabled` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LogStreamingNotEnabledTypeId] = LogStreamingNotEnabledTypeId;

  /**
   * Returns `true` when the value is a `LogStreamingNotEnabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LogStreamingNotEnabled {
    return Predicate.hasProperty(u, LogStreamingNotEnabledTypeId);
  }
}

const StreamingExportNotEnabledTypeId =
  "~@confect/platform/PlatformError/StreamingExportNotEnabled";

/**
 * A 403 response with Convex's `StreamingExportNotEnabled` code: the plan
 * doesn't include streaming export, which data sync and S3 exports need.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration`, `updateIntegration`,
 * `deleteIntegration`, `syncData`, `listActiveSyncs`, and `getActiveSync` can
 * fail with it. Observed on the live API on 2026-12-07 (`syncData`,
 * `listActiveSyncs`, `getActiveSync`, and `createIntegration` of an S3 export
 * on a free-plan deployment), and in Convex's backend source at convex 1.51.1,
 * `crates/model/src/backend_info/mod.rs`.
 *
 * @category Errors
 */
export class StreamingExportNotEnabled extends Schema.TaggedError<StreamingExportNotEnabled>()(
  "StreamingExportNotEnabled",
  coded("StreamingExportNotEnabled"),
) {
  /**
   * Marks this value as a `StreamingExportNotEnabled` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [StreamingExportNotEnabledTypeId] = StreamingExportNotEnabledTypeId;

  /**
   * Returns `true` when the value is a `StreamingExportNotEnabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is StreamingExportNotEnabled {
    return Predicate.hasProperty(u, StreamingExportNotEnabledTypeId);
  }
}

const CustomAuditLogsInLogStreamsNotEnabledTypeId =
  "~@confect/platform/PlatformError/CustomAuditLogsInLogStreamsNotEnabled";

/**
 * A 403 response with Convex's `CustomAuditLogsInLogStreamsNotEnabled` code:
 * the plan doesn't allow a log stream to subscribe to the `custom_audit`
 * topic.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/model/src/backend_info/mod.rs`; not provoked live, which takes a plan
 * with log streaming.
 *
 * @category Errors
 */
export class CustomAuditLogsInLogStreamsNotEnabled extends Schema.TaggedError<CustomAuditLogsInLogStreamsNotEnabled>()(
  "CustomAuditLogsInLogStreamsNotEnabled",
  coded("CustomAuditLogsInLogStreamsNotEnabled"),
) {
  /**
   * Marks this value as a `CustomAuditLogsInLogStreamsNotEnabled` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [CustomAuditLogsInLogStreamsNotEnabledTypeId] =
    CustomAuditLogsInLogStreamsNotEnabledTypeId;

  /**
   * Returns `true` when the value is a `CustomAuditLogsInLogStreamsNotEnabled`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is CustomAuditLogsInLogStreamsNotEnabled {
    return Predicate.hasProperty(
      u,
      CustomAuditLogsInLogStreamsNotEnabledTypeId,
    );
  }
}

const LogStreamAlreadyExistsTypeId =
  "~@confect/platform/PlatformError/LogStreamAlreadyExists";

/**
 * A 409 response with Convex's `LogStreamAlreadyExists` code: the deployment
 * already has an integration of the same type.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * also reported by Alchemy's `@distilled.cloud/convex` from a Professional
 * team; not provoked live, which takes a plan with log streaming.
 *
 * @category Errors
 */
export class LogStreamAlreadyExists extends Schema.TaggedError<LogStreamAlreadyExists>()(
  "LogStreamAlreadyExists",
  coded("LogStreamAlreadyExists"),
) {
  /**
   * Marks this value as a `LogStreamAlreadyExists` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LogStreamAlreadyExistsTypeId] = LogStreamAlreadyExistsTypeId;

  /**
   * Returns `true` when the value is a `LogStreamAlreadyExists`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LogStreamAlreadyExists {
    return Predicate.hasProperty(u, LogStreamAlreadyExistsTypeId);
  }
}

const LogSinkQuotaExceededTypeId =
  "~@confect/platform/PlatformError/LogSinkQuotaExceeded";

/**
 * A 400 response with Convex's `LogSinkQuotaExceeded` code: the deployment
 * already has as many integrations as Convex allows.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/model/src/integrations/mod.rs`; not
 * provoked live, which takes a plan with log streaming.
 *
 * @category Errors
 */
export class LogSinkQuotaExceeded extends Schema.TaggedError<LogSinkQuotaExceeded>()(
  "LogSinkQuotaExceeded",
  coded("LogSinkQuotaExceeded"),
) {
  /**
   * Marks this value as a `LogSinkQuotaExceeded` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LogSinkQuotaExceededTypeId] = LogSinkQuotaExceededTypeId;

  /**
   * Returns `true` when the value is a `LogSinkQuotaExceeded`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LogSinkQuotaExceeded {
    return Predicate.hasProperty(u, LogSinkQuotaExceededTypeId);
  }
}

const InvalidLogStreamIdTypeId =
  "~@confect/platform/PlatformError/InvalidLogStreamId";

/**
 * A 400 response with Convex's `InvalidLogStreamId` code: the integration ID is
 * malformed.
 *
 * **Details**
 *
 * On a deployment client, `getIntegration`, `updateIntegration`,
 * `deleteIntegration`, and `rotateWebhookSecret` can fail with it. Observed on
 * the live API on 2026-12-07 (`getIntegration`, `updateIntegration`, and
 * `deleteIntegration` with the ID `nope`), and in Convex's backend source at
 * convex 1.51.1, `crates/application/src/integrations.rs`.
 *
 * @category Errors
 */
export class InvalidLogStreamId extends Schema.TaggedError<InvalidLogStreamId>()(
  "InvalidLogStreamId",
  coded("InvalidLogStreamId"),
) {
  /**
   * Marks this value as an `InvalidLogStreamId` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidLogStreamIdTypeId] = InvalidLogStreamIdTypeId;

  /**
   * Returns `true` when the value is an `InvalidLogStreamId`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidLogStreamId {
    return Predicate.hasProperty(u, InvalidLogStreamIdTypeId);
  }
}

const LogStreamDoesntExistTypeId =
  "~@confect/platform/PlatformError/LogStreamDoesntExist";

/**
 * A 404 response with Convex's `LogStreamDoesntExist` code: the deployment has
 * no integration with the given ID.
 *
 * **Details**
 *
 * On a deployment client, `getIntegration`, `updateIntegration`,
 * `deleteIntegration`, and `rotateWebhookSecret` can fail with it. Observed on
 * the live API on 2026-12-07 (`getIntegration` with a well-formed ID of another
 * kind of record), and in Convex's backend source at convex 1.51.1,
 * `crates/model/src/integrations/mod.rs`.
 *
 * @category Errors
 */
export class LogStreamDoesntExist extends Schema.TaggedError<LogStreamDoesntExist>()(
  "LogStreamDoesntExist",
  coded("LogStreamDoesntExist"),
) {
  /**
   * Marks this value as a `LogStreamDoesntExist` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LogStreamDoesntExistTypeId] = LogStreamDoesntExistTypeId;

  /**
   * Returns `true` when the value is a `LogStreamDoesntExist`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LogStreamDoesntExist {
    return Predicate.hasProperty(u, LogStreamDoesntExistTypeId);
  }
}

const UnsupportedLogStreamTypeTypeId =
  "~@confect/platform/PlatformError/UnsupportedLogStreamType";

/**
 * A 400 response with Convex's `UnsupportedLogStreamType` code: the integration
 * is of a type the integrations API doesn't expose.
 *
 * **Details**
 *
 * On a deployment client, `getIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/integrations.rs`; not provoked live, which takes a
 * plan with log streaming.
 *
 * @category Errors
 */
export class UnsupportedLogStreamType extends Schema.TaggedError<UnsupportedLogStreamType>()(
  "UnsupportedLogStreamType",
  coded("UnsupportedLogStreamType"),
) {
  /**
   * Marks this value as an `UnsupportedLogStreamType` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnsupportedLogStreamTypeTypeId] = UnsupportedLogStreamTypeTypeId;

  /**
   * Returns `true` when the value is an `UnsupportedLogStreamType`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnsupportedLogStreamType {
    return Predicate.hasProperty(u, UnsupportedLogStreamTypeTypeId);
  }
}

const LogStreamTypeMismatchTypeId =
  "~@confect/platform/PlatformError/LogStreamTypeMismatch";

/**
 * A 400 response with Convex's `LogStreamTypeMismatch` code: the update's
 * `logStreamType` differs from the type of the integration it names.
 *
 * **Details**
 *
 * On a deployment client, `updateIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * not provoked live, which takes a plan with log streaming.
 *
 * @category Errors
 */
export class LogStreamTypeMismatch extends Schema.TaggedError<LogStreamTypeMismatch>()(
  "LogStreamTypeMismatch",
  coded("LogStreamTypeMismatch"),
) {
  /**
   * Marks this value as a `LogStreamTypeMismatch` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [LogStreamTypeMismatchTypeId] = LogStreamTypeMismatchTypeId;

  /**
   * Returns `true` when the value is a `LogStreamTypeMismatch`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is LogStreamTypeMismatch {
    return Predicate.hasProperty(u, LogStreamTypeMismatchTypeId);
  }
}

const NoSecretToRotateTypeId =
  "~@confect/platform/PlatformError/NoSecretToRotate";

/**
 * A 400 response with Convex's `NoSecretToRotate` code: the integration isn't a
 * webhook, so it has no secret.
 *
 * **Details**
 *
 * On a deployment client, `rotateWebhookSecret` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * not provoked live, which takes a plan with log streaming.
 *
 * @category Errors
 */
export class NoSecretToRotate extends Schema.TaggedError<NoSecretToRotate>()(
  "NoSecretToRotate",
  coded("NoSecretToRotate"),
) {
  /**
   * Marks this value as a `NoSecretToRotate` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [NoSecretToRotateTypeId] = NoSecretToRotateTypeId;

  /**
   * Returns `true` when the value is a `NoSecretToRotate`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is NoSecretToRotate {
    return Predicate.hasProperty(u, NoSecretToRotateTypeId);
  }
}

const InvalidWebhookUrlTypeId =
  "~@confect/platform/PlatformError/InvalidWebhookUrl";

/**
 * A 400 response with Convex's `InvalidWebhookUrl` code: the webhook URL can't
 * be parsed.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/integrations.rs`; not provoked live, which takes a
 * plan with log streaming.
 *
 * @category Errors
 */
export class InvalidWebhookUrl extends Schema.TaggedError<InvalidWebhookUrl>()(
  "InvalidWebhookUrl",
  coded("InvalidWebhookUrl"),
) {
  /**
   * Marks this value as an `InvalidWebhookUrl` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidWebhookUrlTypeId] = InvalidWebhookUrlTypeId;

  /**
   * Returns `true` when the value is an `InvalidWebhookUrl`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidWebhookUrl {
    return Predicate.hasProperty(u, InvalidWebhookUrlTypeId);
  }
}

const InvalidAxiomIngestUrlTypeId =
  "~@confect/platform/PlatformError/InvalidAxiomIngestUrl";

/**
 * A 400 response with Convex's `InvalidAxiomIngestUrl` code: the Axiom ingest
 * URL isn't one Convex accepts.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/integrations.rs`; not provoked live, which takes a
 * plan with log streaming.
 *
 * @category Errors
 */
export class InvalidAxiomIngestUrl extends Schema.TaggedError<InvalidAxiomIngestUrl>()(
  "InvalidAxiomIngestUrl",
  coded("InvalidAxiomIngestUrl"),
) {
  /**
   * Marks this value as an `InvalidAxiomIngestUrl` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidAxiomIngestUrlTypeId] = InvalidAxiomIngestUrlTypeId;

  /**
   * Returns `true` when the value is an `InvalidAxiomIngestUrl`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidAxiomIngestUrl {
    return Predicate.hasProperty(u, InvalidAxiomIngestUrlTypeId);
  }
}

const InvalidSentryDsnTypeId =
  "~@confect/platform/PlatformError/InvalidSentryDsn";

/**
 * A 400 response with Convex's `InvalidSentryDsn` code: the Sentry DSN can't be
 * parsed.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/integrations.rs`; not provoked live, which takes a
 * plan with log streaming.
 *
 * @category Errors
 */
export class InvalidSentryDsn extends Schema.TaggedError<InvalidSentryDsn>()(
  "InvalidSentryDsn",
  coded("InvalidSentryDsn"),
) {
  /**
   * Marks this value as an `InvalidSentryDsn` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidSentryDsnTypeId] = InvalidSentryDsnTypeId;

  /**
   * Returns `true` when the value is an `InvalidSentryDsn`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidSentryDsn {
    return Predicate.hasProperty(u, InvalidSentryDsnTypeId);
  }
}

const InvalidPostHogHostTypeId =
  "~@confect/platform/PlatformError/InvalidPostHogHost";

/**
 * A 400 response with Convex's `InvalidPostHogHost` code: the PostHog host
 * isn't one Convex accepts.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/integrations.rs`; not provoked live, which takes a
 * plan with log streaming.
 *
 * @category Errors
 */
export class InvalidPostHogHost extends Schema.TaggedError<InvalidPostHogHost>()(
  "InvalidPostHogHost",
  coded("InvalidPostHogHost"),
) {
  /**
   * Marks this value as an `InvalidPostHogHost` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidPostHogHostTypeId] = InvalidPostHogHostTypeId;

  /**
   * Returns `true` when the value is an `InvalidPostHogHost`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidPostHogHost {
    return Predicate.hasProperty(u, InvalidPostHogHostTypeId);
  }
}

const FieldFiltersUnsupportedTypeId =
  "~@confect/platform/PlatformError/FieldFiltersUnsupported";

/**
 * A 400 response with Convex's `FieldFiltersUnsupported` code: an S3 export's
 * selection lists fields, and an S3 export writes whole documents.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` and `updateIntegration` can fail
 * with it. From Convex's backend source at convex 1.51.1,
 * `crates/local_backend/src/integrations.rs`; not provoked live, which takes a
 * plan with streaming export.
 *
 * @category Errors
 */
export class FieldFiltersUnsupported extends Schema.TaggedError<FieldFiltersUnsupported>()(
  "FieldFiltersUnsupported",
  coded("FieldFiltersUnsupported"),
) {
  /**
   * Marks this value as a `FieldFiltersUnsupported` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [FieldFiltersUnsupportedTypeId] = FieldFiltersUnsupportedTypeId;

  /**
   * Returns `true` when the value is a `FieldFiltersUnsupported`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is FieldFiltersUnsupported {
    return Predicate.hasProperty(u, FieldFiltersUnsupportedTypeId);
  }
}

const S3ExportDestinationChangedTypeId =
  "~@confect/platform/PlatformError/S3ExportDestinationChanged";

/**
 * A 400 response with Convex's `S3ExportDestinationChanged` code: the update
 * names a different bucket, region, or prefix, which an S3 export can't
 * change.
 *
 * **Details**
 *
 * On a deployment client, `updateIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * not provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class S3ExportDestinationChanged extends Schema.TaggedError<S3ExportDestinationChanged>()(
  "S3ExportDestinationChanged",
  coded("S3ExportDestinationChanged"),
) {
  /**
   * Marks this value as a `S3ExportDestinationChanged` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [S3ExportDestinationChangedTypeId] =
    S3ExportDestinationChangedTypeId;

  /**
   * Returns `true` when the value is a `S3ExportDestinationChanged`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is S3ExportDestinationChanged {
    return Predicate.hasProperty(u, S3ExportDestinationChangedTypeId);
  }
}

const InvalidS3BucketTypeId =
  "~@confect/platform/PlatformError/InvalidS3Bucket";

/**
 * A 400 response with Convex's `InvalidS3Bucket` code: the S3 bucket name isn't
 * a valid bucket name.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * not provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class InvalidS3Bucket extends Schema.TaggedError<InvalidS3Bucket>()(
  "InvalidS3Bucket",
  coded("InvalidS3Bucket"),
) {
  /**
   * Marks this value as an `InvalidS3Bucket` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidS3BucketTypeId] = InvalidS3BucketTypeId;

  /**
   * Returns `true` when the value is an `InvalidS3Bucket`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidS3Bucket {
    return Predicate.hasProperty(u, InvalidS3BucketTypeId);
  }
}

const InvalidS3RegionTypeId =
  "~@confect/platform/PlatformError/InvalidS3Region";

/**
 * A 400 response with Convex's `InvalidS3Region` code: the S3 region isn't
 * between 1 and 63 bytes long.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * not provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class InvalidS3Region extends Schema.TaggedError<InvalidS3Region>()(
  "InvalidS3Region",
  coded("InvalidS3Region"),
) {
  /**
   * Marks this value as an `InvalidS3Region` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidS3RegionTypeId] = InvalidS3RegionTypeId;

  /**
   * Returns `true` when the value is an `InvalidS3Region`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidS3Region {
    return Predicate.hasProperty(u, InvalidS3RegionTypeId);
  }
}

const InvalidS3PrefixTypeId =
  "~@confect/platform/PlatformError/InvalidS3Prefix";

/**
 * A 400 response with Convex's `InvalidS3Prefix` code: the S3 key prefix isn't
 * one Convex accepts.
 *
 * **Details**
 *
 * On a deployment client, `createIntegration` can fail with it. From Convex's
 * backend source at convex 1.51.1, `crates/local_backend/src/integrations.rs`;
 * not provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class InvalidS3Prefix extends Schema.TaggedError<InvalidS3Prefix>()(
  "InvalidS3Prefix",
  coded("InvalidS3Prefix"),
) {
  /**
   * Marks this value as an `InvalidS3Prefix` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidS3PrefixTypeId] = InvalidS3PrefixTypeId;

  /**
   * Returns `true` when the value is an `InvalidS3Prefix`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidS3Prefix {
    return Predicate.hasProperty(u, InvalidS3PrefixTypeId);
  }
}

const InvalidDataSyncCursorTypeId =
  "~@confect/platform/PlatformError/InvalidDataSyncCursor";

/**
 * A 400 response with Convex's `InvalidDataSyncCursor` code: the cursor isn't
 * one `syncData` returned for this deployment.
 *
 * **Details**
 *
 * On a deployment client, `syncData` can fail with it. From Convex's backend
 * source at convex 1.51.1, `crates/local_backend/src/streaming_export.rs`; not
 * provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class InvalidDataSyncCursor extends Schema.TaggedError<InvalidDataSyncCursor>()(
  "InvalidDataSyncCursor",
  coded("InvalidDataSyncCursor"),
) {
  /**
   * Marks this value as an `InvalidDataSyncCursor` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidDataSyncCursorTypeId] = InvalidDataSyncCursorTypeId;

  /**
   * Returns `true` when the value is an `InvalidDataSyncCursor`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidDataSyncCursor {
    return Predicate.hasProperty(u, InvalidDataSyncCursorTypeId);
  }
}

const InvalidDataSyncSelectionTypeId =
  "~@confect/platform/PlatformError/InvalidDataSyncSelection";

/**
 * A 400 response with Convex's `InvalidDataSyncSelection` code: the selection
 * names an invalid table or column, or excludes `_id`.
 *
 * **Details**
 *
 * On a deployment client, `syncData` can fail with it. From Convex's backend
 * source at convex 1.51.1, `crates/local_backend/src/streaming_export.rs`; not
 * provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class InvalidDataSyncSelection extends Schema.TaggedError<InvalidDataSyncSelection>()(
  "InvalidDataSyncSelection",
  coded("InvalidDataSyncSelection"),
) {
  /**
   * Marks this value as an `InvalidDataSyncSelection` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidDataSyncSelectionTypeId] = InvalidDataSyncSelectionTypeId;

  /**
   * Returns `true` when the value is an `InvalidDataSyncSelection`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is InvalidDataSyncSelection {
    return Predicate.hasProperty(u, InvalidDataSyncSelectionTypeId);
  }
}

const DataSyncCursorExpiredTypeId =
  "~@confect/platform/PlatformError/DataSyncCursorExpired";

/**
 * A 400 response with Convex's `DataSyncCursorExpired` code: the cursor is
 * older than the deployment retains data, so the sync must restart without a
 * cursor.
 *
 * **Details**
 *
 * On a deployment client, `syncData` can fail with it. From Convex's backend
 * source at convex 1.51.1, `crates/local_backend/src/streaming_export.rs`; not
 * provoked live, which takes a plan with streaming export.
 *
 * @category Errors
 */
export class DataSyncCursorExpired extends Schema.TaggedError<DataSyncCursorExpired>()(
  "DataSyncCursorExpired",
  coded("DataSyncCursorExpired"),
) {
  /**
   * Marks this value as a `DataSyncCursorExpired` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DataSyncCursorExpiredTypeId] = DataSyncCursorExpiredTypeId;

  /**
   * Returns `true` when the value is a `DataSyncCursorExpired`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DataSyncCursorExpired {
    return Predicate.hasProperty(u, DataSyncCursorExpiredTypeId);
  }
}

const DataSyncNotFoundTypeId =
  "~@confect/platform/PlatformError/DataSyncNotFound";

/**
 * A 404 response with Convex's `DataSyncNotFound` code: no active sync has the
 * given ID; a sync stays active for three days after its last page.
 *
 * **Details**
 *
 * On a deployment client, `getActiveSync` can fail with it. From Convex's
 * backend source at convex 1.51.1,
 * `crates/local_backend/src/streaming_export.rs`; not provoked live, which
 * takes a plan with streaming export.
 *
 * @category Errors
 */
export class DataSyncNotFound extends Schema.TaggedError<DataSyncNotFound>()(
  "DataSyncNotFound",
  coded("DataSyncNotFound"),
) {
  /**
   * Marks this value as a `DataSyncNotFound` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DataSyncNotFoundTypeId] = DataSyncNotFoundTypeId;

  /**
   * Returns `true` when the value is a `DataSyncNotFound`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/platform` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DataSyncNotFound {
    return Predicate.hasProperty(u, DataSyncNotFoundTypeId);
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
 * A code that the operation's signature names fails with that
 * {@link CodedError} instead. Convex has more codes than the client names, and
 * adds them without notice, so an unnamed code arrives here.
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
 * Failures that any single request of a platform client can produce, before the
 * client names the codes of the operation that sent it.
 *
 * @category Errors
 */
export type RequestFailure =
  | InvalidRequest
  | TransportError
  | ErrorResponse
  | InvalidResponse;

/**
 * Failures that every operation of a management client can produce: the request
 * failures, and the codes Convex's management API answers a credential with
 * before it looks at the operation.
 *
 * @category Errors
 */
export type ManagementRequestFailure =
  | RequestFailure
  | AccessTokenInvalid
  | MissingAccessToken
  | UnexpectedAuthHeaderFormat
  | NotAllowed
  | OperationNotPermitted;

/**
 * Failures that every operation of a deployment client can produce: the request
 * failures, and the codes a deployment answers a credential with before it
 * looks at the operation.
 *
 * @category Errors
 */
export type DeploymentRequestFailure =
  | RequestFailure
  | MalformedAccessToken
  | BadDeployKey
  | InvalidHeaderFailure
  | HeaderParseFailure
  | LegacyAdminKeyDisabled
  | LegacyAdminKeyObsolete
  | OperationNotPermitted;

/**
 * A response whose Convex error code the client names. Each has the code as its
 * `code` and, except `InvalidUsageLimitId`, as its tag.
 *
 * **Details**
 *
 * An operation fails with one of these only for a code it lists in its
 * signature. The same code from any other operation, and any code not named
 * here, stays on the status-named error in {@link ErrorResponse}, which carries
 * it as `code`.
 *
 * @category Errors
 */
export type CodedError =
  | TeamNotFound
  | ProjectNotFound
  | DeploymentNotFound
  | AccessTokenInvalid
  | MissingAccessToken
  | UnexpectedAuthHeaderFormat
  | NotAllowed
  | OperationNotPermitted
  | NotOAuthTeamToken
  | ServiceAccountCannotManageTeam
  | DeployKeyNotFound
  | PreviewDeployKeyNotFound
  | DeploymentAlreadyExists
  | DeploymentReferenceAlreadyExists
  | InvalidDeploymentReference
  | InvalidProjectTag
  | TooManyProjectTags
  | InvalidProjectName
  | InvalidSlug
  | SlugAlreadyTaken
  | InvalidDeploymentClass
  | InvalidDeploymentName
  | InvalidExpiresAt
  | InvalidIsDefault
  | IsDefaultRequired
  | NotALocalDeployment
  | InvalidAllowedOperations
  | VanityDomainsDisabled
  | CustomRolesNotEnabled
  | AuditLogsDisabled
  | InvalidCursor
  | InvalidPaginationLimit
  | EnvironmentVariableNameInvalid
  | EnvironmentVariableNameTooLong
  | EnvironmentVariableValueTooLarge
  | EnvironmentVariableValueIsPlaceholder
  | EnvVarNameForbidden
  | EnvVarLimitMet
  | EnvVarTotalSizeLimitMet
  | RequiredEnvironmentVariable
  | InvalidEnvironmentVariable
  | AuthConfigMissingEnvironmentVariable
  | MalformedAccessToken
  | BadDeployKey
  | InvalidHeaderFailure
  | HeaderParseFailure
  | LegacyAdminKeyDisabled
  | LegacyAdminKeyObsolete
  | UsageLimitNotFound
  | InvalidUsageLimitId
  | DuplicateUsageLimit
  | InvalidUsageLimit
  | UsageLimitWarningNotSupported
  | UsageLimitBelowCurrentUsage
  | AuditLogsTooOld
  | LimitOutOfRange
  | PauseDeploymentFailed
  | UnpauseDeploymentFailed
  | LogStreamingNotEnabled
  | StreamingExportNotEnabled
  | CustomAuditLogsInLogStreamsNotEnabled
  | LogStreamAlreadyExists
  | LogSinkQuotaExceeded
  | InvalidLogStreamId
  | LogStreamDoesntExist
  | UnsupportedLogStreamType
  | LogStreamTypeMismatch
  | NoSecretToRotate
  | InvalidWebhookUrl
  | InvalidAxiomIngestUrl
  | InvalidSentryDsn
  | InvalidPostHogHost
  | FieldFiltersUnsupported
  | S3ExportDestinationChanged
  | InvalidS3Bucket
  | InvalidS3Region
  | InvalidS3Prefix
  | InvalidDataSyncCursor
  | InvalidDataSyncSelection
  | DataSyncCursorExpired
  | DataSyncNotFound;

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
  | CodedError;
