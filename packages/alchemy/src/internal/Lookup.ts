import { PlatformError } from "@confect/platform";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schedule from "effect/Schedule";

/**
 * A 404 response from one of the operations the resources send: either Convex's
 * code names what is missing, or the response carries no code the operation
 * names.
 *
 * @internal
 */
export type NotFoundResponse =
  | PlatformError.NotFound
  | PlatformError.TeamNotFound
  | PlatformError.ProjectNotFound
  | PlatformError.DeploymentNotFound
  | PlatformError.DeployKeyNotFound;

/**
 * Returns `true` when a request failed with a {@link NotFoundResponse}.
 *
 * @internal
 */
export const isNotFoundResponse = <E>(
  error: E,
): error is Extract<E, NotFoundResponse> =>
  PlatformError.NotFound.is(error) ||
  PlatformError.TeamNotFound.is(error) ||
  PlatformError.ProjectNotFound.is(error) ||
  PlatformError.DeploymentNotFound.is(error) ||
  PlatformError.DeployKeyNotFound.is(error);

/**
 * What Convex said about a resource the stack asked for.
 *
 * - `Found`: Convex returned it.
 * - `Missing`: Convex confirmed that it does not exist, for example with
 *   `ProjectNotFound`. Only a confirmed absence lets a resource be recreated.
 * - `Inaccessible`: Convex answered 404 without saying the resource is gone. It
 *   answers the same way for a resource that belongs to a team the access token
 *   cannot see, so the resource may still exist.
 *
 * @internal
 */
export type Lookup<A> = Data.TaggedEnum<{
  Found: { readonly value: A };
  Missing: Record<never, never>;
  Inaccessible: { readonly notFoundError: NotFoundResponse };
}>;

interface LookupDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Lookup<this["A"]>;
}

/**
 * Constructors and an exhaustive `$match` for {@link Lookup}.
 *
 * @internal
 */
export const Lookup = Data.taggedEnum<LookupDefinition>();

/**
 * Runs a request whose 404 is expected once the resource is gone. A 404 that
 * `deletionConfirmingCodes` confirms succeeds, and any other 404 fails.
 *
 * @internal
 */
export const runDeletionRequest = <E>(
  deletionRequest: Effect.Effect<unknown, E>,
  deletionConfirmingCodes: ReadonlyArray<string>,
) =>
  runLookupRequest(deletionRequest, deletionConfirmingCodes).pipe(
    Effect.flatMap((requestLookup) =>
      Match.valueTags(requestLookup, {
        Found: () => Effect.void,
        Missing: () => Effect.void,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
      }),
    ),
  );

/**
 * Runs a request and turns a 404 into a {@link Lookup}. A 404 is `Missing` only
 * when Convex's code is one of `deletionConfirmingCodes`; any other 404 is
 * `Inaccessible`.
 *
 * @internal
 */
export const runLookupRequest = <A, E>(
  convexRequest: Effect.Effect<A, E>,
  deletionConfirmingCodes: ReadonlyArray<string>,
) =>
  convexRequest.pipe(
    Effect.map((response): Lookup<A> => Lookup.Found({ value: response })),
    Effect.catchIf(isNotFoundResponse, (notFoundError) =>
      Effect.succeed<Lookup<A>>(
        notFoundError.code !== undefined &&
          deletionConfirmingCodes.includes(notFoundError.code)
          ? Lookup.Missing()
          : Lookup.Inaccessible({ notFoundError }),
      ),
    ),
  );

/**
 * Runs the request that unsets a removed resource's environment variables,
 * treating a deployment that no longer exists as already unset.
 *
 * For about half a minute after Convex deletes a deployment, its API answers
 * 404 but now and then answers 503 for a few seconds. The platform client's own
 * two retries can all land in such a spell, so a 503 is retried for several
 * more seconds before the request fails with it.
 *
 * @internal
 */
export const runUnsetRequest = <A, E, R>(
  unsetRequest: Effect.Effect<A, E, R>,
) =>
  unsetRequest.pipe(
    Effect.retry({
      while: (unsetFailure) =>
        PlatformError.ServiceUnavailable.is(unsetFailure),
      times: 5,
      schedule: Schedule.exponential("250 millis"),
    }),
    Effect.catchIf(isNotFoundResponse, () => Effect.void),
  );
