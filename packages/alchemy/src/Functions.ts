/**
 * Alchemy owns the resource lifecycle. Confect pushes the app to an existing
 * deployment and never provisions, clears or deletes that deployment.
 */
import { Artifact } from "@confect/bundle";
import { Deployment } from "@confect/deploy";
import * as Diff from "alchemy/Diff";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import * as Resource from "alchemy/Resource";
import * as Stack from "alchemy/Stack";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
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

/**
 * The last acknowledged deployment, including the digest of the committed
 * artifact. This isn't a live read of the deployment.
 *
 * @category Models
 */
export interface Receipt {
  readonly deploymentId: string | number;
  readonly origin: string;
  readonly configurationRevision: string;
  readonly digest: string;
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

const resource = Resource.Resource<Functions>("Confect.Functions");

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

const authorize = (
  release: Release,
  properties: Properties,
): Result.Result<string, TargetMismatchError> => {
  const { origin } = properties;
  return origin !== null && origin === deploymentOrigin(release.target.url)
    ? Result.succeed(origin)
    : Result.fail(TargetMismatchError.make({}));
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

class RegisterRelease extends Context.Service<
  RegisterRelease,
  (resourceName: string, release: Release) => Effect.Effect<void>
>()("@confect/alchemy/Functions/RegisterRelease") {}

type ReleaseError = Artifact.DecodeError | ConflictingReleaseError;
type Releases = Readonly<Record<string, Result.Result<Release, ReleaseError>>>;

const registerRelease = (
  releases: Releases,
  resourceName: string,
  checkedRelease: Result.Result<Release, Artifact.DecodeError>,
): Releases => {
  if (Result.isFailure(checkedRelease) || !Record.has(releases, resourceName)) {
    return Record.set(releases, resourceName, checkedRelease);
  }
  const release = checkedRelease.success;
  const current = releases[resourceName];
  return Result.isFailure(current) ||
    (current.success.artifact.digest === release.artifact.digest &&
      current.success.target.url === release.target.url &&
      Equal.equals(current.success.target.adminKey, release.target.adminKey))
    ? releases
    : Record.set(
        releases,
        resourceName,
        Result.fail(ConflictingReleaseError.make({ resourceName })),
      );
};

/**
 * Declares a code push to an existing deployment. The logical ID identifies the
 * resource within the current Alchemy namespace. Confect keeps the release
 * private and checks the resolved origin before uploading.
 *
 * **Details**
 *
 * Change `configurationRevision` to reapply the same artifact after an external
 * configuration change, not when rotating the key. Multiple declarations of the
 * same qualified name must agree on the artifact, target URL and key.
 *
 * @category Constructors
 *
 * @see {@link providers} for a stack example.
 */
export const Functions = (
  id: string,
  declaration: FunctionsDeclaration,
): Effect.Effect<Functions, never, Provider.Provider<Functions>> =>
  Effect.gen(function* () {
    const { deployment, release, configurationRevision = "" } = declaration;
    const functions = yield* resource(id, {
      deploymentId: deployment.deploymentId,
      origin:
        typeof deployment.url === "string"
          ? deploymentOrigin(deployment.url)
          : Output.map(deployment.url, deploymentOrigin),
      configurationRevision,
    });
    const register = yield* Effect.serviceOption(RegisterRelease);
    if (Option.isSome(register)) {
      yield* register.value(functions.FQN, release);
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
    const register = Layer.succeed(
      RegisterRelease,
      Effect.fnUntraced(function* (resourceName, release) {
        const stack = yield* Stack.CurrentStack;
        if (stack === undefined) {
          return yield* Effect.die(MissingReleaseError.make({ resourceName }));
        }
        const checkedRelease = yield* Artifact.check(release.artifact).pipe(
          Effect.map((artifact): Release => ({
            artifact,
            target: release.target,
          })),
          Effect.result,
        );
        yield* Ref.update(releasesByStack(stack), (current) =>
          registerRelease(current, resourceName, checkedRelease),
        );
      }),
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
      return yield* Effect.fromResult(current[resourceName]);
    });
    return Layer.merge(register, lifecycle(lookup));
  });

const lifecycle = (
  lookup: (
    resourceName: string,
  ) => Effect.Effect<Release, MissingReleaseError | ReleaseError>,
): Layer.Layer<Provider.Provider<Functions>> =>
  Provider.succeed(resource, {
    diff: Effect.fn("Functions.diff")(function* ({ fqn, news, output }) {
      const release = yield* lookup(fqn);
      if (Diff.isResolved<Properties>(news)) {
        yield* Effect.fromResult(authorize(release, news));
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
    reconcile: Effect.fn("Functions.reconcile")(function* ({ fqn, news }) {
      const release = yield* lookup(fqn);
      const origin = yield* Effect.fromResult(authorize(release, news));
      const commit = yield* Deployment.push(release.artifact).pipe(
        Effect.provideService(Deployment.Target, release.target),
      );
      return {
        deploymentId: news.deploymentId,
        origin,
        configurationRevision: news.configurationRevision,
        digest: commit.digest,
      } satisfies Receipt;
    }),
    delete: () => Effect.void,
  });
