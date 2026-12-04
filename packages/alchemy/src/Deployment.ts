import { DeploymentReference } from "@confect/platform";
import type {
  DeploymentName,
  ManagementApi,
  ManagementClient,
  PlatformError,
  ProjectId,
} from "@confect/platform";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AdoptionRequired } from "./Errors.js";
import type { InvalidTarget } from "./Errors.js";
import type { Providers } from "./Providers.js";
import * as Journal from "./internal/Journal.js";
import {
  Lookup,
  runLookupRequest,
  runDeletionRequest,
} from "./internal/Lookup.js";
import { physicalName } from "./internal/PhysicalName.js";
import * as Platform from "./internal/Platform.js";
import { normalizeConvexCloudUrl } from "./internal/Target.js";

type ConvexDeployment = ManagementApi.PlatformDeploymentResponse;

/**
 * Desired state of a `Convex.Deployment`.
 *
 * **Gotchas**
 *
 * Changing `projectId`, `type`, or `region` while the deployment exists fails
 * with `DeploymentIdentityChange`, because each change would move or replace
 * the deployment's data.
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
   * the resource generates a stable reference that starts with
   * `alchemy-deployment-`. Changing it updates the deployment's reference in
   * place.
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
   * The deployment's current reference.
   *
   * @category Models
   */
  readonly reference: DeploymentReference.DeploymentReference;
  /**
   * The reference this resource applied. A later deploy restores it if the
   * reference was changed outside the stack.
   *
   * @category Models
   */
  readonly managedReference?: DeploymentReference.DeploymentReference;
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
 * Alchemy adoption. Otherwise the deploy fails, usually with Alchemy's
 * `OwnedBySomeoneElse`; see `AdoptionRequired` for the exception. Removing the
 * resource keeps the deployment in Convex by default.
 *
 * When Convex confirms that the deployment was deleted outside the stack, for
 * example together with its project, the next deploy creates a new deployment
 * in the declared project. The new deployment has a new name and URL, so a
 * `Convex.DeployKey` for it issues a new key and a `Convex.EnvironmentVariable`
 * writes its value again.
 *
 * **Gotchas**
 *
 * - With `RemovalPolicy.destroy()`, removing the resource deletes the deployment
 *   and all of its data and files.
 * - Two deployments with the requested reference fail with `AmbiguousDeployment`,
 *   and a local deployment fails with `UnsupportedLocalDeployment`.
 *
 * **Example** (Provisioning a project, deployment, and deploy key)
 *
 * ```ts
 * import { Convex, TeamId } from "@confect/alchemy";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 *
 * const infrastructure = Effect.gen(function* () {
 *   const project = yield* Convex.Project("Project", {
 *     teamId: yield* Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID"),
 *     name: "notes-production",
 *   });
 *   const deployment = yield* Convex.Deployment("Deployment", {
 *     projectId: project.projectId,
 *     type: "prod",
 *     reference: "notes-production",
 *   });
 *   const key = yield* Convex.DeployKey("DeployKey", {
 *     deployment,
 *     allowedActions: ["deployment:deploy", "deployment:env:write"],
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

const DeploymentIdentityChangeTypeId =
  "~@confect/alchemy/Deployment/DeploymentIdentityChange";

/**
 * A `Convex.Deployment` whose requested `field` differs from the existing
 * deployment's `current` value in a way that would move or replace its data.
 * Create a separate deployment and plan a migration instead.
 *
 * @category Errors
 */
export class DeploymentIdentityChange extends Schema.TaggedError<DeploymentIdentityChange>()(
  "DeploymentIdentityChange",
  {
    deploymentName: Schema.String,
    field: Schema.Literals(["projectId", "type", "region"]),
    current: Schema.String,
    requested: Schema.String,
  },
) {
  /**
   * Marks this value as a `DeploymentIdentityChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [DeploymentIdentityChangeTypeId] = DeploymentIdentityChangeTypeId;

  /**
   * Returns `true` when the value is a `DeploymentIdentityChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is DeploymentIdentityChange {
    return Predicate.hasProperty(value, DeploymentIdentityChangeTypeId);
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
  { deploymentName: Schema.String },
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

const AmbiguousDeploymentTypeId =
  "~@confect/alchemy/Deployment/AmbiguousDeployment";

/**
 * A `Convex.Deployment` lookup by reference that matched more than one
 * deployment in the project.
 *
 * @category Errors
 */
export class AmbiguousDeployment extends Schema.TaggedError<AmbiguousDeployment>()(
  "AmbiguousDeployment",
  {
    projectId: Schema.Int,
    reference: Schema.String,
  },
) {
  /**
   * Marks this value as an `AmbiguousDeployment` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [AmbiguousDeploymentTypeId] = AmbiguousDeploymentTypeId;

  /**
   * Returns `true` when the value is an `AmbiguousDeployment`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is AmbiguousDeployment {
    return Predicate.hasProperty(value, AmbiguousDeploymentTypeId);
  }

  override get message() {
    return `More than one deployment matches the requested reference.`;
  }
}

/**
 * The fields that identify a deployment's data. A deployment never changes
 * them.
 */
interface DeploymentIdentity {
  readonly projectId: ProjectId.ProjectId;
  readonly type: ManagementApi.CreateDeploymentType;
  readonly region?: ManagementApi.RegionName | undefined;
}

/**
 * The identity and reference a `Convex.Deployment` should have.
 */
interface DesiredDeployment extends DeploymentIdentity {
  readonly reference: DeploymentReference.DeploymentReference;
}

/**
 * What Convex reports about a declared deployment.
 *
 * - `Tracked`: the saved deployment exists.
 * - `Untracked`: nothing is saved, or Convex confirmed the saved deployment was
 *   deleted. `candidateDeployment` is a deployment in the project with the
 *   requested reference.
 * - `Hidden`: the saved deployment answers 404 and its project does not prove
 *   that it was deleted.
 *
 * @internal
 */
export type DeploymentObservation = Data.TaggedEnum<{
  Tracked: { readonly convexDeployment: ConvexDeployment };
  Untracked: { readonly candidateDeployment: Option.Option<ConvexDeployment> };
  Hidden: { readonly notFoundError: PlatformError.NotFound };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link DeploymentObservation}.
 *
 * @internal
 */
export const DeploymentObservation = Data.taggedEnum<DeploymentObservation>();

/**
 * What `reconcile` does to converge a deployment.
 *
 * @internal
 */
export type DeploymentPlan = Data.TaggedEnum<{
  Keep: { readonly deploymentAttributes: DeploymentAttributes };
  Rereference: { readonly deploymentAttributes: DeploymentAttributes };
  Adopt: { readonly deploymentAttributes: DeploymentAttributes };
  Create: Record<never, never>;
}>;

/**
 * Constructors and an exhaustive `$match` for {@link DeploymentPlan}.
 *
 * @internal
 */
export const DeploymentPlan = Data.taggedEnum<DeploymentPlan>();

type DeploymentError =
  | DeploymentIdentityChange
  | UnsupportedLocalDeployment
  | InvalidTarget;

const verifyIdentityUnchanged = (
  deploymentName: string,
  requestedIdentity: DeploymentIdentity,
  currentIdentity: DeploymentIdentity,
): Result.Result<void, DeploymentIdentityChange> => {
  const changedField = Array.findFirst(
    ["projectId", "type", "region"] as const,
    (identityField) =>
      currentIdentity[identityField] !== undefined &&
      requestedIdentity[identityField] !== undefined &&
      currentIdentity[identityField] !== requestedIdentity[identityField],
  );
  return Option.isNone(changedField)
    ? Result.void
    : Result.fail(
        DeploymentIdentityChange.make({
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
  region:
    convexDeployment.kind === "cloud" ? convexDeployment.region : undefined,
});

/**
 * Checks that a Convex deployment is a cloud deployment with the requested
 * identity and returns its attributes, recording `reference` as the managed
 * reference.
 *
 * @internal
 */
export const deploymentAttributesFromConvexDeployment = (
  convexDeployment: ConvexDeployment,
  requestedIdentity: DeploymentIdentity,
  managedReference: DeploymentReference.DeploymentReference,
): Result.Result<DeploymentAttributes, DeploymentError> =>
  Result.gen(function* () {
    if (convexDeployment.kind !== "cloud") {
      return yield* Result.fail(
        UnsupportedLocalDeployment.make({
          deploymentName: convexDeployment.name,
        }),
      );
    }
    yield* verifyIdentityUnchanged(
      convexDeployment.name,
      requestedIdentity,
      deploymentIdentityFromConvexDeployment(convexDeployment),
    );
    const convexCloudUrl = yield* normalizeConvexCloudUrl(
      convexDeployment.deploymentUrl,
      convexDeployment.name,
    );
    return {
      projectId: convexDeployment.projectId,
      name: convexDeployment.name,
      reference: convexDeployment.reference,
      managedReference,
      type: convexDeployment.deploymentType,
      url: convexCloudUrl,
      region: convexDeployment.region,
    };
  });

/**
 * Chooses how to converge a deployment from what Convex reports. A saved
 * deployment must keep its identity while it exists; once Convex confirms it
 * was deleted, a new one is created with the requested identity.
 *
 * @internal
 */
export const planDeploymentConvergence = (
  desiredDeployment: DesiredDeployment,
  savedDeploymentAttributes: DeploymentAttributes | undefined,
  deploymentObservation: DeploymentObservation,
): Result.Result<DeploymentPlan, DeploymentError | PlatformError.NotFound> =>
  DeploymentObservation.$match(deploymentObservation, {
    Tracked: ({ convexDeployment }) =>
      Result.gen(function* () {
        if (savedDeploymentAttributes !== undefined) {
          yield* verifyIdentityUnchanged(
            savedDeploymentAttributes.name,
            desiredDeployment,
            savedDeploymentAttributes,
          );
          yield* verifyIdentityUnchanged(
            savedDeploymentAttributes.name,
            savedDeploymentAttributes,
            deploymentIdentityFromConvexDeployment(convexDeployment),
          );
        }
        const deploymentAttributes =
          yield* deploymentAttributesFromConvexDeployment(
            convexDeployment,
            desiredDeployment,
            desiredDeployment.reference,
          );
        return deploymentAttributes.reference === desiredDeployment.reference
          ? DeploymentPlan.Keep({ deploymentAttributes })
          : DeploymentPlan.Rereference({ deploymentAttributes });
      }),
    Untracked: ({ candidateDeployment }) =>
      Option.isSome(candidateDeployment)
        ? deploymentAttributesFromConvexDeployment(
            candidateDeployment.value,
            desiredDeployment,
            desiredDeployment.reference,
          ).pipe(
            Result.map((deploymentAttributes) =>
              DeploymentPlan.Adopt({ deploymentAttributes }),
            ),
          )
        : Result.succeed(DeploymentPlan.Create()),
    Hidden: ({ notFoundError }) => Result.fail(notFoundError),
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
    Effect.filterOrElse(
      (deploymentLookup) => deploymentLookup._tag !== "Inaccessible",
      () =>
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
    ),
  );

const updateAction = { action: "update" } as const;

/**
 * Effect that builds the Alchemy provider for `Convex.Deployment`, which calls
 * the Convex management API through the `HttpClient` in context.
 *
 * `Convex.providers()` installs it; use that instead.
 *
 * @internal
 */
export const provider = Effect.gen(function* () {
  const { makeManagementClient } = yield* Platform.make;
  const findDeploymentByReference = Effect.fn(function* (
    projectId: ProjectId.ProjectId,
    deploymentReference: DeploymentReference.DeploymentReference,
  ) {
    const managementClient = yield* makeManagementClient;
    const projectDeployments =
      yield* managementClient.listDeployments(projectId);
    const matchingDeployments = Array.filter(
      projectDeployments,
      (convexDeployment) =>
        convexDeployment.kind === "cloud" &&
        convexDeployment.reference === deploymentReference,
    );
    if (matchingDeployments.length > 1) {
      return yield* AmbiguousDeployment.make({
        projectId,
        reference: deploymentReference,
      });
    }
    return Array.head(matchingDeployments);
  });
  const lookupSavedDeployment = (
    savedDeploymentAttributes: DeploymentAttributes,
  ) =>
    makeManagementClient.pipe(
      Effect.flatMap((managementClient) =>
        lookupDeployment(managementClient, savedDeploymentAttributes),
      ),
    );
  const observeDeployment = (
    desiredDeployment: DesiredDeployment,
    savedDeploymentAttributes: DeploymentAttributes | undefined,
  ) =>
    (savedDeploymentAttributes === undefined
      ? Effect.succeed(Lookup.Missing<ConvexDeployment>())
      : lookupSavedDeployment(savedDeploymentAttributes)
    ).pipe(
      Effect.flatMap((savedDeploymentLookup) =>
        Match.valueTags(savedDeploymentLookup, {
          Found: ({ value: convexDeployment }) =>
            Effect.succeed(DeploymentObservation.Tracked({ convexDeployment })),
          Inaccessible: ({ notFoundError }) =>
            Effect.succeed(DeploymentObservation.Hidden({ notFoundError })),
          Missing: () =>
            findDeploymentByReference(
              desiredDeployment.projectId,
              desiredDeployment.reference,
            ).pipe(
              Effect.map((candidateDeployment) =>
                DeploymentObservation.Untracked({ candidateDeployment }),
              ),
            ),
        }),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      olds: oldDeploymentProps,
      output: savedDeploymentAttributes,
    }) {
      const deploymentReference = DeploymentReference.DeploymentReference.make(
        savedDeploymentAttributes?.managedReference ??
          oldDeploymentProps.reference ??
          physicalName("deployment", fullyQualifiedName, instanceId),
      );
      if (savedDeploymentAttributes === undefined) {
        const candidateDeployment = yield* findDeploymentByReference(
          oldDeploymentProps.projectId,
          deploymentReference,
        ).pipe(Effect.catchTag("NotFound", () => Effect.succeedNone));
        if (Option.isNone(candidateDeployment)) {
          return undefined;
        }
        const candidateAttributes = deploymentAttributesFromConvexDeployment(
          candidateDeployment.value,
          oldDeploymentProps,
          deploymentReference,
        );
        if (
          Result.isFailure(candidateAttributes) &&
          DeploymentIdentityChange.is(candidateAttributes.failure)
        ) {
          return undefined;
        }
        const adoptableAttributes =
          yield* Effect.fromResult(candidateAttributes);
        return Unowned(adoptableAttributes);
      }
      const savedDeploymentLookup = yield* lookupSavedDeployment(
        savedDeploymentAttributes,
      );
      return yield* Match.valueTags(savedDeploymentLookup, {
        Missing: () => Effect.undefined,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: convexDeployment }) =>
          Effect.fromResult(
            verifyIdentityUnchanged(
              savedDeploymentAttributes.name,
              savedDeploymentAttributes,
              deploymentIdentityFromConvexDeployment(convexDeployment),
            ).pipe(
              Result.andThen(
                deploymentAttributesFromConvexDeployment(
                  convexDeployment,
                  oldDeploymentProps,
                  deploymentReference,
                ),
              ),
            ),
          ),
      });
    }),
    diff: Effect.fn(function* ({
      news: newDeploymentProps,
      output: savedDeploymentAttributes,
    }) {
      if (savedDeploymentAttributes === undefined) {
        return;
      }
      const savedDeploymentLookup = yield* lookupSavedDeployment(
        savedDeploymentAttributes,
      );
      return yield* Match.valueTags(savedDeploymentLookup, {
        Missing: () => Effect.succeed(updateAction),
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: convexDeployment }) =>
          Effect.gen(function* () {
            if (isResolved(newDeploymentProps)) {
              yield* Effect.fromResult(
                verifyIdentityUnchanged(
                  savedDeploymentAttributes.name,
                  newDeploymentProps,
                  savedDeploymentAttributes,
                ),
              );
            }
            const managedReference =
              savedDeploymentAttributes.managedReference ??
              savedDeploymentAttributes.reference;
            const liveAttributes = yield* Effect.fromResult(
              deploymentAttributesFromConvexDeployment(
                convexDeployment,
                savedDeploymentAttributes,
                managedReference,
              ),
            );
            return liveAttributes.reference !== managedReference ||
              liveAttributes.reference !==
                savedDeploymentAttributes.reference ||
              liveAttributes.url !== savedDeploymentAttributes.url
              ? updateAction
              : undefined;
          }),
      });
    }),
    reconcile: Effect.fn(function* ({
      fqn: fullyQualifiedName,
      instanceId,
      news: newDeploymentProps,
      output: savedDeploymentAttributes,
    }) {
      const journalOwner = {
        fullyQualifiedName,
        instanceId,
        type: Deployment.Type,
      };
      const desiredDeployment: DesiredDeployment = {
        projectId: newDeploymentProps.projectId,
        type: newDeploymentProps.type,
        region: newDeploymentProps.region,
        reference: DeploymentReference.DeploymentReference.make(
          newDeploymentProps.reference ??
            savedDeploymentAttributes?.managedReference ??
            physicalName("deployment", fullyQualifiedName, instanceId),
        ),
      };
      const deploymentPlan = yield* observeDeployment(
        desiredDeployment,
        savedDeploymentAttributes,
      ).pipe(
        Effect.flatMap((deploymentObservation) =>
          Effect.fromResult(
            planDeploymentConvergence(
              desiredDeployment,
              savedDeploymentAttributes,
              deploymentObservation,
            ),
          ),
        ),
      );
      return yield* DeploymentPlan.$match(deploymentPlan, {
        Keep: ({ deploymentAttributes }) =>
          Effect.succeed(deploymentAttributes),
        Rereference: ({ deploymentAttributes }) =>
          Journal.open(journalOwner, "apply").pipe(
            Effect.andThen(makeManagementClient),
            Effect.flatMap((managementClient) =>
              managementClient.updateDeployment(deploymentAttributes.name, {
                reference: desiredDeployment.reference,
              }),
            ),
            Effect.as({
              ...deploymentAttributes,
              reference: desiredDeployment.reference,
            }),
          ),
        Adopt: ({ deploymentAttributes }) =>
          Journal.isAdoptionAllowed(journalOwner).pipe(
            Effect.flatMap((adoptionAllowed) =>
              adoptionAllowed
                ? Effect.succeed(deploymentAttributes)
                : Effect.fail(
                    AdoptionRequired.make({
                      resource: Deployment.Type,
                      existingName: desiredDeployment.reference,
                    }),
                  ),
            ),
          ),
        Create: () =>
          Effect.gen(function* () {
            const journal = yield* Journal.open(journalOwner, "apply");
            yield* journal.record({
              props: { ...newDeploymentProps },
              attr: undefined,
            });
            const managementClient = yield* makeManagementClient;
            const createdDeployment = yield* managementClient.createDeployment(
              newDeploymentProps.projectId,
              newDeploymentProps.region === undefined
                ? {
                    type: newDeploymentProps.type,
                    reference: desiredDeployment.reference,
                  }
                : {
                    type: newDeploymentProps.type,
                    reference: desiredDeployment.reference,
                    region: newDeploymentProps.region,
                  },
            );
            return yield* Effect.fromResult(
              deploymentAttributesFromConvexDeployment(
                createdDeployment,
                desiredDeployment,
                desiredDeployment.reference,
              ),
            );
          }),
      });
    }),
    delete: Effect.fn(function* ({
      output: savedDeploymentAttributes,
      fqn: fullyQualifiedName,
      instanceId,
    }) {
      const savedDeploymentLookup = yield* lookupSavedDeployment(
        savedDeploymentAttributes,
      );
      return yield* Match.valueTags(savedDeploymentLookup, {
        Missing: () => Effect.void,
        Inaccessible: ({ notFoundError }) => Effect.fail(notFoundError),
        Found: ({ value: convexDeployment }) =>
          Effect.gen(function* () {
            yield* Effect.fromResult(
              deploymentAttributesFromConvexDeployment(
                convexDeployment,
                savedDeploymentAttributes,
                savedDeploymentAttributes.reference,
              ),
            );
            yield* Journal.open(
              {
                fullyQualifiedName,
                instanceId,
                type: Deployment.Type,
              },
              "delete",
            );
            const managementClient = yield* makeManagementClient;
            yield* runDeletionRequest(
              managementClient.deleteDeployment(convexDeployment.name),
              ["DeploymentNotFound"],
            );
          }),
      });
    }),
  } satisfies ProviderServiceInput<Deployment>;
});

/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Deployment`.
 *
 * `Convex.providers()` includes it; use that instead.
 *
 * @internal
 */
export const layer = Provider.effect(Deployment, provider);
