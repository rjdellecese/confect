import type { Auth as ConvexAuth, UserIdentity } from "convex/server";
import * as Context from "effect/Context";
import { flow } from "effect/Function";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";

type UserIdentityEffect = Effect.Effect<UserIdentity, NoUserIdentityFoundError>;

const fromUserIdentity = (userIdentity: UserIdentityEffect) => ({
  /**
   * Effect that reads the caller's Convex identity. Yield `auth.userIdentity`
   * without calling it.
   *
   * **Gotchas**
   *
   * An unauthenticated invocation fails with {@link NoUserIdentityFoundError}
   * rather than returning `null`. An unexpected Convex failure is a defect.
   *
   * @category Authentication
   */
  userIdentity,
  /**
   * Effect that reads the caller's Convex identity.
   *
   * @deprecated Use `userIdentity`, the same Effect.
   *
   * @category Authentication
   */
  getUserIdentity: userIdentity,
});

const make = (auth: ConvexAuth) =>
  fromUserIdentity(
    Effect.promise(() => auth.getUserIdentity()).pipe(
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
  );

/**
 * Tag for the current invocation's authentication service. Yield the
 * application's generated `Auth` tag in a query, mutation, action, or HTTP
 * handler to access `userIdentity`.
 *
 * @category Tags
 */
export class Auth extends Context.Service<
  Auth,
  ReturnType<typeof fromUserIdentity>
>()("@confect/server/Auth") {
  /**
   * Creates an `Auth` service that reads the caller's identity with the given
   * Effect.
   *
   * **When to use**
   *
   * Use to provide `Auth` yourself, such as in a test or a script that runs a
   * handler outside Convex.
   *
   * **Details**
   *
   * Provide `userIdentity`, and the service derives the deprecated
   * `getUserIdentity` from it. A service written before the rename, which
   * provides only `getUserIdentity`, is still accepted, and `userIdentity` is
   * derived from it. A service that provides both keeps both.
   *
   * **Gotchas**
   *
   * - A service built without `of`, such as a `Layer.mock(Auth)` double, does not
   *   derive either name, and reading a name it lacks dies with an
   *   `UnimplementedError`. Build its value with `of`.
   * - The two names hold separate values when both are given, so overriding one
   *   name of an existing service, as in `Auth.of({ ...auth, userIdentity })`,
   *   leaves the other unchanged. Set both names, or build the service from
   *   `userIdentity` alone.
   *
   * **Example** (Providing a signed-in caller)
   *
   * ```ts
   * import * as Effect from "effect/Effect";
   * import * as Layer from "effect/Layer";
   * import { Auth } from "confect/_generated/services";
   *
   * const SignedIn = Layer.succeed(
   *   Auth,
   *   Auth.of({
   *     userIdentity: Effect.succeed({
   *       subject: "user-1",
   *       issuer: "https://auth.example.com",
   *       tokenIdentifier: "https://auth.example.com|user-1",
   *     }),
   *   }),
   * );
   * ```
   *
   * @category Constructors
   */
  static override of(
    this: void,
    service:
      | {
          readonly userIdentity: UserIdentityEffect;
          /**
           * @deprecated Provide `userIdentity` instead.
           */
          readonly getUserIdentity?: UserIdentityEffect | undefined;
        }
      | {
          readonly userIdentity?: undefined;
          /**
           * @deprecated Provide `userIdentity` instead.
           */
          readonly getUserIdentity: UserIdentityEffect;
        },
  ): Auth["Service"] {
    return service.userIdentity === undefined
      ? fromUserIdentity(service.getUserIdentity)
      : {
          userIdentity: service.userIdentity,
          getUserIdentity: service.getUserIdentity ?? service.userIdentity,
        };
  }
}

/**
 * @internal
 */
export const layer = (auth: ConvexAuth) => Layer.succeed(Auth, make(auth));

const NoUserIdentityFoundErrorTypeId =
  "~@confect/server/Auth/NoUserIdentityFoundError";

/**
 * Tagged failure of `userIdentity` when the caller is unauthenticated. Match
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
