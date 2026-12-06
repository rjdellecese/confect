import type * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as MiddlewareImpl from "@confect/server/MiddlewareImpl";
import type { ProviderCollectionLike } from "alchemy/Provider";
import {
  type BaseRuntimeContext,
  RuntimeContext,
  unpackEnvValue,
  unwrapRedactedMarker,
} from "alchemy/RuntimeContext";
import type { Stack } from "alchemy/Stack";
import { StackContext } from "alchemy/StackContext";
import { Stage } from "alchemy/Stage";
import type { ConfigError } from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

declare const process: { env: Record<string, string | undefined> };
declare global {
  var __ALCHEMY_RUNTIME__: boolean | undefined;
}

export type DeclarationServices = ProviderCollectionLike | Stack | Stage;

const memoMap = Layer.makeMemoMapUnsafe();
const isolateScope = Scope.makeUnsafe();

const deploymentVariables = ConfigProvider.make((path) => {
  const value = process.env[path.map(String).join("_")];
  return Effect.succeed(
    value === undefined || value === ""
      ? undefined
      : ConfigProvider.makeValue(unwrapRedactedMarker(value)),
  );
});

const runtimeContext: BaseRuntimeContext = {
  Type: "Convex.Functions",
  id: "Convex.Functions",
  env: {},
  get: <T>(key: string) =>
    Effect.sync(() => unpackEnvValue<T>(process.env[key])),
  set: (key) => Effect.succeed(key),
};

const runtimeServices = (): Layer.Layer<RuntimeContext | Stack | Stage> => {
  const name = process.env.ALCHEMY_STACK_NAME ?? "";
  const stage = process.env.ALCHEMY_STAGE ?? "";
  return Layer.mergeAll(
    Layer.succeed(RuntimeContext, runtimeContext),
    Layer.succeed(StackContext, {
      name,
      stage,
      bindings: {},
      resources: {},
      actions: {},
    }),
    Layer.succeed(Stage, stage),
  ) as Layer.Layer<RuntimeContext | Stack | Stage>;
};

/**
 * Implements a Confect middleware by building an Alchemy-bound layer once per
 * isolate and handing its service to every function the middleware covers. Pass
 * the same layer to `Convex.Functions({ functions })` at deploy.
 */
export const provides = <
  MiddlewareSpec_ extends MiddlewareSpec.AnyMiddlewareSpec,
  Shape,
>(
  middlewareSpec: MiddlewareSpec_,
  tag: Context.Key<MiddlewareSpec.Provides<MiddlewareSpec_>, Shape>,
  layer: Layer.Layer<
    MiddlewareSpec.Provides<MiddlewareSpec_>,
    ConfigError,
    DeclarationServices
  >,
) =>
  MiddlewareImpl.provides(
    middlewareSpec,
    tag,
    Effect.gen(function* () {
      globalThis.__ALCHEMY_RUNTIME__ = true;
      const provided = Layer.provide(
        layer as Layer.Layer<
          MiddlewareSpec.Provides<MiddlewareSpec_>,
          ConfigError,
          Stack | Stage
        >,
        runtimeServices(),
      );
      const context = yield* Layer.buildWithMemoMap(
        provided,
        memoMap,
        isolateScope,
      );
      return Context.get(context, tag);
    }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, deploymentVariables),
      Effect.orDie,
    ),
  );
