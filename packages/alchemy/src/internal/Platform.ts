import { DeploymentClient, ManagementClient } from "@confect/platform";
import type { CredentialsUnavailable } from "alchemy/Auth/Resolve";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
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
 * - `makeManagementClient` resolves the access token through {@link Credentials}
 *   the first time it runs, so only management operations need one. Unavailable
 *   or unusable credentials fail as Alchemy's `CredentialsUnavailable` before
 *   anything is sent.
 * - `tokenDetails` reports the team or project the access token belongs to,
 *   asking Convex once.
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
  readonly tokenDetails: Credentials["Service"]["tokenDetails"];
}

/**
 * Effect that captures the provider's `HttpClient` and access token
 * credentials.
 *
 * @internal
 */
export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const credentials = yield* Credentials;
  const makeManagementClient = credentials.accessToken.pipe(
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
  return {
    makeManagementClient,
    makeDeploymentClient,
    tokenDetails: credentials.tokenDetails,
  } satisfies Platform;
});
