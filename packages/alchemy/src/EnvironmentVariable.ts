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
import type { Providers } from "./internal/Collection.js";
import * as Journal from "./internal/Journal.js";
import * as Platform from "./internal/Platform.js";
import { authorize } from "./internal/Target.js";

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
  static is(u: unknown): u is EnvironmentVariableNameChange {
    return Predicate.hasProperty(u, EnvironmentVariableNameChangeTypeId);
  }

  override get message() {
    return `Renaming environment variable ${this.variableName} requires a separate resource.`;
  }
}

const sameName = (
  output: EnvironmentVariableAttributes | undefined,
  requestedName: string,
): Result.Result<void, EnvironmentVariableNameChange> =>
  output === undefined || output.name === requestedName
    ? Result.void
    : Result.fail(
        EnvironmentVariableNameChange.make({
          variableName: output.name,
          requestedName,
        }),
      );

/**
 * Effect that builds the Alchemy provider for `Convex.EnvironmentVariable`,
 * which calls the Convex deployment API through the `HttpClient` in context.
 *
 * **When to use**
 *
 * Use to assemble a custom provider layer. `Convex.providers()` already
 * installs it.
 *
 * @category Providers
 */
export const provider = Effect.gen(function* () {
  const { deployment } = yield* Platform.make;
  return {
    list: () => Effect.succeed([]),
    diff: Effect.fn("Convex.EnvironmentVariable.diff")(function* ({
      news,
      output,
    }) {
      if (isResolved(news)) {
        yield* Effect.fromResult(
          authorize(news.deployment, news.deployKey, "opaque"),
        );
        yield* Effect.fromResult(sameName(output, news.name));
      }
      return { action: "update" as const };
    }),
    reconcile: Effect.fn("Convex.EnvironmentVariable.reconcile")(function* ({
      fqn,
      instanceId,
      news,
      olds,
      output,
    }) {
      const journal = yield* Journal.open(
        { fqn, instanceId, type: EnvironmentVariable.Type },
        "apply",
      );
      let rollback: Journal.Snapshot = {
        props: { ...news },
        attr: undefined,
      };
      if (output !== undefined) {
        const previousKey: unknown =
          olds?.deployKey ?? journal.row.props?.deployKey;
        const recovered = yield* Schema.decodeUnknownEffect(
          Schema.Redacted(Schema.String),
        )(previousKey).pipe(
          Effect.mapError(() => InvalidTarget.make({ field: "deployKey" })),
        );
        const previousTarget = yield* Effect.fromResult(
          authorize(
            { name: olds?.deployment.name, url: output.url },
            recovered,
            "opaque",
          ),
        );
        rollback = {
          props: {
            ...(olds ?? news),
            deployKey: recovered,
            deployment: previousTarget,
            name: output.name,
          },
          attr: { ...output },
        };
        yield* journal.record(rollback);
      }
      const target = yield* Effect.fromResult(
        authorize(news.deployment, news.deployKey, "opaque"),
      );
      yield* Effect.fromResult(sameName(output, news.name));
      const attr = { name: news.name, url: target.url };
      yield* Journal.attempt(
        journal,
        { props: { ...news }, attr },
        rollback,
        () =>
          deployment(target.url, news.deployKey).pipe(
            Effect.flatMap((client) =>
              client.updateEnvironmentVariables({ [news.name]: news.value }),
            ),
          ),
      );
      return attr;
    }),
    delete: Effect.fn("Convex.EnvironmentVariable.delete")(function* ({
      fqn,
      instanceId,
      olds,
      output,
    }) {
      const target = yield* Effect.fromResult(
        authorize(
          { name: olds.deployment.name, url: output.url },
          olds.deployKey,
          "opaque",
        ),
      );
      yield* Journal.open(
        { fqn, instanceId, type: EnvironmentVariable.Type },
        "delete",
      );
      yield* deployment(target.url, olds.deployKey).pipe(
        Effect.flatMap((client) =>
          client.updateEnvironmentVariables({ [output.name]: null }),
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
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(EnvironmentVariable, provider);
