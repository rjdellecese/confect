import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { InvalidTarget } from "./Errors.js";
import type { Providers } from "./Providers.js";
import * as Journal from "./internal/Journal.js";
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
   * The variable's name. Changing it fails with
   * `EnvironmentVariableNameChange`.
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
 * When the deployment changes, for example because a `Convex.Deployment` was
 * recreated after Convex deleted it, the resource writes the value to the new
 * deployment.
 *
 * **Gotchas**
 *
 * - Moving to another deployment leaves the value on the previous deployment.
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

const EnvironmentVariableNameChangeTypeId =
  "~@confect/alchemy/EnvironmentVariable/EnvironmentVariableNameChange";

/**
 * A `Convex.EnvironmentVariable` whose `name` changed. Declare a separate
 * resource for the new name, so that removing the old one follows its removal
 * policy.
 *
 * @category Errors
 */
export class EnvironmentVariableNameChange extends Schema.TaggedError<EnvironmentVariableNameChange>()(
  "EnvironmentVariableNameChange",
  {
    /**
     * The name the resource manages.
     *
     * @category Errors
     */
    variableName: Schema.String,
    /**
     * The name the resource now declares.
     *
     * @category Errors
     */
    requestedName: Schema.String,
  },
) {
  /**
   * Marks this value as an `EnvironmentVariableNameChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentVariableNameChangeTypeId] =
    EnvironmentVariableNameChangeTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentVariableNameChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is EnvironmentVariableNameChange {
    return Predicate.hasProperty(value, EnvironmentVariableNameChangeTypeId);
  }

  override get message() {
    return `Renaming environment variable ${this.variableName} requires a separate resource.`;
  }
}

const verifyNameUnchanged = (
  savedVariableAttributes: EnvironmentVariableAttributes | undefined,
  requestedName: string,
): Result.Result<void, EnvironmentVariableNameChange> =>
  savedVariableAttributes === undefined ||
  savedVariableAttributes.name === requestedName
    ? Result.void
    : Result.fail(
        EnvironmentVariableNameChange.make({
          variableName: savedVariableAttributes.name,
          requestedName,
        }),
      );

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
  return {
    list: () => Effect.succeed([]),
    diff: Effect.fn(function* ({
      news: newVariableProps,
      output: savedVariableAttributes,
    }) {
      if (isResolved(newVariableProps)) {
        yield* Effect.fromResult(
          authorizeDeploymentTarget(
            newVariableProps.deployment,
            newVariableProps.deployKey,
            "opaque",
          ),
        );
        yield* Effect.fromResult(
          verifyNameUnchanged(savedVariableAttributes, newVariableProps.name),
        );
      }
      return { action: "update" as const };
    }),
    reconcile: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      news: newVariableProps,
      olds: oldVariableProps,
      output: savedVariableAttributes,
    }) {
      const journal = yield* Journal.open(
        {
          fullyQualifiedName,
          instanceId,
          type: EnvironmentVariable.Type,
        },
        "apply",
      );
      let snapshotAfterRejection: Journal.Snapshot = {
        props: { ...newVariableProps },
        attr: undefined,
      };
      if (savedVariableAttributes !== undefined) {
        const previousDeployKey: unknown =
          oldVariableProps?.deployKey ??
          journal.currentStateRow.props?.deployKey;
        const recoveredDeployKey = yield* Schema.decodeUnknownEffect(
          Schema.Redacted(Schema.String),
        )(previousDeployKey).pipe(
          Effect.mapError(() => InvalidTarget.make({ field: "deployKey" })),
        );
        const previousDeploymentTarget = yield* Effect.fromResult(
          authorizeDeploymentTarget(
            {
              name: oldVariableProps?.deployment.name,
              url: savedVariableAttributes.url,
            },
            recoveredDeployKey,
            "opaque",
          ),
        );
        snapshotAfterRejection = {
          props: {
            ...(oldVariableProps ?? newVariableProps),
            deployKey: recoveredDeployKey,
            deployment: previousDeploymentTarget,
            name: savedVariableAttributes.name,
          },
          attr: { ...savedVariableAttributes },
        };
        yield* journal.record(snapshotAfterRejection);
      }
      const deploymentTarget = yield* Effect.fromResult(
        authorizeDeploymentTarget(
          newVariableProps.deployment,
          newVariableProps.deployKey,
          "opaque",
        ),
      );
      yield* Effect.fromResult(
        verifyNameUnchanged(savedVariableAttributes, newVariableProps.name),
      );
      const variableAttributes = {
        name: newVariableProps.name,
        url: deploymentTarget.url,
      };
      yield* Journal.attemptWrite(
        journal,
        { props: { ...newVariableProps }, attr: variableAttributes },
        snapshotAfterRejection,
        () =>
          makeDeploymentClient(
            deploymentTarget.url,
            newVariableProps.deployKey,
          ).pipe(
            Effect.flatMap((deploymentClient) =>
              deploymentClient.updateEnvironmentVariables({
                [newVariableProps.name]: newVariableProps.value,
              }),
            ),
          ),
      );
      return variableAttributes;
    }),
    delete: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      olds: oldVariableProps,
      output: savedVariableAttributes,
    }) {
      const deploymentTarget = yield* Effect.fromResult(
        authorizeDeploymentTarget(
          {
            name: oldVariableProps.deployment.name,
            url: savedVariableAttributes.url,
          },
          oldVariableProps.deployKey,
          "opaque",
        ),
      );
      yield* Journal.open(
        {
          fullyQualifiedName,
          instanceId,
          type: EnvironmentVariable.Type,
        },
        "delete",
      );
      yield* makeDeploymentClient(
        deploymentTarget.url,
        oldVariableProps.deployKey,
      ).pipe(
        Effect.flatMap((deploymentClient) =>
          deploymentClient.updateEnvironmentVariables({
            [savedVariableAttributes.name]: null,
          }),
        ),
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
