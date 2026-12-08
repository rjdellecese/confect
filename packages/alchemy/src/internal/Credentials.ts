import { ManagementClient } from "@confect/platform";
import type { ManagementApi, PlatformError } from "@confect/platform";
import { lazyCredentials } from "alchemy/Auth/Resolve";
import { CredentialsUnavailable } from "alchemy/Auth/Resolve";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { CONVEX_AUTH_PROVIDER_NAME } from "../AuthProvider.js";
import type { ConvexResolvedCredentials } from "../AuthProvider.js";

/**
 * The management resources' access token, the management client that sends it,
 * and what Convex reports about it. Each is resolved when a resource first
 * needs it and cached after that, so a stack that manages no project,
 * deployment, or deploy key never needs a token.
 *
 * - `accessToken` fails with Alchemy's `CredentialsUnavailable` when no token
 *   resolves, or when the token is unreadable, empty, or contains whitespace,
 *   because a header value with a line break would be quoted in the transport's
 *   error.
 * - `managementClient` is the one management client for that token. A failed
 *   token resolution is not cached, so the next caller resolves it again.
 * - `tokenDetails` asks Convex which team or project the token belongs to. A
 *   failed request is not cached, so the next caller asks again.
 *
 * @internal
 */
export class Credentials extends Context.Service<
  Credentials,
  {
    readonly accessToken: Effect.Effect<
      Redacted.Redacted<string>,
      CredentialsUnavailable
    >;
    readonly managementClient: Effect.Effect<
      ManagementClient.Service,
      CredentialsUnavailable
    >;
    readonly tokenDetails: Effect.Effect<
      ManagementApi.PlatformTokenDetailsResponse,
      | CredentialsUnavailable
      | PlatformError.ManagementRequestFailure
      | PlatformError.NotOAuthTeamToken
    >;
  }
>()("@confect/alchemy/internal/Credentials") {}

const unusableAccessToken = (problem: string) =>
  CredentialsUnavailable.make({
    provider: CONVEX_AUTH_PROVIDER_NAME,
    message: `The Convex access token ${problem}`,
  });

const readUsableAccessToken = (accessToken: Redacted.Redacted<string>) =>
  Result.try({
    try: () => Redacted.value(accessToken),
    catch: () => unusableAccessToken("can no longer be read"),
  }).pipe(
    Result.filterOrFail(String.isNonEmpty, () =>
      unusableAccessToken("is empty"),
    ),
    Result.filterOrFail(
      (accessTokenValue) => !/[\s\0]/u.test(accessTokenValue),
      () => unusableAccessToken("contains whitespace"),
    ),
    Result.map(() => accessToken),
  );

/**
 * Caches the first success of `effect`. A failure is not cached, so the next
 * caller runs `effect` again.
 */
const cacheSuccess = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.cachedWithTTL(effect, (exit: Exit.Exit<A, E>) =>
    Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
  );

/**
 * Builds {@link Credentials} from an access token resolution, asking Convex
 * about the token through the `HttpClient` in context.
 *
 * @internal
 */
export const make = Effect.fn(function* (
  resolveAccessToken: Effect.Effect<
    Redacted.Redacted<string>,
    CredentialsUnavailable
  >,
) {
  const httpClient = yield* HttpClient.HttpClient;
  const accessToken = resolveAccessToken.pipe(
    Effect.flatMap((resolvedAccessToken) =>
      resolvedAccessToken.pipe(readUsableAccessToken, Effect.fromResult),
    ),
  );
  const managementClient = yield* accessToken.pipe(
    Effect.flatMap((usableAccessToken) =>
      ManagementClient.make(usableAccessToken),
    ),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    cacheSuccess,
  );
  const tokenDetails = yield* managementClient.pipe(
    Effect.flatMap(
      (cachedManagementClient) => cachedManagementClient.getTokenDetails,
    ),
    cacheSuccess,
  );
  return Credentials.of({ accessToken, managementClient, tokenDetails });
});

/**
 * Layer that builds {@link Credentials} from an access token resolution.
 *
 * @internal
 */
export const layer = (
  resolveAccessToken: Effect.Effect<
    Redacted.Redacted<string>,
    CredentialsUnavailable
  >,
) => make(resolveAccessToken).pipe(Layer.effect(Credentials));

/**
 * Layer that resolves {@link Credentials} through the Convex auth provider.
 *
 * @internal
 */
export const fromAuthProvider = Layer.effect(
  Credentials,
  lazyCredentials<ConvexResolvedCredentials>()(
    CONVEX_AUTH_PROVIDER_NAME,
    (resolvedCredentials) => resolvedCredentials.accessToken,
  ).pipe(Effect.flatMap(make)),
);
