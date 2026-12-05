import { DeploymentClient, ManagementClient } from "@confect/platform";
import { CredentialsUnavailable } from "alchemy/Auth/Resolve";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { CONVEX_AUTH_PROVIDER_NAME } from "../AuthProvider.js";
import type { InvalidTarget } from "../Errors.js";
import { Credentials } from "./Credentials.js";
import {
  normalizeConvexCloudUrl,
  normalizeSelfHostedUrl,
  readTargetCredential,
} from "./Target.js";
import type { AuthorizedTarget } from "./Target.js";

/**
 * The Convex API clients that the resource providers use.
 *
 * - `makeManagementClient` resolves the access token through the Convex auth
 *   provider the first time it runs, so only management operations need one.
 *   Unavailable credentials, or a token that is empty, unreadable, or contains
 *   whitespace, fail as Alchemy's `CredentialsUnavailable` before anything is
 *   sent, because a header value with a line break would be quoted in the
 *   transport's error.
 * - `makeDeploymentClient` checks again that a cloud target's URL is a Convex
 *   cloud origin, or that a self-hosted target's URL is usable, and that the
 *   credential is still usable, failing with `InvalidTarget` before anything is
 *   sent.
 */
interface Platform {
  readonly makeManagementClient: Effect.Effect<
    ManagementClient.Service,
    CredentialsUnavailable
  >;
  readonly makeDeploymentClient: (
    authorizedTarget: AuthorizedTarget,
  ) => Effect.Effect<DeploymentClient.Service, InvalidTarget>;
}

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
 * Effect that captures the provider's `HttpClient` and access token
 * credentials.
 *
 * @internal
 */
export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const credentials = yield* Credentials;
  const makeManagementClient = credentials.pipe(
    Effect.flatMap(({ accessToken }) =>
      accessToken.pipe(readUsableAccessToken, Effect.fromResult),
    ),
    Effect.flatMap((accessToken) => ManagementClient.make(accessToken)),
    Effect.provideService(HttpClient.HttpClient, httpClient),
  );
  const makeDeploymentClient = (authorizedTarget: AuthorizedTarget) =>
    Effect.gen(function* () {
      const deploymentUrl = yield* Effect.fromResult(
        authorizedTarget.kind === "cloud"
          ? normalizeConvexCloudUrl(authorizedTarget.url)
          : normalizeSelfHostedUrl(authorizedTarget.url),
      );
      yield* Effect.fromResult(readTargetCredential(authorizedTarget));
      return yield* DeploymentClient.make(
        deploymentUrl,
        authorizedTarget.credential,
      ).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
    });
  return { makeManagementClient, makeDeploymentClient } satisfies Platform;
});
