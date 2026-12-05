import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type { Providers } from "./Providers.js";
import * as Platform from "./internal/Platform.js";
import { authorizeDeploymentTarget } from "./internal/Target.js";

/**
 * Desired state of a `Convex.EnvironmentVariable`.
 *
 * @category Models
 */
export interface EnvironmentVariableProps {
  /**
   * The target deployment's name and Convex cloud URL. Pass a
   * `Convex.Deployment` or an object with both fields.
   *
   * @category Models
   */
  readonly deployment: { readonly name: string; readonly url: string };
  /**
   * A deploy key that permits `deployment:env:write`.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The variable's name. Changing it replaces the resource.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The value to write on every deploy. Passing a `Redacted` value keeps it out
   * of logs but does not make the variable write-only in Convex.
   *
   * @category Models
   */
  readonly value: string | Redacted.Redacted<string>;
}

/**
 * Observed state of a `Convex.EnvironmentVariable`.
 *
 * @category Models
 */
export interface EnvironmentVariableAttributes {
  /**
   * The variable's name.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The deployment's Convex cloud URL. Pass it to a resource that must wait for
   * the write.
   *
   * @category Models
   */
  readonly url: string;
}

/**
 * One environment variable that a stack writes on every deploy, with
 * {@link EnvironmentVariableProps} as its input and
 * {@link EnvironmentVariableAttributes} as its output.
 *
 * @category Resources
 */
export type EnvironmentVariable = Resource<
  "Convex.EnvironmentVariable",
  EnvironmentVariableProps,
  EnvironmentVariableAttributes,
  never,
  Providers
>;

/**
 * Declares one environment variable whose declared value the stack writes on
 * every deploy, whether or not the name already exists.
 *
 * **When to use**
 *
 * Use to create a variable or to overwrite one, including a hidden secret. For
 * a variable that a `Confect.Backend` push needs, list it in the backend's
 * `env`, which declares this resource for each name.
 *
 * **Details**
 *
 * The resource needs only the `deployment:env:write` permission and no
 * adoption. It never reads the previous value. Removing the resource leaves the
 * value in Convex by default; with `RemovalPolicy.destroy()` it unsets the
 * variable.
 *
 * Changing `name` or `deployment` replaces the resource: the stack writes the
 * value under the new name or to the new deployment, and the previous variable
 * follows the removal policy.
 *
 * **Gotchas**
 *
 * - A deployment that is known only during the deploy, such as one the same
 *   deploy creates, can't be compared when the stack plans. The stack then
 *   writes the value to it without replacing the resource, so the previous
 *   deployment keeps its value under either removal policy.
 * - `alchemy drift` skips the resource because it cannot read a write-only value.
 * - Don't let another resource or stack manage the same name. Convex offers no
 *   conditional environment write.
 *
 * @category Resources
 */
export const EnvironmentVariable = Resource<EnvironmentVariable>(
  "Convex.EnvironmentVariable",
  { defaultRemovalPolicy: "retain" },
);

const updateAction = { action: "update" } as const;
const replaceAction = { action: "replace" } as const;

/**
 * Effect that builds the Alchemy provider for `Convex.EnvironmentVariable`,
 * which calls the Convex deployment API through the `HttpClient` in context.
 *
 * `Convex.providers()` installs it; use that instead.
 *
 * @internal
 */
export const provider = Effect.gen(function* () {
  const { makeDeploymentClient } = yield* Platform.make;
  const writeVariable = (
    variableProps: EnvironmentVariableProps,
    value: string | Redacted.Redacted<string> | null,
  ) =>
    Effect.fromResult(
      authorizeDeploymentTarget(
        variableProps.deployment,
        variableProps.deployKey,
        "opaque",
      ),
    ).pipe(
      Effect.tap((deploymentTarget) =>
        makeDeploymentClient(
          deploymentTarget.url,
          variableProps.deployKey,
        ).pipe(
          Effect.flatMap((deploymentClient) =>
            deploymentClient.updateEnvironmentVariables({
              [variableProps.name]: value,
            }),
          ),
        ),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    diff: Effect.fn(function* ({
      news: newVariableProps,
      olds: oldVariableProps,
    }) {
      if (!isResolved(newVariableProps)) {
        return updateAction;
      }
      yield* Effect.fromResult(
        authorizeDeploymentTarget(
          newVariableProps.deployment,
          newVariableProps.deployKey,
          "opaque",
        ),
      );
      return oldVariableProps !== undefined &&
        (newVariableProps.name !== oldVariableProps.name ||
          newVariableProps.deployment.name !== oldVariableProps.deployment.name)
        ? replaceAction
        : updateAction;
    }),
    reconcile: Effect.fn(function* ({ news: newVariableProps }) {
      const deploymentTarget = yield* writeVariable(
        newVariableProps,
        newVariableProps.value,
      );
      return { name: newVariableProps.name, url: deploymentTarget.url };
    }),
    delete: Effect.fn(function* ({ olds: oldVariableProps }) {
      yield* writeVariable(oldVariableProps, null).pipe(
        Effect.catchTag("NotFound", () => Effect.void),
      );
    }),
  } satisfies ProviderServiceInput<EnvironmentVariable>;
});

/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.EnvironmentVariable`.
 *
 * `Convex.providers()` includes it; use that instead.
 *
 * @internal
 */
export const layer = Provider.effect(EnvironmentVariable, provider);
