import type { PlatformError } from "@confect/platform";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";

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
  Inaccessible: { readonly notFoundError: PlatformError.NotFound };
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
export const runDeletionRequest = (
  deletionRequest: Effect.Effect<unknown, PlatformError.RequestFailure>,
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
export const runLookupRequest = <A>(
  convexRequest: Effect.Effect<A, PlatformError.RequestFailure>,
  deletionConfirmingCodes: ReadonlyArray<string>,
) =>
  convexRequest.pipe(
    Effect.map((response): Lookup<A> => Lookup.Found({ value: response })),
    Effect.catchTag("NotFound", (notFoundError) =>
      Effect.succeed<Lookup<A>>(
        notFoundError.code !== undefined &&
          deletionConfirmingCodes.includes(notFoundError.code)
          ? Lookup.Missing()
          : Lookup.Inaccessible({ notFoundError }),
      ),
    ),
  );
