import { DeploymentClient, ManagementClient } from "@confect/platform";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { InvalidTarget } from "../Errors.js";
import { normalizeConvexCloudUrl, readUsableDeployKey } from "./Target.js";

const accessTokenConfig = Config.schema(
  Schema.Redacted(Schema.String.check(Schema.isPattern(/^\S+$/u))),
  "CONVEX_ACCESS_TOKEN",
);

/**
 * The Convex API clients that the resource providers use.
 *
 * - `makeManagementClient` reads `CONVEX_ACCESS_TOKEN` each time it runs, so only
 *   management operations need an access token. A missing, blank, or
 *   whitespace-containing token fails as a `ConfigError` that names the key and
 *   not the value.
 * - `makeDeploymentClient` checks that `deploymentUrl` is a Convex cloud origin
 *   and that the deploy key is usable, failing with `InvalidTarget` before
 *   anything is sent.
 */
interface Platform {
  readonly makeManagementClient: Effect.Effect<
    ManagementClient.Service,
    Config.ConfigError
  >;
  readonly makeDeploymentClient: (
    deploymentUrl: string,
    deployKey: Redacted.Redacted<string>,
  ) => Effect.Effect<DeploymentClient.Service, InvalidTarget>;
}

/**
 * Effect that captures the provider's `HttpClient` and `ConfigProvider`. The
 * calling fiber's `ConfigProvider` takes precedence over the captured one when
 * `makeManagementClient` runs.
 *
 * @internal
 */
export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const fallbackConfigProvider = yield* ConfigProvider.ConfigProvider;
  const makeManagementClient = Effect.gen(function* () {
    const fiberContext = yield* Effect.context<never>();
    const accessToken = yield* accessTokenConfig.parse(
      Context.getOrUndefined(fiberContext, ConfigProvider.ConfigProvider) ??
        fallbackConfigProvider,
    );
    return yield* ManagementClient.make(accessToken).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );
  });
  const makeDeploymentClient = (
    convexCloudUrl: string,
    deployKey: Redacted.Redacted<string>,
  ) =>
    Effect.gen(function* () {
      const convexCloudOrigin = yield* Effect.fromResult(
        normalizeConvexCloudUrl(convexCloudUrl),
      );
      yield* deployKey.pipe(readUsableDeployKey, Effect.fromResult);
      return yield* DeploymentClient.make(convexCloudOrigin, deployKey).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
      );
    });
  return { makeManagementClient, makeDeploymentClient } satisfies Platform;
});
