/**
 * Builds ESM entry points and shared chunks from the same checked root modules
 * that the compiler writes to disk. The build host doesn't select the deployed
 * runtime.
 */
import type * as ConvexApp from "@confect/compiler/ConvexApp";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Filter from "effect/Filter";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Esbuild from "esbuild";
import * as EntryBatch from "./internal/EntryBatch";
import * as VirtualModules from "./internal/VirtualModules";

export {
  EntryPointError,
  EntryExportsError,
  UnexpectedChunkError,
} from "./internal/EntryBatch";

const DiagnosticMessage = Schema.Struct({
  text: Schema.String,
  location: Schema.NullOr(
    Schema.Struct({
      file: Schema.String,
      line: Schema.Int,
      column: Schema.Int,
      lineText: Schema.String,
    }),
  ),
});
const Diagnostic = Schema.Struct({
  ...DiagnosticMessage.fields,
  notes: Schema.Array(DiagnosticMessage),
});

/**
 * A build message with its related notes. Locations use package-relative paths,
 * one-based lines and zero-based byte columns. A message without a source
 * location has `location: null`.
 *
 * @category Models
 */
export type Diagnostic = typeof Diagnostic.Type;

const ModuleBuildErrorTypeId = "~@confect/bundle/Bundle/ModuleBuildError";

/**
 * The bundler rejected a runtime's inputs. Inspect `diagnostics` for source
 * locations, including errors in the deployment-specific package graph.
 *
 * @category Errors
 */
export class ModuleBuildError extends Schema.TaggedError<ModuleBuildError>()(
  "ModuleBuildError",
  {
    diagnostics: Schema.NonEmptyArray(Diagnostic),
    entryPoints: Schema.NonEmptyArray(Schema.String),
  },
) {
  readonly [ModuleBuildErrorTypeId] = ModuleBuildErrorTypeId;
  static is(value: unknown): value is ModuleBuildError {
    return Predicate.hasProperty(value, ModuleBuildErrorTypeId);
  }
  override get message() {
    return Array.join(
      Array.map(this.diagnostics, ({ text, location }) =>
        location === null
          ? text
          : `${location.file}:${location.line}:${location.column + 1}: ${text}`,
      ),
      "\n",
    );
  }
}

const BundlerErrorTypeId = "~@confect/bundle/Bundle/BundlerError";

/**
 * The build service failed without returning source diagnostics.
 *
 * @category Errors
 */
export class BundlerError extends Schema.TaggedError<BundlerError>()(
  "BundlerError",
  {
    entryPoints: Schema.NonEmptyArray(Schema.String),
    cause: Schema.Defect(),
  },
) {
  readonly [BundlerErrorTypeId] = BundlerErrorTypeId;
  static is(value: unknown): value is BundlerError {
    return Predicate.hasProperty(value, BundlerErrorTypeId);
  }
  override get message() {
    return `Cannot bundle ${Array.join(this.entryPoints, ", ")}: ${globalThis.String(this.cause)}`;
  }
}

const MissingOutputFileErrorTypeId =
  "~@confect/bundle/Bundle/MissingOutputFileError";

/**
 * An output file listed in the build or its corresponding source map is
 * missing.
 *
 * @category Errors
 */
export class MissingOutputFileError extends Schema.TaggedError<MissingOutputFileError>()(
  "MissingOutputFileError",
  { path: Schema.String },
) {
  readonly [MissingOutputFileErrorTypeId] = MissingOutputFileErrorTypeId;
  static is(value: unknown): value is MissingOutputFileError {
    return Predicate.hasProperty(value, MissingOutputFileErrorTypeId);
  }
  override get message() {
    return `${this.path}: Missing output file`;
  }
}

const UnsupportedOutputErrorTypeId =
  "~@confect/bundle/Bundle/UnsupportedOutputError";

/**
 * The build produced an asset other than a JavaScript module or source map.
 *
 * @category Errors
 */
export class UnsupportedOutputError extends Schema.TaggedError<UnsupportedOutputError>()(
  "UnsupportedOutputError",
  { path: Schema.String },
) {
  readonly [UnsupportedOutputErrorTypeId] = UnsupportedOutputErrorTypeId;
  static is(value: unknown): value is UnsupportedOutputError {
    return Predicate.hasProperty(value, UnsupportedOutputErrorTypeId);
  }
  override get message() {
    return `${this.path}: Expected a JavaScript module`;
  }
}

const MissingBundledImportErrorTypeId =
  "~@confect/bundle/Bundle/MissingBundledImportError";

/**
 * A bundled module references another output missing from the same build.
 *
 * @category Errors
 */
export class MissingBundledImportError extends Schema.TaggedError<MissingBundledImportError>()(
  "MissingBundledImportError",
  { path: Schema.String, importedPath: Schema.String },
) {
  readonly [MissingBundledImportErrorTypeId] = MissingBundledImportErrorTypeId;
  static is(value: unknown): value is MissingBundledImportError {
    return Predicate.hasProperty(value, MissingBundledImportErrorTypeId);
  }
  override get message() {
    return `${this.path}: Missing bundled import ${this.importedPath}`;
  }
}

/**
 * Failures from compiling, linking or collecting root modules.
 *
 * @category Errors
 */
export type BuildError =
  | ModuleBuildError
  | BundlerError
  | EntryBatch.EntryPointError
  | EntryBatch.EntryExportsError
  | EntryBatch.UnexpectedChunkError
  | MissingOutputFileError
  | UnsupportedOutputError
  | MissingBundledImportError;

class ModuleProto {
  declare private readonly bundledModule: void;
}

/**
 * A root JavaScript entry point or chunk with its source map. Paths, including
 * static and dynamic import targets, are relative to the functions directory
 * with forward slashes. Imports exclude external modules such as Node
 * built-ins.
 *
 * @category Models
 */
export type Module = ModuleProto & {
  readonly path: string;
  readonly source: string;
  readonly sourceMap: string;
  readonly staticImports: ReadonlyArray<string>;
  readonly dynamicImports: ReadonlyArray<string>;
} & EntryBatch.ModuleIdentity;

class BundleProto {
  declare private readonly rootBundle: void;
}

/**
 * All compiled root entries and chunks, build warnings and absolute dependency
 * paths. Dependencies include the compiler's inputs and files selected only by
 * deployment conditions. Virtual modules aren't filesystem dependencies.
 *
 * @category Models
 */
export interface Bundle extends BundleProto {
  readonly modules: ReadonlyArray<Module>;
  readonly dependencyPaths: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<Diagnostic>;
}

const collectModules = (
  virtualModules: VirtualModules.VirtualModules,
  batch: EntryBatch.EntryBatch,
  outputDirectory: string,
  {
    outputFiles,
    metafile,
  }: Esbuild.BuildResult<{ write: false; metafile: true }>,
) =>
  Result.gen(function* () {
    const { path, outputDirectories } = virtualModules.convexApp;
    const { packageRoot } = outputDirectories;
    const outputPath = (filePath: string) =>
      Array.join(
        String.split(
          path.relative(outputDirectory, path.resolve(packageRoot, filePath)),
          path.sep,
        ),
        "/",
      );
    const relativeModulePath = (output: { readonly path: string }) =>
      outputPath(output.path);
    const filesByPath = Record.fromIterableBy(outputFiles, relativeModulePath);
    const metadataByPath = Record.fromEntries(
      Array.flatMap(Record.toEntries(metafile.outputs), ([file, metadata]) =>
        String.endsWith(file, ".map")
          ? []
          : [[outputPath(file), metadata] as const],
      ),
    );
    const identitiesByPath = yield* EntryBatch.outputIdentities(
      batch,
      virtualModules,
      metadataByPath,
    );
    return yield* Result.all(
      Array.map(Record.toEntries(metadataByPath), ([modulePath, metadata]) => {
        const output = filesByPath[modulePath];
        const sourceMap = filesByPath[`${modulePath}.map`];
        if (!String.endsWith(modulePath, ".js")) {
          return Result.fail(UnsupportedOutputError.make({ path: modulePath }));
        }
        if (output === undefined || sourceMap === undefined) {
          return Result.fail(
            MissingOutputFileError.make({
              path: output === undefined ? modulePath : `${modulePath}.map`,
            }),
          );
        }
        const [dynamicImports, staticImports] = Array.partition(
          Array.filter(
            metadata.imports,
            (dependency) => dependency.external !== true,
          ),
          Filter.fromPredicate(
            (dependency) => dependency.kind === "dynamic-import",
          ),
        );
        const missingImport = Array.findFirst(
          [...staticImports, ...dynamicImports],
          (dependency) =>
            !Record.has(metadataByPath, relativeModulePath(dependency)),
        );
        if (Option.isSome(missingImport)) {
          return Result.fail(
            MissingBundledImportError.make({
              path: modulePath,
              importedPath: relativeModulePath(missingImport.value),
            }),
          );
        }
        return Result.succeed(
          Object.assign(new ModuleProto(), identitiesByPath[modulePath], {
            path: modulePath,
            source: output.text,
            sourceMap: sourceMap.text,
            staticImports: Array.map(staticImports, relativeModulePath),
            dynamicImports: Array.map(dynamicImports, relativeModulePath),
          }),
        );
      }),
    );
  });

const BuildDiagnostics = Schema.Struct({
  errors: Schema.NonEmptyArray(Diagnostic),
});

const build = Effect.fn("Bundle.build")(function* (
  virtualModules: VirtualModules.VirtualModules,
  batch: EntryBatch.EntryBatch,
) {
  const options = EntryBatch.options(batch, virtualModules);
  const { entryPoints } = options;
  const result = yield* Effect.tryPromise({
    try: () => Esbuild.build(options),
    catch: (cause) =>
      Match.valueTags(Schema.decodeUnknownOption(BuildDiagnostics)(cause), {
        Some: ({ value }) =>
          ModuleBuildError.make({ entryPoints, diagnostics: value.errors }),
        None: () => BundlerError.make({ entryPoints, cause }),
      }),
  });
  const modules = yield* Effect.fromResult(
    collectModules(virtualModules, batch, options.outdir, result),
  );
  return { modules, warnings: result.warnings };
});

/**
 * Bundles the checked app's root entry points and shared chunks without writing
 * files or running handlers. Schema and auth each build separately.
 *
 * **Example** (Inspect the root modules)
 *
 * ```ts
 * import { Bundle } from "@confect/bundle";
 * import type { ConvexApp } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const listModules = (convexApp: ConvexApp.ConvexApp) =>
 *   Effect.map(Bundle.fromConvexApp(convexApp), ({ modules }) =>
 *     modules.map(({ path, runtime }) => ({ path, runtime })),
 *   );
 * ```
 *
 * **Gotchas**
 *
 * This isn't a deployment artifact. Component definitions, child bundles,
 * handwritten functions and SDK generation aren't included. Reload the app
 * after changing source code or dependencies.
 *
 * @category Constructors
 */
export const fromConvexApp: (
  convexApp: ConvexApp.ConvexApp,
) => Effect.Effect<Bundle, BuildError> = Effect.fn("Bundle.fromConvexApp")(
  function* (convexApp) {
    const dependencies = yield* Queue.unbounded<string>();
    const virtualModules = VirtualModules.fromConvexApp(
      convexApp,
      (filePath) => {
        Queue.offerUnsafe(dependencies, filePath);
      },
    );
    const results = yield* Effect.forEach(
      EntryBatch.group(virtualModules.renderedConvexModules),
      (batch) => build(virtualModules, batch),
      { concurrency: 1 },
    );
    const dependencyPaths = yield* Queue.clear(dependencies);
    return Object.assign(new BundleProto(), {
      modules: Array.flatMap(results, ({ modules }) => modules),
      dependencyPaths: Array.sort(
        Array.dedupe([...convexApp.dependencyPaths, ...dependencyPaths]),
        String.Order,
      ),
      warnings: Array.flatMap(results, ({ warnings }) => warnings),
    });
  },
);
