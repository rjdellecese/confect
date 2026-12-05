import { DeploymentName } from "@confect/platform";
import type {
  AccessTokenId,
  ManagementApi,
  ManagementClient,
  ProjectId,
} from "@confect/platform";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Array from "effect/Array";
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
import { Lookup, runLookupRequest } from "./internal/Lookup.js";
import { physicalName } from "./internal/PhysicalName.js";
import * as Platform from "./internal/Platform.js";
import { isDeploymentName, readUsableDeployKey } from "./internal/Target.js";

type DeployKeyMetadata = ManagementClient.DeployKey;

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
 * Convex no longer lists the key, or confirms that the key's deployment was
 * deleted, for example after a `Convex.Deployment` was recreated, the next
 * deploy issues a key for the deployment the resource now names. A deleted key
 * no longer works, so this rotates nothing that still grants access.
 *
 * **Gotchas**
 *
 * - Convex returns a key only when it is issued, so the key lives in Alchemy
 *   state. Protect that state and never return the key as a stack output.
 * - When Convex's response to a key request is lost, Convex may have issued a key
 *   that the stack never received. The next deploy issues another one, and the
 *   unreceived key stays on the deployment until you revoke it.
 *
 * @category Resources
 */
export const DeployKey = Resource<DeployKey>("Convex.DeployKey");

const DeployKeyRecoveryRequiredTypeId =
  "~@confect/alchemy/DeployKey/DeployKeyRecoveryRequired";

/**
 * A `Convex.DeployKey` that the resource cannot use or verify without a
 * person's decision.
 *
 * **Details**
 *
 * Use `reason` and the matching `keyIds` to decide what to do:
 *
 * - `"missing saved secret"`: the state lost the secret of a key that Convex
 *   still lists. Restore the protected state, or revoke the key so the next
 *   deploy issues a new one.
 * - `"unverifiable issuance metadata"`: the key list did not identify the new key
 *   unambiguously, so the resource revoked it. Check for keys with a matching
 *   name.
 * - `"issued permissions differ"`: the new key lacked the requested actions, so
 *   the resource revoked it. Check the request and the issuing token's
 *   permissions.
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
  static is(value: unknown): value is DeployKeyRecoveryRequired {
    return Predicate.hasProperty(value, DeployKeyRecoveryRequiredTypeId);
  }

  override get message(): string {
    return Match.value(this.reason).pipe(
      Match.literalsExhaustive({
        "missing saved secret": () =>
          "Cannot use the deploy key: missing saved secret. Restore its protected state, or revoke the key so the next deploy issues a new one.",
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
  static is(value: unknown): value is DeployKeyChangeRequiresNewResource {
    return Predicate.hasProperty(
      value,
      DeployKeyChangeRequiresNewResourceTypeId,
    );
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
  static is(value: unknown): value is EmptyAllowedActions {
    return Predicate.hasProperty(value, EmptyAllowedActionsTypeId);
  }

  override get message() {
    return `A deploy key needs at least one allowed action.`;
  }
}

const haveSameActions = (
  leftActions: ReadonlyArray<string>,
  rightActions: ReadonlyArray<string>,
) =>
  Equal.equals(
    Array.sort(leftActions, Order.String),
    Array.sort(rightActions, Order.String),
  );

const recoveryRequired = (
  reason: DeployKeyRecoveryRequired["reason"],
  deploymentName: string,
  keyName: string,
  keyIds: ReadonlyArray<number>,
) =>
  DeployKeyRecoveryRequired.make({ reason, deploymentName, keyName, keyIds });

const readSavedDeployKey = (savedKeyAttributes: DeployKeyAttributes) =>
  readUsableDeployKey(savedKeyAttributes.deployKey).pipe(
    Result.mapError(() =>
      recoveryRequired(
        "missing saved secret",
        savedKeyAttributes.deploymentName,
        savedKeyAttributes.name,
        [savedKeyAttributes.keyId],
      ),
    ),
  );

/**
 * Checks a key request and returns its deployment's name.
 *
 * @internal
 */
export const validateDeployKeyTarget = (
  deployKeyProps: DeployKeyProps,
): Result.Result<
  DeploymentName.DeploymentName,
  InvalidTarget | EmptyAllowedActions
> => {
  if (!isDeploymentName(deployKeyProps.deployment.name)) {
    return Result.fail(InvalidTarget.make({ field: "deploymentName" }));
  }
  if (deployKeyProps.allowedActions?.length === 0) {
    return Result.fail(
      EmptyAllowedActions.make({
        deploymentName: deployKeyProps.deployment.name,
      }),
    );
  }
  return Result.succeed(
    DeploymentName.DeploymentName.make(deployKeyProps.deployment.name),
  );
};

/**
 * Refuses a change that Convex cannot apply to an issued key. A change of
 * deployment is checked separately, because it is allowed once Convex confirms
 * the old deployment was deleted.
 *
 * @internal
 */
export const verifyDeployKeyUnchanged = (
  newDeployKeyProps: DeployKeyProps,
  oldDeployKeyProps: DeployKeyProps,
  savedKeyAttributes: DeployKeyAttributes,
) => {
  const changedField =
    newDeployKeyProps.name !== oldDeployKeyProps.name
      ? "name"
      : (newDeployKeyProps.allowedActions === undefined) !==
            (oldDeployKeyProps.allowedActions === undefined) ||
          !haveSameActions(
            newDeployKeyProps.allowedActions ?? [],
            oldDeployKeyProps.allowedActions ?? [],
          )
        ? "allowedActions"
        : undefined;
  return changedField === undefined
    ? Result.void
    : Result.fail(
        DeployKeyChangeRequiresNewResource.make({
          deploymentName: savedKeyAttributes.deploymentName,
          keyId: savedKeyAttributes.keyId,
          field: changedField,
        }),
      );
};

/**
 * Returns whether `actual` is the key name Convex gave a key requested as
 * `requested`: the same name, or the name with a ` (<uuid>)` suffix.
 *
 * @internal
 */
export const isIssuedKeyName = (requestedName: string, actualName: string) =>
  actualName === requestedName ||
  (String.startsWith(requestedName)(actualName) &&
    /^ \([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)$/u.test(
      String.slice(requestedName.length)(actualName),
    ));

/**
 * Finds the key that saved attributes track among a deployment's keys, or none
 * when Convex no longer lists it.
 */
const findTrackedKey = (
  deploymentKeys: ReadonlyArray<DeployKeyMetadata>,
  deployKeyProps: DeployKeyProps,
  savedKeyAttributes: DeployKeyAttributes,
): Result.Result<
  Option.Option<DeployKeyAttributes>,
  DeployKeyRecoveryRequired | DeployKeyChangeRequiresNewResource
> =>
  Result.gen(function* () {
    const trackedKey = Array.findFirst(
      deploymentKeys,
      (deploymentKey) =>
        deploymentKey.id === savedKeyAttributes.keyId &&
        deploymentKey.name === savedKeyAttributes.name,
    );
    if (Option.isNone(trackedKey)) {
      return Option.none();
    }
    yield* readSavedDeployKey(savedKeyAttributes);
    if (
      deployKeyProps.allowedActions !== undefined &&
      !haveSameActions(
        deployKeyProps.allowedActions,
        trackedKey.value.allowedActions,
      )
    ) {
      return yield* Result.fail(
        DeployKeyChangeRequiresNewResource.make({
          deploymentName: savedKeyAttributes.deploymentName,
          keyId: savedKeyAttributes.keyId,
          field: "allowedActions",
        }),
      );
    }
    return Option.some({
      ...savedKeyAttributes,
      allowedActions: trackedKey.value.allowedActions,
    });
  });

const updateAction = { action: "update" } as const;

/**
 * Effect that builds the Alchemy provider for `Convex.DeployKey`, which calls
 * the Convex management API through the `HttpClient` in context.
 *
 * `Convex.providers()` installs it; use that instead.
 *
 * @internal
 */
export const provider = Effect.gen(function* () {
  const { makeManagementClient } = yield* Platform.make;
  const lookupKeysForSavedDeployment = (
    savedKeyAttributes: DeployKeyAttributes,
  ) =>
    makeManagementClient.pipe(
      Effect.flatMap((managementClient) =>
        runLookupRequest(
          managementClient.listDeployKeys(savedKeyAttributes.deploymentName),
          [],
        ).pipe(
          Effect.filterOrElse(
            (keyListLookup) => keyListLookup._tag !== "Inaccessible",
            (keyListLookup) =>
              lookupDeployment(managementClient, {
                name: savedKeyAttributes.deploymentName,
                projectId: savedKeyAttributes.projectId,
              }).pipe(
                Effect.map(
                  (
                    deploymentLookup,
                  ): Lookup<ReadonlyArray<DeployKeyMetadata>> =>
                    deploymentLookup._tag === "Missing"
                      ? Lookup.Missing()
                      : keyListLookup,
                ),
              ),
          ),
        ),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn(function* ({
      olds: oldDeployKeyProps,
      output: savedDeployKeyAttributes,
    }) {
      if (savedDeployKeyAttributes === undefined) {
        return undefined;
      }
      const keyListLookup = yield* lookupKeysForSavedDeployment(
        savedDeployKeyAttributes,
      );
      return yield* Match.valueTags(keyListLookup, {
        Missing: () => Effect.undefined,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: deploymentKeys }) =>
          Effect.fromResult(
            findTrackedKey(
              deploymentKeys,
              oldDeployKeyProps,
              savedDeployKeyAttributes,
            ),
          ).pipe(Effect.map(Option.getOrUndefined)),
      });
    }),
    diff: Effect.fn(function* ({
      news: newDeployKeyProps,
      olds: oldDeployKeyProps,
      output: savedDeployKeyAttributes,
    }) {
      if (isResolved(newDeployKeyProps)) {
        yield* Effect.fromResult(validateDeployKeyTarget(newDeployKeyProps));
      }
      if (savedDeployKeyAttributes === undefined) {
        return;
      }
      if (isResolved(newDeployKeyProps)) {
        yield* Effect.fromResult(
          verifyDeployKeyUnchanged(
            newDeployKeyProps,
            oldDeployKeyProps,
            savedDeployKeyAttributes,
          ),
        );
      }
      const keyListLookup = yield* lookupKeysForSavedDeployment(
        savedDeployKeyAttributes,
      );
      return yield* Match.valueTags(keyListLookup, {
        Missing: () => Effect.succeed(updateAction),
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: deploymentKeys }) =>
          Effect.gen(function* () {
            if (
              isResolved(newDeployKeyProps) &&
              newDeployKeyProps.deployment.name !==
                savedDeployKeyAttributes.deploymentName
            ) {
              return yield* DeployKeyChangeRequiresNewResource.make({
                deploymentName: savedDeployKeyAttributes.deploymentName,
                keyId: savedDeployKeyAttributes.keyId,
                field: "deployment",
              });
            }
            const trackedKeyAttributes = yield* Effect.fromResult(
              findTrackedKey(
                deploymentKeys,
                oldDeployKeyProps,
                savedDeployKeyAttributes,
              ),
            );
            return Option.match(trackedKeyAttributes, {
              onNone: () => updateAction,
              onSome: (trackedKey) =>
                haveSameActions(
                  trackedKey.allowedActions,
                  savedDeployKeyAttributes.allowedActions,
                )
                  ? undefined
                  : updateAction,
            });
          }),
      });
    }),
    reconcile: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      news: newDeployKeyProps,
      output: savedDeployKeyAttributes,
      olds: oldDeployKeyProps,
    }) {
      const deploymentName = yield* Effect.fromResult(
        validateDeployKeyTarget(newDeployKeyProps),
      );
      if (
        savedDeployKeyAttributes !== undefined &&
        oldDeployKeyProps !== undefined
      ) {
        yield* Effect.fromResult(
          verifyDeployKeyUnchanged(
            newDeployKeyProps,
            oldDeployKeyProps,
            savedDeployKeyAttributes,
          ),
        );
      }
      const managementClient = yield* makeManagementClient;
      let retainedKeyAttributes = savedDeployKeyAttributes;
      if (
        savedDeployKeyAttributes !== undefined &&
        savedDeployKeyAttributes.deploymentName !== deploymentName
      ) {
        const previousDeployment = yield* lookupDeployment(managementClient, {
          name: savedDeployKeyAttributes.deploymentName,
          projectId: savedDeployKeyAttributes.projectId,
        });
        retainedKeyAttributes = yield* Match.valueTags(previousDeployment, {
          Missing: () => Effect.undefined,
          Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
          Found: () =>
            Effect.fail(
              DeployKeyChangeRequiresNewResource.make({
                deploymentName: savedDeployKeyAttributes.deploymentName,
                keyId: savedDeployKeyAttributes.keyId,
                field: "deployment",
              }),
            ),
        });
      }
      const keysBeforeIssuance =
        yield* managementClient.listDeployKeys(deploymentName);
      if (retainedKeyAttributes !== undefined) {
        const trackedKeyAttributes = yield* Effect.fromResult(
          findTrackedKey(
            keysBeforeIssuance,
            newDeployKeyProps,
            retainedKeyAttributes,
          ),
        );
        if (Option.isSome(trackedKeyAttributes)) {
          return trackedKeyAttributes.value;
        }
      }
      const keyName =
        newDeployKeyProps.name ??
        physicalName("key", fullyQualifiedName, instanceId);
      const { projectId } =
        yield* managementClient.getDeployment(deploymentName);
      const { deployKey } = yield* managementClient.createDeployKey(
        deploymentName,
        newDeployKeyProps.allowedActions === undefined
          ? { name: keyName }
          : {
              name: keyName,
              allowedActions: [...newDeployKeyProps.allowedActions],
            },
      );
      return yield* Effect.gen(function* () {
        yield* deployKey.pipe(readUsableDeployKey, Effect.fromResult);
        const keysAfterIssuance =
          yield* managementClient.listDeployKeys(deploymentName);
        const addedKeys = Array.filter(
          keysAfterIssuance,
          (deploymentKey) =>
            !Array.some(
              keysBeforeIssuance,
              (previousKey) => previousKey.id === deploymentKey.id,
            ) && isIssuedKeyName(keyName, deploymentKey.name),
        );
        const [createdKey] = addedKeys;
        if (createdKey === undefined || addedKeys.length !== 1) {
          return yield* recoveryRequired(
            "unverifiable issuance metadata",
            deploymentName,
            keyName,
            Array.map(addedKeys, (addedKey) => addedKey.id),
          );
        }
        if (
          newDeployKeyProps.allowedActions !== undefined &&
          !haveSameActions(
            createdKey.allowedActions,
            newDeployKeyProps.allowedActions,
          )
        ) {
          return yield* recoveryRequired(
            "issued permissions differ",
            deploymentName,
            keyName,
            [createdKey.id],
          );
        }
        return {
          deploymentName,
          projectId,
          name: createdKey.name,
          keyId: createdKey.id,
          deployKey,
          allowedActions: createdKey.allowedActions,
        } satisfies DeployKeyAttributes;
      }).pipe(
        Effect.tapError(() =>
          managementClient
            .deleteDeployKey(deploymentName, { id: deployKey })
            .pipe(Effect.catchTag("NotFound", () => Effect.void)),
        ),
      );
    }),
    delete: Effect.fn(function* ({ output: savedDeployKeyAttributes }) {
      const keyListLookup = yield* lookupKeysForSavedDeployment(
        savedDeployKeyAttributes,
      );
      return yield* Match.valueTags(keyListLookup, {
        Missing: () => Effect.void,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: deploymentKeys }) =>
          Array.some(
            deploymentKeys,
            (deploymentKey) =>
              deploymentKey.id === savedDeployKeyAttributes.keyId,
          )
            ? Effect.gen(function* () {
                yield* Effect.fromResult(
                  readSavedDeployKey(savedDeployKeyAttributes),
                );
                const managementClient = yield* makeManagementClient;
                yield* managementClient
                  .deleteDeployKey(savedDeployKeyAttributes.deploymentName, {
                    id: savedDeployKeyAttributes.deployKey,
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
