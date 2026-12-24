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
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/**
 * A verified build and its authorized destination. Pass these private inputs to
 * the provider, never to an Alchemy resource or stack output.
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

interface AuthorizedPush {
  readonly release: Release;
  readonly origin: string;
}

const authorize = (
  releases: Readonly<Record<string, Release>>,
  resourceName: string,
  properties: Properties,
): Result.Result<AuthorizedPush, MissingReleaseError | TargetMismatchError> => {
  if (!Record.has(releases, resourceName)) {
    return Result.fail(MissingReleaseError.make({ resourceName }));
  }
  const release = releases[resourceName];
  const { origin } = properties;
  return origin !== null && origin === deploymentOrigin(release.target.url)
    ? Result.succeed({ release, origin })
    : Result.fail(TargetMismatchError.make({}));
};

const receiptAttributes = [
  "deploymentId",
  "origin",
  "configurationRevision",
  "digest",
] as const satisfies ReadonlyArray<keyof Receipt>;

/**
 * Declares a code push. Pass only public deployment metadata. Change
 * `configurationRevision` when external settings require another push of the
 * same artifact, not when rotating the key.
 *
 * @category Constructors
 *
 * @see {@link provider} for the private release inputs.
 */
export const make = (
  id: string,
  deployment: DeploymentIdentity,
  configurationRevision: string | Output.Output<string, never> = "",
): Effect.Effect<Functions, never, Provider.Provider<Functions>> =>
  resource(id, {
    deploymentId: deployment.deploymentId,
    origin:
      typeof deployment.url === "string"
        ? deploymentOrigin(deployment.url)
        : Output.map(deployment.url, deploymentOrigin),
    configurationRevision,
  });

/**
 * Registers releases by fully qualified Alchemy resource name. Each release
 * stays in the provider closure. Planning compares the origin, deployment ID,
 * artifact digest and configuration revision with the last receipt.
 *
 * **Gotchas**
 *
 * An apply replaces live code, even in Alchemy dev mode. Don't run other
 * writers for the same deployment. After a lost commit response or
 * interruption, check the deployment before applying again. Keep the provider
 * registered with an empty record when removing the last resource. An input
 * still unknown during planning can cause a push even if it resolves to its
 * previous value.
 *
 * **Example** (Deploying a checked artifact in an Alchemy stack)
 *
 * ```ts
 * import { Functions } from "@confect/alchemy";
 * import * as Alchemy from "alchemy";
 * import * as Effect from "effect/Effect";
 *
 * declare const release: Functions.Release;
 * declare const deployment: Functions.DeploymentIdentity;
 *
 * const stack = Alchemy.Stack(
 *   "Notes",
 *   {
 *     providers: Functions.provider({ Code: release }),
 *     state: Alchemy.localState(),
 *   },
 *   Effect.gen(function* () {
 *     const code = yield* Functions.make("Code", deployment);
 *     return { digest: code.digest };
 *   }),
 * );
 * ```
 *
 * @category Layers
 */
export const provider = (
  releases: Readonly<Record<string, Release>>,
): Layer.Layer<Provider.Provider<Functions>> =>
  Provider.succeed(resource, {
    diff: Effect.fn("Functions.diff")(function* ({ fqn, news, output }) {
      if (Diff.isResolved<Properties>(news)) {
        yield* Effect.fromResult(authorize(releases, fqn, news));
      }
      const stables = Array.filter(receiptAttributes, (attribute) => {
        if (output === undefined) {
          return false;
        }
        return attribute === "digest"
          ? Record.has(releases, fqn) &&
              output.digest === releases[fqn].artifact.digest
          : Predicate.hasProperty(news, attribute) &&
              output[attribute] === news[attribute];
      });
      return {
        action: stables.length === receiptAttributes.length ? "noop" : "update",
        stables,
      } satisfies Diff.Diff;
    }),
    reconcile: Effect.fn("Functions.reconcile")(function* ({ fqn, news }) {
      const { release, origin } = yield* Effect.fromResult(
        authorize(releases, fqn, news),
      );
      const artifactText = yield* Artifact.encode(release.artifact);
      const commit = yield* Deployment.push(artifactText).pipe(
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
