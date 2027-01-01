import * as Source from "../Source.ts";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as ModuleGraph from "./ModuleGraph";
import type * as WatchBatch from "./WatchBatch";

const UnrecognizedComponentImportErrorTypeId =
  "~@confect/compiler/ConfectApp/UnrecognizedComponentImportError";

/**
 * The checked child is imported through a name the Convex CLI does not
 * recognize as a component reference. Use a relative or package path or a
 * TypeScript alias that ends in `/convex.config`.
 *
 * @category Errors
 */
export class UnrecognizedComponentImportError extends Schema.TaggedError<UnrecognizedComponentImportError>()(
  "UnrecognizedComponentImportError",
  {
    importerFilePath: Source.FileSystemPath,
    moduleSpecifier: Source.ModuleSpecifier,
    componentDefinitionPath: Source.FileSystemPath,
  },
) {
  readonly [UnrecognizedComponentImportErrorTypeId] =
    UnrecognizedComponentImportErrorTypeId;
  static is(value: unknown): value is UnrecognizedComponentImportError {
    return Predicate.hasProperty(value, UnrecognizedComponentImportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}: The Convex CLI cannot identify ${this.moduleSpecifier} as a child component. Import ${this.componentDefinitionPath} through a path or alias ending in /convex.config.`;
  }
}

const InaccessibleComponentErrorTypeId =
  "~@confect/compiler/ConfectApp/InaccessibleComponentError";

/**
 * A direct child has no checked import that reaches the same definition from
 * the Convex CLI entry. Expose the child through a public package export and
 * use the imported value in `confect/app.ts`.
 *
 * @category Errors
 */
export class InaccessibleComponentError extends Schema.TaggedError<InaccessibleComponentError>()(
  "InaccessibleComponentError",
  {
    importerFilePath: Source.FileSystemPath,
    moduleSpecifier: Source.ModuleSpecifier,
    componentDefinitionPath: Source.FileSystemPath,
    configFilePath: Source.FileSystemPath,
  },
) {
  readonly [InaccessibleComponentErrorTypeId] =
    InaccessibleComponentErrorTypeId;
  static is(value: unknown): value is InaccessibleComponentError {
    return Predicate.hasProperty(value, InaccessibleComponentErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}: ${this.moduleSpecifier} does not reach ${this.componentDefinitionPath} from ${this.configFilePath}. Expose the child through a public /convex.config package export and use its default import in confect/app.ts (for example, void child;).`;
  }
}

/**
 * @internal
 */
export type ConfigImport = Data.TaggedEnum<{
  Local: {
    readonly absoluteFilePath: Source.FileSystemPath;
    readonly urlSuffix: string;
  };
  Package: { readonly moduleSpecifier: Source.ModuleSpecifier };
}>;
const ConfigImport = Data.taggedEnum<ConfigImport>();

interface Candidate {
  readonly importerFilePath: Source.FileSystemPath;
  readonly componentImport: ModuleGraph.ComponentImport;
}

interface Traversal {
  readonly visited: HashSet.HashSet<Source.FileSystemPath>;
  readonly candidates: ReadonlyArray<Candidate>;
}

const directImports = (
  graph: ModuleGraph.ModuleGraph,
  rootFilePath: Source.FileSystemPath,
) => {
  const visit = (
    traversal: Traversal,
    importerFilePath: Source.FileSystemPath,
  ): Traversal => {
    if (HashSet.has(traversal.visited, importerFilePath)) {
      return traversal;
    }
    const module = HashMap.getUnsafe(graph.checkedModules, importerFilePath);
    return Array.reduce(
      module.dependencies,
      {
        ...traversal,
        visited: HashSet.add(traversal.visited, importerFilePath),
      },
      (current, dependency): Traversal => {
        if (dependency._tag === "Source" || dependency._tag === "Sdk") {
          return visit(current, dependency.absoluteFilePath);
        }
        if (dependency._tag !== "Component") {
          return current;
        }
        return {
          ...current,
          candidates: [
            ...current.candidates,
            { importerFilePath, componentImport: dependency },
          ],
        };
      },
    );
  };
  const { candidates } = visit(
    { visited: HashSet.empty(), candidates: [] },
    rootFilePath,
  );
  return Record.values(
    Array.groupBy(
      candidates,
      ({ componentImport }) => componentImport.absoluteFilePath,
    ),
  );
};

/**
 * @internal
 */
export const fromModuleGraph = Effect.fn("ConfigImport.fromModuleGraph")(
  function* (graph: ModuleGraph.ModuleGraph, project: WatchBatch.Declarations) {
    const path = yield* Path.Path;
    const rootFilePath = Source.FileSystemPath.make(
      path.join(project.physicalConfectDirectory, "app.ts"),
    );
    const configFilePath = Source.FileSystemPath.make(
      path.join(project.physicalFunctionsDirectory, "convex.config.ts"),
    );
    return yield* Effect.forEach(
      directImports(graph, rootFilePath),
      (candidates) =>
        Effect.gen(function* () {
          for (const { importerFilePath, componentImport } of candidates) {
            const { moduleSpecifier } = componentImport.moduleImport;
            if (!ModuleGraph.isComponentSpecifier(moduleSpecifier)) {
              return yield* UnrecognizedComponentImportError.make({
                importerFilePath,
                moduleSpecifier,
                componentDefinitionPath: componentImport.absoluteFilePath,
              });
            }
          }
          const selected = yield* Effect.findFirst(
            candidates,
            ({ componentImport }) =>
              ModuleGraph.resolvesFromConfig(
                project,
                graph.runtimeImports,
                configFilePath,
                componentImport,
              ),
          );
          if (Option.isNone(selected)) {
            const [{ importerFilePath, componentImport }] = candidates;
            return yield* InaccessibleComponentError.make({
              importerFilePath,
              moduleSpecifier: componentImport.moduleImport.moduleSpecifier,
              componentDefinitionPath: componentImport.absoluteFilePath,
              configFilePath,
            });
          }
          const {
            absoluteFilePath,
            urlSuffix,
            moduleImport: { moduleSpecifier },
            resolution,
            typeSpecifier,
          } = selected.value.componentImport;
          return {
            componentDefinitionPath: absoluteFilePath,
            typeSpecifier,
            configImport:
              resolution === "package"
                ? ConfigImport.Package({ moduleSpecifier })
                : ConfigImport.Local({ absoluteFilePath, urlSuffix }),
          };
        }),
      { concurrency: 1 },
    );
  },
);
