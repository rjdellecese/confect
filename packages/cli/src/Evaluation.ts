import * as NodeWorker from "@effect/platform-node/NodeWorker";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Process isolation and advanced IPC require native fork; Effect's process handle cannot back NodeWorker.
import { fork } from "node:child_process";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as LogLevel from "effect/LogLevel";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Array from "effect/Array";
import * as Ansi from "./Ansi";
import { BundleFailedError } from "./BuildError";
import * as CodegenError from "./CodegenError";
import * as EntryPoint from "./EntryPoint";
import * as GenerationSnapshot from "./GenerationSnapshot";
import { ConfectDirectory } from "./ConfectDirectory";
import { ConvexDirectory } from "./ConvexDirectory";
import { FunctionPaths } from "./FunctionPaths";
import { ImplModulePath } from "./ImplModulePath";
import { ProjectRoot } from "./ProjectRoot";

export const RequestContext = Schema.Struct({
  projectRoot: Schema.String,
  confectDirectory: Schema.String,
  convexDirectory: Schema.String,
  component: Schema.Boolean,
  minimumLogLevel: Schema.Literals(LogLevel.values),
});
export type RequestContext = typeof RequestContext.Type;

const EvaluationErrorTypeId = "~@confect/cli/Evaluation/EvaluationError";

export class EvaluationError extends Schema.TaggedError<EvaluationError>()(
  "EvaluationError",
  { diagnostic: Schema.String, bundleFailed: Schema.Boolean },
) {
  /**
   * Marks this value as an evaluation error for runtime guards.
   */
  readonly [EvaluationErrorTypeId] = EvaluationErrorTypeId;

  /**
   * Returns `true` when the value is an `EvaluationError`.
   */
  static is(u: unknown): u is EvaluationError {
    return Predicate.hasProperty(u, EvaluationErrorTypeId);
  }
}

/**
 * Render a failed command or evaluation: a `CodegenError` through its renderer,
 * an `EvaluationError` through the diagnostic its worker rendered, a
 * `PlatformError` as its one-line message, and any other failure or defect as
 * the full cause.
 *
 * @internal
 */
export const renderCause = (cause: Cause.Cause<unknown>): string =>
  cause.pipe(
    Cause.findErrorOption,
    Option.match({
      onNone: () => Cause.pretty(cause),
      onSome: (error) =>
        CodegenError.isCodegenError(error)
          ? CodegenError.renderCodegenError(error)
          : EvaluationError.is(error)
            ? error.diagnostic
            : PlatformError.isPlatformError(error)
              ? `${Ansi.red("✘")} ${error.message}`
              : Cause.pretty(cause),
    }),
  );

/**
 * Convert every failure or defect of a module evaluation into an
 * `EvaluationError` whose diagnostic is its {@link renderCause} rendering,
 * marking whether esbuild failed to bundle a module.
 *
 * @internal
 */
export const catchAsEvaluationError = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, EvaluationError, R> =>
  Effect.catchCause(effect, (cause) =>
    Effect.fail(
      EvaluationError.make({
        diagnostic: renderCause(cause),
        bundleFailed: cause.pipe(
          Cause.findErrorOption,
          Option.exists((error) => BundleFailedError.is(error)),
        ),
      }),
    ),
  );

/**
 * @internal
 */
export const requests = RpcGroup.make(
  Rpc.make("Previous", {
    payload: RequestContext,
    success: FunctionPaths,
    error: EvaluationError,
  }),
  Rpc.make("Generate", {
    payload: RequestContext,
    success: GenerationSnapshot.GenerationSnapshot,
    error: EvaluationError,
  }),
  Rpc.make("Validate", {
    payload: Schema.Struct({
      ...RequestContext.fields,
      paths: Schema.Array(ImplModulePath),
    }),
    success: Schema.Void,
    error: EvaluationError,
  }),
  Rpc.make("Update", {
    payload: Schema.Struct({
      ...RequestContext.fields,
      snapshot: GenerationSnapshot.GenerationSnapshot,
      declarations: Schema.NonEmptyArray(EntryPoint.Declaration),
      paths: Schema.Array(ImplModulePath),
    }),
    success: GenerationSnapshot.GenerationSnapshot,
    error: EvaluationError,
  }),
);

const withWorker = Effect.fn("Evaluation.withWorker")(function* <A>(
  run: (
    client: RpcClient.RpcClient<RpcGroup.Rpcs<typeof requests>, RpcClientError>,
    requestContext: RequestContext,
  ) => Effect.Effect<A, EvaluationError | RpcClientError>,
) {
  const requestContext = {
    projectRoot: yield* ProjectRoot.get,
    confectDirectory: yield* ConfectDirectory.get,
    convexDirectory: yield* ConvexDirectory.get,
    component: yield* ConvexDirectory.isComponent,
    minimumLogLevel: yield* References.MinimumLogLevel,
  };
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const child = yield* Effect.acquireRelease(
        Effect.sync(() =>
          fork(new URL("../dist/EvaluationWorker.mjs", import.meta.url), {
            serialization: "advanced",
          }),
        ),
        (evaluator) =>
          Effect.callback<void>((resume) => {
            if (evaluator.exitCode !== null || evaluator.signalCode !== null) {
              resume(Effect.void);
              return;
            }
            evaluator.once("exit", () => resume(Effect.void));
            evaluator.kill("SIGKILL");
          }),
      );
      const workerContext = yield* Layer.build(
        RpcClient.layerProtocolWorker({ size: 1 }).pipe(
          Layer.provide(NodeWorker.layer(() => child)),
        ),
      );
      return yield* Effect.gen(function* () {
        const client = yield* RpcClient.make(requests);
        return yield* run(client, requestContext);
      }).pipe(Effect.provideContext(workerContext));
    }),
  ).pipe(
    Effect.catchTags({
      WorkerError: (error) =>
        Effect.fail(
          EvaluationError.make({
            diagnostic: error.message,
            bundleFailed: false,
          }),
        ),
      RpcClientError: (error) =>
        Effect.fail(
          EvaluationError.make({
            diagnostic: error.message,
            bundleFailed: false,
          }),
        ),
    }),
  );
});

/**
 * @internal
 */
export const loadPreviousFunctionPaths = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;
  if (
    !(yield* fs.exists(path.join(confectDirectory, "_generated", "spec.ts")))
  ) {
    return FunctionPaths.make(HashSet.empty());
  }
  return yield* withWorker((client, requestContext) =>
    client.Previous(requestContext),
  );
});

export const generateSnapshot = withWorker((client, requestContext) =>
  client.Generate(requestContext),
);

export const generate = generateSnapshot.pipe(
  Effect.map(GenerationSnapshot.functionPaths),
);

export const updateDeclarations = (
  snapshot: GenerationSnapshot.GenerationSnapshot,
  declarations: Array.NonEmptyReadonlyArray<EntryPoint.Declaration>,
  paths: ReadonlyArray<ImplModulePath>,
) =>
  withWorker((client, requestContext) =>
    client.Update({
      ...requestContext,
      snapshot,
      declarations,
      paths,
    }),
  );

export const validate = (paths: ReadonlyArray<ImplModulePath>) =>
  withWorker((client, requestContext) =>
    client.Validate({ ...requestContext, paths }),
  );
