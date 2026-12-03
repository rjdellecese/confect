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
import type { Providers } from "./internal/Collection.js";
import * as Journal from "./internal/Journal.js";
import { Lookup, lookup, unlessDeleted } from "./internal/Lookup.js";
import { physicalName } from "./internal/PhysicalName.js";
import * as Platform from "./internal/Platform.js";
import { cloudOrigin } from "./internal/Target.js";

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
  readonly managedReference?: string;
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
  static is(u: unknown): u is DeploymentIdentityChange {
    return Predicate.hasProperty(u, DeploymentIdentityChangeTypeId);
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
  static is(u: unknown): u is UnsupportedLocalDeployment {
    return Predicate.hasProperty(u, UnsupportedLocalDeploymentTypeId);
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
  static is(u: unknown): u is AmbiguousDeployment {
    return Predicate.hasProperty(u, AmbiguousDeploymentTypeId);
  }

  override get message() {
    return `More than one deployment matches the requested reference.`;
  }
}

/**
 * The fields that identify a deployment's data. A deployment never changes
 * them.
 *
 * @internal
 */
export interface Identity {
  readonly projectId: ProjectId.ProjectId;
  readonly type: ManagementApi.CreateDeploymentType;
  readonly region?: ManagementApi.RegionName | undefined;
}

/**
 * The identity and reference a `Convex.Deployment` should have.
 *
 * @internal
 */
export interface Desired extends Identity {
  readonly reference: string;
}

/**
 * What Convex reports about a declared deployment.
 *
 * - `Tracked`: the saved deployment exists.
 * - `Untracked`: nothing is saved, or Convex confirmed the saved deployment was
 *   deleted. `candidate` is a deployment in the project with the requested
 *   reference.
 * - `Hidden`: the saved deployment answers 404 and its project does not prove
 *   that it was deleted.
 *
 * @internal
 */
export type Observation = Data.TaggedEnum<{
  Tracked: { readonly deployment: ConvexDeployment };
  Untracked: { readonly candidate: Option.Option<ConvexDeployment> };
  Hidden: { readonly error: PlatformError.NotFound };
}>;

/**
 * Constructors and an exhaustive `$match` for {@link Observation}.
 *
 * @internal
 */
export const Observation = Data.taggedEnum<Observation>();

/**
 * What `reconcile` does to converge a deployment.
 *
 * @internal
 */
export type Plan = Data.TaggedEnum<{
  Keep: { readonly attributes: DeploymentAttributes };
  Rereference: { readonly attributes: DeploymentAttributes };
  Adopt: { readonly attributes: DeploymentAttributes };
  Create: Record<never, never>;
}>;

/**
 * Constructors and an exhaustive `$match` for {@link Plan}.
 *
 * @internal
 */
export const Plan = Data.taggedEnum<Plan>();

type DeploymentError =
  | DeploymentIdentityChange
  | UnsupportedLocalDeployment
  | InvalidTarget;

const sameIdentity = (
  deploymentName: string,
  requested: Identity,
  current: Identity,
): Result.Result<void, DeploymentIdentityChange> => {
  const field = Array.findFirst(
    ["projectId", "type", "region"] as const,
    (key) =>
      current[key] !== undefined &&
      requested[key] !== undefined &&
      current[key] !== requested[key],
  );
  return Option.isNone(field)
    ? Result.void
    : Result.fail(
        DeploymentIdentityChange.make({
          deploymentName,
          field: field.value,
          current: globalThis.String(current[field.value]),
          requested: globalThis.String(requested[field.value]),
        }),
      );
};

const identityOf = (deployment: ConvexDeployment): Identity => ({
  projectId: deployment.projectId,
  type: deployment.deploymentType,
  region: deployment.kind === "cloud" ? deployment.region : undefined,
});

/**
 * Checks that a Convex deployment is a cloud deployment with the requested
 * identity and returns its attributes, recording `reference` as the managed
 * reference.
 *
 * @internal
 */
export const attributesOf = (
  deployment: ConvexDeployment,
  requested: Identity,
  reference: string,
): Result.Result<DeploymentAttributes, DeploymentError> =>
  Result.gen(function* () {
    if (deployment.kind !== "cloud") {
      return yield* Result.fail(
        UnsupportedLocalDeployment.make({ deploymentName: deployment.name }),
      );
    }
    yield* sameIdentity(deployment.name, requested, identityOf(deployment));
    const url = yield* cloudOrigin(deployment.deploymentUrl, deployment.name);
    return {
      projectId: deployment.projectId,
      name: deployment.name,
      reference: deployment.reference,
      managedReference: reference,
      type: deployment.deploymentType,
      url,
      region: deployment.region,
    };
  });

/**
 * Chooses how to converge a deployment from what Convex reports. A saved
 * deployment must keep its identity while it exists; once Convex confirms it
 * was deleted, a new one is created with the requested identity.
 *
 * @internal
 */
export const decide = (
  desired: Desired,
  saved: DeploymentAttributes | undefined,
  observation: Observation,
): Result.Result<Plan, DeploymentError | PlatformError.NotFound> =>
  Observation.$match(observation, {
    Tracked: ({ deployment }) =>
      Result.gen(function* () {
        if (saved !== undefined) {
          yield* sameIdentity(saved.name, desired, saved);
          yield* sameIdentity(saved.name, saved, identityOf(deployment));
        }
        const attributes = yield* attributesOf(
          deployment,
          desired,
          desired.reference,
        );
        return attributes.reference === desired.reference
          ? Plan.Keep({ attributes })
          : Plan.Rereference({ attributes });
      }),
    Untracked: ({ candidate }) =>
      Option.isSome(candidate)
        ? attributesOf(candidate.value, desired, desired.reference).pipe(
            Result.map((attributes) => Plan.Adopt({ attributes })),
          )
        : Result.succeed(Plan.Create()),
    Hidden: ({ error }) => Result.fail(error),
  });

/**
 * Looks up a deployment that the stack saved. Convex answers 404 for a deleted
 * deployment and for one the access token cannot see, so a 404 counts as
 * `Missing` only when its project is gone or no longer lists it.
 *
 * @internal
 */
export const lookupDeployment = (
  client: ManagementClient.Service,
  saved: {
    readonly name: DeploymentName.DeploymentName;
    readonly projectId: ProjectId.ProjectId;
  },
) =>
  lookup(client.getDeployment(saved.name), []).pipe(
    Effect.filterOrElse(
      (live) => live._tag !== "Inaccessible",
      () =>
        lookup(client.listDeployments(saved.projectId), [
          "ProjectNotFound",
        ]).pipe(
          Effect.map((project): Lookup<ConvexDeployment> =>
            Match.valueTags(project, {
              Found: ({ value }) =>
                Option.match(
                  Array.findFirst(value, (d) => d.name === saved.name),
                  {
                    onNone: () => Lookup.Missing(),
                    onSome: (deployment) => Lookup.Found({ value: deployment }),
                  },
                ),
              Missing: () => Lookup.Missing(),
              Inaccessible: ({ error }) => Lookup.Inaccessible({ error }),
            }),
          ),
        ),
    ),
  );

const update = { action: "update" } as const;

/**
 * Effect that builds the Alchemy provider for `Convex.Deployment`, which calls
 * the Convex management API through the `HttpClient` in context.
 *
 * **When to use**
 *
 * Use to assemble a custom provider layer. `Convex.providers()` already
 * installs it.
 *
 * @category Providers
 */
export const provider = Effect.gen(function* () {
  const { management } = yield* Platform.make;
  const find = Effect.fn("Convex.Deployment.find")(function* (
    projectId: ProjectId.ProjectId,
    reference: string,
  ) {
    const client = yield* management;
    const deployments = yield* client.listDeployments(projectId);
    const matches = Array.filter(
      deployments,
      (d) => d.kind === "cloud" && d.reference === reference,
    );
    if (matches.length > 1) {
      return yield* AmbiguousDeployment.make({ projectId, reference });
    }
    return Array.head(matches);
  });
  const lookupSaved = (saved: DeploymentAttributes) =>
    management.pipe(
      Effect.flatMap((client) => lookupDeployment(client, saved)),
    );
  const observe = (desired: Desired, saved: DeploymentAttributes | undefined) =>
    (saved === undefined
      ? Effect.succeed(Lookup.Missing<ConvexDeployment>())
      : lookupSaved(saved)
    ).pipe(
      Effect.flatMap((live) =>
        Match.valueTags(live, {
          Found: ({ value }) =>
            Effect.succeed(Observation.Tracked({ deployment: value })),
          Inaccessible: ({ error }) =>
            Effect.succeed(Observation.Hidden({ error })),
          Missing: () =>
            find(desired.projectId, desired.reference).pipe(
              Effect.map((candidate) => Observation.Untracked({ candidate })),
            ),
        }),
      ),
    );
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn("Convex.Deployment.read")(function* ({
      fqn,
      instanceId,
      olds,
      output,
    }) {
      const reference =
        output?.managedReference ??
        olds.reference ??
        physicalName("deployment", fqn, instanceId);
      if (output === undefined) {
        const candidate = yield* find(olds.projectId, reference).pipe(
          Effect.catchTag("NotFound", () => Effect.succeedNone),
        );
        if (Option.isNone(candidate)) {
          return undefined;
        }
        const attributes = attributesOf(candidate.value, olds, reference);
        if (
          Result.isFailure(attributes) &&
          DeploymentIdentityChange.is(attributes.failure)
        ) {
          return undefined;
        }
        const adoptable = yield* Effect.fromResult(attributes);
        return Unowned(adoptable);
      }
      const live = yield* lookupSaved(output);
      return yield* Match.valueTags(live, {
        Missing: () => Effect.undefined,
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.fromResult(
            sameIdentity(output.name, output, identityOf(value)).pipe(
              Result.andThen(attributesOf(value, olds, reference)),
            ),
          ),
      });
    }),
    diff: Effect.fn("Convex.Deployment.diff")(function* ({ news, output }) {
      if (output === undefined) {
        return;
      }
      const live = yield* lookupSaved(output);
      return yield* Match.valueTags(live, {
        Missing: () => Effect.succeed(update),
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.gen(function* () {
            if (isResolved(news)) {
              yield* Effect.fromResult(sameIdentity(output.name, news, output));
            }
            const managed = output.managedReference ?? output.reference;
            const attributes = yield* Effect.fromResult(
              attributesOf(value, output, managed),
            );
            return attributes.reference !== managed ||
              attributes.reference !== output.reference ||
              attributes.url !== output.url
              ? update
              : undefined;
          }),
      });
    }),
    reconcile: Effect.fn("Convex.Deployment.reconcile")(function* ({
      fqn,
      instanceId,
      news,
      output,
    }) {
      const owner = { fqn, instanceId, type: Deployment.Type };
      const desired: Desired = {
        projectId: news.projectId,
        type: news.type,
        region: news.region,
        reference:
          news.reference ??
          output?.managedReference ??
          physicalName("deployment", fqn, instanceId),
      };
      const plan = yield* observe(desired, output).pipe(
        Effect.flatMap((observation) =>
          Effect.fromResult(decide(desired, output, observation)),
        ),
      );
      return yield* Plan.$match(plan, {
        Keep: ({ attributes }) => Effect.succeed(attributes),
        Rereference: ({ attributes }) =>
          Journal.open(owner, "apply").pipe(
            Effect.andThen(management),
            Effect.flatMap((client) =>
              client.updateDeployment(attributes.name, {
                reference: desired.reference,
              }),
            ),
            Effect.as({
              ...attributes,
              reference: DeploymentReference.DeploymentReference.make(
                desired.reference,
              ),
            }),
          ),
        Adopt: ({ attributes }) =>
          Journal.mayAdopt(owner).pipe(
            Effect.flatMap((allowed) =>
              allowed
                ? Effect.succeed(attributes)
                : Effect.fail(
                    AdoptionRequired.make({
                      resource: Deployment.Type,
                      existingName: desired.reference,
                    }),
                  ),
            ),
          ),
        Create: () =>
          Effect.gen(function* () {
            const journal = yield* Journal.open(owner, "apply");
            yield* journal.record({ props: { ...news }, attr: undefined });
            const client = yield* management;
            const created = yield* client.createDeployment(
              news.projectId,
              news.region === undefined
                ? { type: news.type, reference: desired.reference }
                : {
                    type: news.type,
                    reference: desired.reference,
                    region: news.region,
                  },
            );
            return yield* Effect.fromResult(
              attributesOf(created, desired, desired.reference),
            );
          }),
      });
    }),
    delete: Effect.fn("Convex.Deployment.delete")(function* ({
      output,
      fqn,
      instanceId,
    }) {
      const live = yield* lookupSaved(output);
      return yield* Match.valueTags(live, {
        Missing: () => Effect.void,
        Inaccessible: ({ error }) => Effect.fail(error),
        Found: ({ value }) =>
          Effect.gen(function* () {
            yield* Effect.fromResult(
              attributesOf(value, output, output.reference),
            );
            yield* Journal.open(
              { fqn, instanceId, type: Deployment.Type },
              "delete",
            );
            const client = yield* management;
            yield* unlessDeleted(client.deleteDeployment(value.name), [
              "DeploymentNotFound",
            ]);
          }),
      });
    }),
  } satisfies ProviderServiceInput<Deployment>;
});

/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Deployment`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(Deployment, provider);
