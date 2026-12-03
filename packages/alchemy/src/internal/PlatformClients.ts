import type {
  DeploymentClient,
  ManagementClient,
  PlatformError,
  TeamId,
} from "@confect/platform";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type {
  ConvexClient,
  EnvironmentVariableChanges,
} from "../ConvexClient.js";

type Service = typeof ConvexClient.Service;
const failure = {
  operation: Schema.String,
  status: Schema.optionalKey(Schema.Int),
  code: Schema.Literals([
    "HttpError",
    "TransportError",
    "InvalidResponse",
    "InvalidRequest",
    "InvalidPagination",
    "InvalidConfiguration",
  ]),
};
/**
 * A failed {@link ConvexClient} operation that is neither a missing resource
 * nor a conflict.
 *
 * **Details**
 *
 * `code` is `"HttpError"` for a non-success response, whose `status` is then
 * present, and `"InvalidConfiguration"` when no access token is configured.
 * Otherwise it is the tag of the underlying `@confect/platform` error. The
 * error carries no server message.
 *
 * @category Errors
 */
export class ConvexApiError extends Schema.TaggedError<
  ConvexApiError,
  { readonly brand: unique symbol }
>()("ConvexApiError", failure) {
  override get message() {
    return `${this.operation} failed: ${this.code}${this.status === undefined ? "" : ` (${this.status})`}`;
  }
}
/**
 * A {@link ConvexClient} operation that Convex answered with status 404, which
 * the providers treat as a missing resource.
 *
 * @category Errors
 */
export class ConvexNotFound extends Schema.TaggedError<
  ConvexNotFound,
  { readonly brand: unique symbol }
>()("ConvexNotFound", failure) {
  override get message() {
    return `${this.operation} failed: ${this.code}${this.status === undefined ? "" : ` (${this.status})`}`;
  }
}
/**
 * A {@link ConvexClient} operation that Convex answered with status 409, which
 * the providers treat as a conflict.
 *
 * @category Errors
 */
export class ConvexConflict extends Schema.TaggedError<
  ConvexConflict,
  { readonly brand: unique symbol }
>()("ConvexConflict", failure) {
  override get message() {
    return `${this.operation} failed: ${this.code}${this.status === undefined ? "" : ` (${this.status})`}`;
  }
}
/**
 * Every failure a {@link ConvexClient} operation can produce.
 *
 * @category Errors
 */
export type ConvexClientError =
  | ConvexApiError
  | ConvexNotFound
  | ConvexConflict;

/**
 * @internal
 */
export const apiFailure = (
  operation: keyof Service,
  error: PlatformError.RequestFailure | PlatformError.InvalidPagination,
): ConvexClientError => {
  const fields =
    "status" in error
      ? { operation, code: "HttpError" as const, status: error.status }
      : { operation, code: error._tag };
  return Match.value(error).pipe(
    Match.tag("NotFound", () => ConvexNotFound.make(fields)),
    Match.tag("Conflict", () => ConvexConflict.make(fields)),
    Match.orElse(() => ConvexApiError.make(fields)),
  );
};

/**
 * @internal
 */
export class PlatformClients extends Context.Service<
  PlatformClients,
  {
    readonly facade: Service;
    readonly management: (
      operation: keyof Service,
    ) => Effect.Effect<ManagementClient.Service, ConvexApiError>;
    readonly deployment: (
      operation: keyof Service,
      url: string,
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<DeploymentClient.Service, ConvexApiError>;
  }
>()("@confect/alchemy/internal/PlatformClients") {}

/**
 * @internal
 */
export const forFacade = (facade: Service) =>
  Effect.serviceOption(PlatformClients).pipe(
    Effect.map((access) =>
      Option.isSome(access) && access.value.facade === facade
        ? access.value
        : undefined,
    ),
  );

/**
 * @internal
 */
export const streamProjects = (
  acquire: Effect.Effect<ManagementClient.Service, ConvexApiError>,
  teamId: TeamId.TeamId,
) =>
  acquire.pipe(
    Effect.map((client) =>
      client
        .streamProjects(teamId)
        .pipe(Stream.mapError((error) => apiFailure("listProjects", error))),
    ),
    Stream.unwrap,
  );

/**
 * @internal
 */
export const environment = (client: DeploymentClient.Service) => ({
  list: client.listEnvironmentVariables.pipe(
    Effect.mapBoth({
      onSuccess: (r) => r.environmentVariables,
      onFailure: (error) => apiFailure("listEnvironmentVariables", error),
    }),
  ),
  update: (changes: EnvironmentVariableChanges) =>
    client
      .updateEnvironmentVariables(changes)
      .pipe(
        Effect.mapError((error) =>
          apiFailure("updateEnvironmentVariables", error),
        ),
      ),
});
