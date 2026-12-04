import { DeploymentName, ProjectId } from "@confect/platform";
import type {
  AccessTokenId,
  ManagementApi,
  ManagementClient,
} from "@confect/platform";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import type { Props } from "alchemy/State";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { lookupDeployment } from "./Deployment.js";
import { InvalidTarget } from "./Errors.js";
import type { Providers } from "./Providers.js";
import * as Journal from "./internal/Journal.js";
import { Lookup, lookup } from "./internal/Lookup.js";
import { physicalName } from "./internal/PhysicalName.js";
import * as Platform from "./internal/Platform.js";
import { isDeploymentName, usableKey } from "./internal/Target.js";

type KeyMetadata = ManagementClient.DeployKey;

/**
 * An action that a deploy key can permit, such as `"deployment:deploy"`.
 *
 * @category Models
 */
export type DeployKeyAction = NonNullable<
  ManagementApi.PlatformCreateDeployKeyArgs["allowedActions"]
>[number];

/**
 * Desired state of a `Convex.DeployKey`.
 *
 * **Gotchas**
 *
 * Convex cannot edit an issued key. Changing `name` or `allowedActions` after
 * the key exists, or moving it to another deployment that still exists, fails
 * with `DeployKeyChangeRequiresNewResource`; declare another `Convex.DeployKey`
 * instead.
 *
 * @category Models
 */
export interface DeployKeyProps {
  /**
   * The deployment the key grants access to. Pass a `Convex.Deployment` or any
   * object with the deployment's `name`.
   *
   * @category Models
   */
  readonly deployment: { readonly name: string };
  /**
   * The key's name in Convex. When omitted, the resource generates a stable
   * name that starts with `alchemy-key-`. Convex can append a ` (<uuid>)`
   * suffix to keep the name unique.
   *
   * @category Models
   */
  readonly name?: string;
  /**
   * The actions the key permits. When omitted, Convex grants every action the
   * access token may perform on the deployment.
   *
   * @category Models
   */
  readonly allowedActions?: Array.NonEmptyReadonlyArray<DeployKeyAction>;
}

/**
 * Observed state of a `Convex.DeployKey`.
 *
 * @category Models
 */
export interface DeployKeyAttributes {
  /**
   * The name of the deployment the key grants access to.
   *
   * @category Models
   */
  readonly deploymentName: DeploymentName.DeploymentName;
  /**
   * The project that contains the deployment.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The key's stable ID in Convex.
   *
   * @category Models
   */
  readonly keyId: AccessTokenId.AccessTokenId;
  /**
   * The key's name in Convex, including any suffix Convex appended.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The issued deploy key. Convex returns it only once, so Alchemy persists it
   * in the stack's state.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The actions Convex granted the key. Convex lists every action for a key
   * issued without `allowedActions`, including actions newer than this
   * package.
   *
   * @category Models
   */
  readonly allowedActions: ReadonlyArray<string>;
}

/**
 * A deploy key issued for one deployment and managed by a stack, with
 * {@link DeployKeyProps} as its input and {@link DeployKeyAttributes} as its
 * output.
 *
 * @category Resources
 */
export type DeployKey = Resource<
  "Convex.DeployKey",
  DeployKeyProps,
  DeployKeyAttributes,
  never,
  Providers
>;

/**
 * Declares a deploy key for a deployment and exposes it as the `Redacted`
 * `deployKey` attribute.
 *
 * **Details**
 *
 * The first deploy issues the key. Removing the resource revokes it. When
 * Convex confirms that the key's deployment was deleted, for example after a
 * `Convex.Deployment` was recreated, the next deploy issues a key for the
 * deployment the resource now names. A key of a deleted deployment no longer
 * works, so this rotates nothing that still grants access.
 *
 * **Gotchas**
 *
 * - Convex returns a key only when it is issued, so the key lives in Alchemy
 *   state. Protect that state and never return the key as a stack output.
 * - The resource never rotates a working key. When it cannot prove which key it
 *   owns, the deploy fails with `DeployKeyRecoveryRequired`, whose `reason`
 *   says what to check.
 *
 * @category Resources
 */
export const DeployKey = Resource<DeployKey>("Convex.DeployKey");

const DeployKeyRecoveryRequiredTypeId =
  "~@confect/alchemy/DeployKey/DeployKeyRecoveryRequired";

/**
 * A `Convex.DeployKey` that the resource cannot safely create, verify, or
 * revoke without a person's decision. The resource never rotates the credential
 * on its own.
 *
 * **Details**
 *
 * Use `reason` and the matching `keyIds` to decide what to do:
 *
 * - `"missing saved secret"`: restore the protected state, or provision a
 *   replacement.
 * - `"key not found"`: verify the deployment and key ID before provisioning a
 *   replacement.
 * - `"key name already exists"`: restore the state that owns the key, or choose
 *   another name.
 * - `"issuance uncertain"`: Convex may have issued a key whose secret was never
 *   saved. Inspect the deployment's keys and revoke the untracked one before
 *   retrying.
 * - `"unverifiable issuance metadata"`: the key list did not identify the new key
 *   unambiguously. Check for keys with a matching name.
 * - `"issued permissions differ"`: the new key lacks the requested actions. Check
 *   the request and the issuing token's permissions.
 *
 * @category Errors
 */
export class DeployKeyRecoveryRequired extends Schema.TaggedError<DeployKeyRecoveryRequired>()(
  "DeployKeyRecoveryRequired",
  {
    deploymentName: Schema.String,
    keyName: Schema.String,
    keyIds: Schema.Array(Schema.Int),
    reason: Schema.Literals([
      "missing saved secret",
      "key not found",
      "key name already exists",
      "issuance uncertain",
      "unverifiable issuance metadata",
      "issued permissions differ",
    ]),
  },
) {
  /**
   * Marks this value as a `DeployKeyRecoveryRequired` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeployKeyRecoveryRequiredTypeId] = DeployKeyRecoveryRequiredTypeId;

  /**
   * Returns `true` when the value is a `DeployKeyRecoveryRequired`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeployKeyRecoveryRequired {
    return Predicate.hasProperty(u, DeployKeyRecoveryRequiredTypeId);
  }

  override get message(): string {
    return Match.value(this.reason).pipe(
      Match.literalsExhaustive({
        "missing saved secret": () =>
          "Cannot recover the deploy key: missing saved secret. Restore its protected state or provision a replacement.",
        "key not found": () =>
          "Tracked deploy key not found in Convex. Verify the deployment and key ID before provisioning a replacement.",
        "key name already exists": () =>
          "A matching deploy-key name already exists. Restore its protected state to manage it, or choose a different name for a new key.",
        "issuance uncertain": () =>
          "Convex may have issued a deploy key before its secret was saved. Check the deployment's keys and restore the state or revoke the untracked key before provisioning a replacement.",
        "unverifiable issuance metadata": () =>
          "The key list did not identify the newly issued deploy key unambiguously. Check for matching key names before retrying.",
        "issued permissions differ": () =>
          "The newly issued deploy key did not have the requested permissions. Verify the requested actions and the issuing token's permissions before retrying.",
      }),
    );
  }
}

const DeployKeyChangeRequiresNewResourceTypeId =
  "~@confect/alchemy/DeployKey/DeployKeyChangeRequiresNewResource";

/**
 * A `Convex.DeployKey` whose deployment, `name`, or `allowedActions` changed
 * after the key was issued. Convex cannot edit an issued key; declare a
 * separate `Convex.DeployKey` for the new settings.
 *
 * @category Errors
 */
export class DeployKeyChangeRequiresNewResource extends Schema.TaggedError<DeployKeyChangeRequiresNewResource>()(
  "DeployKeyChangeRequiresNewResource",
  {
    deploymentName: Schema.String,
    keyId: Schema.Int,
    field: Schema.Literals(["deployment", "name", "allowedActions"]),
  },
) {
  /**
   * Marks this value as a `DeployKeyChangeRequiresNewResource` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [DeployKeyChangeRequiresNewResourceTypeId] =
    DeployKeyChangeRequiresNewResourceTypeId;

  /**
   * Returns `true` when the value is a `DeployKeyChangeRequiresNewResource`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is DeployKeyChangeRequiresNewResource {
    return Predicate.hasProperty(u, DeployKeyChangeRequiresNewResourceTypeId);
  }

  override get message() {
    return `Changing deploy-key ${this.field} requires a separate resource.`;
  }
}

const EmptyAllowedActionsTypeId =
  "~@confect/alchemy/DeployKey/EmptyAllowedActions";

/**
 * A `Convex.DeployKey` whose `allowedActions` is an empty list, which Convex
 * rejects. Omit `allowedActions` to grant Convex's default actions.
 *
 * @category Errors
 */
export class EmptyAllowedActions extends Schema.TaggedError<EmptyAllowedActions>()(
  "EmptyAllowedActions",
  { deploymentName: Schema.String },
) {
  /**
   * Marks this value as an `EmptyAllowedActions` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EmptyAllowedActionsTypeId] = EmptyAllowedActionsTypeId;

  /**
   * Returns `true` when the value is an `EmptyAllowedActions`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EmptyAllowedActions {
    return Predicate.hasProperty(u, EmptyAllowedActionsTypeId);
  }

  override get message() {
    return `A deploy key needs at least one allowed action.`;
  }
}

const sameActions = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  Equal.equals(Array.sort(a, Order.String), Array.sort(b, Order.String));

const recovery = (
  reason: DeployKeyRecoveryRequired["reason"],
  deploymentName: string,
  keyName: string,
  keyIds: ReadonlyArray<number>,
) =>
  DeployKeyRecoveryRequired.make({ reason, deploymentName, keyName, keyIds });

const savedKey = (output: DeployKeyAttributes) =>
  usableKey(output.deployKey).pipe(
    Result.mapError(() =>
      recovery("missing saved secret", output.deploymentName, output.name, [
        output.keyId,
      ]),
    ),
  );

/**
 * Checks a key request and returns its deployment's name.
 *
 * @internal
 */
export const targetOf = (
  props: DeployKeyProps,
): Result.Result<
  DeploymentName.DeploymentName,
  InvalidTarget | EmptyAllowedActions
> => {
  if (!isDeploymentName(props.deployment.name)) {
    return Result.fail(InvalidTarget.make({ field: "deploymentName" }));
  }
  if (props.allowedActions?.length === 0) {
    return Result.fail(
      EmptyAllowedActions.make({ deploymentName: props.deployment.name }),
    );
  }
  return Result.succeed(
    DeploymentName.DeploymentName.make(props.deployment.name),
  );
};

/**
 * Refuses a change that Convex cannot apply to an issued key. A change of
 * deployment is checked separately, because it is allowed once Convex confirms
 * the old deployment was deleted.
 *
 * @internal
 */
export const unchanged = (
  news: DeployKeyProps,
  olds: DeployKeyProps,
  output: DeployKeyAttributes,
) => {
  const field =
    news.name !== olds.name
      ? "name"
      : (news.allowedActions === undefined) !==
            (olds.allowedActions === undefined) ||
          !sameActions(news.allowedActions ?? [], olds.allowedActions ?? [])
        ? "allowedActions"
        : undefined;
  return field === undefined
    ? Result.void
    : Result.fail(
        DeployKeyChangeRequiresNewResource.make({
          deploymentName: output.deploymentName,
          keyId: output.keyId,
          field,
        }),
      );
};

/**
 * Returns whether `actual` is the key name Convex gave a key requested as
 * `requested`: the same name, or the name with a ` (<uuid>)` suffix.
 *
 * @internal
 */
export const keyLabel = (requested: string, actual: string) =>
  actual === requested ||
  (String.startsWith(requested)(actual) &&
    /^ \([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)$/u.test(
      String.slice(requested.length)(actual),
    ));

/**
 * Finds the key a resource owns among a deployment's keys. Without saved
 * attributes, it refuses a name that an existing key already uses.
 */
const lookupKey = (
  keys: ReadonlyArray<KeyMetadata>,
  name: string,
  props: DeployKeyProps,
  saved: DeployKeyAttributes | undefined,
): Result.Result<
  Option.Option<DeployKeyAttributes>,
  DeployKeyRecoveryRequired | DeployKeyChangeRequiresNewResource
> =>
  Result.gen(function* () {
    if (saved === undefined) {
      const related = Array.filter(keys, (key) => keyLabel(name, key.name));
      if (related.length > 0) {
        return yield* Result.fail(
          recovery(
            "key name already exists",
            props.deployment.name,
            name,
            Array.map(related, (key) => key.id),
          ),
        );
      }
      return Option.none();
    }
    yield* savedKey(saved);
    const key = Array.findFirst(
      keys,
      (k) => k.id === saved.keyId && k.name === saved.name,
    );
    if (Option.isNone(key)) {
      return yield* Result.fail(
        recovery("key not found", saved.deploymentName, saved.name, [
          saved.keyId,
        ]),
      );
    }
    if (
      props.allowedActions !== undefined &&
      !sameActions(props.allowedActions, key.value.allowedActions)
    ) {
      return yield* Result.fail(
        DeployKeyChangeRequiresNewResource.make({
          deploymentName: saved.deploymentName,
          keyId: saved.keyId,
          field: "allowedActions",
        }),
      );
    }
    return Option.some({ ...saved, allowedActions: key.value.allowedActions });
  });

const issuingKey = "~confect/issuing";

/**
 * What the state says about a key that has no attributes yet, as `read` sees
 * it.
 *
 * - `Unrecorded`: no state exists, so Alchemy is asking whether a key exists to
 *   adopt.
 * - `Pending`: a request that wrote nothing to Convex, or that Convex rejected.
 * - `Issuing`: a request whose response was lost, so Convex may have issued a key
 *   whose secret was never saved.
 */
type Entry = Data.TaggedEnum<{
  Unrecorded: Record<never, never>;
  Pending: Record<never, never>;
  Issuing: Record<never, never>;
}>;

const Entry = Data.taggedEnum<Entry>();

/**
 * Marks props as belonging to a key request whose outcome is not yet known,
 * which `read` then reports as `Issuing`.
 *
 * @internal
 */
export const issuing = <P extends object>(props: P): Props => ({
  ...props,
  [issuingKey]: true,
});

const inspect = (fqn: string, instanceId: string, olds: DeployKeyProps) =>
  Predicate.hasProperty(olds, issuingKey) && olds[issuingKey] === true
    ? Effect.succeed(Entry.Issuing())
    : Journal.open({ fqn, instanceId, type: DeployKey.Type }, "apply").pipe(
        Effect.as(Entry.Pending()),
        Effect.catchTag("RecoveryUnavailable", () =>
          Effect.succeed(Entry.Unrecorded()),
        ),
      );

const update = { action: "update" } as const;

const Hosted = Schema.Struct({ projectId: ProjectId.ProjectId });

/**
 * Effect that builds the Alchemy provider for `Convex.DeployKey`, which calls
 * the Convex management API through the `HttpClient` in context.
 *
 * `Convex.providers()` installs it; use that instead.
 *
 * @internal
 */
export const provider = Effect.gen(function* () {
  const { management } = yield* Platform.make;
  const keysOf = (saved: DeployKeyAttributes) =>
    management.pipe(
      Effect.flatMap((client) =>
        lookup(client.listDeployKeys(saved.deploymentName), []).pipe(
          Effect.filterOrElse(
            (keys) => keys._tag !== "Inaccessible",
            (keys) =>
              lookupDeployment(client, {
                name: saved.deploymentName,
                projectId: saved.projectId,
              }).pipe(
                Effect.map((deployment): Lookup<ReadonlyArray<KeyMetadata>> =>
                  deployment._tag === "Missing" ? Lookup.Missing() : keys,
                ),
              ),
          ),
        ),
      ),
    );
  const listed = (deploymentName: DeploymentName.DeploymentName) =>
    management.pipe(
      Effect.flatMap((client) => client.listDeployKeys(deploymentName)),
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone),
    );
  const issuedKeys = (
    deployment: DeployKeyProps["deployment"],
    deploymentName: DeploymentName.DeploymentName,
  ) =>
    management.pipe(
      Effect.flatMap((client) =>
        lookup(client.listDeployKeys(deploymentName), []).pipe(
          Effect.flatMap((keys) =>
            Match.valueTags(keys, {
              Found: ({ value }) => Effect.succeedSome(value),
              Missing: () => Effect.succeedNone,
              Inaccessible: ({ error }) =>
                Option.match(Schema.decodeUnknownOption(Hosted)(deployment), {
                  onNone: () => Effect.fail(error),
                  onSome: ({ projectId }) =>
                    lookupDeployment(client, {
                      name: deploymentName,
                      projectId,
                    }).pipe(
                      Effect.flatMap((found) =>
                        found._tag === "Missing"
                          ? Effect.succeedNone
                          : Effect.fail(error),
                      ),
                    ),
                }),
            }),
          ),
        ),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn("Convex.DeployKey.read")(function* ({
      olds,
      output,
      fqn,
      instanceId,
      previous,
    }) {
      const name =
        olds.name ?? output?.name ?? physicalName("key", fqn, instanceId);
      if (output !== undefined) {
        const keys = yield* keysOf(output);
        return yield* Match.valueTags(keys, {
          Missing: () => Effect.undefined,
          Inaccessible: ({ error }) => Effect.fail(error),
          Found: ({ value }) =>
            Effect.fromResult(lookupKey(value, name, olds, output)).pipe(
              Effect.map(Option.getOrUndefined),
            ),
        });
      }
      const entry = yield* inspect(fqn, instanceId, olds);
      return yield* Entry.$match(entry, {
        Pending: () => Effect.undefined,
        Issuing: () =>
          Effect.gen(function* () {
            const deploymentName = yield* Effect.fromResult(targetOf(olds));
            const issued = yield* issuedKeys(olds.deployment, deploymentName);
            const related = Array.filter(
              Option.getOrElse(issued, Array.empty),
              (key) => keyLabel(name, key.name),
            );
            return related.length === 0
              ? undefined
              : yield* recovery(
                  "issuance uncertain",
                  deploymentName,
                  name,
                  Array.map(related, (key) => key.id),
                );
          }),
        Unrecorded: () =>
          Effect.gen(function* () {
            const deploymentName = yield* Effect.fromResult(targetOf(olds));
            const listing = yield* listed(deploymentName);
            return yield* Option.match(listing, {
              onNone: () => Effect.undefined,
              onSome: (keys) =>
                Effect.fromResult(
                  lookupKey(
                    keys,
                    name,
                    olds,
                    previous?.deploymentName === deploymentName &&
                      previous.name === name
                      ? previous
                      : undefined,
                  ),
                ).pipe(Effect.map(Option.getOrUndefined)),
            });
          }),
      });
    }),
    diff: Effect.fn("Convex.DeployKey.diff")(function* ({
      news,
      olds,
      output,
    }) {
      if (output !== undefined) {
        yield* Effect.fromResult(savedKey(output));
      }
      if (isResolved(news)) {
        yield* Effect.fromResult(targetOf(news));
      }
      if (output === undefined) {
        return;
      }
      if (isResolved(news)) {
        yield* Effect.fromResult(unchanged(news, olds, output));
      }
      const keys = yield* keysOf(output);
      return yield* Match.valueTags(keys, {
        Missing: () => Effect.succeed(update),
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.gen(function* () {
            if (
              isResolved(news) &&
              news.deployment.name !== output.deploymentName
            ) {
              return yield* DeployKeyChangeRequiresNewResource.make({
                deploymentName: output.deploymentName,
                keyId: output.keyId,
                field: "deployment",
              });
            }
            const actual = yield* Effect.fromResult(
              lookupKey(value, output.name, olds, output),
            );
            return Option.exists(
              actual,
              (key) => !sameActions(key.allowedActions, output.allowedActions),
            )
              ? update
              : undefined;
          }),
      });
    }),
    reconcile: Effect.fn("Convex.DeployKey.reconcile")(function* ({
      fqn,
      instanceId,
      news,
      output,
      olds,
    }) {
      const owner = { fqn, instanceId, type: DeployKey.Type };
      const deploymentName = yield* Effect.fromResult(targetOf(news));
      if (output !== undefined && olds !== undefined) {
        yield* Effect.fromResult(unchanged(news, olds, output));
      }
      const client = yield* management;
      let saved = output;
      if (output !== undefined && output.deploymentName !== deploymentName) {
        const previousDeployment = yield* lookupDeployment(client, {
          name: output.deploymentName,
          projectId: output.projectId,
        });
        saved = yield* Match.valueTags(previousDeployment, {
          Missing: () => Effect.undefined,
          Inaccessible: ({ error }) => Effect.fail(error),
          Found: () =>
            Effect.fail(
              DeployKeyChangeRequiresNewResource.make({
                deploymentName: output.deploymentName,
                keyId: output.keyId,
                field: "deployment",
              }),
            ),
        });
      }
      const name =
        news.name ?? saved?.name ?? physicalName("key", fqn, instanceId);
      const before = yield* client.listDeployKeys(deploymentName);
      const found = yield* Effect.fromResult(
        lookupKey(before, name, news, saved),
      );
      if (Option.isSome(found)) {
        return found.value;
      }
      const { projectId } = yield* client.getDeployment(deploymentName);
      const journal = yield* Journal.open(owner, "apply");
      const fresh = { props: { ...news }, attr: undefined };
      const { deployKey } = yield* Journal.attempt(
        journal,
        {
          props: issuing({
            ...news,
            deployment: { ...news.deployment, projectId },
          }),
          attr: undefined,
        },
        fresh,
        () =>
          client.createDeployKey(
            deploymentName,
            news.allowedActions === undefined
              ? { name }
              : { name, allowedActions: [...news.allowedActions] },
          ),
      );
      return yield* Effect.gen(function* () {
        yield* deployKey.pipe(usableKey, Effect.fromResult);
        const after = yield* client.listDeployKeys(deploymentName);
        const added = Array.filter(
          after,
          (key) =>
            !Array.some(before, (prev) => prev.id === key.id) &&
            keyLabel(name, key.name),
        );
        const [created] = added;
        if (created === undefined || added.length !== 1) {
          return yield* recovery(
            "unverifiable issuance metadata",
            deploymentName,
            name,
            Array.map(added, (key) => key.id),
          );
        }
        if (
          news.allowedActions !== undefined &&
          !sameActions(created.allowedActions, news.allowedActions)
        ) {
          return yield* recovery(
            "issued permissions differ",
            deploymentName,
            name,
            [created.id],
          );
        }
        const attributes: DeployKeyAttributes = {
          deploymentName,
          projectId,
          name: created.name,
          keyId: created.id,
          deployKey,
          allowedActions: created.allowedActions,
        };
        yield* journal.record({ props: { ...news }, attr: attributes });
        return attributes;
      }).pipe(
        Effect.tapError(() =>
          client.deleteDeployKey(deploymentName, { id: deployKey }).pipe(
            Effect.catchTag("NotFound", () => Effect.void),
            Effect.andThen(journal.record(fresh)),
          ),
        ),
      );
    }),
    delete: Effect.fn("Convex.DeployKey.delete")(function* ({
      output,
      fqn,
      instanceId,
    }) {
      const keys = yield* keysOf(output);
      return yield* Match.valueTags(keys, {
        Missing: () => Effect.void,
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Array.some(value, (key) => key.id === output.keyId)
            ? Effect.gen(function* () {
                yield* Effect.fromResult(savedKey(output));
                yield* Journal.open(
                  { fqn, instanceId, type: DeployKey.Type },
                  "delete",
                );
                const client = yield* management;
                yield* client
                  .deleteDeployKey(output.deploymentName, {
                    id: output.deployKey,
                  })
                  .pipe(Effect.catchTag("NotFound", () => Effect.void));
              })
            : Effect.void,
      });
    }),
  } satisfies ProviderServiceInput<DeployKey>;
});

/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.DeployKey`.
 *
 * `Convex.providers()` includes it; use that instead.
 *
 * @internal
 */
export const layer = Provider.effect(DeployKey, provider);
