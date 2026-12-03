import type { Auth as ConvexAuth } from "convex/server";
import * as Context from "effect/Context";
import { flow } from "effect/Function";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import type * as DatabaseSchema from "./DatabaseSchema";

const make = (auth: ConvexAuth) => ({
  /**
   * Effect that reads the caller's Convex identity. Yield
   * `auth.getUserIdentity` without calling it.
   *
   * **Gotchas**
   *
   * An unauthenticated invocation fails with {@link NoUserIdentityFoundError}
   * rather than returning `null`. An unexpected Convex failure is a defect.
   *
   * @category Authentication
   */
  getUserIdentity: Effect.promise(() => auth.getUserIdentity()).pipe(
    Effect.andThen(
      flow(
        Option.fromNullishOr,
        Option.match({
          onNone: () => Effect.fail(NoUserIdentityFoundError.make()),
          onSome: Effect.succeed,
        }),
      ),
    ),
  ),
});

/**
 * Tag for the current invocation's authentication service. Yield the
 * application's generated `Auth` tag in a query, mutation, action, or HTTP
 * handler to access `getUserIdentity`. Components do not receive this service;
 * pass any identity information they need as function arguments.
 *
 * @category Tags
 */
export class Auth extends Context.Service<Auth, ReturnType<typeof make>>()(
  "@confect/server/Auth",
) {}

/**
 * @internal
 */
export const layer = (auth: ConvexAuth) => Layer.succeed(Auth, make(auth));

const NoUserIdentityFoundErrorTypeId =
  "~@confect/server/Auth/NoUserIdentityFoundError";

/**
 * Selects the generated `Auth` requirement for application handlers only.
 *
 * @internal
 */
export type ForTarget<Target extends DatabaseSchema.Target> =
  Target["kind"] extends "app" ? Auth : never;

/**
 * Provides the generated `Auth` tag only for application invocations.
 *
 * @internal
 */
export const layerForTarget = <Target extends DatabaseSchema.Target>(
  target: Target,
  auth: ConvexAuth,
): Layer.Layer<ForTarget<Target>> =>
  Match.value(target.kind).pipe(
    Match.when("app", () => layer(auth)),
    Match.when("component", () => Layer.empty),
    Match.exhaustive,
  ) as Layer.Layer<ForTarget<Target>>;

/**
 * Tagged failure of `getUserIdentity` when the caller is unauthenticated. Match
 * `NoUserIdentityFoundError` to handle a missing identity; the error carries no
 * additional payload.
 *
 * @category Errors
 */
export class NoUserIdentityFoundError extends Schema.TaggedError<NoUserIdentityFoundError>()(
  "NoUserIdentityFoundError",
  {},
) {
  /**
   * Marks this value as a missing user identity error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [NoUserIdentityFoundErrorTypeId] = NoUserIdentityFoundErrorTypeId;

  /**
   * Returns `true` when the value is a `NoUserIdentityFoundError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/server` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is NoUserIdentityFoundError {
    return Predicate.hasProperty(u, NoUserIdentityFoundErrorTypeId);
  }

  /**
   * Returns a message describing the missing identity without exposing
   * authentication data.
   *
   * @category Getters
   */
  override get message(): string {
    return "No user identity found";
  }
}
