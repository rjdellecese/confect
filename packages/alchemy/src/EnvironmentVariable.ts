import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import type { Providers } from "./Providers.js";
import { propsFields } from "./internal/Diff.js";
import { isNotFoundResponse } from "./internal/Lookup.js";
import * as Platform from "./internal/Platform.js";
import {
  authorizeDeploymentTarget,
  isSelfHostedTarget,
} from "./internal/Target.js";

/**
 * Desired state of a `Convex.EnvironmentVariable`: the variable, and either a
 * Convex cloud `deployment` with its `deployKey` or a self-hosted backend's
 * `selfHostedUrl` with its `adminKey`.
 *
 * @category Models
 */
export type EnvironmentVariableProps = (
  | {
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
      readonly selfHostedUrl?: never;
      readonly adminKey?: never;
    }
  | {
      /**
       * The URL of a self-hosted Convex backend, the value that Convex's CLI
       * reads from `CONVEX_SELF_HOSTED_URL`.
       *
       * @category Models
       */
      readonly selfHostedUrl: string;
      /**
       * The self-hosted backend's admin key, the value that Convex's CLI reads
       * from `CONVEX_SELF_HOSTED_ADMIN_KEY`.
       *
       * @category Models
       */
      readonly adminKey: Redacted.Redacted<string>;
      readonly deployment?: never;
      readonly deployKey?: never;
    }
) & {
  /**
   * The variable's name. Changing it replaces the resource.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The value to write. A deploy writes it when it differs from the value the
   * stack last wrote, comparing `Redacted` values by their contents. Passing a
   * `Redacted` value keeps it out of logs but does not make the variable
   * write-only in Convex.
   *
   * @category Models
   */
  readonly value: string | Redacted.Redacted<string>;
};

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
   * The deployment's Convex cloud URL, or the self-hosted backend's URL without
   * trailing slashes. Pass it to a resource that must wait for the write.
   *
   * @category Models
   */
  readonly url: string;
}

/**
 * One environment variable that a stack writes, with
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
 * Declares one environment variable on a Convex deployment or a self-hosted
 * backend.
 *
 * **When to use**
 *
 * Use to create a variable or to overwrite one, including a hidden secret. For
 * a variable that a `Confect.Backend` push needs, list it in the backend's
 * `env` instead. The backend's push writes those names itself, so do not also
 * declare this resource for one of them.
 *
 * **Details**
 *
 * The resource needs only the `deployment:env:write` permission and no
 * adoption. It never reads the variable back. The first deploy writes the
 * value, whether or not the name already exists, and a later deploy writes it
 * again only when the declared value or target changed. Removing the resource
 * unsets the variable; with `RemovalPolicy.retain()` it leaves the value in
 * Convex. It also leaves a variable that the pushed `auth.config.ts` reads,
 * which Convex refuses to unset, and says so in the deploy's output.
 *
 * Changing `name`, the deployment's name, or between a Convex cloud deployment
 * and a self-hosted backend replaces the resource: the stack writes the value
 * under the new name or to the new target, and then unsets the previous
 * variable unless the removal policy retains it.
 *
 * **Gotchas**
 *
 * - A deployment that is known only during the deploy, such as one the same
 *   deploy creates or replaces, can't be compared when the stack plans. The
 *   stack then writes the value to it without replacing the resource, so the
 *   previous deployment keeps its value.
 * - Changing `selfHostedUrl` writes the value to the new URL without replacing
 *   the resource, because two URLs can reach the same backend. A different
 *   backend at the previous URL keeps its value.
 * - A value changed outside the stack stays until the declared value changes.
 *   `alchemy drift` skips the resource because it cannot read a write-only
 *   value.
 * - Don't let another resource or stack manage the same name. Convex offers no
 *   conditional environment write.
 *
 * @category Resources
 */
export const EnvironmentVariable = Resource<EnvironmentVariable>(
  "Convex.EnvironmentVariable",
);

/**
 * Creates the layer that registers the Alchemy provider for
 * `Convex.EnvironmentVariable`, which calls the Convex deployment API through
 * the `HttpClient` in context.
 *
 * **Gotchas**
 *
 * The layer needs the Convex credentials service that `Convex.providers()`
 * supplies, so compose a stack's providers with `Convex.providers()` rather
 * than with this layer alone.
 *
 * @category Layers
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- Alchemy's provider packages export each provider layer as a function, such as Neon's `ProjectProvider()`, so this keeps the same call shape.
export const EnvironmentVariableProvider = () =>
  Provider.effect(
    EnvironmentVariable,
    Effect.gen(function* () {
      const { makeDeploymentClient } = yield* Platform.make;
      const writePermit = yield* Semaphore.make(1);
      const writeVariable = (
        variableProps: EnvironmentVariableProps,
        value: string | Redacted.Redacted<string> | null,
      ) =>
        Effect.fromResult(
          authorizeDeploymentTarget(variableProps, "opaque"),
        ).pipe(
          Effect.tap((authorizedTarget) =>
            makeDeploymentClient(authorizedTarget).pipe(
              Effect.flatMap((deploymentClient) =>
                deploymentClient.updateEnvironmentVariables({
                  [variableProps.name]: value,
                }),
              ),
              Semaphore.withPermits(writePermit, 1),
            ),
          ),
        );
      return {
        stables: ["name"],
        diff: Effect.fn(function* ({
          news: newVariableProps,
          olds: oldVariableProps,
        }) {
          if (isResolved(newVariableProps)) {
            yield* Effect.fromResult(
              authorizeDeploymentTarget(newVariableProps, "opaque"),
            );
          }
          const requestedFields =
            propsFields<EnvironmentVariableProps>(newVariableProps);
          const requestedDeployment =
            requestedFields?.deployment === undefined
              ? undefined
              : propsFields<{ readonly name: string; readonly url: string }>(
                  requestedFields.deployment,
                );
          const requestedDeploymentName = requestedDeployment?.name;
          if (
            requestedFields === undefined ||
            (requestedFields.deployment !== undefined &&
              requestedDeployment === undefined) ||
            !isResolved(requestedFields.name) ||
            (requestedDeploymentName !== undefined &&
              !isResolved(requestedDeploymentName))
          ) {
            return;
          }
          const isSelfHosted = requestedFields.selfHostedUrl !== undefined;
          if (
            requestedFields.name !== oldVariableProps.name ||
            isSelfHosted !== isSelfHostedTarget(oldVariableProps) ||
            (!isSelfHosted &&
              requestedDeploymentName !== oldVariableProps.deployment?.name)
          ) {
            return { action: "replace" } as const;
          }
        }),
        reconcile: Effect.fn(function* ({ news: newVariableProps }) {
          const authorizedTarget = yield* writeVariable(
            newVariableProps,
            newVariableProps.value,
          );
          return { name: newVariableProps.name, url: authorizedTarget.url };
        }),
        delete: Effect.fn(function* ({ olds: oldVariableProps, session }) {
          yield* writeVariable(oldVariableProps, null).pipe(
            Effect.catchIf(isNotFoundResponse, () => Effect.void),
            Effect.catchTag("AuthConfigMissingEnvironmentVariable", () =>
              session.note(
                `Left ${oldVariableProps.name} in place: the pushed auth config reads it.`,
              ),
            ),
          );
        }),
      };
    }),
  );
