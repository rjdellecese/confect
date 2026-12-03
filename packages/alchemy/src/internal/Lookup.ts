import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type { ConvexClientError, ConvexNotFound } from "../ConvexClient.js";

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
  Inaccessible: { readonly error: ConvexNotFound };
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
 * `deletedCodes` confirms succeeds, and any other 404 fails.
 *
 * @internal
 */
export const unlessDeleted = (
  request: Effect.Effect<unknown, ConvexClientError>,
  deletedCodes: ReadonlyArray<string>,
) =>
  lookup(request, deletedCodes).pipe(
    Effect.flatMap((result) =>
      result._tag === "Inaccessible" ? Effect.fail(result.error) : Effect.void,
    ),
  );

/**
 * Runs a request and turns a 404 into a {@link Lookup}. A 404 is `Missing` only
 * when Convex's code is one of `deletedCodes`; any other 404 is
 * `Inaccessible`.
 *
 * @internal
 */
export const lookup = <A>(
  request: Effect.Effect<A, ConvexClientError>,
  deletedCodes: ReadonlyArray<string>,
) =>
  request.pipe(
    Effect.map((value): Lookup<A> => Lookup.Found({ value })),
    Effect.catchTag("ConvexNotFound", (error) =>
      Effect.succeed<Lookup<A>>(
        error.convexCode !== undefined &&
          deletedCodes.includes(error.convexCode)
          ? Lookup.Missing()
          : Lookup.Inaccessible({ error }),
      ),
    ),
  );
