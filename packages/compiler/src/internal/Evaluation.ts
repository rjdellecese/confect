/**
 * Inspect default exports after the helpers they import are ready. A fresh
 * Node.js or Bun worker owns the module cache for each batch. Only declaration
 * metadata crosses that boundary.
 */
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Project from "../Project";
import * as Source from "../Source";
import * as Component from "./Component";
import * as ModulePath from "./ModulePath";
import type * as Overlay from "./Overlay";
import * as Validation from "./Validation";

const functionDeclarationFields = {
  functionName: Schema.NonEmptyString,
  functionVisibility: Schema.Literals(["public", "internal"]),
  functionProvenance: Schema.Literals(["Confect", "Convex"]),
  middlewareKeys: Schema.Array(Schema.String),
};

const TableDeclaration = Schema.Struct({
  role: Source.Table.fields.role,
  logicalModulePath: Source.Table.fields.logicalModulePath,
});

const specDeclarationFields = {
  role: Source.Spec.fields.role,
  logicalModulePath: Source.Spec.fields.logicalModulePath,
  middlewareKeys: Schema.Array(Schema.String),
};

const ConvexSpecDeclaration = Schema.Struct({
  ...specDeclarationFields,
  runtime: Schema.Literal("Convex"),
  reuseContext: Schema.Boolean,
  functionDeclarations: Schema.Array(
    Schema.Struct({
      ...functionDeclarationFields,
      functionType: Schema.Literals(["query", "mutation", "action"]),
    }),
  ),
});

const NodeSpecDeclaration = Schema.Struct({
  ...specDeclarationFields,
  runtime: Schema.Literal("Node"),
  reuseContext: Schema.Literal(false),
  functionDeclarations: Schema.Array(
    Schema.Struct({
      ...functionDeclarationFields,
      functionType: Schema.Literal("action"),
    }),
  ),
});

const SpecDeclaration = Schema.Union([
  ConvexSpecDeclaration,
  NodeSpecDeclaration,
]);

/**
 * Validates a table or Spec declaration by `role`. A Spec's `runtime` selects
 * its function types and context reuse policy. Node Specs contain only actions
 * and cannot reuse context.
 *
 * @category Schemas
 */
export const Declaration = Schema.Union([TableDeclaration, SpecDeclaration]);

/**
 * Metadata from a table or group default export. Narrow `role` to `"spec"`
 * before reading `runtime`, `functionDeclarations` or `middlewareKeys`.
 * Middleware keys follow attachment order.
 *
 * @category Models
 */
export type Declaration = typeof Declaration.Type;

const DependencyPaths = Schema.NonEmptyArray(Schema.String).check(
  Schema.makeFilter(
    (dependencyPaths) =>
      Array.every(
        dependencyPaths,
        (dependencyPath, index) =>
          ModulePath.isAbsolute(dependencyPath) &&
          (index === 0 ||
            String.Order(dependencyPaths[index - 1], dependencyPath) < 0),
      ) || "Expected absolute, unique, sorted dependency paths",
  ),
);

const NonEmptyEvaluation = Schema.Struct({
  declarations: Schema.NonEmptyArray(Declaration),
  dependencyPaths: DependencyPaths,
});

class EvaluationProto {
  declare private readonly validatedEvaluation: void;
}

type EvaluationFields =
  | typeof NonEmptyEvaluation.Type
  | {
      readonly declarations: readonly [];
      readonly dependencyPaths: readonly [];
    };

/**
 * Declarations in request order and absolute watch paths for their combined
 * runtime imports and inherited TypeScript configuration.
 *
 * @category Models
 */
export type Evaluation = EvaluationProto & EvaluationFields;

const InvalidExportErrorTypeId =
  "~@confect/compiler/Evaluation/InvalidExportError";

/**
 * The module loaded but its default export did not match the source role.
 *
 * @category Errors
 */
export class InvalidExportError extends Schema.TaggedError<InvalidExportError>()(
  "InvalidExportError",
  {
    inspectableSource: Source.Inspectable,
    dependencyPaths: DependencyPaths,
  },
) {
  readonly [InvalidExportErrorTypeId] = InvalidExportErrorTypeId;
  static is(value: unknown): value is InvalidExportError {
    return Predicate.hasProperty(value, InvalidExportErrorTypeId);
  }
  override get message() {
    const expectedDefaultExport =
      this.inspectableSource.role === "spec"
        ? "GroupSpec.make or GroupSpec.makeNode, with all functions targeting the group runtime"
        : "Table.make (unnamed)";
    return `${this.inspectableSource.absoluteFilePath}: Expected a default export created with ${expectedDefaultExport}`;
  }
}

const ImportErrorTypeId = "~@confect/compiler/Evaluation/ImportError";
const Coordinate = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * An application import failed. `inspectableSource` identifies the requested
 * declaration; `absoluteFilePath` and the optional one-based `position` locate
 * the failing import.
 *
 * @category Errors
 */
export class ImportError extends Schema.TaggedError<ImportError>()(
  "ImportError",
  {
    inspectableSource: Source.Inspectable,
    absoluteFilePath: Schema.String,
    position: Schema.optionalKey(
      Schema.Struct({ line: Coordinate, column: Coordinate }),
    ),
    cause: Schema.String,
    dependencyPaths: DependencyPaths,
  },
) {
  readonly [ImportErrorTypeId] = ImportErrorTypeId;
  static is(value: unknown): value is ImportError {
    return Predicate.hasProperty(value, ImportErrorTypeId);
  }
  override get message() {
    const importLocation =
      this.position === undefined
        ? this.absoluteFilePath
        : `${this.absoluteFilePath}:${this.position.line}:${this.position.column}`;
    return `${importLocation}: ${this.cause}`;
  }
}

const InvalidRequestErrorTypeId =
  "~@confect/compiler/Evaluation/InvalidRequestError";

/**
 * The supplied origins are not an array of table definitions and specs. No
 * worker has started.
 *
 * @category Errors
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

const WorkerErrorTypeId = "~@confect/compiler/Evaluation/WorkerError";

/**
 * The current runtime failed to start or run the evaluation worker.
 *
 * @internal
 */
export class WorkerError extends Schema.TaggedError<WorkerError>()(
  "WorkerError",
  {
    cause: Schema.Unknown,
    dependencyPaths: DependencyPaths,
  },
) {
  readonly [WorkerErrorTypeId] = WorkerErrorTypeId;
  static is(value: unknown): value is WorkerError {
    return Predicate.hasProperty(value, WorkerErrorTypeId);
  }
  override get message() {
    return `Evaluation worker failed: ${globalThis.String(this.cause)}`;
  }
}

const WorkerExitErrorTypeId = "~@confect/compiler/Evaluation/WorkerExitError";

/**
 * The worker exited without reporting declarations, even if its status was
 * zero.
 *
 * @category Errors
 */
export class WorkerExitError extends Schema.TaggedError<WorkerExitError>()(
  "WorkerExitError",
  {
    exitStatus: Schema.Int,
    dependencyPaths: DependencyPaths,
  },
) {
  readonly [WorkerExitErrorTypeId] = WorkerExitErrorTypeId;
  static is(value: unknown): value is WorkerExitError {
    return Predicate.hasProperty(value, WorkerExitErrorTypeId);
  }
  override get message() {
    return `Worker exited before reporting declarations (status ${this.exitStatus})`;
  }
}

const InvalidResponseErrorTypeId =
  "~@confect/compiler/Evaluation/InvalidResponseError";

/**
 * The worker sent a message that does not match the declaration protocol.
 *
 * @category Errors
 */
export class InvalidResponseError extends Schema.TaggedError<InvalidResponseError>()(
  "InvalidResponseError",
  {
    cause: Schema.declare(Schema.isSchemaError),
    dependencyPaths: DependencyPaths,
  },
) {
  readonly [InvalidResponseErrorTypeId] = InvalidResponseErrorTypeId;
  static is(value: unknown): value is InvalidResponseError {
    return Predicate.hasProperty(value, InvalidResponseErrorTypeId);
  }
  override get message() {
    return `Invalid evaluation response: ${this.cause.message}`;
  }
}

/**
 * The error channel of `Evaluation.inspect`. Use this union to type an
 * inspection error handler and match on `_tag` to distinguish failures of input
 * validation, application imports or worker transport.
 *
 * @category Errors
 */
export type InspectionError =
  | InvalidRequestError
  | ImportError
  | InvalidExportError
  | WorkerError
  | WorkerExitError
  | InvalidResponseError;

const WorkerResponse = Schema.Union([
  Schema.TaggedStruct("Success", { evaluation: NonEmptyEvaluation }),
  InvalidExportError,
  ImportError,
]);

type Request = Array.NonEmptyReadonlyArray<Source.Inspectable>;

const normalizeDependencyPaths = (
  dependencyPaths: Array.NonEmptyReadonlyArray<string>,
) => Array.sort(Array.dedupe(dependencyPaths), String.Order);

const requestedFilePaths = (request: Request) =>
  normalizeDependencyPaths(
    Array.map(
      request,
      (inspectableSource) => inspectableSource.absoluteFilePath,
    ),
  );

const fromDeclarations = (evaluationFields: EvaluationFields): Evaluation =>
  Object.assign(new EvaluationProto(), evaluationFields);

const matchesRequest = (request: Request) =>
  Schema.makeFilter<typeof WorkerResponse.Type>((workerResponse) => {
    const dependencyPaths =
      workerResponse._tag === "Success"
        ? workerResponse.evaluation.dependencyPaths
        : workerResponse.dependencyPaths;
    if (
      !Array.every(request, (inspectableSource) =>
        Array.contains(dependencyPaths, inspectableSource.absoluteFilePath),
      )
    ) {
      return "Missing requested file in dependency paths";
    }
    if (workerResponse._tag === "Success") {
      const { declarations } = workerResponse.evaluation;
      return (
        (declarations.length === request.length &&
          Array.every(
            request,
            (inspectableSource, index) =>
              declarations[index].role === inspectableSource.role &&
              declarations[index].logicalModulePath ===
                inspectableSource.logicalModulePath,
          )) ||
        "Declarations must match the request in order"
      );
    }
    if (
      workerResponse._tag === "ImportError" &&
      !Array.contains(dependencyPaths, workerResponse.absoluteFilePath)
    ) {
      return "Missing failing import in dependency paths";
    }
    const { inspectableSource } = workerResponse;
    return (
      Array.some(
        request,
        (requestedSource) =>
          requestedSource.role === inspectableSource.role &&
          requestedSource.logicalModulePath ===
            inspectableSource.logicalModulePath &&
          requestedSource.absoluteFilePath ===
            inspectableSource.absoluteFilePath,
      ) || "Unexpected diagnostic source"
    );
  });

/**
 * Checks the private worker response against its request. Use
 * `Evaluation.inspect` for a validated evaluation.
 *
 * @internal
 */
export const fromWorkerMessage = Effect.fn("Evaluation.fromWorkerMessage")(
  function* (request: Request, workerMessage: unknown) {
    const workerResponse = yield* Schema.decodeUnknownEffect(
      WorkerResponse.check(matchesRequest(request)),
    )(workerMessage, { onExcessProperty: "error" }).pipe(
      Effect.mapError((cause) =>
        InvalidResponseError.make({
          cause,
          dependencyPaths: requestedFilePaths(request),
        }),
      ),
    );
    if (workerResponse._tag !== "Success") {
      return yield* workerResponse;
    }
    return fromDeclarations(workerResponse.evaluation);
  },
);

/**
 * @internal
 */
export const nodeLoader = Effect.fn("Evaluation.nodeLoader")(function* (
  workerErrorFromCause: (cause: unknown) => WorkerError,
) {
  const conditionQueue = yield* Queue.unbounded<string>();
  const loaderUrl = yield* Effect.try({
    try: () => {
      const resolutionHooks = process
        .getBuiltinModule("node:module")
        .registerHooks({
          resolve(moduleSpecifier, resolutionContext, nextResolve) {
            if (moduleSpecifier === "amaro/transform") {
              Queue.offerAllUnsafe(
                conditionQueue,
                resolutionContext.conditions,
              );
            }
            return nextResolve(moduleSpecifier, resolutionContext);
          },
        });
      try {
        return import.meta.resolve("amaro/transform");
      } finally {
        resolutionHooks.deregister();
      }
    },
    catch: workerErrorFromCause,
  });
  const activeConditions = yield* Queue.clear(conditionQueue);
  return { activeConditions, loaderUrl };
});

const nodeWorkerArguments = Effect.fn("Evaluation.nodeWorkerArguments")(
  function* (workerErrorFromCause: (cause: unknown) => WorkerError) {
    const { activeConditions, loaderUrl } =
      yield* nodeLoader(workerErrorFromCause);
    const customConditions = Array.difference(activeConditions, [
      "node",
      "import",
      "module-sync",
      "node-addons",
    ]);
    return [
      ...Array.map(
        customConditions,
        (conditionName) => `--conditions=${conditionName}`,
      ),
      ...(Array.contains(activeConditions, "node-addons")
        ? []
        : ["--no-addons"]),
      ...(Array.contains(activeConditions, "module-sync")
        ? []
        : ["--no-require-module"]),
      "--enable-source-maps",
      "--import",
      loaderUrl,
    ];
  },
);

const matchesSource = (left: Source.Source, right: Source.Source) =>
  left.absoluteFilePath === right.absoluteFilePath &&
  left.logicalModulePath === right.logicalModulePath;

const Group = Schema.Struct({
  groupSpec: Source.Spec,
  groupImpl: Source.Impl,
}).check(
  Schema.makeFilter(
    ({ groupSpec, groupImpl }) =>
      (Source.siblingFilePath(groupSpec) === groupImpl.absoluteFilePath &&
        String.replace(
          /\.spec\.ts$/u,
          ".impl.ts",
        )(groupSpec.logicalModulePath) === groupImpl.logicalModulePath) ||
      "Expected a paired Spec and Impl",
  ),
);
const ValidationRequest = Schema.TaggedStruct("Validate", {
  refsFilePath: Schema.String.check(Schema.makeFilter(ModulePath.isAbsolute)),
  sources: Schema.NonEmptyArray(Schema.Union([Source.Table, Group])),
});

const validationDeclarations = (
  sources: (typeof ValidationRequest.Type)["sources"],
) =>
  Array.map(sources, (source) =>
    "groupSpec" in source ? source.groupSpec : source,
  );

const validationResponseSchema = (request: Request) =>
  Schema.Union([
    Schema.TaggedStruct("Validated", {
      groupImpls: Schema.Array(Source.Impl),
      response: WorkerResponse.check(matchesRequest(request)),
    }),
    Validation.Failure,
  ]);

type WorkerInput =
  | Request
  | typeof ValidationRequest.Type
  | typeof Component.Request.Type;

const startWorker = Effect.fn("Evaluation.startWorker")(function* (
  request: WorkerInput,
  overlay: Overlay.Overlay,
  workerErrorFromCause: (cause: unknown) => WorkerError,
) {
  const isBun = process.versions.bun !== undefined;
  const workerModuleName = isBun ? "bunWorker" : "nodeWorker";
  const workerExtension = String.endsWith(".ts")(import.meta.url) ? "ts" : "js";
  const workerArguments = isBun
    ? []
    : yield* nodeWorkerArguments(workerErrorFromCause);
  return yield* Effect.try({
    try: () =>
      new NodeWorkerThreads.Worker(
        new URL(`./${workerModuleName}.${workerExtension}`, import.meta.url),
        {
          workerData: "_tag" in request ? { request, overlay } : request,
          env: {},
          execArgv: workerArguments,
        },
      ),
    catch: workerErrorFromCause,
  });
});

/**
 * @internal
 */
export const exchange = Effect.fn("Evaluation.exchange")(function* (
  request: WorkerInput,
  overlay: Overlay.Overlay,
  dependencyPaths: Array.NonEmptyReadonlyArray<string>,
) {
  const workerErrorFromCause = (cause: unknown) =>
    WorkerError.make({ cause, dependencyPaths });
  return yield* Effect.acquireUseRelease(
    startWorker(request, overlay, workerErrorFromCause),
    (evaluationWorker) =>
      Effect.callback<unknown, WorkerError | WorkerExitError>((resume) => {
        evaluationWorker.once("message", (message: unknown) =>
          resume(Effect.succeed(message)),
        );
        evaluationWorker.once("error", (error: unknown) =>
          resume(Effect.fail(workerErrorFromCause(error))),
        );
        evaluationWorker.once("exit", (exitStatus) =>
          resume(
            Effect.fail(WorkerExitError.make({ exitStatus, dependencyPaths })),
          ),
        );
      }),
    (evaluationWorker) => Effect.promise(() => evaluationWorker.terminate()),
  );
});

/**
 * @internal
 */
export const validate = Effect.fn("Evaluation.validate")(function* (
  project: Project.Project,
  overlay: Overlay.Overlay,
  refsFilePath: string,
) {
  const sources = [
    ...Array.map(project.tables, ({ tableSource }) => tableSource),
    ...Array.map(project.groups, ({ groupSpec, groupImpl }) => ({
      groupSpec,
      groupImpl,
    })),
  ];
  if (!Array.isReadonlyArrayNonEmpty(sources)) {
    return fromDeclarations({ declarations: [], dependencyPaths: [] });
  }
  const inspectableSources = validationDeclarations(sources);
  const groupImpls = Array.map(project.groups, ({ groupImpl }) => groupImpl);
  const dependencyPaths = normalizeDependencyPaths([
    ...requestedFilePaths(inspectableSources),
    ...Array.map(groupImpls, ({ absoluteFilePath }) => absoluteFilePath),
  ]);
  const workerMessage = yield* exchange(
    { _tag: "Validate", sources, refsFilePath },
    overlay,
    dependencyPaths,
  );
  const validationResponse = yield* Schema.decodeUnknownEffect(
    validationResponseSchema(inspectableSources).check(
      Schema.makeFilter((message) => {
        if (message._tag === "Validated") {
          return (
            message.groupImpls.length === groupImpls.length &&
            Array.every(message.groupImpls, (source, index) =>
              matchesSource(source, groupImpls[index]),
            )
          );
        }
        if (message._tag === "RefsLoadError") {
          return groupImpls.length > 0 && message.refsFilePath === refsFilePath;
        }
        return message._tag === "InvalidMiddlewareError"
          ? Array.some(inspectableSources, (source) =>
              matchesSource(source, message.groupSpec),
            )
          : Array.some(groupImpls, (source) =>
              matchesSource(source, message.groupImpl),
            );
      }),
    ),
  )(workerMessage, { onExcessProperty: "error" }).pipe(
    Effect.mapError((cause) =>
      InvalidResponseError.make({ cause, dependencyPaths }),
    ),
  );
  if (validationResponse._tag !== "Validated") {
    return yield* validationResponse;
  }
  if (validationResponse.response._tag !== "Success") {
    return yield* validationResponse.response;
  }
  return fromDeclarations(validationResponse.response.evaluation);
});

/**
 * Evaluates selected tables or specs together in a fresh worker. Pass only the
 * inputs whose generated imports are already available. Repeat the effect after
 * an edit to discard failed imports and reload dependencies.
 *
 * Node.js uses a TypeScript loader and Node resolution hooks. Bun uses its own
 * TypeScript loader, package conditions and tsconfig resolution. The runtime
 * that calls `inspect` also evaluates the modules.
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
 * Dependencies describe imports observed during evaluation, not deferred
 * imports in function bodies. On failure, combine the error's `dependencyPaths`
 * with the last successful report. Bun can omit modules whose evaluation did
 * not complete from its module cache.
 *
 * @category Running
 */
export const inspect: (
  inspectableSources: ReadonlyArray<Source.Inspectable>,
) => Effect.Effect<Evaluation, InspectionError> = Effect.fn(
  "Evaluation.inspect",
)(function* (inspectableSources: ReadonlyArray<Source.Inspectable>) {
  const request = yield* Schema.encodeEffect(Schema.Array(Source.Inspectable))(
    inspectableSources,
    { onExcessProperty: "error" },
  ).pipe(Effect.mapError((cause) => InvalidRequestError.make({ cause })));
  if (!Array.isReadonlyArrayNonEmpty(request)) {
    return fromDeclarations({ declarations: [], dependencyPaths: [] });
  }
  const workerMessage = yield* exchange(
    request,
    {},
    requestedFilePaths(request),
  );
  return yield* fromWorkerMessage(request, workerMessage);
});

const LocatedImportError = Schema.Struct({
  position: Schema.Struct({
    file: Schema.String,
    line: Coordinate,
    column: Coordinate,
  }),
});

const importLocationFromError = (
  importCause: unknown,
  fallbackFilePath: string,
  dependencyPaths: ReadonlyArray<string>,
) => {
  if (
    Schema.is(LocatedImportError)(importCause) &&
    Array.contains(dependencyPaths, importCause.position.file)
  ) {
    const { file: absoluteFilePath, line, column } = importCause.position;
    return { absoluteFilePath, position: { line, column } };
  }
  if (
    Predicate.hasProperty(importCause, "referrer") &&
    typeof importCause.referrer === "string" &&
    Array.contains(dependencyPaths, importCause.referrer)
  ) {
    return { absoluteFilePath: importCause.referrer };
  }
  if (
    !Predicate.hasProperty(importCause, "stack") ||
    typeof importCause.stack !== "string"
  ) {
    return { absoluteFilePath: fallbackFilePath };
  }
  const syntaxErrorMatch =
    /^((?:\/|[a-zA-Z]:\\).+):([1-9]\d*)\r?\n[^\n]*\n([ \t]*)\^/u.exec(
      importCause.stack,
    );
  if (
    syntaxErrorMatch !== null &&
    Array.contains(dependencyPaths, syntaxErrorMatch[1])
  ) {
    return {
      absoluteFilePath: syntaxErrorMatch[1],
      position: {
        line: Number(syntaxErrorMatch[2]),
        column: syntaxErrorMatch[3].length + 1,
      },
    };
  }
  const stackFrames = String.matchAll(
    importCause.stack,
    /(?:\bat |\()((?:file:\/\/|\/|[a-zA-Z]:\\).+?):([1-9]\d*):([1-9]\d*)\)?$/gmu,
  );
  const importFrame = Array.findFirst(
    stackFrames,
    ([, stackFramePath, line, column]) => {
      const absoluteFilePath = String.startsWith("file:")(stackFramePath)
        ? NodeUrl.fileURLToPath(stackFramePath)
        : stackFramePath;
      return Array.contains(dependencyPaths, absoluteFilePath)
        ? Option.some({
            absoluteFilePath,
            position: { line: Number(line), column: Number(column) },
          })
        : Option.none();
    },
  );
  return Option.getOrElse(importFrame, () => ({
    absoluteFilePath: fallbackFilePath,
  }));
};

/**
 * Carries loader events inside a worker. Read `evaluation.dependencyPaths` for
 * the validated watch list.
 *
 * @internal
 */
export type Observation =
  | string
  | { readonly cause: unknown; readonly importerFilePath: string };

type ObserveDependencies = (
  requestedFilePaths: Array.NonEmptyReadonlyArray<
    Source.Inspectable["absoluteFilePath"]
  >,
  importFailure?: Cause.UnknownError,
) => Effect.Effect<ReadonlyArray<Observation>>;

/**
 * Runs the worker side of `Evaluation.inspect` after runtime-specific setup.
 *
 * @internal
 */
export const run = Effect.fn("Evaluation.run")(function* (
  workerRequest: unknown,
  startObserving: Effect.Effect<ObserveDependencies>,
) {
  const request = yield* Schema.decodeUnknownEffect(
    Schema.Union([
      Schema.NonEmptyArray(Source.Inspectable),
      ValidationRequest,
      Component.Request,
    ]),
  )(workerRequest, { onExcessProperty: "error" });
  if ("_tag" in request && request._tag === "Application") {
    return yield* Component.run(request);
  }
  const inspectableSources =
    "_tag" in request ? validationDeclarations(request.sources) : request;
  const groups =
    "_tag" in request ? Array.filter(request.sources, Schema.is(Group)) : [];
  const [FunctionSpec, GroupSpec, Table] = yield* Effect.promise(() =>
    Promise.all([
      import("@confect/core/FunctionSpec"),
      import("@confect/core/GroupSpec"),
      import("@confect/core/Table"),
    ]),
  );
  const observeDependencies = yield* startObserving;
  const declarationFromDefaultExport = (
    inspectableSource: Source.Inspectable,
    defaultExport: unknown,
  ): Option.Option<Declaration> => {
    if (inspectableSource.role === "table") {
      return Table.isUnnamedTable(defaultExport)
        ? Option.some({
            role: inspectableSource.role,
            logicalModulePath: inspectableSource.logicalModulePath,
          })
        : Option.none();
    }
    if (!GroupSpec.isGroupSpec(defaultExport)) {
      return Option.none();
    }
    const functionSpecs = Record.values(defaultExport.functions);
    if (
      !Array.every(
        functionSpecs,
        (functionSpec) =>
          FunctionSpec.isFunctionSpec(functionSpec) &&
          functionSpec.runtimeAndFunctionType.runtime === defaultExport.runtime,
      )
    ) {
      return Option.none();
    }
    const declarationCandidate = {
      role: inspectableSource.role,
      logicalModulePath: inspectableSource.logicalModulePath,
      runtime: defaultExport.runtime,
      reuseContext: defaultExport.experimental_reuseContext,
      middlewareKeys: Array.map(
        defaultExport.middlewareSpecs,
        ({ key }) => key,
      ),
      functionDeclarations: Array.map(functionSpecs, (functionSpec) => ({
        functionName: functionSpec.name,
        functionVisibility: functionSpec.functionVisibility,
        functionType: functionSpec.runtimeAndFunctionType.functionType,
        functionProvenance: functionSpec.functionProvenance._tag,
        middlewareKeys: Array.map(
          functionSpec.middlewareSpecs,
          ({ key }) => key,
        ),
      })),
    };
    return Schema.is(Declaration)(declarationCandidate)
      ? Option.some(declarationCandidate)
      : Option.none();
  };

  const requestFilePaths = Array.map(
    inspectableSources,
    (inspectableSource) => inspectableSource.absoluteFilePath,
  );
  const observedDependencies = (importFailure?: Cause.UnknownError) =>
    Effect.map(
      observeDependencies(requestFilePaths, importFailure),
      (dependencyObservations) => {
        const observedFilePaths = Array.filter(
          dependencyObservations,
          Predicate.isString,
        );
        const importerFilePath = Array.findFirst(
          dependencyObservations,
          (dependencyObservation) =>
            typeof dependencyObservation !== "string" &&
            dependencyObservation.cause === importFailure?.cause
              ? Option.some(dependencyObservation.importerFilePath)
              : Option.none(),
        );
        return {
          dependencyPaths: normalizeDependencyPaths([
            ...requestFilePaths,
            ...observedFilePaths,
          ]),
          importerFilePath: Option.getOrUndefined(importerFilePath),
        };
      },
    );
  const loadDeclaration = Effect.fn("Evaluation.loadDeclaration")(function* (
    inspectableSource: Source.Inspectable,
  ) {
    const optionalDeclaration = yield* Effect.tryPromise({
      try: (): Promise<object> =>
        import(NodeUrl.pathToFileURL(inspectableSource.absoluteFilePath).href),
      catch: (cause) => new Cause.UnknownError(cause),
    }).pipe(
      Effect.flatMap((importedModule) =>
        Effect.try({
          try: () =>
            declarationFromDefaultExport(
              inspectableSource,
              Predicate.hasProperty(
                importedModule,
                inspectableSource.exportName,
              )
                ? importedModule[inspectableSource.exportName]
                : undefined,
            ),
          catch: (cause) => new Cause.UnknownError(cause),
        }),
      ),
      Effect.catch((error) =>
        Effect.gen(function* () {
          const { dependencyPaths, importerFilePath } =
            yield* observedDependencies(error);
          const importCause = error.cause;
          return yield* ImportError.make({
            inspectableSource,
            ...importLocationFromError(
              importCause,
              importerFilePath ?? inspectableSource.absoluteFilePath,
              dependencyPaths,
            ),
            cause: globalThis.String(importCause),
            dependencyPaths,
          });
        }),
      ),
    );
    if (Option.isNone(optionalDeclaration)) {
      const { dependencyPaths } = yield* observedDependencies();
      return yield* InvalidExportError.make({
        inspectableSource,
        dependencyPaths,
      });
    }
    return optionalDeclaration.value;
  });
  const declarationResult = yield* Effect.result(
    Effect.forEach(inspectableSources, loadDeclaration, { concurrency: 1 }),
  );
  if (
    "_tag" in request &&
    declarationResult._tag === "Success" &&
    groups.length > 0
  ) {
    const validation = yield* Effect.result(
      Validation.validateRefs(request.refsFilePath).pipe(
        Effect.andThen(
          Effect.forEach(groups, Validation.validate, {
            concurrency: 1,
            discard: true,
          }),
        ),
      ),
    );
    if (validation._tag === "Failure") {
      return yield* Schema.encodeEffect(Validation.Failure)(validation.failure);
    }
  }
  const { dependencyPaths } = yield* observedDependencies();
  const response: typeof WorkerResponse.Type =
    declarationResult._tag === "Failure"
      ? declarationResult.failure
      : {
          _tag: "Success",
          evaluation: {
            declarations: declarationResult.success,
            dependencyPaths,
          },
        };
  return "_tag" in request
    ? yield* Schema.encodeEffect(validationResponseSchema(inspectableSources))({
        _tag: "Validated",
        groupImpls: Array.map(groups, ({ groupImpl }) => groupImpl),
        response,
      })
    : yield* Schema.encodeEffect(WorkerResponse)(response);
});
