import * as Schema from "effect/Schema";

const operation = {
  /**
   * The client operation that failed, such as `"getProject"`.
   *
   * @category Errors
   */
  operation: Schema.String,
};
const response = {
  ...operation,
  /**
   * The HTTP status code of the response.
   *
   * @category Errors
   */
  status: Schema.Int,
};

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
export class InvalidRequest extends Schema.TaggedError<
  InvalidRequest,
  { readonly brand: unique symbol }
>()("InvalidRequest", operation) {}

/**
 * A request whose `fetch` call rejected before a response arrived, for example
 * because of a network or TLS failure.
 *
 * **Gotchas**
 *
 * Convex may still have received the request. Check the resource before
 * repeating an operation that changes it.
 *
 * @category Errors
 */
export class TransportError extends Schema.TaggedError<
  TransportError,
  { readonly brand: unique symbol }
>()("TransportError", operation) {}

/**
 * A response with a non-success status that the operation has no more specific
 * error for. Inspect `status` to decide how to recover.
 *
 * **Details**
 *
 * The clients do not follow redirects, so a redirect is reported with its 3xx
 * status. The response body is discarded: the pinned Convex API contracts do
 * not specify an error body format.
 *
 * @category Errors
 */
export class HttpError extends Schema.TaggedError<
  HttpError,
  { readonly brand: unique symbol }
>()("HttpError", response) {}

/**
 * A response with a success status whose body does not match the operation's
 * response schema from the pinned `@convex-dev/platform` release.
 *
 * **Gotchas**
 *
 * Convex accepted the request, so an operation that changes a resource has
 * already taken effect.
 *
 * @category Errors
 */
export class InvalidResponse extends Schema.TaggedError<
  InvalidResponse,
  { readonly brand: unique symbol }
>()("InvalidResponse", response) {}

/**
 * A cursor stream that stopped because a page promised more results without a
 * usable next cursor: the cursor was missing, empty, or one the stream had
 * already followed.
 *
 * @category Errors
 */
export class InvalidPagination extends Schema.TaggedError<
  InvalidPagination,
  { readonly brand: unique symbol }
>()("InvalidPagination", operation) {}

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
export class InvalidTeamConfiguration extends Schema.TaggedError<
  InvalidTeamConfiguration,
  { readonly brand: unique symbol }
>()("InvalidTeamConfiguration", {
  operation: Schema.Literal("createTeam"),
  status: Schema.Literal(400),
}) {}

/**
 * The 403 response of `createTeam`, which Convex documents for a caller that is
 * not authorized to create teams. Convex reserves team creation for
 * integrations it has approved.
 *
 * @category Errors
 */
export class TeamCreationForbidden extends Schema.TaggedError<
  TeamCreationForbidden,
  { readonly brand: unique symbol }
>()("TeamCreationForbidden", {
  operation: Schema.Literal("createTeam"),
  status: Schema.Literal(403),
}) {}

/**
 * The 403 response of `createTeamAccessToken`, which Convex documents for a
 * caller that is not authorized to create team access tokens.
 *
 * @category Errors
 */
export class TeamAccessTokenForbidden extends Schema.TaggedError<
  TeamAccessTokenForbidden,
  { readonly brand: unique symbol }
>()("TeamAccessTokenForbidden", {
  operation: Schema.Literal("createTeamAccessToken"),
  status: Schema.Literal(403),
}) {}

/**
 * Failures that any single request of a platform client can produce.
 *
 * @category Errors
 */
export type RequestFailure =
  | InvalidRequest
  | TransportError
  | HttpError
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
  | TeamAccessTokenForbidden;
