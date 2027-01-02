import * as BundleFile from "./BundleFile";
import * as Source from "@confect/compiler/Source";
import type * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Project from "@confect/compiler/Project";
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
import * as EntryBatch from "./EntryBatch";
import * as VirtualModules from "./VirtualModules";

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
    entryPoints: Schema.NonEmptyArray(Source.FileSystemPath),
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
    entryPoints: Schema.NonEmptyArray(Source.FileSystemPath),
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
  { path: BundleFile.ModulePath },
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
  { path: BundleFile.ModulePath },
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
  { path: BundleFile.ModulePath, importedPath: BundleFile.ModulePath },
) {
  readonly [MissingBundledImportErrorTypeId] = MissingBundledImportErrorTypeId;
  static is(value: unknown): value is MissingBundledImportError {
    return Predicate.hasProperty(value, MissingBundledImportErrorTypeId);
  }
  override get message() {
    return `${this.path}: Missing bundled import ${this.importedPath}`;
  }
}

class ModuleProto {
  declare protected readonly bundledModule: void;
}

/**
 * A JavaScript entry point or chunk with its source map. Paths, including
 * static and dynamic import targets, are relative to the functions directory
 * with forward slashes. `externalImports` lists emitted external specifiers,
 * including CommonJS references and Node built-ins, separately.
 *
 * @category Models
 */
export type Module = Exclude<CompiledModule, { role: "definition" }>;

type CompiledModule = ModuleProto &
  BundleFile.BundleFile & {
    readonly staticImports: ReadonlyArray<BundleFile.ModulePath>;
    readonly dynamicImports: ReadonlyArray<BundleFile.ModulePath>;
    readonly externalImports: ReadonlyArray<Source.ModuleSpecifier>;
  } & EntryBatch.ModuleIdentity;

class ModuleBundleProto {
  declare protected readonly moduleBundle: void;
}

/**
 * @internal
 */
export interface ModuleBundle extends ModuleBundleProto {
  readonly modules: ReadonlyArray<Module>;
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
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
      BundleFile.ModulePath.make(outputPath(output.path));
    const filesByPath = Record.fromIterableBy(outputFiles, (output) =>
      outputPath(output.path),
    );
    const metadataByPath = Record.fromEntries(
      Array.flatMap(Record.toEntries(metafile.outputs), ([file, metadata]) =>
        String.endsWith(file, ".map")
          ? []
          : [[BundleFile.ModulePath.make(outputPath(file)), metadata] as const],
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
              path:
                output === undefined
                  ? modulePath
                  : BundleFile.ModulePath.make(`${modulePath}.map`),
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
            source: Source.SourceText.make(output.text),
            sourceMap: BundleFile.SourceMapText.make(sourceMap.text),
            staticImports: Array.map(staticImports, relativeModulePath),
            dynamicImports: Array.map(dynamicImports, relativeModulePath),
            externalImports: Array.flatMap(metadata.imports, (edge) =>
              edge.external === true
                ? [Source.ModuleSpecifier.make(edge.path)]
                : [],
            ),
          }),
        );
      }),
    );
  });

const BuildDiagnostics = Schema.Struct({
  errors: Schema.NonEmptyArray(Diagnostic),
});

const watchLoads = (inputs: Project.BundleInputs): Esbuild.Plugin => ({
  name: "confect-watch-loads",
  setup(build) {
    build.onLoad({ filter: /.*/, namespace: "file" }, ({ path: filePath }) =>
      inputs
        .observeFile(Source.FileSystemPath.make(filePath))
        .pipe(Effect.as(undefined), Effect.runPromise),
    );
  },
});

const watchResolution = (
  { path, runtimeImports }: ConvexApp.ConvexApp,
  runtime: EntryBatch.Entry["runtime"],
  inputs: Project.BundleInputs,
): Esbuild.Plugin => ({
  name: "confect-watch-resolution",
  setup(build) {
    build.onResolve(
      { filter: /.*/ },
      ({ path: specifier, importer, resolveDir, kind }) => {
        if (kind === "entry-point" || resolveDir === "") {
          return undefined;
        }
        const localPath = /^(?:\.\.?[/\\]|[/\\]|[A-Za-z]:[/\\])/u.test(
          specifier,
        );
        const candidate = localPath
          ? path.resolve(resolveDir, specifier)
          : runtimeImports.packageTargetCandidate(
              importer,
              specifier,
              runtime,
              kind === "require-call" || kind === "require-resolve"
                ? "require"
                : "import",
            );
        if (candidate === undefined) {
          return undefined;
        }
        const withoutSuffix = String.replace(specifier, /[?#].*$/u, "");
        return inputs
          .observeCandidate(path, candidate)
          .pipe(
            Effect.andThen(
              localPath && withoutSuffix !== specifier
                ? inputs.observeCandidate(
                    path,
                    path.resolve(resolveDir, withoutSuffix),
                  )
                : Effect.void,
            ),
            Effect.as(undefined),
            Effect.runPromise,
          );
      },
    );
  },
});

/**
 * @internal
 */
export const fromEntryBatch = Effect.fn("ModuleBundle.fromEntryBatch")(
  function* (
    virtualModules: VirtualModules.VirtualModules,
    batch: EntryBatch.EntryBatch,
  ) {
    const options = EntryBatch.options(batch, virtualModules);
    const { entryPoints } = options;
    const inputs = yield* Project.bundleInputs;
    const tryBuild = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({
        try: run,
        catch: (cause) =>
          Match.valueTags(Schema.decodeUnknownOption(BuildDiagnostics)(cause), {
            Some: ({ value }) =>
              ModuleBuildError.make({ entryPoints, diagnostics: value.errors }),
            None: () => BundlerError.make({ entryPoints, cause }),
          }),
      });
    const result = yield* inputs === undefined
      ? tryBuild(() => Esbuild.build(options))
      : Effect.acquireUseRelease(
          tryBuild(() =>
            Esbuild.context({
              ...options,
              plugins: [
                watchLoads(inputs),
                ...options.plugins,
                watchResolution(
                  virtualModules.convexApp,
                  batch.entries[0].runtime,
                  inputs,
                ),
              ],
            }),
          ),
          (context) =>
            tryBuild(() => context.rebuild()).pipe(
              Effect.onInterrupt(() => tryBuild(() => context.cancel())),
            ),
          (context) => tryBuild(() => context.dispose()),
        );
    const modules = yield* Effect.fromResult(
      collectModules(virtualModules, batch, options.outdir, result),
    );
    return {
      modules: Array.filter(modules, (module) => module.role !== "definition"),
      definition: Array.findFirst(
        modules,
        (module) => module.role === "definition",
      ),
      warnings: result.warnings,
    };
  },
);

/**
 * @internal
 */
export const fromConvexApp = Effect.fn("ModuleBundle.fromConvexApp")(function* (
  convexApp: ConvexApp.ConvexApp,
) {
  const dependencies = yield* Queue.unbounded<Source.FileSystemPath>();
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const virtualModules = VirtualModules.fromConvexApp(
    convexApp,
    renderedConvexModules,
    (filePath) => {
      Queue.offerUnsafe(dependencies, Source.FileSystemPath.make(filePath));
    },
  );
  const results = yield* Effect.forEach(
    EntryBatch.group(EntryBatch.renderedEntries(renderedConvexModules)),
    (batch) => fromEntryBatch(virtualModules, batch),
    { concurrency: 1 },
  );
  const dependencyPaths = yield* Queue.clear(dependencies);
  return Object.assign(new ModuleBundleProto(), {
    modules: Array.flatMap(results, ({ modules }) => modules),
    dependencyPaths: Array.sort(
      Array.dedupe([...convexApp.dependencyPaths, ...dependencyPaths]),
      String.Order,
    ),
    warnings: Array.flatMap(results, ({ warnings }) => warnings),
  }) satisfies ModuleBundle;
});
