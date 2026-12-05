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
import { CONVEX_AUTH_PROVIDER_NAME } from "../AuthProvider.js";
import type { ConvexResolvedCredentials } from "../AuthProvider.js";

/**
 * The management resources' access token and what Convex reports about it, both
 * resolved when a resource first needs them and cached after that.
 *
 * - `accessToken` fails with Alchemy's `CredentialsUnavailable` when no token
 *   resolves, or when the token is empty, unreadable, or contains whitespace,
 *   because a header value with a line break would be quoted in the transport's
 *   error.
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
    readonly tokenDetails: Effect.Effect<
      ManagementApi.PlatformTokenDetailsResponse,
      CredentialsUnavailable | PlatformError.RequestFailure
    >;
  }
>()("@confect/alchemy/internal/Credentials") {}

const unusableAccessToken = () =>
  CredentialsUnavailable.make({
    provider: CONVEX_AUTH_PROVIDER_NAME,
    message: "The Convex access token is empty or contains whitespace",
  });

const readUsableAccessToken = (accessToken: Redacted.Redacted<string>) =>
  Result.try({
    try: () => Redacted.value(accessToken),
    catch: unusableAccessToken,
  }).pipe(
    Result.filterOrFail(
      (accessTokenValue) =>
        accessTokenValue.length > 0 && !/[\s\0]/u.test(accessTokenValue),
      unusableAccessToken,
    ),
    Result.map(() => accessToken),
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
  const tokenDetails = yield* accessToken.pipe(
    Effect.flatMap((usableAccessToken) =>
      ManagementClient.make(usableAccessToken),
    ),
    Effect.flatMap((managementClient) => managementClient.getTokenDetails),
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.cachedWithTTL(
      (
        tokenDetailsExit: Exit.Exit<
          ManagementApi.PlatformTokenDetailsResponse,
          CredentialsUnavailable | PlatformError.RequestFailure
        >,
      ) =>
        Exit.isSuccess(tokenDetailsExit) ? Duration.infinity : Duration.zero,
    ),
  );
  return Credentials.of({ accessToken, tokenDetails });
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
) => Layer.effect(Credentials, make(resolveAccessToken));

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
