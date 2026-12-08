import type { BaseRuntimeContext } from "alchemy/RuntimeContext";
import {
  RuntimeContext,
  sanitizeKey,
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
 * The deployment variable in which the stack's functions record the logical ID
 * of the resource that deploys the functions.
 *
 * @internal
 */
export const hostLogicalIdVariable = "CONFECT_ALCHEMY_HOST_LOGICAL_ID";

/**
 * The deployment variable in which the stack's functions record the names of
 * the bindings they declared.
 *
 * @internal
 */
export const declaredBindingsVariable = "CONFECT_ALCHEMY_DECLARED_BINDINGS";

/**
 * The deployment variable in which the host records the name of the stack that
 * deployed the functions.
 *
 * @internal
 */
export const stackNameVariable = "ALCHEMY_STACK_NAME";

/**
 * The deployment variable in which the host records the stage that the
 * functions were deployed to.
 *
 * @internal
 */
export const stageVariable = "ALCHEMY_STAGE";

/**
 * The resource type of the functions' host, at deploy and in a deployed
 * function. Bindings read it to decide how they reach their resource, so it is
 * the type Alchemy's own Convex functions resource has.
 *
 * @internal
 */
export const hostType = "Convex.Functions";

/**
 * The services {@link layer} provides.
 *
 * @internal
 */
export type Services = RuntimeContext | Stack | Stage;

const deploymentVariables = ConfigProvider.make((path) => {
  const value =
    process.env[sanitizeKey(pipe(path, Array.map(String), Array.join("_")))];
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
 * deployment. It also installs a config provider that reads deployment
 * variables, and marks the process as an Alchemy runtime so bindings read their
 * recorded values instead of declaring resources. Building it in the process
 * that runs `alchemy deploy` would make bindings skip their declarations.
 *
 * @internal
 */
export const layer: Layer.Layer<Services> = Layer.unwrap(
  Effect.sync(() => {
    globalThis.__ALCHEMY_RUNTIME__ = true;
    const stack = process.env[stackNameVariable] ?? "";
    const stage = process.env[stageVariable] ?? "";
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
