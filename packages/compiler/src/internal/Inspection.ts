import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Project from "../Project";
import * as Source from "../Source";
import * as Evaluation from "./Evaluation";
import * as HelperModules from "./HelperModules";
import * as ModuleGraph from "./ModuleGraph";

const InvalidRequestErrorTypeId =
  "~@confect/compiler/Inspection/InvalidRequestError";

/**
 * The supplied origins are not an array of table definitions and specs. No
 * worker has started.
 *
 * @internal
 */
export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>()(
  "InvalidRequestError",
  {
    cause: Schema.declare(Schema.isSchemaError),
  },
) {
  readonly [InvalidRequestErrorTypeId] = InvalidRequestErrorTypeId;
  static is(value: unknown): value is InvalidRequestError {
    return Predicate.hasProperty(value, InvalidRequestErrorTypeId);
  }
  get dependencyPaths() {
    return [] as const;
  }
  override get message() {
    return `Invalid evaluation inputs: ${this.cause.message}`;
  }
}

type InspectionError =
  | InvalidRequestError
  | Evaluation.ImportError
  | Evaluation.InvalidExportError
  | Evaluation.WorkerError
  | Evaluation.WorkerExitError
  | Evaluation.InvalidResponseError;

/**
 * @internal
 */
export const inspect: (
  inspectableSources: ReadonlyArray<typeof Source.Inspectable.Encoded>,
) => Effect.Effect<
  Evaluation.Evaluation,
  InspectionError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("Inspection.inspect")(function* (
  inspectableSources: ReadonlyArray<typeof Source.Inspectable.Encoded>,
) {
  const request = yield* Schema.decodeEffect(Schema.Array(Source.Inspectable))(
    inspectableSources,
    { onExcessProperty: "error" },
  ).pipe(Effect.mapError((cause) => InvalidRequestError.make({ cause })));
  if (!Array.isReadonlyArrayNonEmpty(request)) {
    return Evaluation.fromDeclarations({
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
      Evaluation.ImportError.make({
        inspectableSource: first,
        absoluteFilePath: first.absoluteFilePath,
        cause: error.message,
        dependencyPaths: Evaluation.normalizeDependencyPaths([
          ...requestedPaths,
          ...error.dependencyPaths,
        ]),
      }),
    ),
  );
  const modules = HelperModules.fromProject(project, path, []);
  const helperSources = Record.fromEntries(
    Array.map(
      modules,
      ({ absoluteFilePath, sourceText }) =>
        [absoluteFilePath, sourceText] as const,
    ),
  );
  const graph = yield* ModuleGraph.traverse(
    project,
    request,
    helperSources,
  ).pipe(
    Effect.mapError((failure) => {
      const { error, inspectableSource, configurationPaths } = Match.value(
        failure,
      ).pipe(
        Match.when(
          (graphError) => ModuleGraph.SourceError.is(graphError),
          (sourceError) => ({
            error: sourceError.cause,
            inspectableSource: Schema.is(Source.Inspectable)(sourceError.source)
              ? sourceError.source
              : first,
            configurationPaths: sourceError.configurationPaths,
          }),
        ),
        Match.tag(
          "ModuleReadError",
          "WorkerError",
          "MissingSpecImportError",
          "MissingDefaultExportError",
          (graphError) => ({
            error: graphError,
            inspectableSource: first,
            configurationPaths: [],
          }),
        ),
        Match.exhaustive,
      );
      const diagnostic = Match.value(error).pipe(
        Match.when(
          (graphError) => ModuleGraph.ModuleReadError.is(graphError),
          ({ absoluteFilePath, cause, position }) => ({
            absoluteFilePath,
            cause,
            ...(position === undefined ? null : { position }),
          }),
        ),
        Match.when(
          { importerFilePath: Match.any },
          ({ importerFilePath, line, column, message }) => ({
            absoluteFilePath: importerFilePath,
            position: { line, column },
            cause: message,
          }),
        ),
        Match.when(
          { absoluteFilePath: Match.any },
          ({ absoluteFilePath, message }) => ({
            absoluteFilePath,
            cause: message,
          }),
        ),
        Match.tag(
          "WorkerError",
          "MissingSpecImportError",
          "MissingDefaultExportError",
          ({ message }) => ({
            absoluteFilePath: inspectableSource.absoluteFilePath,
            cause: message,
          }),
        ),
        Match.exhaustive,
      );
      return Evaluation.ImportError.make({
        inspectableSource,
        ...diagnostic,
        dependencyPaths: Evaluation.normalizeDependencyPaths([
          diagnostic.absoluteFilePath,
          ...requestedPaths,
          ...configurationPaths,
          ...("candidateFilePaths" in error ? error.candidateFilePaths : []),
        ]),
      });
    }),
  );
  const workerMessage = yield* Evaluation.exchange(
    request,
    graph,
    requestedPaths,
  );
  return yield* Evaluation.fromWorkerMessage(
    request,
    workerMessage,
    graph.dependencyPaths,
  );
});
