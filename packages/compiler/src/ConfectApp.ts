/**
 * Loads the declarations and source references of a trusted Confect app. This
 * is the part of compilation that needs a filesystem and a worker.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Filter from "effect/Filter";
import * as Path from "effect/Path";
import * as String from "effect/String";
import type * as Evaluation from "./Evaluation";
import * as Helpers from "./Helpers";
import type * as Project from "./Project";
import type * as Source from "./Source";
import type * as RuntimeImports from "./internal/RuntimeImports";

type SpecDeclaration = Extract<Evaluation.Declaration, { role: "spec" }>;

const groupFromDeclaration = (
  { groupName, groupSpec, groupImpl }: Project.Project["groups"][number],
  { role: _role, logicalModulePath: _path, ...contract }: SpecDeclaration,
) => ({ groupName, groupSpec, groupImpl, ...contract }) as const;

type Group = ReturnType<typeof groupFromDeclaration>;
type EntrySource = typeof Source.Entry.Type;
type OptionalEntryModuleSource = Extract<
  EntrySource,
  { role: "auth" | "http" | "crons" }
>;

interface ComponentBoundary {
  readonly groupSpec: typeof Source.Spec.Type;
  readonly componentDefinitionPath: string;
}

class ConfectAppProto {
  declare private readonly validatedConfectApp: void;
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
  readonly packageRoot: string;
  readonly confectDirectory: string;
  readonly functionsDirectory: string;
  readonly physicalFunctionsDirectory: string;
  readonly physicalConfectDirectory: string;
  readonly tables: Project.Project["tables"];
  readonly groups: ReadonlyArray<Group>;
  readonly optionalEntryModuleSources: ReadonlyArray<OptionalEntryModuleSource>;
  readonly dependencyProviders: ReadonlyArray<
    Exclude<EntrySource, OptionalEntryModuleSource>
  >;
  readonly applicationDefinitionSource: Project.Project["applicationDefinitionSource"];
  readonly componentMounts: Helpers.Helpers["componentMounts"];
  readonly componentBoundaries: ReadonlyArray<ComponentBoundary>;
  readonly helperModules: Helpers.Helpers["modules"];
  readonly dependencyPaths: ReadonlyArray<string>;
  /**
   * @internal
   */
  readonly path: Path.Path;
  /**
   * @internal
   */
  readonly runtimeImports: RuntimeImports.RuntimeImports;
}

/**
 * Errors from bootstrapping helpers, validating the application or checking the
 * filesystem for nested component definitions.
 *
 * @category Errors
 */
export type LoadError = Helpers.BootstrapError | Helpers.ValidationError;

const componentBoundaryCandidates = (
  path: Path.Path,
  functionsDirectory: string,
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
          componentDefinitionPath: path.join(
            functionsDirectory,
            ...Array.take(segments, index + 1),
            fileName,
          ),
        })),
      );
    }),
    (left: ComponentBoundary, right: ComponentBoundary) =>
      left.componentDefinitionPath === right.componentDefinitionPath,
  );

/**
 * Bootstraps the project's helpers in memory, validates declarations against
 * them and records nested component definitions without loading those files.
 *
 * **Example** (Inspect group contracts before planning Convex modules)
 *
 * ```ts
 * import { ConfectApp, Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const groups = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const app = yield* ConfectApp.fromProject(project);
 *   return app.groups;
 * });
 * ```
 *
 * **Gotchas**
 *
 * Runs trusted application code in a worker, including app configuration and
 * Impl layers. It does not invoke handlers or typecheck. Runtime imports of the
 * Convex SDK still require an existing SDK.
 *
 * @category Constructors
 */
export const fromProject: (
  project: Project.Project,
) => Effect.Effect<ConfectApp, LoadError, FileSystem.FileSystem | Path.Path> =
  Effect.fn("ConfectApp.fromProject")(function* (project: Project.Project) {
    const helpers = yield* Helpers.fromProject(project);
    const validatedHelpers = yield* Helpers.validate(helpers);
    const groups = Array.zipWith(
      project.groups,
      Array.filter(
        validatedHelpers.evaluation.declarations,
        (declaration) => declaration.role === "spec",
      ),
      groupFromDeclaration,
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
        fileSystem.exists(componentDefinitionPath).pipe(
          Effect.mapError((cause) =>
            Helpers.ModuleReadError.make({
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
      componentMounts: helpers.componentMounts,
      componentBoundaries,
      helperModules: helpers.modules,
      runtimeImports: validatedHelpers.runtimeImports,
      dependencyPaths: Array.sort(
        Array.dedupe([
          ...validatedHelpers.dependencyPaths,
          ...Array.map(
            candidates,
            ({ componentDefinitionPath }) => componentDefinitionPath,
          ),
        ]),
        String.Order,
      ),
    });
  });
