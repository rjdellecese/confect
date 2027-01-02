/**
 * Inspect default exports after the helpers they import are ready. A fresh
 * Node.js or Bun worker owns the module cache for each batch. Only declaration
 * metadata crosses that boundary.
 */
import * as NodeUrl from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Project from "../Project";
import * as Source from "../Source.ts";
import * as ComponentMounts from "./ComponentMounts.ts";
import * as ModulePath from "./ModulePath.ts";
import * as Overlay from "./Overlay.ts";
import type * as RuntimeImports from "./RuntimeImports.ts";
import * as Validation from "./Validation.ts";

const functionDeclarationFields = {
  functionName: Source.FunctionName.check(Schema.isNonEmpty()),
  functionVisibility: Schema.Literals(["public", "internal"]),
  functionProvenance: Schema.Literals(["Confect", "Convex"]),
  middlewareKeys: Schema.Array(Source.MiddlewareKey),
};

const TableDeclaration = Schema.Struct({
  role: Source.Table.fields.role,
  logicalModulePath: Source.Table.fields.logicalModulePath,
});

const specDeclarationFields = {
  role: Source.Spec.fields.role,
  logicalModulePath: Source.Spec.fields.logicalModulePath,
  middlewareKeys: Schema.Array(Source.MiddlewareKey),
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
 * @internal
 */
export const Declaration = Schema.Union([TableDeclaration, SpecDeclaration]);

/**
 * Metadata from a table or group default export. Narrow `role` to `"spec"`
 * before reading `runtime`, `functionDeclarations` or `middlewareKeys`.
 * Middleware keys follow attachment order.
 *
 * @internal
 */
export type Declaration = typeof Declaration.Type;

const DependencyPaths = Schema.NonEmptyArray(Source.FileSystemPath).check(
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
  declare protected readonly validatedEvaluation: void;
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
 * @internal
 */
export type Evaluation = EvaluationProto & EvaluationFields;

const InvalidExportErrorTypeId =
  "~@confect/compiler/ConfectApp/InvalidExportError";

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
    const expectedDefaultExport = Match.value(this.inspectableSource.role).pipe(
      Match.when(
        "spec",
        () =>
          "GroupSpec.make or GroupSpec.makeNode, with all functions targeting the group runtime",
      ),
      Match.when("table", () => "Table.make (unnamed)"),
      Match.exhaustive,
    );
    return `${this.inspectableSource.absoluteFilePath}: Expected a default export created with ${expectedDefaultExport}`;
  }
}

const ImportErrorTypeId = "~@confect/compiler/ConfectApp/ImportError";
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
    absoluteFilePath: Source.FileSystemPath,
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
    return String.startsWith(this.cause, importLocation)
      ? this.cause
      : `${importLocation}: ${this.cause}`;
  }
}

const WorkerErrorTypeId = "~@confect/compiler/ConfectApp/WorkerError";

/**
 * The current runtime failed to start or run the evaluation worker.
 *
 * @category Errors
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

const WorkerExitErrorTypeId = "~@confect/compiler/ConfectApp/WorkerExitError";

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
  "~@confect/compiler/ConfectApp/InvalidResponseError";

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

const InspectionResponse = Schema.Union([
  Schema.TaggedStruct("Success", { evaluation: NonEmptyEvaluation }),
  InvalidExportError,
  ImportError,
]);

type InspectionRequest = Array.NonEmptyReadonlyArray<Source.Inspectable>;

/**
 * @internal
 */
export const normalizeDependencyPaths = (
  dependencyPaths: Array.NonEmptyReadonlyArray<string>,
) =>
  Array.map(Array.sort(Array.dedupe(dependencyPaths), String.Order), (path) =>
    Source.FileSystemPath.make(path),
  );

const requestedFilePaths = (request: InspectionRequest) =>
  normalizeDependencyPaths(
    Array.map(
      request,
      (inspectableSource) => inspectableSource.absoluteFilePath,
    ),
  );

/**
 * @internal
 */
export const fromDeclarations = (
  evaluationFields: EvaluationFields,
): Evaluation => Object.assign(new EvaluationProto(), evaluationFields);

const inspectionDependencyPaths = Match.type<
  typeof InspectionResponse.Type
>().pipe(
  Match.tag("Success", ({ evaluation }) => evaluation.dependencyPaths),
  Match.tag(
    "ImportError",
    "InvalidExportError",
    ({ dependencyPaths }) => dependencyPaths,
  ),
  Match.exhaustive,
);

const sourcePaths = {
  absoluteFilePath: Equivalence.strictEqual<Source.FileSystemPath>(),
  logicalModulePath: Equivalence.strictEqual<Source.LogicalModulePath>(),
};
const matchesSource = Equivalence.Struct(sourcePaths);
const matchesImplementationOrder = Equivalence.Array(matchesSource);
const matchesDiagnostic = Equivalence.Struct({
  ...sourcePaths,
  role: Equivalence.strictEqual<Source.Role>(),
});
const matchesDeclarationOrder = Equivalence.Array(
  Equivalence.Struct({
    role: Equivalence.strictEqual<Source.Role>(),
    logicalModulePath: sourcePaths.logicalModulePath,
  }),
);

const matchesRequest = (request: InspectionRequest) =>
  Schema.makeFilter<typeof InspectionResponse.Type>((inspectionResponse) => {
    const reportedPaths = HashSet.fromIterable(
      inspectionDependencyPaths(inspectionResponse),
    );
    if (
      !Array.every(request, (inspectableSource) =>
        HashSet.has(reportedPaths, inspectableSource.absoluteFilePath),
      )
    ) {
      return "Missing requested file in dependency paths";
    }
    const matchesDiagnosticSource = (inspectableSource: Source.Inspectable) =>
      Array.some(request, (source) =>
        matchesDiagnostic(source, inspectableSource),
      ) || "Unexpected diagnostic source";
    return Match.valueTags(inspectionResponse, {
      Success: ({ evaluation: { declarations } }) =>
        matchesDeclarationOrder(declarations, request) ||
        "Declarations must match the request in order",
      ImportError: ({ absoluteFilePath, inspectableSource }) =>
        HashSet.has(reportedPaths, absoluteFilePath)
          ? matchesDiagnosticSource(inspectableSource)
          : "Missing failing import in dependency paths",
      InvalidExportError: ({ inspectableSource }) =>
        matchesDiagnosticSource(inspectableSource),
    });
  });

/**
 * Checks the private worker response against its request. Use
 * `Inspection.inspect` for a validated evaluation.
 *
 * @internal
 */
export const fromWorkerMessage = Effect.fn("Evaluation.fromWorkerMessage")(
  function* (
    request: InspectionRequest,
    workerMessage: unknown,
    checkedPaths: ReadonlyArray<string> = [],
  ) {
    const inspectionResponse = yield* Schema.decodeUnknownEffect(
      InspectionResponse.check(matchesRequest(request)),
    )(workerMessage, { onExcessProperty: "error" }).pipe(
      Effect.mapError((cause) =>
        InvalidResponseError.make({
          cause,
          dependencyPaths: requestedFilePaths(request),
        }),
      ),
    );
    const dependencyPaths = normalizeDependencyPaths([
      ...inspectionDependencyPaths(inspectionResponse),
      ...checkedPaths,
    ]);
    return yield* Match.valueTags(inspectionResponse, {
      Success: ({ evaluation: { declarations } }) =>
        Effect.succeed(fromDeclarations({ declarations, dependencyPaths })),
      ImportError: ({ inspectableSource, absoluteFilePath, position, cause }) =>
        Effect.fail(
          ImportError.make({
            inspectableSource,
            absoluteFilePath,
            ...(position === undefined ? null : { position }),
            cause,
            dependencyPaths,
          }),
        ),
      InvalidExportError: ({ inspectableSource }) =>
        Effect.fail(
          InvalidExportError.make({ inspectableSource, dependencyPaths }),
        ),
    });
  },
);

const workerModuleName = () =>
  Match.value<string | undefined>(process.versions.bun).pipe(
    Match.when(undefined, () => "nodeWorker" as const),
    Match.when(Match.defined, () => "bunWorker" as const),
    Match.exhaustive,
  );

const nodeWorkerOptions = Effect.fnUntraced(function* (
  firstSource: Source.Source,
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
    catch: (cause) =>
      WorkerError.make({
        cause,
        dependencyPaths: [firstSource.absoluteFilePath],
      }),
  });
  const activeConditions = yield* Queue.clear(conditionQueue);
  const customConditions = Array.difference(activeConditions, [
    "node",
    "import",
    "module-sync",
    "node-addons",
  ]);
  return {
    activeConditions,
    execArgv: [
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
    ],
  };
});

/**
 * @internal
 */
export const workerOptions = Effect.fn("Evaluation.workerOptions")(function* (
  sources: ReadonlyArray<Source.Source>,
) {
  const defaults = { activeConditions: undefined, execArgv: [] };
  if (!Array.isReadonlyArrayNonEmpty(sources)) {
    return defaults;
  }
  return yield* Match.value(workerModuleName()).pipe(
    Match.when("bunWorker", () => Effect.succeed(defaults)),
    Match.when("nodeWorker", () => nodeWorkerOptions(sources[0])),
    Match.exhaustive,
  );
});

const Group = Schema.Struct({
  groupName: Source.GroupName.check(Schema.isNonEmpty()),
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
  refsFilePath: Source.FileSystemPath.check(
    Schema.makeFilter(ModulePath.isAbsolute),
  ),
  refsScope: Validation.RefsScope,
  sources: Schema.NonEmptyArray(Schema.Union([Source.Table, Group])),
});

const inspectableSourcesFromValidationSources = (
  sources: (typeof ValidationRequest.Type)["sources"],
) =>
  Array.map(sources, (source) =>
    Match.value(source).pipe(
      Match.when({ groupSpec: Match.any }, ({ groupSpec }) => groupSpec),
      Match.when({ role: "table" }, (table) => table),
      Match.exhaustive,
    ),
  );

const validationResponseSchema = (request: InspectionRequest) =>
  Schema.Union([
    Schema.TaggedStruct("ValidationResult", {
      groupImpls: Schema.Array(Source.Impl),
      inspectionResponse: InspectionResponse.check(matchesRequest(request)),
    }),
    Schema.TaggedStruct("ValidationFailure", {
      failure: Validation.Failure,
      dependencyPaths: DependencyPaths,
    }),
  ]);

type WorkerInput =
  | InspectionRequest
  | typeof ValidationRequest.Type
  | typeof ComponentMounts.Request.Type;

const isInspectionRequest = (
  request: WorkerInput,
): request is InspectionRequest => Array.isArray(request);

/**
 * @internal
 */
export interface WorkerLoader extends Pick<
  typeof Overlay.WorkerData.Type,
  "overlay" | "requireWrapperPathByComponentPath"
> {
  readonly execArgv: Array<string>;
  readonly nodeEnv?: typeof RuntimeImports.nodeEnv;
}

const startWorker = (
  request: WorkerInput,
  {
    overlay,
    requireWrapperPathByComponentPath,
    execArgv,
    nodeEnv,
  }: WorkerLoader,
  workerErrorFromCause: (cause: unknown) => WorkerError,
) => {
  const workerExtension = Match.value(import.meta.url).pipe(
    Match.when(String.endsWith(".ts"), () => "ts"),
    Match.orElse(() => "js"),
  );
  return Effect.try({
    try: () =>
      new NodeWorkerThreads.Worker(
        new URL(`./${workerModuleName()}.${workerExtension}`, import.meta.url),
        {
          workerData: { request, overlay, requireWrapperPathByComponentPath },
          env: nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv },
          execArgv,
        },
      ),
    catch: workerErrorFromCause,
  });
};

/**
 * @internal
 */
export const exchange = Effect.fn("Evaluation.exchange")(function* (
  request: WorkerInput,
  loader: WorkerLoader,
  dependencyPaths: Array.NonEmptyReadonlyArray<Source.FileSystemPath>,
) {
  const workerErrorFromCause = (cause: unknown) =>
    WorkerError.make({ cause, dependencyPaths });
  return yield* Effect.acquireUseRelease(
    startWorker(request, loader, workerErrorFromCause),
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
export type ValidationSources = Data.TaggedEnum<{
  Complete: Pick<Project.Project, "tables" | "groups"> & {
    readonly refsFilePath: Source.FileSystemPath;
    readonly refsScope: "Application";
  };
  AffectedGroups: {
    readonly tables: readonly [];
    readonly groups: Array.NonEmptyReadonlyArray<Project.Group>;
    readonly refsFilePath: Source.FileSystemPath;
    readonly refsScope: typeof Validation.RefsScope.Type;
  };
}>;

/**
 * @internal
 */
export const ValidationSources = Data.taggedEnum<ValidationSources>();

/**
 * @internal
 */
export const validate = Effect.fn("Evaluation.validate")(function* (
  selection: ValidationSources,
  loader: WorkerLoader,
  observeDependencies: (
    paths: ReadonlyArray<Source.FileSystemPath>,
  ) => Effect.Effect<void>,
) {
  const { refsFilePath } = selection;
  const sources = [
    ...Array.map(selection.tables, ({ tableSource }) => tableSource),
    ...Array.map(selection.groups, ({ groupName, groupSpec, groupImpl }) => ({
      groupName,
      groupSpec,
      groupImpl,
    })),
  ];
  if (!Array.isReadonlyArrayNonEmpty(sources)) {
    return fromDeclarations({ declarations: [], dependencyPaths: [] });
  }
  const inspectableSources = inspectableSourcesFromValidationSources(sources);
  const groupImpls = Array.map(selection.groups, ({ groupImpl }) => groupImpl);
  const dependencyPaths = normalizeDependencyPaths([
    ...requestedFilePaths(inspectableSources),
    ...Array.map(groupImpls, ({ absoluteFilePath }) => absoluteFilePath),
  ]);
  const workerMessage = yield* exchange(
    { _tag: "Validate", sources, refsFilePath, refsScope: selection.refsScope },
    loader,
    dependencyPaths,
  );
  const matchesFailure = Match.type<typeof Validation.Failure.Type>().pipe(
    Match.tag(
      "RefsLoadError",
      (failure) =>
        selection.refsScope !== "Unchanged" &&
        groupImpls.length > 0 &&
        failure.refsFilePath === refsFilePath,
    ),
    Match.tag("InvalidMiddlewareError", ({ groupSpec }) =>
      Array.some(inspectableSources, (source) =>
        matchesSource(source, groupSpec),
      ),
    ),
    Match.tag(
      "ImplLoadError",
      "InvalidImplError",
      "AsyncRegistrationError",
      "RegistrationError",
      ({ groupImpl }) =>
        Array.some(groupImpls, (source) => matchesSource(source, groupImpl)),
    ),
    Match.exhaustive,
  );
  const validationResponse = yield* Schema.decodeUnknownEffect(
    validationResponseSchema(inspectableSources).check(
      Schema.makeFilter((message) =>
        Match.valueTags(message, {
          ValidationResult: ({ groupImpls: validatedGroupImpls }) =>
            matchesImplementationOrder(validatedGroupImpls, groupImpls),
          ValidationFailure: ({ dependencyPaths: observedPaths, failure }) => {
            const reportedPaths = HashSet.fromIterable(observedPaths);
            return (
              Array.every(dependencyPaths, (filePath) =>
                HashSet.has(reportedPaths, filePath),
              ) && matchesFailure(failure)
            );
          },
        }),
      ),
    ),
  )(workerMessage, { onExcessProperty: "error" }).pipe(
    Effect.mapError((cause) =>
      InvalidResponseError.make({ cause, dependencyPaths }),
    ),
  );
  return yield* Match.valueTags(validationResponse, {
    ValidationFailure: ({ dependencyPaths: observedPaths, failure }) =>
      observeDependencies(observedPaths).pipe(
        Effect.andThen(Effect.fail(failure)),
      ),
    ValidationResult: ({ inspectionResponse }) =>
      Match.value(inspectionResponse).pipe(
        Match.tag("Success", ({ evaluation }) =>
          observeDependencies(evaluation.dependencyPaths).pipe(
            Effect.as(fromDeclarations(evaluation)),
          ),
        ),
        Match.tag("ImportError", "InvalidExportError", (error) =>
          observeDependencies(error.dependencyPaths).pipe(
            Effect.andThen(Effect.fail(error)),
          ),
        ),
        Match.exhaustive,
      ),
  });
});

const LocatedImportError = Schema.Struct({
  position: Schema.Struct({
    file: Schema.String,
    line: Coordinate,
    column: Coordinate,
  }),
});

const importLocationFromStackFrames = (
  stack: string,
  fallbackFilePath: string,
  dependencyPaths: ReadonlyArray<string>,
) => {
  const stackFrames = String.matchAll(
    stack,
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

const importLocationFromError = (
  importCause: unknown,
  fallbackFilePath: string,
  dependencyPaths: ReadonlyArray<string>,
) =>
  Match.value(importCause).pipe(
    Match.when(
      (cause: unknown): cause is typeof LocatedImportError.Type =>
        Schema.is(LocatedImportError)(cause) &&
        Array.contains(dependencyPaths, cause.position.file),
      ({ position: { file: absoluteFilePath, line, column } }) => ({
        absoluteFilePath,
        position: { line, column },
      }),
    ),
    Match.when(
      (cause: unknown): cause is { readonly referrer: string } =>
        Predicate.hasProperty(cause, "referrer") &&
        typeof cause.referrer === "string" &&
        Array.contains(dependencyPaths, cause.referrer),
      ({ referrer }) => ({ absoluteFilePath: referrer }),
    ),
    Match.when(
      (cause: unknown): cause is { readonly stack: string } =>
        Predicate.hasProperty(cause, "stack") &&
        typeof cause.stack === "string",
      ({ stack }) => {
        const syntaxErrorMatch =
          /^((?:\/|[a-zA-Z]:\\).+):([1-9]\d*)\r?\n[^\n]*\n([ \t]*)\^/u.exec(
            stack,
          );
        return Match.value(syntaxErrorMatch).pipe(
          Match.when(
            [
              Match.any,
              (filePath: string) => Array.contains(dependencyPaths, filePath),
            ],
            ([, absoluteFilePath, line, indentation]) => ({
              absoluteFilePath,
              position: { line: Number(line), column: indentation.length + 1 },
            }),
          ),
          Match.orElse(() =>
            importLocationFromStackFrames(
              stack,
              fallbackFilePath,
              dependencyPaths,
            ),
          ),
        );
      },
    ),
    Match.orElse(() => ({ absoluteFilePath: fallbackFilePath })),
  );

type ObserveDependencies = (
  importFailure?: Cause.UnknownError,
) => Effect.Effect<ReadonlyArray<string>>;

/**
 * Runs the worker side of `Inspection.inspect` after runtime-specific setup.
 *
 * @internal
 */
export const run = Effect.fn("Evaluation.run")(function* (
  workerRequest: unknown,
  startObserving: Effect.Effect<ObserveDependencies>,
  bunOverlay?: Overlay.Overlay,
) {
  const request = yield* Schema.decodeUnknownEffect(
    Schema.Union([
      Schema.NonEmptyArray(Source.Inspectable),
      ValidationRequest,
      ComponentMounts.Request,
    ]),
  )(workerRequest, { onExcessProperty: "error" });
  return yield* Match.value(request).pipe(
    Match.when({ _tag: "Application" }, ComponentMounts.run),
    Match.whenOr(isInspectionRequest, { _tag: "Validate" }, (input) =>
      runInspection(input, startObserving, bunOverlay),
    ),
    Match.exhaustive,
  );
});

const runInspection = Effect.fnUntraced(function* (
  request: InspectionRequest | typeof ValidationRequest.Type,
  startObserving: Effect.Effect<ObserveDependencies>,
  bunOverlay: Overlay.Overlay | undefined,
) {
  const { inspectableSources, validationRequest } = Match.value(request).pipe(
    Match.when(isInspectionRequest, (sources) => ({
      inspectableSources: sources,
      validationRequest: undefined,
    })),
    Match.when({ _tag: "Validate" }, (input) => ({
      inspectableSources: inspectableSourcesFromValidationSources(
        input.sources,
      ),
      validationRequest: input,
    })),
    Match.exhaustive,
  );
  const [FunctionSpec, GroupSpec, Table] = yield* Effect.promise(() =>
    Promise.all([
      import("@confect/core/FunctionSpec"),
      import("@confect/core/GroupSpec"),
      import("@confect/core/Table"),
    ]),
  );
  const observeDependencies = yield* startObserving;
  const specDeclarationFromDefaultExport = (
    groupSpec: typeof Source.Spec.Type,
    defaultExport: unknown,
  ): Option.Option<typeof SpecDeclaration.Type> => {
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
      role: groupSpec.role,
      logicalModulePath: groupSpec.logicalModulePath,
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
    return Option.liftPredicate(
      declarationCandidate,
      Schema.is(SpecDeclaration),
    );
  };

  const declarationFromDefaultExport = (
    inspectableSource: Source.Inspectable,
    defaultExport: unknown,
  ): Option.Option<Declaration> =>
    Match.value(inspectableSource).pipe(
      Match.discriminatorsExhaustive("role")({
        table: ({ role, logicalModulePath }) =>
          Table.isUnnamedTable(defaultExport)
            ? Option.some({ role, logicalModulePath })
            : Option.none(),
        spec: (groupSpec) =>
          specDeclarationFromDefaultExport(groupSpec, defaultExport),
      }),
    );

  const requestFilePaths = requestedFilePaths(inspectableSources);
  const observedDependencies = (importFailure?: Cause.UnknownError) =>
    Effect.map(observeDependencies(importFailure), (observedFilePaths) =>
      normalizeDependencyPaths([...requestFilePaths, ...observedFilePaths]),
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
          const dependencyPaths = yield* observedDependencies(error);
          const importCause = error.cause;
          const location = importLocationFromError(
            importCause,
            inspectableSource.absoluteFilePath,
            dependencyPaths,
          );
          return yield* ImportError.make({
            inspectableSource,
            ...location,
            absoluteFilePath: Source.FileSystemPath.make(
              location.absoluteFilePath,
            ),
            ...(bunOverlay !== undefined &&
            "position" in location &&
            location.position !== undefined
              ? {
                  position: Overlay.originalPosition(
                    bunOverlay,
                    location.absoluteFilePath,
                    location.position,
                  ),
                }
              : null),
            cause: globalThis.String(importCause),
            dependencyPaths,
          });
        }),
      ),
    );
    return yield* Match.valueTags(optionalDeclaration, {
      Some: ({ value }) => Effect.succeed(value),
      None: () =>
        observedDependencies().pipe(
          Effect.flatMap((dependencyPaths) =>
            Effect.fail(
              InvalidExportError.make({ inspectableSource, dependencyPaths }),
            ),
          ),
        ),
    });
  });
  const declarationResult = yield* Effect.result(
    Effect.forEach(inspectableSources, loadDeclaration, { concurrency: 1 }),
  );
  const response = Effect.gen(function* () {
    const dependencyPaths = yield* observedDependencies();
    return Match.valueTags(declarationResult, {
      Failure: ({ failure }) => failure,
      Success: ({ success: declarations }) => ({
        _tag: "Success" as const,
        evaluation: { declarations, dependencyPaths },
      }),
    });
  });
  if (validationRequest === undefined) {
    return yield* response.pipe(
      Effect.flatMap(Schema.encodeEffect(InspectionResponse)),
    );
  }
  const groups = Array.filter(validationRequest.sources, Schema.is(Group));
  const responseSchema = validationResponseSchema(inspectableSources);
  const respond = Effect.fnUntraced(function* () {
    const inspectionResponse = yield* response;
    return yield* Schema.encodeEffect(responseSchema)({
      _tag: "ValidationResult",
      groupImpls: Array.map(groups, ({ groupImpl }) => groupImpl),
      inspectionResponse,
    });
  });
  const respondWithFailure = Effect.fnUntraced(function* (
    failure: typeof Validation.Failure.Type,
  ) {
    const dependencyPaths = normalizeDependencyPaths([
      ...(yield* observedDependencies()),
      ...Array.map(groups, ({ groupImpl }) => groupImpl.absoluteFilePath),
    ]);
    return yield* Schema.encodeEffect(responseSchema)({
      _tag: "ValidationFailure",
      failure,
      dependencyPaths,
    });
  });
  const validateGroups = Effect.fnUntraced(function* () {
    if (groups.length === 0) {
      return;
    }
    yield* Match.value(validationRequest.refsScope).pipe(
      Match.when("Application", () =>
        Validation.loadRefs(validationRequest.refsFilePath),
      ),
      Match.whenOr("Group", "Unchanged", () => Effect.void),
      Match.exhaustive,
    );
    yield* Effect.forEach(
      groups,
      (group) => Validation.validateGroup(group, validationRequest),
      { concurrency: 1, discard: true },
    );
  });
  const validation = yield* Match.valueTags(declarationResult, {
    Success: validateGroups,
    Failure: () => Effect.void,
  }).pipe(Effect.result);
  return yield* Match.valueTags(validation, {
    Success: respond,
    Failure: ({ failure }) => respondWithFailure(failure),
  });
});
