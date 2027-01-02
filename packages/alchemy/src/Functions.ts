/**
 * Alchemy owns the resource lifecycle. Confect pushes the app to an existing
 * deployment and never provisions, clears or deletes that deployment.
 */
import { Artifact } from "@confect/bundle";
import { Deployment } from "@confect/deploy";
import * as ResourceName from "./internal/ResourceName";
import * as Diff from "alchemy/Diff";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import * as Resource from "alchemy/Resource";
import * as Stack from "alchemy/Stack";
import * as Array from "effect/Array";
import * as Brand from "effect/Brand";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Cloud from "./Cloud";
import * as CloudTarget from "./internal/CloudTarget";

/**
 * A verified build and its authorized destination. Keep this value in the
 * deployment program, never in Alchemy properties or stack outputs.
 *
 * @category Models
 */
export interface Release {
  readonly artifact: Artifact.Artifact;
  readonly target: Deployment.Target["Service"];
}

/**
 * Non-secret identity of an existing deployment. Accepts the `deploymentId` and
 * `url` outputs of an Alchemy Convex deployment. For a self-hosted deployment,
 * use an identifier that changes when you replace the backend.
 *
 * @category Models
 */
export interface DeploymentIdentity {
  readonly deploymentId:
    | string
    | number
    | Output.Output<string | number, never>;
  readonly url: string | Output.Output<string, never>;
}

/**
 * Constructor for a deployment identifier supplied by the stack, including
 * self-hosted IDs.
 *
 * @category Constructors
 */
export const DeploymentIdentifier = Brand.nominal<DeploymentIdentifier>();

/**
 * A deployment identifier supplied by the stack, including self-hosted IDs.
 *
 * @category Models
 */
export type DeploymentIdentifier = (string | number) &
  Brand.Brand<"@confect/alchemy/DeploymentIdentifier">;

/**
 * Schema for the public revision that triggers a push when configuration
 * changes.
 *
 * @category Schemas
 */
export const ConfigurationRevision = Schema.String.pipe(
  Schema.brand("@confect/alchemy/ConfigurationRevision"),
);

/**
 * The public revision that triggers a push when configuration changes.
 *
 * @category Models
 */
export type ConfigurationRevision = typeof ConfigurationRevision.Type;

/**
 * Public inputs Alchemy records before the push. An invalid URL is discarded
 * rather than written to state.
 *
 * @category Models
 */
export interface Properties {
  readonly deploymentId: DeploymentIdentifier;
  readonly origin: Deployment.Origin | null;
  readonly configurationRevision: ConfigurationRevision;
}

interface CloudProperties extends Properties {
  readonly cloud: CloudTarget.Identity;
}

/**
 * The last acknowledged deployment, including the digest of the committed
 * artifact. This isn't a live read of the deployment.
 *
 * @category Models
 */
export interface Receipt {
  readonly deploymentId: DeploymentIdentifier;
  readonly origin: Deployment.Origin;
  readonly configurationRevision: ConfigurationRevision;
  readonly digest: Artifact.Digest;
}

/**
 * Alchemy resource exposing the last successful push as output attributes.
 *
 * @category Models
 */
export type Functions = Resource.Resource<
  "Confect.Functions",
  Properties,
  Receipt
>;

type ManagedFunctions = Resource.Resource<
  "Confect.Functions",
  Properties | CloudProperties,
  Receipt
>;

const resource = Resource.Resource<ManagedFunctions>("Confect.Functions");

const MissingReleaseErrorTypeId =
  "~@confect/alchemy/Functions/MissingReleaseError";

/**
 * The provider has no release for this resource's fully qualified name.
 *
 * @category Errors
 */
export class MissingReleaseError extends Schema.TaggedError<MissingReleaseError>()(
  "MissingReleaseError",
  { resourceName: ResourceName.ResourceName },
) {
  readonly [MissingReleaseErrorTypeId] = MissingReleaseErrorTypeId;
  static is(value: unknown): value is MissingReleaseError {
    return Predicate.hasProperty(value, MissingReleaseErrorTypeId);
  }
  override get message() {
    return `No Confect release supplied for ${this.resourceName}`;
  }
}

const ConflictingReleaseErrorTypeId =
  "~@confect/alchemy/Functions/ConflictingReleaseError";

/**
 * Two different releases claimed the same resource in one namespace.
 *
 * @category Errors
 */
export class ConflictingReleaseError extends Schema.TaggedError<ConflictingReleaseError>()(
  "ConflictingReleaseError",
  { resourceName: ResourceName.ResourceName },
) {
  readonly [ConflictingReleaseErrorTypeId] = ConflictingReleaseErrorTypeId;
  static is(value: unknown): value is ConflictingReleaseError {
    return Predicate.hasProperty(value, ConflictingReleaseErrorTypeId);
  }
  override get message() {
    return `Multiple Confect releases claimed ${this.resourceName}`;
  }
}

const TargetMismatchErrorTypeId =
  "~@confect/alchemy/Functions/TargetMismatchError";

/**
 * The resolved deployment origin differs from the one authorized by the
 * release. No code or credential was sent.
 *
 * @category Errors
 */
export class TargetMismatchError extends Schema.TaggedError<TargetMismatchError>()(
  "TargetMismatchError",
  {},
) {
  readonly [TargetMismatchErrorTypeId] = TargetMismatchErrorTypeId;
  static is(value: unknown): value is TargetMismatchError {
    return Predicate.hasProperty(value, TargetMismatchErrorTypeId);
  }
  override get message() {
    return "The Alchemy deployment doesn't match the authorized Confect target";
  }
}

const deploymentOrigin = (url: string): Deployment.Origin | null => {
  const parsed = URL.parse(url);
  return parsed !== null &&
    (url === parsed.origin || url === `${parsed.origin}/`)
    ? Deployment.Origin.make(parsed.origin)
    : null;
};

type PrivateRelease =
  | (Release & { readonly deployment: DeploymentIdentity })
  | (Cloud.Release & { readonly deploymentFqn: ResourceName.ResourceName });

type Destination = Data.TaggedEnum<{
  Known: {
    readonly origin: Deployment.Origin;
    readonly target: Release["target"];
  };
  Cloud: {
    readonly origin: Deployment.Origin;
    readonly deploymentId: DeploymentIdentifier & number;
    readonly identity: CloudTarget.Identity;
  };
}>;
const Destination = Data.taggedEnum<Destination>();

const resolveDestination = (
  release: PrivateRelease,
  properties: Properties | CloudProperties,
): Result.Result<Destination, TargetMismatchError> => {
  const { origin, deploymentId } = properties;
  const cloud = "cloud" in properties ? properties.cloud : undefined;
  if (origin !== null) {
    if ("target" in release) {
      if (
        cloud === undefined &&
        origin === deploymentOrigin(release.target.url)
      ) {
        return Result.succeed(
          Destination.Known({ origin, target: release.target }),
        );
      }
    } else if (cloud !== undefined && typeof deploymentId === "number") {
      return Result.succeed(
        Destination.Cloud({ origin, deploymentId, identity: cloud }),
      );
    }
  }
  return Result.fail(TargetMismatchError.make({}));
};

const receiptAttributes = [
  "deploymentId",
  "origin",
  "configurationRevision",
  "digest",
] as const satisfies ReadonlyArray<keyof Receipt>;

/**
 * Inputs to a code deployment. Only the deployment identity and optional
 * non-secret configuration revision become resource properties.
 *
 * @category Models
 */
export interface FunctionsDeclaration {
  readonly deployment: DeploymentIdentity;
  readonly release: Release;
  readonly configurationRevision?: string | Output.Output<string, never>;
}

/**
 * A Cloud deployment and the artifact to push after its identity resolves.
 *
 * @category Models
 */
export interface CloudFunctionsDeclaration {
  readonly deployment: Cloud.Deployment;
  readonly release: Cloud.Release;
  readonly configurationRevision?: string | Output.Output<string, never>;
}

const isCloud = (
  declaration: FunctionsDeclaration | CloudFunctionsDeclaration,
): declaration is CloudFunctionsDeclaration =>
  !("target" in declaration.release) && declaration.release._tag === "Cloud";

class RegisterRelease extends Context.Service<
  RegisterRelease,
  (
    resourceName: ResourceName.ResourceName,
    release: PrivateRelease,
  ) => Effect.Effect<void>
>()("@confect/alchemy/Functions/RegisterRelease") {}

const RevisionMapTypeId = "~@confect/alchemy/Functions/RevisionMap";

const revisionFromString = Object.assign(
  (revision: string) => ConfigurationRevision.make(revision),
  { [RevisionMapTypeId]: RevisionMapTypeId },
);

const isRevisionMap = (value: unknown): value is { readonly expr: unknown } =>
  Output.isExpr(value) &&
  Output.isApplyExpr(value) &&
  Predicate.hasProperty(value.f, RevisionMapTypeId) &&
  value.f[RevisionMapTypeId] === RevisionMapTypeId;

const sameInput = (first: unknown, second: unknown): boolean => {
  if (first === second) {
    return true;
  }
  if (
    Output.isLiteralExpr<unknown>(first) &&
    Output.isLiteralExpr<unknown>(second)
  ) {
    return first.value === second.value;
  }
  if (Output.isPropExpr(first) && Output.isPropExpr(second)) {
    return (
      first.identifier === second.identifier &&
      sameInput(first.expr, second.expr)
    );
  }
  return (
    Output.isResourceExpr(first) &&
    Output.isResourceExpr(second) &&
    first.src === second.src
  );
};

const sameRevision = (first: unknown, second: unknown): boolean => {
  if (isRevisionMap(first)) {
    return sameRevision(first.expr, second);
  }
  if (isRevisionMap(second)) {
    return sameRevision(first, second.expr);
  }
  return sameInput(first, second);
};

const sameDeploymentUrl = (
  first: DeploymentIdentity["url"],
  second: DeploymentIdentity["url"],
): boolean => {
  if (
    Output.isLiteralExpr<string>(first) &&
    Output.isLiteralExpr<string>(second)
  ) {
    return sameDeploymentUrl(first.value, second.value);
  }
  if (typeof first === "string" && typeof second === "string") {
    const origin = deploymentOrigin(first);
    return (
      first === second ||
      (origin !== null && origin === deploymentOrigin(second))
    );
  }
  return sameInput(first, second);
};

type Releases = Readonly<Record<ResourceName.ResourceName, PrivateRelease>>;

const registerRelease = (
  releases: Releases,
  resourceName: ResourceName.ResourceName,
  release: PrivateRelease,
): readonly [Result.Result<void, ConflictingReleaseError>, Releases] => {
  if (!Record.has(releases, resourceName)) {
    return [
      Result.succeed(undefined),
      Record.set(releases, resourceName, release),
    ];
  }
  const current = releases[resourceName];
  return current.artifact.digest === release.artifact.digest &&
    ("target" in release
      ? "target" in current &&
        sameInput(
          current.deployment.deploymentId,
          release.deployment.deploymentId,
        ) &&
        sameDeploymentUrl(current.deployment.url, release.deployment.url) &&
        current.target.url === release.target.url &&
        Equal.equals(current.target.adminKey, release.target.adminKey)
      : !("target" in current) &&
        current.deploymentFqn === release.deploymentFqn)
    ? [Result.succeed(undefined), releases]
    : [Result.fail(ConflictingReleaseError.make({ resourceName })), releases];
};

/**
 * Declares a code push to a deployment. The logical ID identifies the resource
 * within the current Alchemy namespace. Confect keeps the release private and
 * checks the resolved origin before uploading.
 *
 * **Details**
 *
 * Change `configurationRevision` to reapply the same artifact after an external
 * configuration change, not when rotating the key. Multiple declarations of the
 * same qualified name must agree on the artifact, configuration revision and
 * either the deployment ID, origin and target credentials or the Cloud
 * deployment. Reuse the same output expression for each computed input.
 *
 * @category Constructors
 *
 * @see {@link providers} for a stack example.
 */
export const Functions = (
  id: string,
  declaration: FunctionsDeclaration | CloudFunctionsDeclaration,
): Effect.Effect<Functions, never, Provider.Provider<Functions>> =>
  Effect.gen(function* () {
    const { configurationRevision = "" } = declaration;
    const cloud = isCloud(declaration) ? declaration.deployment : undefined;
    if (
      cloud !== undefined &&
      !Resource.isResourceOfType(cloud, "Confect.Cloud.Deployment")
    ) {
      return yield* Effect.die(TargetMismatchError.make({}));
    }
    const { deploymentId, url } = declaration.deployment;
    const functions = yield* resource(id, {
      deploymentId: Output.isOutput(deploymentId)
        ? Output.map(deploymentId, (value) => DeploymentIdentifier(value))
        : DeploymentIdentifier(deploymentId),
      origin:
        typeof url === "string"
          ? deploymentOrigin(url)
          : Output.map(url, deploymentOrigin),
      configurationRevision:
        typeof configurationRevision === "string"
          ? revisionFromString(configurationRevision)
          : Output.map(configurationRevision, revisionFromString),
      ...(cloud !== undefined
        ? {
            cloud: {
              projectId: cloud.projectId,
              teamId: cloud.teamId,
              deploymentName: cloud.deploymentName,
              reference: cloud.reference,
              type: cloud.type,
              region: cloud.region,
            },
          }
        : null),
    });
    if (
      !sameRevision(
        functions.Props.configurationRevision,
        configurationRevision,
      )
    ) {
      return yield* Effect.die(
        ConflictingReleaseError.make({
          resourceName: ResourceName.ResourceName.make(functions.FQN),
        }),
      );
    }
    const register = yield* Effect.serviceOption(RegisterRelease);
    if (Option.isSome(register)) {
      const artifact = yield* Artifact.check(declaration.release.artifact).pipe(
        Effect.orDie,
      );
      yield* register.value(
        ResourceName.ResourceName.make(functions.FQN),
        isCloud(declaration)
          ? {
              _tag: declaration.release._tag,
              artifact,
              deploymentFqn: ResourceName.ResourceName.make(
                declaration.deployment.FQN,
              ),
            }
          : {
              artifact,
              target: declaration.release.target,
              deployment: { deploymentId, url },
            },
      );
    }
    return functions;
  });

/**
 * Registers the Confect provider once for the stack. Planning compares the
 * origin, deployment ID, artifact digest and configuration revision with the
 * last receipt.
 *
 * **Gotchas**
 *
 * An apply replaces live code, even in Alchemy dev mode. Don't run other
 * writers for the same deployment. After a lost commit response or
 * interruption, check the deployment before applying again. Keep the provider
 * registered when removing the last resource. An input still unknown during
 * planning can cause a push even if it resolves to its previous value.
 *
 * **Example** (Deploying a checked artifact in an Alchemy stack)
 *
 * ```ts
 * import * as Confect from "@confect/alchemy";
 * import * as Alchemy from "alchemy";
 * import * as Effect from "effect/Effect";
 *
 * declare const release: Confect.Release;
 * declare const deployment: Confect.DeploymentIdentity;
 *
 * const stack = Alchemy.Stack(
 *   "Notes",
 *   {
 *     providers: Confect.providers(),
 *     state: Alchemy.localState(),
 *   },
 *   Effect.gen(function* () {
 *     const code = yield* Confect.Functions("Code", {
 *       deployment,
 *       release,
 *     });
 *     return { digest: code.digest };
 *   }),
 * );
 * ```
 *
 * @category Layers
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- Match Alchemy's public providers() factory; a Layer value would break stack declarations.
export const providers = (): Layer.Layer<Provider.Provider<Functions>> =>
  Layer.suspend(() => {
    const releasesByStack = Function.memoize(
      (_stack: typeof Stack.Stack.Service) => Ref.makeUnsafe<Releases>({}),
    );
    const register = Layer.succeed(RegisterRelease, (resourceName, release) =>
      Effect.flatMap(Stack.CurrentStack, (stack) =>
        stack === undefined
          ? Effect.die(MissingReleaseError.make({ resourceName }))
          : Ref.modify(releasesByStack(stack), (current) =>
              registerRelease(current, resourceName, release),
            ).pipe(Effect.flatMap(Effect.fromResult), Effect.orDie),
      ),
    );
    const lookup = Effect.fnUntraced(function* (
      resourceName: ResourceName.ResourceName,
    ) {
      const stack = yield* Stack.CurrentStack;
      if (stack === undefined) {
        return yield* MissingReleaseError.make({ resourceName });
      }
      const current = yield* Ref.get(releasesByStack(stack));
      if (!Record.has(current, resourceName)) {
        return yield* MissingReleaseError.make({ resourceName });
      }
      return current[resourceName];
    });
    return Layer.merge(register, lifecycle(lookup));
  });

const lifecycle = (
  lookup: (
    resourceName: ResourceName.ResourceName,
  ) => Effect.Effect<PrivateRelease, MissingReleaseError>,
): Layer.Layer<Provider.Provider<Functions>> =>
  Provider.succeed(resource, {
    diff: Effect.fn("Functions.diff")(function* ({ fqn, news, output }) {
      const release = yield* lookup(ResourceName.ResourceName.make(fqn));
      if (Diff.isResolved<Properties | CloudProperties>(news)) {
        yield* Effect.fromResult(resolveDestination(release, news));
      }
      const stables = Array.filter(receiptAttributes, (attribute) => {
        if (output === undefined) {
          return false;
        }
        return attribute === "digest"
          ? output.digest === release.artifact.digest
          : Predicate.hasProperty(news, attribute) &&
              output[attribute] === news[attribute];
      });
      return {
        action: stables.length === receiptAttributes.length ? "noop" : "update",
        stables,
      } satisfies Diff.Diff;
    }),
    reconcile: Effect.fn("Functions.reconcile")(function* ({
      fqn,
      news,
      session,
    }) {
      const release = yield* lookup(ResourceName.ResourceName.make(fqn));
      const destination = yield* Effect.fromResult(
        resolveDestination(release, news),
      );
      const push = Deployment.push(release.artifact);
      const commit = yield* Destination.$match(destination, {
        Known: ({ target }) =>
          push.pipe(Effect.provideService(Deployment.Target, target)),
        Cloud: ({ identity, deploymentId, origin }) =>
          Effect.serviceOption(CloudTarget.WithDeployKey).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(TargetMismatchError.make({})),
                onSome: (withDeployKey) =>
                  withDeployKey(identity, deploymentId, origin, session, push),
              }),
            ),
          ),
      });
      return {
        deploymentId: news.deploymentId,
        origin: destination.origin,
        configurationRevision: news.configurationRevision,
        digest: commit.digest,
      } satisfies Receipt;
    }),
    delete: () => Effect.void,
  });
