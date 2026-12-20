/**
 * Inspects trusted table and group declarations in a fresh worker on the
 * calling runtime. Worker messages are private to the compiler.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Project from "./Project";
import * as Source from "./Source";
import * as InternalEvaluation from "./internal/Evaluation";
import * as HelperModule from "./internal/HelperModule";
import * as ModuleGraph from "./internal/ModuleGraph";

export {
  Declaration,
  type Evaluation,
  ImportError,
  type InspectionError,
  InvalidExportError,
  InvalidRequestError,
  InvalidResponseError,
  WorkerExitError,
} from "./internal/Evaluation";

/**
 * Evaluates selected tables or specs together in a fresh worker. Pass inputs
 * from one discovered app. No app configuration or Impls are evaluated. Repeat
 * the effect after an edit to discard failed imports and reload dependencies.
 *
 * Node.js uses a TypeScript loader and Node resolution hooks. Bun uses its own
 * TypeScript loader and package conditions. Both use the app's tsconfig.json.
 * The runtime that calls `inspect` also evaluates the modules.
 *
 * **Example** (Inspect tables before loading specs)
 *
 * ```ts
 * import { Evaluation, Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const tableEvaluation = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   return yield* Evaluation.inspect(Project.tableSources(project));
 * });
 * ```
 *
 * **Gotchas**
 *
 * Only run this on trusted projects. The worker has an empty environment but is
 * not a security sandbox. It executes imports, not handlers or schema thunks.
 * Dependencies include the checked import graph. On failure, combine the
 * error's `dependencyPaths` with the last successful report. Bun can omit
 * modules whose evaluation did not complete from its module cache.
 *
 * @category Running
 */
export const inspect: (
  inspectableSources: ReadonlyArray<Source.Inspectable>,
) => Effect.Effect<
  InternalEvaluation.Evaluation,
  InternalEvaluation.InspectionError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("Evaluation.inspect")(function* (
  inspectableSources: ReadonlyArray<Source.Inspectable>,
) {
  const request = yield* Schema.encodeEffect(Schema.Array(Source.Inspectable))(
    inspectableSources,
    { onExcessProperty: "error" },
  ).pipe(
    Effect.mapError((cause) =>
      InternalEvaluation.InvalidRequestError.make({ cause }),
    ),
  );
  if (!Array.isReadonlyArrayNonEmpty(request)) {
    return InternalEvaluation.fromDeclarations({
      declarations: [],
      dependencyPaths: [],
    });
  }
  const path = yield* Path.Path;
  const first = request[0];
  const requestedPaths = Array.sort(
    Array.dedupe(Array.map(request, (source) => source.absoluteFilePath)),
    String.Order,
  );
  const project = yield* Project.discover(
    path.dirname(first.absoluteFilePath),
  ).pipe(
    Effect.mapError((error) =>
      InternalEvaluation.ImportError.make({
        inspectableSource: first,
        absoluteFilePath: first.absoluteFilePath,
        cause: error.message,
        dependencyPaths: InternalEvaluation.normalizeDependencyPaths([
          ...requestedPaths,
          ...error.dependencyPaths,
        ]),
      }),
    ),
  );
  const modules = HelperModule.fromProject(project, path, []);
  const helpers = Record.fromEntries(
    Array.map(
      modules,
      ({ absoluteFilePath, sourceText }) =>
        [absoluteFilePath, sourceText] as const,
    ),
  );
  const graph = yield* ModuleGraph.traverse(project, request, helpers).pipe(
    Effect.mapError((failure) => {
      const error = ModuleGraph.SourceError.is(failure)
        ? failure.cause
        : failure;
      const inspectableSource =
        ModuleGraph.SourceError.is(failure) &&
        Schema.is(Source.Inspectable)(failure.source)
          ? failure.source
          : first;
      const absoluteFilePath =
        "importerFilePath" in error
          ? error.importerFilePath
          : "absoluteFilePath" in error
            ? error.absoluteFilePath
            : inspectableSource.absoluteFilePath;
      return InternalEvaluation.ImportError.make({
        inspectableSource,
        absoluteFilePath,
        ...(ModuleGraph.ModuleReadError.is(error)
          ? error.position === undefined
            ? {}
            : { position: error.position }
          : "line" in error
            ? { position: { line: error.line, column: error.column } }
            : {}),
        cause: ModuleGraph.ModuleReadError.is(error)
          ? error.cause
          : error.message,
        dependencyPaths: InternalEvaluation.normalizeDependencyPaths([
          absoluteFilePath,
          ...requestedPaths,
          ...("candidateFilePaths" in error ? error.candidateFilePaths : []),
        ]),
      });
    }),
  );
  const workerMessage = yield* InternalEvaluation.exchange(
    request,
    graph.overlay,
    requestedPaths,
  );
  const evaluation = yield* InternalEvaluation.fromWorkerMessage(
    request,
    workerMessage,
  );
  if (!Array.isReadonlyArrayNonEmpty(evaluation.declarations)) {
    return evaluation;
  }
  return InternalEvaluation.fromDeclarations({
    declarations: evaluation.declarations,
    dependencyPaths: InternalEvaluation.normalizeDependencyPaths([
      ...requestedPaths,
      ...graph.dependencyPaths,
      ...evaluation.dependencyPaths,
    ]),
  });
});
