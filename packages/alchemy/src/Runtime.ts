/**
 * Alchemy's runtime services for code that runs inside a Convex function.
 *
 * @module
 */

import type { BaseRuntimeContext } from "alchemy/RuntimeContext";
import {
  RuntimeContext,
  unpackEnvValue,
  unwrapRedactedMarker,
} from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import type { Stack } from "alchemy/Stack";
import { StackContext } from "alchemy/StackContext";
import { Stage } from "alchemy/Stage";
import * as Array from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";

declare const process: { env: Record<string, string | undefined> };

declare global {
  var __ALCHEMY_RUNTIME__: boolean | undefined;
}

/**
 * The deployment variable in which `Bindings.make` records the logical ID of
 * the resource that deploys the functions.
 *
 * @internal
 */
export const hostLogicalIdVariable = "CONFECT_ALCHEMY_HOST_LOGICAL_ID";

/**
 * The resource type Alchemy gives the deployed functions. Bindings read it to
 * decide how they reach their resource.
 *
 * @internal
 */
export const hostType = "Convex.Functions";

/**
 * The services {@link layer} provides: the context a binding reads its
 * deployment variables through, and the stack and stage the functions were
 * deployed from.
 *
 * @category Models
 */
export type Services = RuntimeContext | Stack | Stage;

const deploymentVariables = ConfigProvider.make((path) => {
  const value = process.env[pipe(path, Array.map(String), Array.join("_"))];
  return Effect.succeed(
    value === undefined || value === ""
      ? undefined
      : ConfigProvider.makeValue(unwrapRedactedMarker(value)),
  );
});

const runtimeContext: BaseRuntimeContext = {
  Type: hostType,
  id: hostType,
  env: {},
  get: <Value>(key: string) =>
    Effect.sync(() => unpackEnvValue<Value>(process.env[key])),
  set: (key) => Effect.succeed(key),
};

/**
 * Provides Alchemy's runtime services inside a Convex function, so that
 * bindings declared in a stack resolve from the variables Alchemy set on the
 * deployment.
 *
 * **When to use**
 *
 * Use when a layer of your own needs Alchemy's runtime services directly.
 * `Bindings.make` already provides this layer to the bindings it wraps.
 *
 * **Details**
 *
 * The layer also installs a config provider that reads deployment variables,
 * including the ones Alchemy recorded from `Config` values at deploy, and marks
 * the process as an Alchemy runtime so bindings read their recorded values
 * instead of declaring resources.
 *
 * **Gotchas**
 *
 * Build this layer only inside a deployed function. Building it in the process
 * that runs `alchemy deploy` makes bindings skip their declarations.
 *
 * @category Layers
 */
export const layer: Layer.Layer<Services> = Layer.unwrap(
  Effect.sync(() => {
    globalThis.__ALCHEMY_RUNTIME__ = true;
    const stack = process.env["ALCHEMY_STACK_NAME"] ?? "";
    const stage = process.env["ALCHEMY_STAGE"] ?? "";
    const hostLogicalId = unpackEnvValue<string>(
      process.env[hostLogicalIdVariable],
    );
    return Layer.mergeAll(
      Layer.succeed(RuntimeContext, runtimeContext),
      Layer.succeed(StackContext, {
        name: stack,
        stage,
        bindings: {},
        resources: {},
        actions: {},
      }),
      Layer.succeed(Stage, stage),
      ConfigProvider.layer(deploymentVariables),
      hostLogicalId === undefined
        ? Layer.empty
        : Layer.succeed(Self, { Type: hostType, LogicalId: hostLogicalId }),
    );
  }),
);
