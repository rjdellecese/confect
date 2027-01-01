/**
 * Builds ESM entry points and shared chunks from the same checked root modules
 * that the compiler writes to disk. The build host doesn't select the deployed
 * runtime.
 */
import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Project from "@confect/compiler/Project";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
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
import * as DefinitionGraph from "./internal/DefinitionGraph";
import * as DeploymentOptions from "./internal/DeploymentOptions";
import * as EntryBatch from "./internal/EntryBatch";
import * as ExternalPackage from "./internal/ExternalPackage";
import * as NativeModules from "./internal/NativeModules";
import * as VirtualModules from "./internal/VirtualModules";

export {
  EntryPointError,
  EntryExportsError,
  UnexpectedChunkError,
} from "./internal/EntryBatch";
export {
  type Mount,
  DefinitionOriginError,
  DefinitionImportError,
  DefinitionCycleError,
  DefinitionCollisionError,
} from "./internal/DefinitionGraph";
export {
  IsolateRequiredError,
  UnsupportedEntryError,
} from "./internal/NativeModules";
export {
  type Options,
  DeploymentConfigurationError,
} from "./internal/DeploymentOptions";
export { ExternalManifestError } from "./internal/ExternalPackage";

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

type CompiledModule = ModuleProto & {
  readonly path: string;
  readonly source: string;
  readonly sourceMap: string;
  readonly staticImports: ReadonlyArray<string>;
  readonly dynamicImports: ReadonlyArray<string>;
  readonly externalImports: ReadonlyArray<string>;
} & EntryBatch.ModuleIdentity;

class BundleProto {
  declare protected readonly rootBundle: void;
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

/**
 * An isolate configuration module and the logical component paths it imports. A
 * component used under two different names has one dependency path.
 *
 * @category Models
 */
export interface Definition {
  readonly path: string;
  readonly source: string;
  readonly sourceMap: string;
  readonly dependencies: ReadonlyArray<string>;
  readonly mounts: ReadonlyArray<DefinitionGraph.Mount>;
}

/**
 * A child component's definition, isolate functions, chunks and optional
 * schema. `definitionPath` identifies the definition, not a mount name or an
 * absolute installation path.
 *
 * @category Models
 */
export interface Component {
  readonly definitionPath: string;
  readonly definition: Definition;
  readonly modules: ReadonlyArray<Module>;
}

class ProjectBundleProto extends BundleProto {
  declare protected readonly projectBundle: void;
}

/**
 * A complete local build. `modules` holds the root app's entries and chunks,
 * including handwritten functions. `components` holds each child definition
 * once, including transitive dependencies. The root definition and child
 * definitions retain the code that assigns mount names and arguments.
 *
 * @category Models
 */
export interface ProjectBundle extends ProjectBundleProto, Bundle {
  readonly options: DeploymentOptions.Options;
  readonly definition: Definition;
  readonly components: ReadonlyArray<Component>;
}

/**
 * Failures while loading and planning a project, checking file ownership,
 * resolving components or building modules.
 *
 * @category Errors
 */
export type ProjectBuildError =
  | ConfectApp.LoadError
  | DeploymentOptions.DeploymentConfigurationError
  | ExternalPackage.ExternalManifestError
  | ConvexApp.PlanningError
  | ConvexModules.WriteError
  | BuildError
  | NativeModules.UnsupportedEntryError
  | NativeModules.IsolateRequiredError
  | DefinitionGraph.DefinitionOriginError
  | DefinitionGraph.DefinitionCollisionError
  | DefinitionGraph.DefinitionImportError
  | DefinitionGraph.DefinitionCycleError;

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
            externalImports: Array.flatMap(metadata.imports, (edge) =>
              edge.external === true ? [edge.path] : [],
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
        .observeFile(filePath)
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

const build = Effect.fn("Bundle.build")(function* (
  virtualModules: VirtualModules.VirtualModules,
  batch: EntryBatch.EntryBatch,
) {
  const options = EntryBatch.options(batch, virtualModules);
  const { entryPoints } = options;
  const inputs = yield* Project.bundleInputs;
  const result = yield* Effect.tryPromise({
    try: () =>
      Esbuild.build(
        inputs === undefined
          ? options
          : {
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
            },
      ),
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
  return {
    modules: Array.filter(modules, (module) => module.role !== "definition"),
    definition: Array.findFirst(
      modules,
      (module) => module.role === "definition",
    ),
    warnings: result.warnings,
  };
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
    const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
    const virtualModules = VirtualModules.fromConvexApp(
      convexApp,
      renderedConvexModules,
      (filePath) => {
        Queue.offerUnsafe(dependencies, filePath);
      },
    );
    const results = yield* Effect.forEach(
      EntryBatch.group(EntryBatch.renderedEntries(renderedConvexModules)),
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

const buildComponent = Effect.fn("Bundle.buildComponent")(function* (
  convexApp: ConvexApp.ConvexApp,
  definitionGraph: DefinitionGraph.DefinitionGraph,
  definitionSource: DefinitionGraph.DefinitionGraph["root"],
  owner: NativeModules.Owner,
  observeDependency: (absoluteFilePath: string) => void,
) {
  const nativeModules = yield* NativeModules.fromOwner(
    convexApp,
    owner,
    observeDependency,
  );
  const configuration = yield* build(
    {
      ...nativeModules,
      physicalPath: (filePath) => filePath,
      functionsDirectory: definitionSource.functionsDirectory,
      plugins: () => [nativeModules.sdkPlugin, definitionGraph.plugin],
    },
    EntryBatch.definition(definitionSource.absoluteFilePath),
  );
  const definitionModule = yield* configuration.definition.pipe(
    Effect.fromOption,
    Effect.mapError(() =>
      MissingOutputFileError.make({ path: "convex.config.js" }),
    ),
  );
  const links = yield* Effect.fromResult(
    definitionGraph.links(definitionSource, definitionModule.externalImports),
  );
  const definition: Definition = {
    path: definitionModule.path,
    source: definitionModule.source,
    sourceMap: definitionModule.sourceMap,
    ...links,
  };
  const results = yield* Effect.forEach(
    EntryBatch.group([
      ...(owner._tag === "Root"
        ? EntryBatch.renderedEntries(owner.renderedConvexModules)
        : []),
      ...nativeModules.entries,
    ]),
    (batch) => build(nativeModules, batch),
    { concurrency: 1 },
  );
  const component: Component = {
    definitionPath: definitionSource.definitionPath,
    definition,
    modules: Array.flatMap(results, ({ modules }) => modules),
  };
  return {
    component,
    warnings: [
      ...configuration.warnings,
      ...Array.flatMap(results, ({ warnings }) => warnings),
    ],
  };
});

/**
 * Builds the app, its handwritten functions and its local and npm components
 * without writing files or invoking the Convex CLI.
 *
 * **Details**
 *
 * Define mounts in `confect/app.ts` without creating a Convex directory, or
 * keep a handwritten `convex.config.ts` in the configured functions directory.
 * Relative imports start at the authored file.
 *
 * Validation and bundling supply static named SDK imports from `_generated/api`
 * (`api`, `internal`, `components`) and `_generated/server` (the query,
 * mutation, action, internal and HTTP builders and `env`).
 *
 * Set `node.externalPackages` in `convex.json` to list packages or `["*"]`.
 * Root Node imports pin matching installed packages and their eligible peer and
 * optional dependencies. Unlike the Convex CLI, a checked local TypeScript path
 * alias takes precedence over an installed package with the same name. If the
 * alias doesn't resolve, package selection applies as usual.
 *
 * **Example** (List component dependencies)
 *
 * ```ts
 * import { Bundle } from "@confect/bundle";
 * import { Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const dependencies = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const projectBundle = yield* Bundle.fromProject(project);
 *   return projectBundle.definition.dependencies;
 * });
 * ```
 *
 * **Gotchas**
 *
 * Runs trusted project code. This is not a portable artifact, a deployment
 * operation or a generator for SDK types. Only the root app can use Node.
 *
 * @category Constructors
 */
export const fromProject: (
  project: Project.Project,
) => Effect.Effect<
  ProjectBundle,
  ProjectBuildError,
  FileSystem.FileSystem | Path.Path
> = (project) =>
  Effect.map(
    fromProjectWithConvexApp(project),
    ({ projectBundle }) => projectBundle,
  );

/**
 * @internal
 */
export const fromProjectWithConvexApp: (
  project: Project.Project,
) => Effect.Effect<
  {
    readonly projectBundle: ProjectBundle;
    readonly convexApp: ConvexApp.ConvexApp;
  },
  ProjectBuildError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("Bundle.fromProject")(function* (project) {
  const dependencies = yield* Queue.unbounded<string>();
  const observeDependency = (absoluteFilePath: string) => {
    Queue.offerUnsafe(dependencies, absoluteFilePath);
  };
  const { settings, packages } = yield* DeploymentOptions.fromProject(
    project,
    observeDependency,
  );
  const confectApp = yield* ConfectApp.fromProjectForBundle(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const virtualModules = VirtualModules.fromConvexApp(
    convexApp,
    renderedConvexModules,
    observeDependency,
  );
  const definitionGraph = yield* DefinitionGraph.fromConfectApp(
    confectApp,
    virtualModules.physicalPath,
    observeDependency,
  );
  const root = yield* buildComponent(
    convexApp,
    definitionGraph,
    definitionGraph.root,
    NativeModules.Owner.Root({
      renderedConvexModules,
      virtualModules,
      nodeExternalPlugins: packages.plugins,
    }),
    observeDependency,
  );
  const children = yield* Effect.forEach(
    definitionGraph.children,
    (source) =>
      buildComponent(
        convexApp,
        definitionGraph,
        source,
        NativeModules.Owner.Component({
          functionsDirectory: source.functionsDirectory,
          packageRoot: source.packageRoot,
        }),
        observeDependency,
      ),
    { concurrency: 1 },
  );
  const components = Array.map(children, ({ component }) => component);
  yield* Effect.fromResult(
    DefinitionGraph.checkCycles(
      Record.fromEntries(
        Array.map(
          components,
          ({ definitionPath, definition }) =>
            [definitionPath, definition.dependencies] as const,
        ),
      ),
    ),
  );
  const externalPackages = yield* ExternalPackage.pins(packages);
  const dependencyPaths = yield* Queue.clear(dependencies);
  const projectBundle = Object.assign(new ProjectBundleProto(), {
    options: { ...settings, externalPackages },
    definition: root.component.definition,
    modules: root.component.modules,
    components,
    dependencyPaths: Array.sort(
      Array.dedupe([...convexApp.dependencyPaths, ...dependencyPaths]),
      String.Order,
    ),
    warnings: [
      ...root.warnings,
      ...Array.flatMap(children, ({ warnings }) => warnings),
    ],
  });
  return { projectBundle, convexApp };
});
