import { AccessTokenId, DeploymentName } from "@confect/platform";
import type {
  ManagementApi,
  ManagementClient,
  ProjectId,
} from "@confect/platform";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import { createPhysicalName } from "alchemy/PhysicalName";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { lookupDeployment } from "./Deployment.js";
import { InvalidTarget } from "./Target.js";
import type { Providers } from "./Providers.js";
import { propsFields } from "./internal/Diff.js";
import {
  isNotFoundResponse,
  Lookup,
  runLookupRequest,
} from "./internal/Lookup.js";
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
 * Convex cannot edit an issued key, so changing `deployment`, `name`, or
 * `allowedActions` replaces the key: the stack issues a new key and then
 * revokes the previous one. When the key keeps an explicit `name` on the same
 * deployment, the stack revokes the previous key first, so that Convex issues
 * the new key under that name.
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
   * name from the stack, logical ID, and stage. Convex appends a ` (<uuid>)`
   * suffix when another key on the deployment already has the name, so the
   * stack treats a key with the name, with or without that suffix, as one it
   * may have issued. An explicit name must therefore not belong to another key
   * on the deployment, including one created in the dashboard or declared by
   * another resource: the deploy fails with Alchemy's `OwnedBySomeoneElse`.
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
 * The first deploy issues the key. Removing the resource revokes it. A deploy
 * compares the declaration with the stack's state and calls Convex only when
 * the declaration changed. `alchemy drift` issues a new key when Convex no
 * longer lists the saved one. After `alchemy drift` recreated a deleted
 * `Convex.Deployment`, drift fails for its keys, whose saved declaration names
 * the deleted deployment; the next deploy replaces them.
 *
 * **Gotchas**
 *
 * - Convex returns a key only when it is issued, so the key lives in Alchemy
 *   state. Protect that state and never return the key as a stack output.
 * - When Convex's response to a key request is lost, Convex may have issued a key
 *   that the stack never received. The next deploy finds that key by its name
 *   and refuses it with Alchemy's `OwnedBySomeoneElse`, because its secret is
 *   gone. Revoke the key in Convex and deploy again.
 * - A key can never be adopted, because Convex shows its secret only once.
 *   Deploying with adoption fails with `DeployKeyRecoveryRequired`, and
 *   removing the resource afterwards leaves that key in Convex.
 * - Removing a key whose saved secret is lost revokes it by its name.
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
 * - `"adopted without its secret"`: a deploy with adoption found a key by its
 *   name, and the stack never received that key's secret. If a deploy of this
 *   stack issued the key and lost Convex's response, revoke it and deploy again
 *   without adoption. If someone else created it, give the declared key another
 *   name.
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
    deploymentName: Schema.NonEmptyString,
    keyName: Schema.String,
    keyIds: Schema.Array(AccessTokenId.AccessTokenId),
    reason: Schema.Literals([
      "missing saved secret",
      "adopted without its secret",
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
        "adopted without its secret": () =>
          "Cannot adopt the deploy key: Convex shows a key's secret only when it issues the key. If a deploy of this stack issued the key and lost Convex's response, revoke the key and deploy again without adoption. If someone else created it, give the declared key another name.",
        "unverifiable issuance metadata": () =>
          "The key list did not identify the newly issued deploy key unambiguously. Check for matching key names before retrying.",
        "issued permissions differ": () =>
          "The newly issued deploy key did not have the requested permissions. Verify the requested actions and the issuing token's permissions before retrying.",
      }),
    );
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
  { deploymentName: Schema.NonEmptyString },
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
  keyIds: ReadonlyArray<AccessTokenId.AccessTokenId>,
) =>
  DeployKeyRecoveryRequired.make({ reason, deploymentName, keyName, keyIds });

const unreceivedDeployKey = Redacted.make("");

/**
 * Returns whether the attributes describe a key that `read` found by its name:
 * the stack never received its secret, so it holds {@link unreceivedDeployKey}
 * in its place.
 */
const isFoundByName = (savedKeyAttributes: DeployKeyAttributes) =>
  Redacted.isRedacted(savedKeyAttributes.deployKey) &&
  Redacted.value(savedKeyAttributes.deployKey) ===
    Redacted.value(unreceivedDeployKey);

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
export const validateDeployKeyTarget = (deployKeyProps: {
  readonly deployment: DeployKeyProps["deployment"];
  readonly allowedActions?: DeployKeyProps["allowedActions"] | undefined;
}): Result.Result<
  DeploymentName.DeploymentName,
  InvalidTarget | EmptyAllowedActions
> => {
  if (!isDeploymentName(deployKeyProps.deployment.name)) {
    return Result.fail(
      InvalidTarget.make({
        field: "deploymentName",
        reason: "not a deployment name",
      }),
    );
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

const haveSameRequestedActions = (
  leftActions: ReadonlyArray<string> | undefined,
  rightActions: ReadonlyArray<string> | undefined,
) =>
  leftActions === undefined || rightActions === undefined
    ? leftActions === rightActions
    : haveSameActions(leftActions, rightActions);

const keyAttributesFromMetadata = (
  keyMetadata: DeployKeyMetadata,
  savedKeyAttributes: DeployKeyAttributes,
): DeployKeyAttributes => ({
  ...savedKeyAttributes,
  keyId: keyMetadata.id,
  name: keyMetadata.name,
  allowedActions: keyMetadata.allowedActions,
});

const makeKeyName = (logicalId: string, requestedName?: string) =>
  requestedName === undefined
    ? createPhysicalName({ id: logicalId, lowercase: true })
    : Effect.succeed(requestedName);

/**
 * Creates the layer that registers the Alchemy provider for `Convex.DeployKey`,
 * which calls the Convex management API through the `HttpClient` in context.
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
export const DeployKeyProvider = () =>
  Provider.effect(
    DeployKey,
    Effect.gen(function* () {
      const { resolveManagementClient } = yield* Platform.make;
      const observeDeploymentKeys = (savedKeyAttributes: DeployKeyAttributes) =>
        resolveManagementClient.pipe(
          Effect.flatMap((managementClient) =>
            runLookupRequest(
              managementClient.listDeployKeys(
                savedKeyAttributes.deploymentName,
              ),
              [],
            ).pipe(
              Effect.flatMap((keyListLookup) =>
                Match.valueTags(keyListLookup, {
                  Found: (foundKeyList) =>
                    Effect.succeed<Lookup<ReadonlyArray<DeployKeyMetadata>>>(
                      foundKeyList,
                    ),
                  Missing: (missingKeyList) =>
                    Effect.succeed<Lookup<ReadonlyArray<DeployKeyMetadata>>>(
                      missingKeyList,
                    ),
                  Inaccessible: (inaccessibleKeyList) =>
                    lookupDeployment(managementClient, {
                      name: savedKeyAttributes.deploymentName,
                      projectId: savedKeyAttributes.projectId,
                    }).pipe(
                      Effect.map(
                        (
                          deploymentLookup,
                        ): Lookup<ReadonlyArray<DeployKeyMetadata>> =>
                          Match.valueTags(deploymentLookup, {
                            Found: () => inaccessibleKeyList,
                            Missing: () => Lookup.Missing(),
                            Inaccessible: () => inaccessibleKeyList,
                          }),
                      ),
                    ),
                }),
              ),
            ),
          ),
          Effect.flatMap((keyListLookup) =>
            Match.valueTags(keyListLookup, {
              Found: ({ value: deploymentKeys }) =>
                Effect.succeedSome(deploymentKeys),
              Missing: () =>
                Effect.succeedNone as Effect.Effect<
                  Option.Option<ReadonlyArray<DeployKeyMetadata>>
                >,
              Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
            }),
          ),
        );
      const observeTrackedKey = (savedKeyAttributes: DeployKeyAttributes) =>
        observeDeploymentKeys(savedKeyAttributes).pipe(
          Effect.map(
            Option.flatMap((deploymentKeys) =>
              Array.findFirst(
                deploymentKeys,
                (deploymentKey) =>
                  deploymentKey.id === savedKeyAttributes.keyId,
              ),
            ),
          ),
        );
      return {
        stables: ["deploymentName", "projectId"],
        diff: Effect.fn(function* ({
          news: newDeployKeyProps,
          olds: oldDeployKeyProps,
          output: savedDeployKeyAttributes,
        }) {
          const requestedFields =
            propsFields<DeployKeyProps>(newDeployKeyProps);
          const requestedDeployment =
            requestedFields === undefined
              ? undefined
              : propsFields<DeployKeyProps["deployment"]>(
                  requestedFields.deployment,
                );
          if (
            requestedFields === undefined ||
            requestedDeployment === undefined ||
            !isResolved(requestedDeployment.name) ||
            !isResolved(requestedFields.name) ||
            !isResolved(requestedFields.allowedActions)
          ) {
            return { action: "replace" } as const;
          }
          yield* Effect.fromResult(
            validateDeployKeyTarget({
              deployment: { name: requestedDeployment.name },
              allowedActions: requestedFields.allowedActions,
            }),
          );
          if (savedDeployKeyAttributes === undefined) {
            return;
          }
          if (
            requestedDeployment.name !==
              savedDeployKeyAttributes.deploymentName ||
            requestedFields.name !== oldDeployKeyProps.name ||
            !haveSameRequestedActions(
              requestedFields.allowedActions,
              oldDeployKeyProps.allowedActions,
            )
          ) {
            return {
              action: "replace",
              deleteFirst:
                requestedFields.name !== undefined &&
                requestedFields.name === oldDeployKeyProps.name &&
                requestedDeployment.name ===
                  savedDeployKeyAttributes.deploymentName,
            } as const;
          }
        }),
        read: Effect.fn(function* ({
          id: logicalId,
          olds: oldDeployKeyProps,
          output: savedDeployKeyAttributes,
          previous: previousDeployKeyAttributes,
        }) {
          if (savedDeployKeyAttributes !== undefined) {
            const trackedKey = yield* observeTrackedKey(
              savedDeployKeyAttributes,
            );
            return Option.getOrUndefined(
              Option.map(trackedKey, (observedKey) =>
                keyAttributesFromMetadata(
                  observedKey,
                  savedDeployKeyAttributes,
                ),
              ),
            );
          }
          if (!isDeploymentName(oldDeployKeyProps.deployment.name)) {
            return undefined;
          }
          const deploymentName = DeploymentName.DeploymentName.make(
            oldDeployKeyProps.deployment.name,
          );
          const keyName = yield* makeKeyName(logicalId, oldDeployKeyProps.name);
          const managementClient = yield* resolveManagementClient;
          const deploymentKeys = yield* managementClient
            .listDeployKeys(deploymentName)
            .pipe(Effect.catchIf(isNotFoundResponse, () => Effect.succeed([])));
          const candidateKey = Array.findFirst(
            deploymentKeys,
            (deploymentKey) =>
              deploymentKey.id !== previousDeployKeyAttributes?.keyId &&
              isIssuedKeyName(keyName, deploymentKey.name),
          );
          if (Option.isNone(candidateKey)) {
            return undefined;
          }
          const { projectId } =
            yield* managementClient.getDeployment(deploymentName);
          return Unowned({
            deploymentName,
            projectId,
            keyId: candidateKey.value.id,
            name: candidateKey.value.name,
            deployKey: unreceivedDeployKey,
            allowedActions: candidateKey.value.allowedActions,
          } satisfies DeployKeyAttributes);
        }),
        reconcile: Effect.fn(function* ({
          id: logicalId,
          news: newDeployKeyProps,
          output: savedDeployKeyAttributes,
        }) {
          const deploymentName = yield* Effect.fromResult(
            validateDeployKeyTarget(newDeployKeyProps),
          );
          const managementClient = yield* resolveManagementClient;
          if (
            savedDeployKeyAttributes !== undefined &&
            savedDeployKeyAttributes.deploymentName === deploymentName
          ) {
            const trackedKey = yield* observeTrackedKey(
              savedDeployKeyAttributes,
            );
            if (Option.isSome(trackedKey)) {
              if (isFoundByName(savedDeployKeyAttributes)) {
                return yield* recoveryRequired(
                  "adopted without its secret",
                  deploymentName,
                  trackedKey.value.name,
                  [trackedKey.value.id],
                );
              }
              yield* Effect.fromResult(
                readSavedDeployKey(savedDeployKeyAttributes),
              );
              return keyAttributesFromMetadata(
                trackedKey.value,
                savedDeployKeyAttributes,
              );
            }
          }
          const keyName = yield* makeKeyName(logicalId, newDeployKeyProps.name);
          const keysBeforeIssuance =
            yield* managementClient.listDeployKeys(deploymentName);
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
                .pipe(Effect.catchIf(isNotFoundResponse, () => Effect.void)),
            ),
          );
        }),
        delete: Effect.fn(function* ({ output: savedDeployKeyAttributes }) {
          const deploymentKeys = yield* observeDeploymentKeys(
            savedDeployKeyAttributes,
          );
          const trackedKey = Option.flatMap(
            deploymentKeys,
            Array.findFirst(
              (deploymentKey) =>
                deploymentKey.id === savedDeployKeyAttributes.keyId,
            ),
          );
          if (
            Option.isNone(trackedKey) ||
            isFoundByName(savedDeployKeyAttributes)
          ) {
            return;
          }
          const savedDeployKey = readSavedDeployKey(savedDeployKeyAttributes);
          const sameNameKeys = Array.filter(
            Option.getOrElse(deploymentKeys, () => []),
            (deploymentKey) => deploymentKey.name === trackedKey.value.name,
          );
          if (Result.isFailure(savedDeployKey) && sameNameKeys.length !== 1) {
            return yield* savedDeployKey.failure;
          }
          const managementClient = yield* resolveManagementClient;
          yield* managementClient
            .deleteDeployKey(savedDeployKeyAttributes.deploymentName, {
              id: Result.isSuccess(savedDeployKey)
                ? savedDeployKeyAttributes.deployKey
                : trackedKey.value.name,
            })
            .pipe(Effect.catchIf(isNotFoundResponse, () => Effect.void));
        }),
      };
    }),
  );
