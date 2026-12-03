import { DeploymentClient, ManagementClient } from "@confect/platform";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { InvalidTarget } from "../Errors.js";
import { cloudOrigin, usableKey } from "./Target.js";

const accessToken = Config.schema(
  Schema.Redacted(Schema.String.check(Schema.isPattern(/^\S+$/u))),
  "CONVEX_ACCESS_TOKEN",
);

/**
 * The Convex API clients that the resource providers use.
 *
 * - `management` reads `CONVEX_ACCESS_TOKEN` each time it runs, so only
 *   management operations need an access token. A missing, blank, or
 *   whitespace-containing token fails as a `ConfigError` that names the key and
 *   not the value.
 * - `deployment` checks that `url` is a Convex cloud origin and that the deploy
 *   key is usable, failing with `InvalidTarget` before anything is sent.
 *
 * @internal
 */
export interface Platform {
  readonly management: Effect.Effect<
    ManagementClient.Service,
    Config.ConfigError
  >;
  readonly deployment: (
    url: string,
    deployKey: Redacted.Redacted<string>,
  ) => Effect.Effect<DeploymentClient.Service, InvalidTarget>;
}

/**
 * Effect that captures the provider's `HttpClient` and `ConfigProvider`. The
 * calling fiber's `ConfigProvider` takes precedence over the captured one when
 * `management` runs.
 *
 * @internal
 */
export const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const fallback = yield* ConfigProvider.ConfigProvider;
  const management = Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    const token = yield* accessToken.parse(
      Context.getOrUndefined(context, ConfigProvider.ConfigProvider) ??
        fallback,
    );
    return yield* ManagementClient.make(token).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );
  });
  const deployment = (url: string, deployKey: Redacted.Redacted<string>) =>
    Effect.gen(function* () {
      const origin = yield* Effect.fromResult(cloudOrigin(url));
      yield* deployKey.pipe(usableKey, Effect.fromResult);
      return yield* DeploymentClient.make(origin, deployKey).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
      );
    });
  return { management, deployment } satisfies Platform;
});
