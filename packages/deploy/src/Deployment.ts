/**
 * Deploys to an explicit target. Supply `Target` with a deployment URL and
 * redacted key. No operation looks for local credentials, creates a deployment
 * or invokes the Convex CLI. Artifacts from the same `@confect/bundle` module
 * instance are used directly. For artifacts from another instance, Confect
 * verifies the contents, digest and graph again before using them.
 */
import { Artifact, ProjectBundle } from "@confect/bundle";
import { ConvexModules, Project } from "@confect/compiler";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Match from "effect/Match";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Push from "./internal/Push";
import * as Failure from "./internal/PushError";

export {
  InvalidatedError,
  InvalidResponseError,
  InvalidTargetError,
  RequestRejectedError,
  SchemaValidationError,
  TimeoutError,
  TransportError,
  UnknownCommitOutcomeError,
  UnsupportedMountNameError,
} from "./internal/PushError";

/**
 * Service identifying one existing deployment by HTTPS origin and redacted
 * admin or deploy key. HTTP is allowed only for a local loopback origin.
 *
 * **Example** (Uploading a saved artifact for analysis)
 *
 * ```ts
 * import { Artifact } from "@confect/bundle";
 * import { Deployment } from "@confect/deploy";
 * import * as Effect from "effect/Effect";
 * import type * as Redacted from "effect/Redacted";
 *
 * declare const url: string;
 * declare const adminKey: Redacted.Redacted<string>;
 * declare const artifactBytes: Uint8Array;
 *
 * const evaluation = await Effect.runPromise(
 *   Artifact.decode(artifactBytes).pipe(
 *     Effect.flatMap(Deployment.evaluate),
 *     Effect.provideService(Deployment.Target, { url, adminKey }),
 *   ),
 * );
 * console.log(evaluation.digest, evaluation.indexChanges);
 * ```
 *
 * @category Services
 */
export class Target extends Context.Service<
  Target,
  {
    readonly url: string;
    readonly adminKey: Redacted.Redacted<string>;
  }
>()("@confect/deploy/Deployment/Target") {}

/**
 * Schema for the canonical origin of a deployment, without a trailing slash.
 * The target check separately enforces the deployment transport policy.
 *
 * @category Schemas
 */
export const Origin = Schema.String.check(
  Schema.makeFilter((url) => URL.parse(url)?.origin === url),
).pipe(Schema.brand("@confect/deploy/Origin"));

/**
 * The origin used for a deployment, not an arbitrary endpoint URL.
 *
 * @category Models
 */
export type Origin = typeof Origin.Type;

const invalidKey = () => Failure.InvalidTargetError.make({ field: "adminKey" });

const target = Effect.gen(function* () {
  const { url, adminKey } = yield* Target;
  const origin = typeof url === "string" ? URL.parse(url) : null;
  if (
    origin === null ||
    (url !== origin.origin && url !== `${origin.origin}/`) ||
    !Match.value(origin.protocol).pipe(
      Match.when("https:", () => true),
      Match.when("http:", () =>
        /^(?:localhost|127\.0\.0\.1|\[::1\])$/u.test(origin.hostname),
      ),
      Match.orElse(() => false),
    )
  ) {
    return yield* Failure.InvalidTargetError.make({ field: "url" });
  }
  const key = yield* Effect.try({
    try: () => Redacted.value(adminKey),
    catch: invalidKey,
  });
  if (typeof key !== "string" || !/^[\u0021-\u007e]+$/u.test(key)) {
    return yield* invalidKey();
  }
  return { url: Origin.make(origin.origin), adminKey: Push.AdminKey(adminKey) };
});

/**
 * @internal
 */
export const validateTarget = Effect.asVoid(target);

/**
 * Artifact digest and total index additions and removals predicted by the
 * deployment across all mounted components. A missing index report yields
 * `null`, not zero counts.
 *
 * @category Models
 */
export interface Evaluation {
  readonly digest: Artifact.Digest;
  readonly indexChanges: {
    readonly added: number;
    readonly removed: number;
  } | null;
}

/**
 * The digest of the artifact the deployment acknowledged committing.
 *
 * @category Models
 */
export interface Commit {
  readonly digest: Artifact.Digest;
}

/**
 * Target, mount name, transport and protocol failures shared by remote analysis
 * and deployment.
 *
 * @category Errors
 */
export type RequestError =
  | Failure.InvalidTargetError
  | Failure.UnsupportedMountNameError
  | Failure.RequestRejectedError
  | Failure.TransportError
  | Failure.TimeoutError
  | Failure.InvalidResponseError;

/**
 * Failures checking a foreign artifact or uploading it for analysis.
 *
 * @category Errors
 */
export type EvaluationError = Artifact.DecodeError | RequestError;

/**
 * Failures deploying an already verified build, including a lost commit
 * acknowledgement.
 *
 * @category Errors
 */
export type CommitError =
  | RequestError
  | Failure.SchemaValidationError
  | Failure.InvalidatedError
  | Failure.UnknownCommitOutcomeError;

/**
 * Failures checking a foreign artifact, staging or committing a build.
 *
 * @category Errors
 */
export type PushError = Artifact.DecodeError | CommitError;

/**
 * Failures discovering, building, staging or committing a project.
 *
 * @category Errors
 */
export type BuildAndPushError =
  | Project.DiscoveryError
  | ProjectBundle.BuildError
  | Artifact.InvalidArtifactError
  | CommitError;

/**
 * Uploads a checked artifact's code and maps for remote analysis without
 * staging or committing the push.
 *
 * **Gotchas**
 *
 * This isn't an offline check, a complete deployment diff or validation against
 * existing data. Only use artifacts from trusted builds.
 *
 * @category Running
 *
 * @see {@link Artifact.decode} for offline verification.
 */
export const evaluate: (
  artifact: Artifact.Artifact,
) => Effect.Effect<Evaluation, EvaluationError, Target> = Effect.fn(
  "Deployment.evaluate",
)(function* (artifact) {
  const deploymentTarget = yield* target;
  const checkedArtifact = yield* Artifact.check(artifact);
  return yield* Push.evaluate(deploymentTarget, checkedArtifact);
});

/**
 * Uploads a checked artifact and waits for schema validation before committing.
 * No project files or build services are needed.
 *
 * **Details**
 *
 * Pass the result of {@link Artifact.fromProjectBundle} directly. For a saved
 * release, use {@link Artifact.decode} once when reading the file. You can use
 * the same artifact for both {@link evaluate} and `push`.
 *
 * **Gotchas**
 *
 * This replaces the deployed app. Only use artifacts from trusted builds. A
 * confirmed race restarts staging once. After `UnknownCommitOutcomeError` or
 * interruption during commit, check the deployment before retrying.
 *
 * **Example** (Commit a trusted release without its source checkout)
 *
 * ```ts
 * import { Artifact } from "@confect/bundle";
 * import { Deployment } from "@confect/deploy";
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 * import * as FileSystem from "effect/FileSystem";
 *
 * const commit = await Effect.runPromise(
 *   Effect.gen(function* () {
 *     const fs = yield* FileSystem.FileSystem;
 *     const artifactBytes = yield* fs.readFile("../private/release.json");
 *     const artifact = yield* Artifact.decode(artifactBytes);
 *     const url = yield* Config.String("CONFECT_DEPLOY_URL");
 *     const adminKey = yield* Config.Redacted("CONFECT_DEPLOY_KEY");
 *     return yield* Deployment.push(artifact).pipe(
 *       Effect.provideService(Deployment.Target, { url, adminKey }),
 *     );
 *   }).pipe(Effect.provide(NodeServices.layer)),
 * );
 * console.log(commit.digest);
 * ```
 *
 * @category Running
 *
 * @see {@link evaluate} to analyze without committing.
 * @see {@link buildAndPush} to build from source.
 */
export const push: (
  artifact: Artifact.Artifact,
) => Effect.Effect<Commit, PushError, Target> = Effect.fn("Deployment.push")(
  function* (artifact) {
    const deploymentTarget = yield* target;
    const checkedArtifact = yield* Artifact.check(artifact);
    return yield* Push.commit(deploymentTarget, checkedArtifact);
  },
);

const build = (workingDirectory: string) =>
  Project.discover(workingDirectory).pipe(
    Effect.flatMap(ProjectBundle.fromProject),
    Effect.flatMap(Artifact.fromProjectBundle),
  );

/**
 * Discovers the project from `workingDirectory`, builds its complete artifact
 * and replaces the deployed app after schema validation.
 *
 * **Gotchas**
 *
 * The build executes trusted project code. Supply filesystem and path services
 * for the build host in addition to the deployment target.
 *
 * @category Running
 *
 * @see {@link push} for commit and retry semantics.
 */
export const buildAndPush: (
  workingDirectory: string,
) => Effect.Effect<
  Commit,
  BuildAndPushError,
  Target | FileSystem.FileSystem | Path.Path
> = Effect.fn("Deployment.buildAndPush")(function* (workingDirectory) {
  const deploymentTarget = yield* target;
  const artifact = yield* build(workingDirectory);
  return yield* Push.commit(deploymentTarget, artifact);
});

type WatchFailure =
  | Failure.InvalidTargetError
  | Failure.UnknownCommitOutcomeError;
type WatchResult = Result.Result<
  Commit,
  Exclude<BuildAndPushError, WatchFailure>
>;

const watchFailure = (
  failure: Exclude<BuildAndPushError, Failure.InvalidTargetError>,
): Effect.Effect<WatchResult, Failure.UnknownCommitOutcomeError> =>
  Failure.UnknownCommitOutcomeError.is(failure)
    ? Effect.fail(failure)
    : Result.fail(failure).pipe(Effect.succeed);

const developmentBuild = Effect.fn("Deployment.developmentBuild")(function* (
  workingDirectory: string,
) {
  const project = yield* Project.discover(workingDirectory);
  const projectBundle = yield* ProjectBundle.fromProject(project);
  const artifact = yield* Artifact.fromProjectBundle(projectBundle);
  return { artifact, helperOutputs: projectBundle.helperOutputs };
});

/**
 * @internal
 */
export const watch = (
  workingDirectory: string,
  reportOrigin: (origin: Origin) => Effect.Effect<void>,
): Stream.Stream<
  WatchResult,
  WatchFailure,
  Target | FileSystem.FileSystem | Path.Path
> =>
  target.pipe(
    Effect.tap(({ url }) => reportOrigin(url)),
    Effect.map((deploymentTarget) =>
      Project.watchBuilds(
        developmentBuild(workingDirectory),
        ({ helperOutputs }) => ConvexModules.writeHelpers(helperOutputs),
      ).pipe(
        Stream.mapEffect((attempt) =>
          Effect.fromResult(attempt).pipe(
            Effect.flatMap(({ artifact }) =>
              Push.commit(deploymentTarget, artifact),
            ),
            Effect.matchEffect({
              onFailure: watchFailure,
              onSuccess: (commit) =>
                Result.succeed(commit).pipe(Effect.succeed),
            }),
          ),
        ),
      ),
    ),
    Stream.unwrap,
  );
