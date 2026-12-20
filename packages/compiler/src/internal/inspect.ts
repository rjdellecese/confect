import { fileURLToPath, pathToFileURL } from "node:url";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as Table from "@confect/core/Table";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Evaluation from "../Evaluation";
import * as Source from "../Source";

const declaration = (
  source: Source.Inspectable,
  value: unknown,
): Option.Option<Evaluation.Declaration> => {
  if (source.role === "table") {
    return Table.isUnnamedTable(value)
      ? Option.some({ role: source.role, path: source.path })
      : Option.none();
  }
  if (!GroupSpec.isGroupSpec(value)) {
    return Option.none();
  }
  const functions = Record.values(value.functions);
  if (
    !Array.every(
      functions,
      (fn) =>
        FunctionSpec.isFunctionSpec(fn) &&
        fn.runtimeAndFunctionType.runtime === value.runtime,
    )
  ) {
    return Option.none();
  }
  const candidate = {
    role: source.role,
    path: source.path,
    runtime: value.runtime,
    reuseContext: value.experimental_reuseContext,
    middleware: Array.map(value.middlewareSpecs, ({ key }) => key),
    functions: Array.map(functions, (fn) => ({
      name: fn.name,
      visibility: fn.functionVisibility,
      kind: fn.runtimeAndFunctionType.functionType,
      provenance: fn.functionProvenance._tag,
      middleware: Array.map(fn.middlewareSpecs, ({ key }) => key),
    })),
  };
  return Schema.is(Evaluation.Declaration)(candidate)
    ? Option.some(candidate)
    : Option.none();
};

const coordinate = Schema.Int.check(Schema.isGreaterThan(0));
const Located = Schema.Struct({
  position: Schema.Struct({
    file: Schema.String,
    line: coordinate,
    column: coordinate,
  }),
});

const location = (
  error: unknown,
  fallback: string,
  dependencies: ReadonlyArray<string>,
) => {
  if (
    Schema.is(Located)(error) &&
    Array.contains(dependencies, error.position.file)
  ) {
    const { file, line, column } = error.position;
    return { path: file, position: { line, column } };
  }
  if (
    Predicate.hasProperty(error, "referrer") &&
    typeof error.referrer === "string" &&
    Array.contains(dependencies, error.referrer)
  ) {
    return { path: error.referrer };
  }
  if (
    !Predicate.hasProperty(error, "stack") ||
    typeof error.stack !== "string"
  ) {
    return { path: fallback };
  }
  const syntax =
    /^((?:\/|[a-zA-Z]:\\).+):([1-9]\d*)\r?\n[^\n]*\n([ \t]*)\^/u.exec(
      error.stack,
    );
  if (syntax !== null && Array.contains(dependencies, syntax[1])) {
    return {
      path: syntax[1],
      position: { line: Number(syntax[2]), column: syntax[3].length + 1 },
    };
  }
  const frames = String.matchAll(
    error.stack,
    /(?:\bat |\()((?:file:\/\/|\/|[a-zA-Z]:\\).+?):([1-9]\d*):([1-9]\d*)\)?$/gmu,
  );
  const frame = Array.findFirst(frames, ([, file, line, column]) => {
    const path = String.startsWith("file:")(file) ? fileURLToPath(file) : file;
    return Array.contains(dependencies, path)
      ? Option.some({
          path,
          position: { line: Number(line), column: Number(column) },
        })
      : Option.none();
  });
  return Option.getOrElse(frame, () => ({ path: fallback }));
};

export type Observation =
  | string
  | { readonly cause: unknown; readonly importer: string };

export const evaluate = Effect.fn("Evaluation.evaluate")(function* (
  request: unknown,
  observations: (
    requested: Array.NonEmptyReadonlyArray<Source.Inspectable["file"]>,
    failure?: Cause.UnknownError,
  ) => Effect.Effect<ReadonlyArray<Observation>>,
) {
  const sources = yield* Schema.decodeUnknownEffect(
    Schema.NonEmptyArray(Source.Inspectable),
  )(request, { onExcessProperty: "error" });
  const files = Array.map(sources, (source) => source.file);
  const dependencies = (failure?: Cause.UnknownError) =>
    Effect.map(observations(files, failure), (events) => {
      const paths = Array.filter(events, Predicate.isString);
      const referrer = Array.findFirst(events, (event) =>
        typeof event !== "string" && event.cause === failure?.cause
          ? Option.some(event.importer)
          : Option.none(),
      );
      return {
        paths: Array.sort(
          Array.dedupe([...files, ...paths] as const),
          String.Order,
        ),
        referrer: Option.getOrUndefined(referrer),
      };
    });
  const load = Effect.fn("Evaluation.load")(function* (
    source: Source.Inspectable,
  ) {
    const item = yield* Effect.tryPromise({
      try: (): Promise<object> => import(pathToFileURL(source.file).href),
      catch: (cause) => new Cause.UnknownError(cause),
    }).pipe(
      Effect.flatMap((module) =>
        Effect.try({
          try: () =>
            declaration(
              source,
              Predicate.hasProperty(module, source.exportName)
                ? module[source.exportName]
                : undefined,
            ),
          catch: (cause) => new Cause.UnknownError(cause),
        }),
      ),
      Effect.catch((error_) =>
        Effect.gen(function* () {
          const { paths, referrer } = yield* dependencies(error_);
          const error = error_.cause;
          return yield* Evaluation.ImportError.make({
            source,
            ...location(error, referrer ?? source.file, paths),
            cause: globalThis.String(error),
            dependencies: paths,
          });
        }),
      ),
    );
    if (Option.isNone(item)) {
      const { paths } = yield* dependencies();
      return yield* Evaluation.InvalidExportError.make({
        source,
        dependencies: paths,
      });
    }
    return item.value;
  });
  const result = yield* Effect.result(
    Effect.forEach(sources, load, { concurrency: 1 }),
  );
  if (result._tag === "Failure") {
    return yield* Schema.encodeEffect(Evaluation.Response)(result.failure);
  }
  const { paths } = yield* dependencies();
  return yield* Schema.encodeEffect(Evaluation.Response)({
    _tag: "Success",
    report: { declarations: result.success, dependencies: paths },
  });
});
