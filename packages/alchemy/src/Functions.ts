/**
 * Alchemy owns the resource lifecycle. Confect pushes the app to an existing
 * deployment and never provisions, clears or deletes that deployment.
 */
import { Artifact } from "@confect/bundle";
import { Deployment } from "@confect/deploy";
import * as DeploymentName from "@confect/platform/DeploymentName";
import * as RegionName from "@confect/platform/RegionName";
import * as Diff from "alchemy/Diff";
import * as Output from "alchemy/Output";
import type * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import * as Resource from "alchemy/Resource";
import * as Stack from "alchemy/Stack";
import * as Array from "effect/Array";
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
import * as String from "effect/String";
import * as Struct from "effect/Struct";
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
 * Public inputs Alchemy records before the push. An invalid URL is discarded
 * rather than written to state.
 *
 * @category Models
 */
export interface Properties {
  readonly deploymentId: string | number;
  readonly origin: string | null;
  readonly configurationRevision: string;
}

interface CloudProperties extends Properties {
  readonly cloud: CloudTarget.Identity;
}

const ReceiptSchema = Schema.Struct({
  deploymentId: Schema.Union([Schema.String, Schema.Finite]),
  origin: Schema.String,
  configurationRevision: Schema.String,
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
});

/**
 * The last acknowledged deployment, including the digest of the committed
 * artifact. This isn't a live read of the deployment.
 *
 * @category Models
 */
export interface Receipt extends Schema.Schema.Type<typeof ReceiptSchema> {}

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
  { resourceName: Schema.String },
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
  { resourceName: Schema.String },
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

const deploymentOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null &&
    (url === parsed.origin || url === `${parsed.origin}/`)
    ? parsed.origin
    : null;
};

type PrivateRelease = { readonly functions: Functions } & (
  | Release
  | (Cloud.Release & { readonly deploymentFqn: string })
);

type Destination = Data.TaggedEnum<{
  Known: { readonly origin: string; readonly target: Release["target"] };
  Cloud: {
    readonly origin: string;
    readonly deploymentId: number;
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

const receiptAttributes = Struct.keys(ReceiptSchema.fields);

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
  (resourceName: string, release: PrivateRelease) => Effect.Effect<void>
>()("@confect/alchemy/Functions/RegisterRelease") {}

class PreviewRelease extends Context.Service<
  PreviewRelease,
  (
    resourceName: string,
    node: Plan.Apply,
    previous: Artifact.Artifact | undefined,
  ) => Effect.Effect<ReleasePreview, MissingReleaseError | Artifact.DecodeError>
>()("@confect/alchemy/Functions/PreviewRelease") {}

const sameRevision = (first: unknown, second: unknown): boolean => {
  if (first === second) {
    return true;
  }
  if (
    Output.isLiteralExpr<string>(first) &&
    Output.isLiteralExpr<string>(second)
  ) {
    return first.value === second.value;
  }
  if (Output.isPropExpr(first) && Output.isPropExpr(second)) {
    return (
      first.identifier === second.identifier &&
      sameRevision(first.expr, second.expr)
    );
  }
  return (
    Output.isResourceExpr(first) &&
    Output.isResourceExpr(second) &&
    first.src === second.src
  );
};

type Releases = Readonly<Record<string, PrivateRelease>>;

const registerRelease = (
  releases: Releases,
  resourceName: string,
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
 * either the target URL and key or the Cloud deployment. Reuse the same output
 * expression for a computed revision.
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
    const { deployment, configurationRevision = "" } = declaration;
    const cloud = isCloud(declaration) ? declaration.deployment : undefined;
    if (
      cloud !== undefined &&
      !Resource.isResourceOfType(cloud, "Confect.Cloud.Deployment")
    ) {
      return yield* Effect.die(TargetMismatchError.make({}));
    }
    const functions = yield* resource(id, {
      deploymentId: deployment.deploymentId,
      origin:
        typeof deployment.url === "string"
          ? deploymentOrigin(deployment.url)
          : Output.map(deployment.url, deploymentOrigin),
      configurationRevision,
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
        ConflictingReleaseError.make({ resourceName: functions.FQN }),
      );
    }
    const register = yield* Effect.serviceOption(RegisterRelease);
    if (Option.isSome(register)) {
      const artifact = yield* Artifact.check(declaration.release.artifact).pipe(
        Effect.orDie,
      );
      yield* register.value(
        functions.FQN,
        isCloud(declaration)
          ? {
              _tag: declaration.release._tag,
              functions,
              artifact,
              deploymentFqn: declaration.deployment.FQN,
            }
          : { functions, artifact, target: declaration.release.target },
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
    const lookup = Effect.fnUntraced(function* (resourceName: string) {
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
    const compare = Layer.succeed(
      PreviewRelease,
      Effect.fnUntraced(function* (resourceName, node, previous) {
        const release = yield* lookup(resourceName);
        if (node.resource !== release.functions) {
          return yield* MissingReleaseError.make({ resourceName });
        }
        const retained =
          previous === undefined ? undefined : yield* Artifact.check(previous);
        return releasePreview(node, release, retained);
      }),
    );
    return Layer.mergeAll(register, compare, lifecycle(lookup));
  });

const lifecycle = (
  lookup: (
    resourceName: string,
  ) => Effect.Effect<PrivateRelease, MissingReleaseError>,
): Layer.Layer<Provider.Provider<Functions>> =>
  Provider.succeed(resource, {
    diff: Effect.fn("Functions.diff")(function* ({ fqn, news, output }) {
      const release = yield* lookup(fqn);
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
      const release = yield* lookup(fqn);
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

const InputChange = Schema.Literals([
  "Changed",
  "Unchanged",
  "Deferred",
  "Unknown",
]);

/**
 * Whether a planned input is `Changed` or `Unchanged` relative to the receipt.
 * `Deferred` means the plan still has an expression to evaluate. `Unknown`
 * means there's no comparison for a resolved input.
 *
 * @category Models
 */
export type InputChange = typeof InputChange.Type;

/**
 * Evidence for comparing the candidate to this resource's last push. Only
 * `Compared` includes file changes. `DigestMismatch` describes a different
 * retained build, not a difference between the candidate and the receipt.
 *
 * @category Models
 */
export type ReleaseBaseline = Data.TaggedEnum<{
  NoReceipt: Record<never, never>;
  InvalidReceipt: Record<never, never>;
  MissingArtifact: { readonly receiptDigest: string };
  DigestMismatch: {
    readonly receiptDigest: string;
    readonly retainedDigest: string;
  };
  Compared: { readonly diff: Artifact.Diff };
}>;
const ReleaseBaseline = Data.taggedEnum<ReleaseBaseline>();

/**
 * Alchemy's planned action and the independent changes to the release inputs.
 * An invalid or unauthorized known origin is `Invalid`. The digest compares
 * builds, not live code, even when no previous files are available.
 *
 * @category Models
 */
export interface ReleasePreview {
  readonly action: Plan.Apply["action"];
  readonly candidateDigest: string;
  readonly digestChange: Exclude<InputChange, "Deferred">;
  readonly deploymentIdChange: InputChange;
  readonly originChange: InputChange | "Invalid";
  readonly configurationRevisionChange: InputChange;
  readonly baseline: ReleaseBaseline;
  readonly liveCode: "Unknown";
}

const isCloudOriginIdentity = Schema.is(
  Schema.Struct({
    deploymentName: DeploymentName.DeploymentName.check(
      Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u),
    ),
    region: RegionName.RegionName,
  }),
);

const matchesCloudOrigin = (cloud: unknown, origin: string) => {
  if (!isCloudOriginIdentity(cloud)) {
    return false;
  }
  const suffix =
    cloud.region === "aws-us-east-1" ? "" : `.${String.slice(4)(cloud.region)}`;
  return origin === `https://${cloud.deploymentName}${suffix}.convex.cloud`;
};

const isReceiptStatus = Schema.is(
  Schema.Literals(["created", "updated", "replaced", "updating", "creating"]),
);

const lastReceipt = (
  state: Plan.Apply["state"],
  resourceName: string,
): Receipt | undefined => {
  if (
    state === undefined ||
    state.resourceType !== "Confect.Functions" ||
    state.fqn !== resourceName ||
    !isReceiptStatus(state.status)
  ) {
    return undefined;
  }
  const receipt = state.attr;
  if (
    !Schema.is(ReceiptSchema)(receipt) ||
    Result.getOrNull(Deployment.targetOrigin(receipt.origin)) !== receipt.origin
  ) {
    return undefined;
  }
  if (state.status === "creating") {
    return receipt;
  }
  if (state.status === "updating") {
    const { old } = state;
    if (
      !Predicate.isObject(old?.attr) ||
      (Predicate.hasProperty(old, "instanceId") &&
        old.instanceId !== state.instanceId) ||
      (Predicate.hasProperty(old, "resourceType") &&
        old.resourceType !== state.resourceType) ||
      !Array.every(receiptAttributes, (key) => old.attr[key] === receipt[key])
    ) {
      return undefined;
    }
  }
  const props = state.status === "updating" ? state.old.props : state.props;
  return Predicate.isObject(props) &&
    receipt.deploymentId === props.deploymentId &&
    receipt.origin === props.origin &&
    receipt.configurationRevision === props.configurationRevision &&
    (!Predicate.hasProperty(props, "cloud") ||
      matchesCloudOrigin(props.cloud, receipt.origin))
    ? receipt
    : undefined;
};

const compareInput = (
  previous: string | number | undefined,
  next: unknown,
): InputChange => {
  if (Output.isExpr(next) || Effect.isEffect(next)) {
    return "Deferred";
  }
  if (previous === undefined || next === undefined) {
    return "Unknown";
  }
  return previous === next ? "Unchanged" : "Changed";
};

const releasePreview = (
  node: Plan.Apply,
  release: PrivateRelease,
  retained: Artifact.Artifact | undefined,
): ReleasePreview => {
  const receipt = lastReceipt(node.state, release.functions.FQN);
  const planned: unknown =
    node.action === "noop" ? node.state.attr : node.props;
  const properties = Predicate.isObject(planned) ? planned : {};
  const { origin } = properties;
  const authorizedOrigin =
    "target" in release
      ? Result.getOrNull(Deployment.targetOrigin(release.target.url))
      : undefined;
  const candidate = release.artifact;
  const baseline = (): ReleaseBaseline => {
    if (receipt === undefined) {
      return node.state === undefined ||
        (node.state.status === "creating" && node.state.attr === undefined)
        ? ReleaseBaseline.NoReceipt()
        : ReleaseBaseline.InvalidReceipt();
    }
    const receiptDigest = receipt.digest;
    if (retained === undefined) {
      return ReleaseBaseline.MissingArtifact({ receiptDigest });
    }
    if (receiptDigest !== retained.digest) {
      return ReleaseBaseline.DigestMismatch({
        receiptDigest,
        retainedDigest: retained.digest,
      });
    }
    return ReleaseBaseline.Compared({
      diff: Artifact.diff(retained, candidate),
    });
  };
  return {
    action: node.action,
    candidateDigest: candidate.digest,
    digestChange:
      receipt === undefined
        ? "Unknown"
        : receipt.digest === candidate.digest
          ? "Unchanged"
          : "Changed",
    deploymentIdChange: compareInput(
      receipt?.deploymentId,
      properties.deploymentId,
    ),
    originChange:
      origin === null ||
      authorizedOrigin === null ||
      (typeof origin === "string" &&
        authorizedOrigin !== undefined &&
        authorizedOrigin !== origin)
        ? "Invalid"
        : compareInput(receipt?.origin, origin),
    configurationRevisionChange: compareInput(
      receipt?.configurationRevision,
      properties.configurationRevision,
    ),
    baseline: baseline(),
    liveCode: "Unknown",
  };
};

/**
 * Explains a planned Functions release without applying it or contacting a
 * deployment. Supply the resource's fully qualified name and, if available, the
 * checked artifact retained from its last successful push.
 *
 * **Details**
 *
 * Run with the same compiled stack's services as `Alchemy.Plan.make`. The
 * comparison uses that stack's candidate and the receipt in the plan. A
 * different stack, missing declaration or excluded resource fails with
 * {@link MissingReleaseError}.
 *
 * **Gotchas**
 *
 * The comparison follows the resource, not a replacement deployment. A plan can
 * schedule an update even when the files match. Keep paths and package names
 * private. Don't return the preview as a stack output.
 *
 * **Example** (Inspecting a planned release before apply)
 *
 * ```ts
 * import * as Confect from "@confect/alchemy";
 * import type { Artifact } from "@confect/bundle";
 * import * as Alchemy from "alchemy";
 * import type * as Stack from "alchemy/Stack";
 * import * as Effect from "effect/Effect";
 *
 * declare const stack: Stack.CompiledStack<unknown>;
 * declare const previous: Artifact.Artifact;
 *
 * const review = Effect.gen(function* () {
 *   const plan = yield* Alchemy.Plan.make(stack);
 *   const preview = yield* Confect.preview(plan, "Code", previous);
 *   if (preview.baseline._tag === "Compared") {
 *     return preview.baseline.diff.modules;
 *   }
 *   return preview.baseline._tag;
 * }).pipe(Effect.provide(stack.services));
 * ```
 *
 * @category Comparisons
 */
export const preview: (
  plan: Plan.Plan<unknown>,
  resourceName: string,
  previous?: Artifact.Artifact,
) => Effect.Effect<
  ReleasePreview,
  MissingReleaseError | Artifact.DecodeError,
  Stack.Stack
> = Effect.fn("Functions.preview")(function* (plan, resourceName, previous) {
  const compare = yield* Effect.serviceOption(PreviewRelease);
  if (Option.isNone(compare) || !Record.has(plan.resources, resourceName)) {
    return yield* MissingReleaseError.make({ resourceName });
  }
  return yield* compare.value(
    resourceName,
    plan.resources[resourceName],
    previous,
  );
});
