/**
 * Loads the declarations and source references of a trusted Confect app. This
 * is the part of compilation that needs a filesystem and a worker.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equivalence from "effect/Equivalence";
import * as FileSystem from "effect/FileSystem";
import * as Filter from "effect/Filter";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as Bootstrap from "./internal/Bootstrap";
import type * as ComponentMounts from "./internal/ComponentMounts";
import type * as ConfigImport from "./internal/ConfigImport";
import type * as Evaluation from "./internal/Evaluation";
import type * as ModuleImport from "./internal/ModuleImport";
import * as ModuleGraph from "./internal/ModuleGraph";
import * as WatchBatch from "./internal/WatchBatch";
import type * as Validation from "./internal/Validation";
import type * as Project from "./Project";
import * as Source from "./Source";
import type * as RuntimeImports from "./internal/RuntimeImports";

export {
  type HelperModule,
  type ComponentMount,
  DuplicateDocumentAliasError,
} from "./internal/Bootstrap";
export { ApplicationDefinitionError } from "./internal/ComponentMounts";
export {
  InaccessibleComponentError,
  UnrecognizedComponentImportError,
} from "./internal/ConfigImport";
export type { NodeRequirement } from "./internal/RuntimeImports";
export {
  analyzeSourceText,
  isError as isImportError,
} from "./internal/ModuleImport";
export {
  InvalidExportError,
  ImportError,
  WorkerError,
  WorkerExitError,
  InvalidResponseError,
} from "./internal/Evaluation";
export {
  CommonJsError,
  ComputedImportError,
  StaticImportRequiredError,
  HelperPathError,
  PackageBoundaryError,
} from "./internal/ModuleImport";
export {
  nodeRequirementFromAnalysis,
  ModuleReadError,
  ImportElisionConflictError,
  UnsupportedJsxError,
  UnresolvedImportError,
  MissingSdkError,
  UnsupportedSdkImportError,
  MissingSdkExportError,
  ServerImportError,
  MissingHelperExportError,
  MissingSpecImportError,
  MissingDefaultExportError,
} from "./internal/ModuleGraph";
export {
  RefsLoadError,
  InvalidMiddlewareError,
  ImplLoadError,
  InvalidImplError,
  AsyncRegistrationError,
  RegistrationError,
} from "./internal/Validation";

type SpecDeclaration = Extract<Evaluation.Declaration, { role: "spec" }>;

/**
 * A paired Spec and Impl with its checked runtime and function declarations.
 *
 * @category Models
 */
export type Group = Pick<
  Project.Group,
  "groupName" | "groupSpec" | "groupImpl"
> &
  {
    [Runtime in SpecDeclaration["runtime"]]: Pick<
      Extract<SpecDeclaration, { runtime: Runtime }>,
      "runtime" | "reuseContext" | "middlewareKeys" | "functionDeclarations"
    >;
  }[SpecDeclaration["runtime"]];

const groupFromDeclaration = (
  { groupName, groupSpec, groupImpl }: Project.Group,
  { role: _role, logicalModulePath: _path, ...contract }: SpecDeclaration,
): Group => ({ groupName, groupSpec, groupImpl, ...contract });

type EntrySource = typeof Source.Entry.Type;
type OptionalEntryModuleSource = Extract<
  EntrySource,
  { role: "auth" | "http" | "crons" }
>;

/**
 * A nested component definition and the first group whose planned entry point
 * would fall under that component.
 *
 * @category Models
 */
export interface ComponentBoundary {
  readonly groupSpec: typeof Source.Spec.Type;
  readonly componentDefinitionPath: Source.FileSystemPath;
}

class ConfectAppProto {
  declare protected readonly validatedConfectApp: void;
}

/**
 * A validated application in declaration order. Each group pairs a Spec and its
 * finalized Impl with the runtime, middleware keys and functions observed in
 * the worker. Tables, providers and entries retain default export origins, not
 * evaluated schemas, layers or handlers.
 *
 * `helperModules` are the bootstrap sources used during validation.
 * `dependencyPaths` includes possible component boundaries to watch, even when
 * those files do not yet exist.
 *
 * @category Models
 */
export interface ConfectApp extends ConfectAppProto {
  readonly packageRoot: Source.PackageRoot;
  readonly confectDirectory: Source.ConfectDirectory;
  readonly functionsDirectory: Source.FunctionsDirectory;
  readonly physicalFunctionsDirectory: Source.FunctionsDirectory;
  readonly physicalConfectDirectory: Source.ConfectDirectory;
  readonly tables: ReadonlyArray<Project.Table>;
  readonly groups: ReadonlyArray<Group>;
  readonly optionalEntryModuleSources: ReadonlyArray<OptionalEntryModuleSource>;
  readonly dependencyProviders: ReadonlyArray<
    Exclude<EntrySource, OptionalEntryModuleSource>
  >;
  readonly applicationDefinitionSource: Project.Project["applicationDefinitionSource"];
  readonly componentMounts: ReadonlyArray<Bootstrap.ComponentMount>;
  readonly componentBoundaries: ReadonlyArray<ComponentBoundary>;
  readonly helperModules: ReadonlyArray<Bootstrap.HelperModule>;
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
  /**
   * @internal
   */
  readonly path: Path.Path;
  /**
   * @internal
   */
  readonly runtimeImports: RuntimeImports.RuntimeImports;
  /**
   * @internal
   */
  readonly applicationDefinitionDependencyPaths: ReadonlyArray<Source.FileSystemPath>;
  /**
   * @internal
   */
  readonly definitionModules: Bootstrap.Bootstrap<Project.Project>["definitionModules"];
  /**
   * @internal
   */
  readonly conventionalConfig: Bootstrap.Bootstrap<Project.Project>["conventionalConfig"];
  /**
   * @internal
   */
  readonly childDefinitions: Bootstrap.Bootstrap<Project.Project>["childDefinitions"];
}

/**
 * Errors from bootstrapping helpers, validating the application or checking the
 * filesystem for nested component definitions.
 *
 * @category Errors
 */
export type LoadError =
  | Bootstrap.DuplicateDocumentAliasError
  | ComponentMounts.ApplicationDefinitionError
  | ConfigImport.InaccessibleComponentError
  | ConfigImport.UnrecognizedComponentImportError
  | Evaluation.InvalidExportError
  | Evaluation.ImportError
  | Evaluation.WorkerError
  | Evaluation.WorkerExitError
  | Evaluation.InvalidResponseError
  | ModuleImport.CommonJsError
  | ModuleImport.ComputedImportError
  | ModuleImport.StaticImportRequiredError
  | ModuleImport.HelperPathError
  | ModuleImport.PackageBoundaryError
  | ModuleGraph.ModuleReadError
  | ModuleGraph.ImportElisionConflictError
  | ModuleGraph.UnsupportedJsxError
  | ModuleGraph.UnresolvedImportError
  | ModuleGraph.MissingSdkError
  | ModuleGraph.UnsupportedSdkImportError
  | ModuleGraph.MissingSdkExportError
  | ModuleGraph.ServerImportError
  | ModuleGraph.MissingHelperExportError
  | ModuleGraph.MissingSpecImportError
  | ModuleGraph.MissingDefaultExportError
  | Validation.RefsLoadError
  | Validation.InvalidMiddlewareError
  | Validation.ImplLoadError
  | Validation.InvalidImplError
  | Validation.AsyncRegistrationError
  | Validation.RegistrationError;

const componentBoundaryCandidates = (
  path: Path.Path,
  functionsDirectory: Source.FunctionsDirectory,
  groups: ReadonlyArray<Group>,
) =>
  Array.dedupeWith(
    Array.flatMap(groups, ({ groupSpec, groupName, functionDeclarations }) => {
      if (functionDeclarations.length === 0) {
        return [];
      }
      const segments = Array.initNonEmpty(String.split(groupName, "/"));
      return Array.flatMap(segments, (_, index) =>
        Array.map(["convex.config.ts", "convex.config.js"], (fileName) => ({
          groupSpec,
          componentDefinitionPath: Source.FileSystemPath.make(
            path.join(
              functionsDirectory,
              ...Array.take(segments, index + 1),
              fileName,
            ),
          ),
        })),
      );
    }),
    Equivalence.mapInput(
      Equivalence.String,
      (boundary: ComponentBoundary) => boundary.componentDefinitionPath,
    ),
  );

/**
 * @internal
 */
export const virtualSdk = Bootstrap.virtualSdk;

/**
 * Bootstraps the project's helpers in memory, validates declarations against
 * them and records nested component boundaries.
 *
 * **Example** (List editor helpers without planning deployment modules)
 *
 * ```ts
 * import { ConfectApp, Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const editorSources = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const confectApp = yield* ConfectApp.fromProject(project);
 *   return confectApp.helperModules;
 * });
 * ```
 *
 * **Gotchas**
 *
 * Runs trusted application code in a worker, including app configuration and
 * synchronous Impl registration. Both Node.js and Bun evaluate JavaScript
 * transformed from application TypeScript by Amaro. `confect/app.ts` uses the
 * Convex isolate's package conditions and browser remaps. Other declarations
 * use host-specific package conditions. A worker is not a sandbox.
 *
 * Handlers, invocation-time dependencies and schema thunks are not run. This
 * operation does not typecheck or write files. Runtime imports of the Convex
 * SDK require an existing SDK. Define mounts in `confect/app.ts` or in the
 * configured functions directory's `convex.config.ts`.
 *
 * @category Constructors
 */
export const fromProject: (
  project: Project.Project,
) => Effect.Effect<ConfectApp, LoadError, FileSystem.FileSystem | Path.Path> = (
  project,
) => loadProject(project, "Conventional");

/**
 * @internal
 */
export const fromProjectForBundle: typeof fromProject = (project) =>
  loadProject(project, "Bundle");

const loadProject = Effect.fn("ConfectApp.fromProject")(function* (
  project: Project.Project,
  target: typeof Bootstrap.Target.Type,
) {
  const bootstrap = yield* Bootstrap.fromProject(project, target);
  const batch = yield* WatchBatch.current;
  if (batch !== undefined) {
    yield* batch.recordBootstrap(bootstrap);
  }
  const { evaluation, validationGroups, graph, dependencyPaths } =
    yield* Bootstrap.evaluate(bootstrap);
  const validatedGroups = Array.zipWith(
    validationGroups,
    Array.filter(
      evaluation.declarations,
      (declaration) => declaration.role === "spec",
    ),
    groupFromDeclaration,
  );
  const groupsByName = Record.fromIterableBy(
    [...(batch?.revision?.confectApp.groups ?? []), ...validatedGroups],
    (group) => group.groupName,
  );
  const groups = Array.map(
    project.groups,
    ({ groupName }) => groupsByName[groupName],
  );
  const [optionalEntryModuleSources, dependencyProviders] = Array.partition(
    project.optionalEntrySources,
    Filter.fromPredicate(
      (source: EntrySource) =>
        source.role === "auth" ||
        source.role === "http" ||
        source.role === "crons",
    ),
  );
  const deployment = yield* ModuleGraph.deploymentImports(
    project,
    { groups, optionalEntryModuleSources, dependencyProviders },
    graph,
  );
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const candidates = componentBoundaryCandidates(
    path,
    project.functionsDirectory,
    groups,
  );
  const componentBoundaries = yield* Effect.filter(
    candidates,
    ({ componentDefinitionPath }) =>
      (batch?.inputs.observeFile(componentDefinitionPath) ?? Effect.void).pipe(
        Effect.andThen(fileSystem.exists(componentDefinitionPath)),
        Effect.mapError((cause) =>
          ModuleGraph.ModuleReadError.make({
            absoluteFilePath: componentDefinitionPath,
            cause: cause.message,
          }),
        ),
      ),
  );
  return Object.assign(new ConfectAppProto(), {
    path,
    packageRoot: project.packageRoot,
    confectDirectory: project.confectDirectory,
    functionsDirectory: project.functionsDirectory,
    physicalFunctionsDirectory: project.physicalFunctionsDirectory,
    physicalConfectDirectory: project.physicalConfectDirectory,
    tables: project.tables,
    groups,
    optionalEntryModuleSources,
    dependencyProviders,
    applicationDefinitionSource: project.applicationDefinitionSource,
    componentMounts: bootstrap.componentMounts,
    applicationDefinitionDependencyPaths: bootstrap.dependencyPaths,
    definitionModules: bootstrap.definitionModules,
    conventionalConfig: bootstrap.conventionalConfig,
    childDefinitions: bootstrap.childDefinitions,
    componentBoundaries,
    helperModules: bootstrap.helperModules,
    runtimeImports: deployment.runtimeImports,
    dependencyPaths: Array.sort(
      Array.dedupe([
        ...dependencyPaths,
        ...deployment.dependencyPaths,
        ...Array.map(
          candidates,
          ({ componentDefinitionPath }) => componentDefinitionPath,
        ),
      ]),
      String.Order,
    ),
  });
});
