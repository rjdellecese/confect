/**
 * Builds the root app and all of its component definitions in memory for the
 * deployment runtimes, independently of the build host.
 */
import * as BundleFile from "./internal/BundleFile";
import * as Source from "@confect/compiler/Source";
import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import type * as Project from "@confect/compiler/Project";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as DefinitionGraph from "./internal/DefinitionGraph";
import * as DeploymentOptions from "./internal/DeploymentOptions";
import * as EntryBatch from "./internal/EntryBatch";
import * as ExternalPackage from "./internal/ExternalPackage";
import * as ModuleBundle from "./internal/ModuleBundle";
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
export {
  type Diagnostic,
  type Module,
  ModuleBuildError,
  BundlerError,
  MissingOutputFileError,
  UnsupportedOutputError,
  MissingBundledImportError,
} from "./internal/ModuleBundle";

/**
 * An isolate configuration module and the logical component paths it imports. A
 * component used under two different names has one dependency path.
 *
 * @category Models
 */
export interface Definition extends BundleFile.BundleFile {
  readonly dependencies: ReadonlyArray<DefinitionGraph.DefinitionPath>;
  readonly mounts: ReadonlyArray<DefinitionGraph.Mount>;
}

/**
 * The root app's configuration and compiled modules, including generated
 * entries, handwritten functions, schema, auth and shared chunks.
 *
 * @category Models
 */
export interface Root {
  readonly definition: Definition;
  readonly modules: ReadonlyArray<ModuleBundle.Module>;
}

/**
 * A child component's definition, isolate functions, chunks and optional
 * schema. `definitionPath` identifies the definition, not a mount name or an
 * absolute installation path.
 *
 * @category Models
 */
export interface Component {
  readonly definitionPath: DefinitionGraph.DefinitionPath;
  readonly definition: Definition;
  readonly modules: ReadonlyArray<ModuleBundle.Module>;
}

class ProjectBundleProto {
  readonly #helperOutputs: Pick<
    ConvexApp.ConvexApp,
    "outputDirectories" | "helperModules"
  >;

  constructor({ outputDirectories, helperModules }: ConvexApp.ConvexApp) {
    this.#helperOutputs = { outputDirectories, helperModules };
  }

  /**
   * @internal
   */
  get helperOutputs() {
    return this.#helperOutputs;
  }
}

/**
 * A complete local build. `root` contains the app and `components` contains
 * each child definition once, including transitive dependencies. Each parent's
 * definition retains the code that assigns mount names and arguments.
 *
 * **Details**
 *
 * `options` and `warnings` apply to the entire build. `dependencyPaths` lists
 * absolute local inputs to watch, including files selected only by deployment
 * conditions. These are distinct from a definition's logical `dependencies` and
 * a module's imports.
 *
 * @category Models
 */
export interface ProjectBundle extends ProjectBundleProto {
  readonly root: Root;
  readonly components: ReadonlyArray<Component>;
  readonly options: DeploymentOptions.Options;
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
  readonly warnings: ReadonlyArray<ModuleBundle.Diagnostic>;
}

/**
 * Failures while loading and planning a project, checking file ownership,
 * resolving components or building modules.
 *
 * @category Errors
 */
export type BuildError =
  | ConfectApp.LoadError
  | DeploymentOptions.DeploymentConfigurationError
  | ExternalPackage.ExternalManifestError
  | ConvexApp.PlanningError
  | ConvexModules.WriteError
  | ModuleBundle.ModuleBuildError
  | ModuleBundle.BundlerError
  | EntryBatch.EntryPointError
  | EntryBatch.EntryExportsError
  | EntryBatch.UnexpectedChunkError
  | ModuleBundle.MissingOutputFileError
  | ModuleBundle.UnsupportedOutputError
  | ModuleBundle.MissingBundledImportError
  | NativeModules.UnsupportedEntryError
  | NativeModules.IsolateRequiredError
  | DefinitionGraph.DefinitionOriginError
  | DefinitionGraph.DefinitionCollisionError
  | DefinitionGraph.DefinitionImportError
  | DefinitionGraph.DefinitionCycleError;

const buildComponent = Effect.fn("ProjectBundle.buildComponent")(function* (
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
  const configuration = yield* ModuleBundle.fromEntryBatch(
    {
      ...nativeModules,
      physicalPath: (filePath) => Source.FileSystemPath.make(filePath),
      functionsDirectory: definitionSource.functionsDirectory,
      plugins: () => [nativeModules.sdkPlugin, definitionGraph.plugin],
    },
    EntryBatch.definition(definitionSource.absoluteFilePath),
  );
  const definitionModule = yield* configuration.definition.pipe(
    Effect.fromOption,
    Effect.mapError(() =>
      ModuleBundle.MissingOutputFileError.make({
        path: BundleFile.ModulePath.make("convex.config.js"),
      }),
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
    (batch) => ModuleBundle.fromEntryBatch(nativeModules, batch),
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
 * **Gotchas**
 *
 * Runs trusted project code. This is not a portable artifact, a deployment
 * operation or a generator for SDK types. Only the root app can use Node.
 *
 * **Example** (Inspect root modules and component mounts)
 *
 * ```ts
 * import { ProjectBundle } from "@confect/bundle";
 * import { Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const inspect = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const projectBundle = yield* ProjectBundle.fromProject(project);
 *   return {
 *     modules: projectBundle.root.modules.map(({ path, runtime }) => ({
 *       path,
 *       runtime,
 *     })),
 *     mounts: projectBundle.root.definition.mounts,
 *     components: projectBundle.components.map(
 *       ({ definitionPath }) => definitionPath,
 *     ),
 *   };
 * });
 * ```
 *
 * @category Constructors
 */
export const fromProject: (
  project: Project.Project,
) => Effect.Effect<
  ProjectBundle,
  BuildError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("ProjectBundle.fromProject")(function* (project) {
  const dependencies = yield* Queue.unbounded<Source.FileSystemPath>();
  const observeDependency = (absoluteFilePath: string) => {
    Queue.offerUnsafe(
      dependencies,
      Source.FileSystemPath.make(absoluteFilePath),
    );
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
  return Object.assign(new ProjectBundleProto(convexApp), {
    options: { ...settings, externalPackages },
    root: {
      definition: root.component.definition,
      modules: root.component.modules,
    },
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
});
