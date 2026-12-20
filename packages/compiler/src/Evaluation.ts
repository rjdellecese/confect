/**
 * Inspect default exports after the helpers they import are ready. A fresh
 * Node.js worker owns the module cache for each batch. Only declaration
 * metadata crosses that boundary.
 */
import { Worker } from "node:worker_threads";
import * as Array from "effect/Array";
import * as String from "effect/String";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ProjectError } from "./Project";
import type { Origin } from "./Project";

const Declaration = Schema.Union([
  Schema.Struct({
    role: Schema.Literal("table"),
    path: Schema.String,
  }),
  Schema.Struct({
    role: Schema.Literal("spec"),
    path: Schema.String,
    runtime: Schema.Literals(["Convex", "Node"]),
    reuseContext: Schema.Boolean,
    middleware: Schema.Array(Schema.String),
    functions: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        kind: Schema.Literals(["query", "mutation", "action"]),
        visibility: Schema.Literals(["public", "internal"]),
        provenance: Schema.Literals(["Confect", "Convex"]),
        middleware: Schema.Array(Schema.String),
      }),
    ),
  }),
]);

/**
 * Static metadata from a table or group default export, keyed by its logical
 * project path. Middleware lists contain keys in attachment order.
 *
 * @category Models
 */
export type Declaration = typeof Declaration.Type;

const Report = Schema.Struct({
  declarations: Schema.Array(Declaration),
  dependencies: Schema.Array(Schema.String),
});

/**
 * Declarations in request order and absolute watch paths for their combined
 * runtime imports and inherited TypeScript configuration.
 *
 * @category Models
 */
export interface Report extends Schema.Schema.Type<typeof Report> {}

const Response = Schema.Union([
  Report,
  Schema.Struct({
    code: Schema.Literals(["InvalidExport", "Evaluation"]),
    path: Schema.String,
    line: Schema.optionalKey(Schema.Finite),
    column: Schema.optionalKey(Schema.Finite),
    detail: Schema.String,
    dependencies: Schema.Array(Schema.String),
  }),
]);

const conditions = () =>
  Array.flatMap(process.execArgv, (arg, index) => {
    if (arg === "--conditions" || arg === "-C") {
      return [`--conditions=${process.execArgv[index + 1]}`];
    }
    return String.startsWith("--conditions=")(arg) ? [arg] : [];
  });

/**
 * Evaluates selected tables or specs together in a fresh worker. Pass only the
 * inputs whose generated imports are already available. Repeat the effect after
 * an edit to discard failed imports and reload dependencies.
 *
 * **Gotchas**
 *
 * Only run this on trusted projects. The worker has an empty environment but is
 * not a security sandbox. It executes imports, not handlers or schema thunks.
 * Dependencies describe imports observed during evaluation, not deferred
 * imports in function bodies.
 *
 * @category Running
 */
export const inspect: (
  sources: ReadonlyArray<Origin<"spec" | "table">>,
) => Effect.Effect<Report, ProjectError> = Effect.fn("Evaluation.inspect")(
  function* (sources: ReadonlyArray<Origin<"spec" | "table">>) {
    if (sources.length === 0) {
      return { declarations: [], dependencies: [] } satisfies Report;
    }
    const failure = (cause: unknown) =>
      ProjectError.make({
        code: "Evaluation",
        path: sources[0].file,
        detail: globalThis.String(cause),
        dependencies: Array.map(sources, (source) => source.file),
      });
    const result = yield* Effect.acquireUseRelease(
      Effect.try({
        try: () =>
          new Worker(
            new URL(
              String.endsWith(".ts")(import.meta.url)
                ? "./internal/worker.ts"
                : "./internal/worker.js",
              import.meta.url,
            ),
            {
              workerData: sources,
              env: {},
              execArgv: [
                ...conditions(),
                "--enable-source-maps",
                "--import",
                import.meta.resolve("amaro/transform"),
              ],
            },
          ),
        catch: failure,
      }),
      (worker) =>
        Effect.callback<unknown, ProjectError>((resume) => {
          worker.once("message", (data: unknown) =>
            resume(Effect.succeed(data)),
          );
          worker.once("error", (error: unknown) =>
            resume(Effect.fail(failure(error))),
          );
          worker.once("exit", (code) =>
            resume(
              Effect.fail(
                failure(
                  `Worker exited before reporting declarations (status ${code})`,
                ),
              ),
            ),
          );
        }),
      (worker) => Effect.promise(() => worker.terminate()),
    );
    const response = yield* Schema.decodeUnknownEffect(Response)(result).pipe(
      Effect.mapError(failure),
    );
    if ("code" in response) {
      return yield* ProjectError.make(response);
    }
    return response;
  },
);
