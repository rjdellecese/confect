import {
  DeploymentReference,
  DeploymentType,
  ProjectId,
  RegionName,
} from "@confect/platform";
import type {
  DeploymentName,
  ManagementApi,
  ManagementClient,
} from "@confect/platform";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import type { PropsInput } from "alchemy/Input";
import { createPhysicalName } from "alchemy/PhysicalName";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type { InvalidTarget } from "./Target.js";
import type { Providers } from "./Providers.js";
import { propsFields, recreateAction } from "./internal/Diff.js";
import {
  Lookup,
  runLookupRequest,
  runDeletionRequest,
  isNotFoundResponse,
} from "./internal/Lookup.js";
import * as Platform from "./internal/Platform.js";
import { normalizeConvexCloudUrl } from "./internal/Target.js";

type ConvexDeployment = ManagementApi.PlatformDeploymentResponse;

/**
 * Desired state of a `Convex.Deployment`.
 *
 * **Gotchas**
 *
 * Changing `projectId`, `type`, or `region` replaces the deployment: the stack
 * creates a new, empty deployment, and the previous one and its data follow the
 * removal policy. When one of them is not known until the deploy runs, for
 * example because the `Convex.Project` is replaced in the same deploy, the
 * stack plans an update. If the value then differs, the deploy fails with
 * `DeploymentIdentityChanged`, and the next deploy replaces the deployment.
 *
 * @category Models
 */
export interface DeploymentProps {
  /**
   * The project that contains the deployment, usually a `Convex.Project`'s
   * `projectId`.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The deployment type, such as `"prod"` or `"dev"`.
   *
   * @category Models
   */
  readonly type: ManagementApi.CreateDeploymentType;
  /**
   * An identifier that is unique among the project's deployments. When omitted,
   * the resource generates a stable reference from the stack, logical ID, and
   * stage. Changing it updates the deployment's reference in place.
   *
   * @category Models
   */
  readonly reference?: string;
  /**
   * The region to create the deployment in. When omitted, Convex selects the
   * region.
   *
   * @category Models
   */
  readonly region?: ManagementApi.RegionName;
}

/**
 * Observed state of a `Convex.Deployment`.
 *
 * @category Models
 */
export interface DeploymentAttributes {
  /**
   * The project that contains the deployment.
   *
   * @category Models
   */
  readonly projectId: ProjectId.ProjectId;
  /**
   * The deployment's name, such as `happy-animal-123`.
   *
   * @category Models
   */
  readonly name: DeploymentName.DeploymentName;
  /**
   * The deployment's reference.
   *
   * @category Models
   */
  readonly reference: DeploymentReference.DeploymentReference;
  /**
   * The deployment type.
   *
   * @category Models
   */
  readonly type: ManagementApi.CreateDeploymentType;
  /**
   * The deployment's Convex cloud URL, such as
   * `https://happy-animal-123.convex.cloud`.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * The region that hosts the deployment.
   *
   * @category Models
   */
  readonly region: ManagementApi.RegionName;
}

/**
 * A Convex cloud deployment managed by a stack, with {@link DeploymentProps} as
 * its input and {@link DeploymentAttributes} as its output.
 *
 * @category Resources
 */
export type Deployment = Resource<
  "Convex.Deployment",
  DeploymentProps,
  DeploymentAttributes,
  never,
  Providers
>;

/**
 * Declares a Convex cloud deployment in a project.
 *
 * **Details**
 *
 * The first deploy creates the deployment. When the project already has a
 * deployment with the requested reference, the resource manages it only with
 * Alchemy adoption, such as `adopt(true)` or `--adopt`. Otherwise the deploy
 * fails with Alchemy's `OwnedBySomeoneElse`, or with Convex's
 * `DeploymentReferenceAlreadyExists` when that deployment has another type or
 * region or appeared after planning. Removing the resource keeps the deployment
 * in Convex by default.
 *
 * A deploy compares the declaration with the stack's state, and asks Convex
 * only whether the saved deployment still exists. It creates a deployment that
 * was deleted outside the stack again in the same project, and plans every
 * resource that reads the deployment's outputs after it. The new deployment is
 * empty and has a new name and URL, so the same deploy replaces its
 * `Convex.DeployKey` resources, writes each `Convex.EnvironmentVariable`, and
 * pushes its code there. Run `alchemy drift` to restore a reference that was
 * changed outside the stack. Drift also recreates a deleted deployment, but
 * fails for its deploy keys, and the next deploy replaces them.
 *
 * **Gotchas**
 *
 * - With `RemovalPolicy.destroy()`, removing or replacing the resource deletes
 *   the deployment and all of its data and files.
 * - Replacing a deployment that keeps an explicit `reference` in the same project
 *   deletes the previous deployment first, because a reference is unique within
 *   a project. Under the default removal policy the previous deployment stays,
 *   and Convex refuses the new one.
 * - A local deployment fails with `UnsupportedLocalDeployment`.
 *
 * **Example** (Provisioning a project, deployment, and deploy key)
 *
 * ```ts
 * import * as Confect from "@confect/alchemy/Confect";
 * import * as Convex from "@confect/alchemy/Convex";
 * import * as Effect from "effect/Effect";
 *
 * const infrastructure = Effect.gen(function* () {
 *   const project = yield* Convex.Project("Project", {
 *     name: "notes-production",
 *   });
 *   const deployment = yield* Convex.Deployment("Deployment", {
 *     projectId: project.projectId,
 *     type: "prod",
 *     reference: "notes-production",
 *   });
 *   const key = yield* Convex.DeployKey("DeployKey", {
 *     deployment,
 *     allowedActions: Confect.backendDeployKeyActions,
 *   });
 *   return { deployment, key };
 * });
 * ```
 *
 * @category Resources
 */
export const Deployment = Resource<Deployment>("Convex.Deployment", {
  defaultRemovalPolicy: "retain",
});

/**
 * The fields that identify a deployment's data. A deployment never changes
 * them.
 */
const DeploymentIdentity = Schema.Struct({
  projectId: ProjectId.ProjectId,
  type: DeploymentType.DeploymentType,
  region: Schema.optional(RegionName.RegionName),
});

type DeploymentIdentity = typeof DeploymentIdentity.Type;

const DeploymentIdentityField = Schema.Literals(
  Struct.keys(DeploymentIdentity.fields),
);

const DeploymentIdentityChangedTypeId =
  "~@confect/alchemy/Deployment/DeploymentIdentityChanged";

/**
 * A `Convex.Deployment` whose existing deployment has a different `field` than
 * the declaration requests, for example after its type was changed outside the
 * stack. The resource never changes these fields in place; change the
 * declaration to replace the deployment, or restore the field in Convex.
 *
 * @category Errors
 */
export class DeploymentIdentityChanged extends Schema.TaggedError<DeploymentIdentityChanged>()(
  "DeploymentIdentityChanged",
  {
    deploymentName: Schema.NonEmptyString,
    field: DeploymentIdentityField,
    current: Schema.NonEmptyString,
    requested: Schema.NonEmptyString,
  },
) {
  /**
   * Marks this value as a `DeploymentIdentityChanged` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeploymentIdentityChangedTypeId] = DeploymentIdentityChangedTypeId;

  /**
   * Returns `true` when the value is a `DeploymentIdentityChanged`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is DeploymentIdentityChanged {
    return Predicate.hasProperty(value, DeploymentIdentityChangedTypeId);
  }

  override get message() {
    return `Cannot reconcile deployment: conflicting ${this.field}.`;
  }
}

const UnsupportedLocalDeploymentTypeId =
  "~@confect/alchemy/Deployment/UnsupportedLocalDeployment";

/**
 * A `Convex.Deployment` that resolved to a local deployment. The resources
 * manage Convex cloud deployments only.
 *
 * @category Errors
 */
export class UnsupportedLocalDeployment extends Schema.TaggedError<UnsupportedLocalDeployment>()(
  "UnsupportedLocalDeployment",
  { deploymentName: Schema.NonEmptyString },
) {
  /**
   * Marks this value as an `UnsupportedLocalDeployment` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnsupportedLocalDeploymentTypeId] =
    UnsupportedLocalDeploymentTypeId;

  /**
   * Returns `true` when the value is an `UnsupportedLocalDeployment`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is UnsupportedLocalDeployment {
    return Predicate.hasProperty(value, UnsupportedLocalDeploymentTypeId);
  }

  override get message() {
    return `Local deployments are not supported.`;
  }
}

type DeploymentError =
  | DeploymentIdentityChanged
  | UnsupportedLocalDeployment
  | InvalidTarget;

const verifyIdentityUnchanged = (
  deploymentName: string,
  requestedIdentity: DeploymentIdentity,
  currentIdentity: DeploymentIdentity,
): Result.Result<void, DeploymentIdentityChanged> => {
  const changedField = Array.findFirst(
    DeploymentIdentityField.literals,
    (identityField) =>
      currentIdentity[identityField] !== undefined &&
      requestedIdentity[identityField] !== undefined &&
      currentIdentity[identityField] !== requestedIdentity[identityField],
  );
  return Option.isNone(changedField)
    ? Result.void
    : Result.fail(
        DeploymentIdentityChanged.make({
          deploymentName,
          field: changedField.value,
          current: globalThis.String(currentIdentity[changedField.value]),
          requested: globalThis.String(requestedIdentity[changedField.value]),
        }),
      );
};

const deploymentIdentityFromConvexDeployment = (
  convexDeployment: ConvexDeployment,
): DeploymentIdentity => ({
  projectId: convexDeployment.projectId,
  type: convexDeployment.deploymentType,
  region: Match.value(convexDeployment).pipe(
    Match.discriminatorsExhaustive("kind")({
      cloud: ({ region }) => region,
      local: () => undefined,
    }),
  ),
});

/**
 * Checks that a Convex deployment is a cloud deployment with the requested
 * identity and returns its attributes.
 */
const deploymentAttributesFromConvexDeployment = (
  convexDeployment: ConvexDeployment,
  requestedIdentity: DeploymentIdentity,
): Result.Result<DeploymentAttributes, DeploymentError> =>
  Result.gen(function* () {
    const cloudDeployment = yield* Match.value(convexDeployment).pipe(
      Match.discriminatorsExhaustive("kind")({
        cloud: (cloudConvexDeployment) => Result.succeed(cloudConvexDeployment),
        local: (localConvexDeployment) =>
          Result.fail(
            UnsupportedLocalDeployment.make({
              deploymentName: localConvexDeployment.name,
            }),
          ),
      }),
    );
    yield* verifyIdentityUnchanged(
      cloudDeployment.name,
      requestedIdentity,
      deploymentIdentityFromConvexDeployment(cloudDeployment),
    );
    const convexCloudUrl = yield* normalizeConvexCloudUrl(
      cloudDeployment.deploymentUrl,
      cloudDeployment.name,
    );
    return {
      projectId: cloudDeployment.projectId,
      name: cloudDeployment.name,
      reference: cloudDeployment.reference,
      type: cloudDeployment.deploymentType,
      url: convexCloudUrl,
      region: cloudDeployment.region,
    };
  });

/**
 * Looks up a deployment that the stack saved. Convex answers 404 for a deleted
 * deployment and for one the access token cannot see, so a 404 counts as
 * `Missing` only when its project is gone or no longer lists it.
 *
 * @internal
 */
export const lookupDeployment = (
  managementClient: ManagementClient.Service,
  savedDeployment: {
    readonly name: DeploymentName.DeploymentName;
    readonly projectId: ProjectId.ProjectId;
  },
) =>
  runLookupRequest(
    managementClient.getDeployment(savedDeployment.name),
    [],
  ).pipe(
    Effect.flatMap((deploymentLookup) =>
      Match.valueTags(deploymentLookup, {
        Found: (foundDeployment) =>
          Effect.succeed<Lookup<ConvexDeployment>>(foundDeployment),
        Missing: (missingDeployment) =>
          Effect.succeed<Lookup<ConvexDeployment>>(missingDeployment),
        Inaccessible: () =>
          runLookupRequest(
            managementClient.listDeployments(savedDeployment.projectId),
            ["ProjectNotFound"],
          ).pipe(
            Effect.map((projectDeploymentsLookup): Lookup<ConvexDeployment> =>
              Match.valueTags(projectDeploymentsLookup, {
                Found: ({ value: projectDeployments }) =>
                  Option.match(
                    Array.findFirst(
                      projectDeployments,
                      (convexDeployment) =>
                        convexDeployment.name === savedDeployment.name,
                    ),
                    {
                      onNone: () => Lookup.Missing(),
                      onSome: (convexDeployment) =>
                        Lookup.Found({ value: convexDeployment }),
                    },
                  ),
                Missing: () => Lookup.Missing(),
                Inaccessible: ({ notFoundError }) =>
                  Lookup.Inaccessible({ notFoundError }),
              }),
            ),
          ),
      }),
    ),
  );

/**
 * Plans the change from a deployment's saved state to its declaration. A
 * deployment never changes its project, type, or region, so a change to one of
 * them replaces it. One that is still unresolved, such as the ID of a project
 * whose last update failed, plans an update instead, and reconcile fails with
 * `DeploymentIdentityChanged` if the resolved value differs.
 */
const planDeploymentChange = (
  requestedDeployment: PropsInput<DeploymentProps> | undefined,
  savedDeploymentAttributes: DeploymentAttributes | undefined,
) => {
  if (savedDeploymentAttributes === undefined) {
    return undefined;
  }
  if (
    requestedDeployment === undefined ||
    !isResolved(requestedDeployment.projectId) ||
    !isResolved(requestedDeployment.type) ||
    !isResolved(requestedDeployment.region)
  ) {
    return { action: "update" } as const;
  }
  if (
    requestedDeployment.projectId === savedDeploymentAttributes.projectId &&
    requestedDeployment.type === savedDeploymentAttributes.type &&
    (requestedDeployment.region === undefined ||
      requestedDeployment.region === savedDeploymentAttributes.region)
  ) {
    return undefined;
  }
  return {
    action: "replace",
    deleteFirst:
      requestedDeployment.projectId === savedDeploymentAttributes.projectId &&
      requestedDeployment.reference === savedDeploymentAttributes.reference,
  } as const;
};

const makeDeploymentReference = (
  logicalId: string,
  requestedReference?: string,
) =>
  (requestedReference === undefined
    ? createPhysicalName({
        id: logicalId,
        maxLength: 100,
        lowercase: true,
        forbiddenPrefixes: ["local-"],
      })
    : Effect.succeed(requestedReference)
  ).pipe(
    Effect.map((deploymentReference) =>
      DeploymentReference.DeploymentReference.make(deploymentReference),
    ),
  );

/**
 * Creates the layer that registers the Alchemy provider for
 * `Convex.Deployment`, which calls the Convex management API through the
 * `HttpClient` in context.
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
export const DeploymentProvider = () =>
  Provider.effect(
    Deployment,
    Effect.gen(function* () {
      const { resolveManagementClient } = yield* Platform.make;
      const findDeploymentByReference = (
        projectId: ProjectId.ProjectId,
        deploymentReference: DeploymentReference.DeploymentReference,
      ) =>
        resolveManagementClient.pipe(
          Effect.flatMap((managementClient) =>
            managementClient.getProjectDeployment(projectId, {
              reference: deploymentReference,
            }),
          ),
          Effect.map((convexDeployment) =>
            Match.value(convexDeployment).pipe(
              Match.discriminatorsExhaustive("kind")({
                cloud: (cloudConvexDeployment) =>
                  Option.some(cloudConvexDeployment),
                local: () => Option.none(),
              }),
            ),
          ),
          Effect.catchIf(isNotFoundResponse, () => Effect.succeedNone),
        );
      const observeTrackedDeployment = (
        savedDeploymentAttributes: DeploymentAttributes,
      ) =>
        resolveManagementClient.pipe(
          Effect.flatMap((managementClient) =>
            lookupDeployment(managementClient, savedDeploymentAttributes),
          ),
          Effect.flatMap((trackedDeploymentLookup) =>
            Match.valueTags(trackedDeploymentLookup, {
              Found: ({ value: convexDeployment }) =>
                Effect.succeedSome(convexDeployment),
              Missing: () => Effect.succeedNone,
              Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
            }),
          ),
        );
      return {
        stables: ["projectId", "name", "type", "region", "url"],
        diff: Effect.fn(function* ({
          news: newDeploymentProps,
          output: savedDeploymentAttributes,
        }) {
          const plannedChange = planDeploymentChange(
            propsFields<DeploymentProps>(newDeploymentProps),
            savedDeploymentAttributes,
          );
          if (
            plannedChange?.action === "replace" ||
            savedDeploymentAttributes === undefined
          ) {
            return plannedChange;
          }
          const trackedDeployment = yield* observeTrackedDeployment(
            savedDeploymentAttributes,
          );
          return Option.isNone(trackedDeployment)
            ? recreateAction
            : plannedChange;
        }),
        read: Effect.fn(function* ({
          id: logicalId,
          olds: oldDeploymentProps,
          output: savedDeploymentAttributes,
        }) {
          if (savedDeploymentAttributes !== undefined) {
            const trackedDeployment = yield* observeTrackedDeployment(
              savedDeploymentAttributes,
            );
            if (Option.isNone(trackedDeployment)) {
              return undefined;
            }
            return yield* Effect.fromResult(
              deploymentAttributesFromConvexDeployment(
                trackedDeployment.value,
                savedDeploymentAttributes,
              ),
            );
          }
          const deploymentReference = yield* makeDeploymentReference(
            logicalId,
            oldDeploymentProps.reference,
          );
          const candidateDeployment = yield* findDeploymentByReference(
            oldDeploymentProps.projectId,
            deploymentReference,
          );
          if (Option.isNone(candidateDeployment)) {
            return undefined;
          }
          const candidateAttributes = deploymentAttributesFromConvexDeployment(
            candidateDeployment.value,
            oldDeploymentProps,
          );
          if (
            Result.isFailure(candidateAttributes) &&
            DeploymentIdentityChanged.is(candidateAttributes.failure)
          ) {
            return undefined;
          }
          const adoptableAttributes =
            yield* Effect.fromResult(candidateAttributes);
          return Unowned(adoptableAttributes);
        }),
        reconcile: Effect.fn(function* ({
          id: logicalId,
          news: newDeploymentProps,
          output: savedDeploymentAttributes,
        }) {
          const deploymentReference = yield* makeDeploymentReference(
            logicalId,
            newDeploymentProps.reference,
          );
          const managementClient = yield* resolveManagementClient;
          const trackedDeployment =
            savedDeploymentAttributes === undefined
              ? Option.none<ConvexDeployment>()
              : yield* observeTrackedDeployment(savedDeploymentAttributes);
          if (Option.isNone(trackedDeployment)) {
            const createdDeployment = yield* managementClient.createDeployment(
              newDeploymentProps.projectId,
              newDeploymentProps.region === undefined
                ? {
                    type: newDeploymentProps.type,
                    reference: deploymentReference,
                  }
                : {
                    type: newDeploymentProps.type,
                    reference: deploymentReference,
                    region: newDeploymentProps.region,
                  },
            );
            return yield* Effect.fromResult(
              deploymentAttributesFromConvexDeployment(
                createdDeployment,
                newDeploymentProps,
              ),
            );
          }
          const deploymentAttributes = yield* Effect.fromResult(
            deploymentAttributesFromConvexDeployment(
              trackedDeployment.value,
              newDeploymentProps,
            ),
          );
          if (deploymentAttributes.reference === deploymentReference) {
            return deploymentAttributes;
          }
          yield* managementClient.updateDeployment(deploymentAttributes.name, {
            reference: deploymentReference,
          });
          return { ...deploymentAttributes, reference: deploymentReference };
        }),
        delete: Effect.fn(function* ({ output: savedDeploymentAttributes }) {
          const trackedDeployment = yield* observeTrackedDeployment(
            savedDeploymentAttributes,
          );
          if (Option.isNone(trackedDeployment)) {
            return;
          }
          yield* Effect.fromResult(
            deploymentAttributesFromConvexDeployment(
              trackedDeployment.value,
              savedDeploymentAttributes,
            ),
          );
          const managementClient = yield* resolveManagementClient;
          yield* runDeletionRequest(
            managementClient.deleteDeployment(trackedDeployment.value.name),
            ["DeploymentNotFound"],
          );
        }),
      };
    }),
  );
