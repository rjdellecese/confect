/**
 * Inspect default exports after the helpers they import are ready. A fresh
 * Node.js or Bun worker owns the module cache for each batch. Only declaration
 * metadata crosses that boundary.
 */
import { Worker } from "node:worker_threads";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Source from "./Source";

const functionFields = {
  name: Schema.NonEmptyString,
  visibility: Schema.Literals(["public", "internal"]),
  provenance: Schema.Literals(["Confect", "Convex"]),
  middleware: Schema.Array(Schema.String),
};

const groupFields = {
  role: Source.Spec.fields.role,
  path: Source.Spec.fields.path,
  middleware: Schema.Array(Schema.String),
};

/**
 * Validates declaration metadata. Only Convex groups can contain queries or
 * mutations, or opt into context reuse.
 *
 * @category Schemas
 */
export const Declaration = Schema.Union([
  Schema.Struct({
    role: Source.Table.fields.role,
    path: Source.Table.fields.path,
  }),
  Schema.Struct({
    ...groupFields,
    runtime: Schema.Literal("Convex"),
    reuseContext: Schema.Boolean,
    functions: Schema.Array(
      Schema.Struct({
        ...functionFields,
        kind: Schema.Literals(["query", "mutation", "action"]),
      }),
    ),
  }),
  Schema.Struct({
    ...groupFields,
    runtime: Schema.Literal("Node"),
    reuseContext: Schema.Literal(false),
    functions: Schema.Array(
      Schema.Struct({
        ...functionFields,
        kind: Schema.Literal("action"),
      }),
    ),
  }),
]);

/**
 * Metadata from a table or group default export, keyed by its logical project
 * path. Middleware lists contain keys in attachment order.
 *
 * @category Models
 */
export type Declaration = typeof Declaration.Type;

const Batch = Schema.Struct({
  declarations: Schema.NonEmptyArray(Declaration),
  dependencies: Schema.NonEmptyArray(Schema.String),
});

/**
 * Declarations in request order and absolute watch paths for their combined
 * runtime imports and inherited TypeScript configuration.
 *
 * @category Models
 */
export type Report =
  | typeof Batch.Type
  | {
      readonly declarations: readonly [];
      readonly dependencies: readonly [];
    };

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
    source: Source.Inspectable,
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [InvalidExportErrorTypeId] = InvalidExportErrorTypeId;
  static is(value: unknown): value is InvalidExportError {
    return Predicate.hasProperty(value, InvalidExportErrorTypeId);
  }
  override get message() {
    const expected =
      this.source.role === "spec"
        ? "GroupSpec.make or GroupSpec.makeNode, with all functions targeting the group runtime"
        : "Table.make (unnamed)";
    return `${this.source.file}: Expected a default export created with ${expected}`;
  }
}

const ImportErrorTypeId = "~@confect/compiler/Evaluation/ImportError";
const Coordinate = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * An application import failed. `source` identifies the requested declaration;
 * `path` and the optional one-based `position` locate the failing import.
 *
 * @category Errors
 */
export class ImportError extends Schema.TaggedError<ImportError>()(
  "ImportError",
  {
    source: Source.Inspectable,
    path: Schema.String,
    position: Schema.optionalKey(
      Schema.Struct({ line: Coordinate, column: Coordinate }),
    ),
    cause: Schema.String,
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [ImportErrorTypeId] = ImportErrorTypeId;
  static is(value: unknown): value is ImportError {
    return Predicate.hasProperty(value, ImportErrorTypeId);
  }
  override get message() {
    const location =
      this.position === undefined
        ? this.path
        : `${this.path}:${this.position.line}:${this.position.column}`;
    return `${location}: ${this.cause}`;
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
  get dependencies() {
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
 * @category Errors
 */
export class WorkerError extends Schema.TaggedError<WorkerError>()(
  "WorkerError",
  {
    cause: Schema.Unknown,
    dependencies: Schema.NonEmptyArray(Schema.String),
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
    status: Schema.Int,
    dependencies: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [WorkerExitErrorTypeId] = WorkerExitErrorTypeId;
  static is(value: unknown): value is WorkerExitError {
    return Predicate.hasProperty(value, WorkerExitErrorTypeId);
  }
  override get message() {
    return `Worker exited before reporting declarations (status ${this.status})`;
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
    dependencies: Schema.NonEmptyArray(Schema.String),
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
 * Failures from input validation, application imports or worker transport.
 * Match on `_tag` to access the corresponding diagnostic.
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

/**
 * @internal
 */
export const Response = Schema.Union([
  Schema.TaggedStruct("Success", { report: Batch }),
  InvalidExportError,
  ImportError,
]);

const nodeArguments = Effect.fn("Evaluation.nodeArguments")(function* (
  failure: (cause: unknown) => WorkerError,
) {
  const conditions = yield* Queue.unbounded<string>();
  const loader = yield* Effect.try({
    try: () => {
      const hooks = process.getBuiltinModule("node:module").registerHooks({
        resolve(specifier, context, next) {
          if (specifier === "amaro/transform") {
            Queue.offerAllUnsafe(conditions, context.conditions);
          }
          return next(specifier, context);
        },
      });
      try {
        return import.meta.resolve("amaro/transform");
      } finally {
        hooks.deregister();
      }
    },
    catch: failure,
  });
  const active = yield* Queue.clear(conditions);
  const custom = Array.difference(active, [
    "node",
    "import",
    "module-sync",
    "node-addons",
  ]);
  return [
    ...Array.map(custom, (name) => `--conditions=${name}`),
    ...(Array.contains(active, "node-addons") ? [] : ["--no-addons"]),
    ...(Array.contains(active, "module-sync") ? [] : ["--no-require-module"]),
    "--enable-source-maps",
    "--import",
    loader,
  ];
});

const startWorker = Effect.fn("Evaluation.startWorker")(function* (
  request: Array.NonEmptyReadonlyArray<Source.Inspectable>,
  failure: (cause: unknown) => WorkerError,
) {
  const bun = process.versions.bun !== undefined;
  const adapter = bun ? "bunWorker" : "nodeWorker";
  const extension = String.endsWith(".ts")(import.meta.url) ? "ts" : "js";
  const execArgv = bun ? [] : yield* nodeArguments(failure);
  return yield* Effect.try({
    try: () =>
      new Worker(
        new URL(`./internal/${adapter}.${extension}`, import.meta.url),
        {
          workerData: request,
          env: {},
          execArgv,
        },
      ),
    catch: failure,
  });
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
 * const tables = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   return yield* Evaluation.inspect(
 *     project.tables.map(({ source }) => source),
 *   );
 * });
 * ```
 *
 * **Gotchas**
 *
 * Only run this on trusted projects. The worker has an empty environment but is
 * not a security sandbox. It executes imports, not handlers or schema thunks.
 * Dependencies describe imports observed during evaluation, not deferred
 * imports in function bodies. On failure, combine the error's dependencies with
 * the last successful report. Bun can omit modules whose evaluation did not
 * complete from its module cache.
 *
 * @category Running
 */
export const inspect: (
  sources: ReadonlyArray<Source.Inspectable>,
) => Effect.Effect<Report, InspectionError> = Effect.fn("Evaluation.inspect")(
  function* (sources: ReadonlyArray<Source.Inspectable>) {
    const request = yield* Schema.encodeEffect(
      Schema.Array(Source.Inspectable),
    )(sources, { onExcessProperty: "error" }).pipe(
      Effect.mapError((cause) => InvalidRequestError.make({ cause })),
    );
    if (!Array.isReadonlyArrayNonEmpty(request)) {
      return { declarations: [], dependencies: [] } satisfies Report;
    }
    const dependencies = Array.map(request, (source) => source.file);
    const failure = (cause: unknown) =>
      WorkerError.make({ cause, dependencies });
    const result = yield* Effect.acquireUseRelease(
      startWorker(request, failure),
      (worker) =>
        Effect.callback<unknown, WorkerError | WorkerExitError>((resume) => {
          worker.once("message", (data: unknown) =>
            resume(Effect.succeed(data)),
          );
          worker.once("error", (error: unknown) =>
            resume(Effect.fail(failure(error))),
          );
          worker.once("exit", (status) =>
            resume(Effect.fail(WorkerExitError.make({ status, dependencies }))),
          );
        }),
      (worker) => Effect.promise(() => worker.terminate()),
    );
    const response = yield* Schema.decodeUnknownEffect(Response)(result, {
      onExcessProperty: "error",
    }).pipe(
      Effect.mapError((cause) =>
        InvalidResponseError.make({ cause, dependencies }),
      ),
    );
    if (response._tag !== "Success") {
      return yield* response;
    }
    return response.report;
  },
);
