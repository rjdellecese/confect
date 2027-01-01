import * as Source from "../Source.ts";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as ConfectApp from "../ConfectApp";

/**
 * @internal
 */
export const isAsyncHooks = (moduleSpecifier: string) =>
  /^(?:node:)?async_hooks$/u.test(moduleSpecifier);

const NodeRequirement = Schema.TaggedUnion({
  Directive: {},
  Import: {
    moduleSpecifier: Source.ModuleSpecifier,
    line: Schema.Int,
    column: Schema.Int,
  },
});

/**
 * @internal
 */
export type NodeRequirement = typeof NodeRequirement.Type;

/**
 * @internal
 */
export const packageConditions = ["convex", "module"] as const;

/**
 * @internal
 */
export const nodeEnv = "production";

/**
 * @internal
 */
export const platforms = {
  Convex: "browser",
  Node: "node",
} as const satisfies Record<ConfectApp.Group["runtime"], string>;

/**
 * @internal
 */
export const Resolution = Schema.Literals(["fixed", "package"]);

interface LocalImport {
  readonly resolution: typeof Resolution.Type;
  readonly moduleSpecifier: Source.ModuleSpecifier;
  readonly absoluteFilePath: Source.FileSystemPath;
  readonly urlSuffix: string;
}

type Modules = HashMap.HashMap<
  Source.FileSystemPath,
  {
    readonly nodeRequirement: NodeRequirement | undefined;
    readonly virtual: boolean;
    readonly applicationSourceText: Source.SourceText | undefined;
    readonly localImports: ReadonlyArray<LocalImport>;
  }
>;

interface DeploymentGraph {
  readonly modules: Modules;
  readonly workspacePackageRoots: ReadonlyArray<Source.PackageRoot>;
}

/**
 * @internal
 */
export interface RuntimeImports {
  readonly hasImportCycle: boolean;
  readonly hasIsolateBrowserMap: boolean;
  readonly packageConditions: typeof packageConditions;
  readonly nodeEnv: typeof nodeEnv;
  readonly platforms: typeof platforms;
  readonly packageTargetCandidate: (
    importerFilePath: string,
    moduleSpecifier: string,
    runtime: ConfectApp.Group["runtime"],
    kind: "import" | "require",
  ) => string | undefined;
  readonly pathAliasCandidates: (
    importerFilePath: string,
    moduleSpecifier: string,
  ) => Result.Result<ReadonlyArray<string>, ConfectApp.ModuleReadError>;
  readonly emitOptions: {
    readonly alwaysStrict?: boolean;
    readonly experimentalDecorators?: boolean;
    readonly importsNotUsedAsValues?: "remove" | "preserve" | "error";
    readonly preserveValueImports?: boolean;
    readonly strict?: boolean;
    readonly target?: string;
    readonly useDefineForClassFields?: boolean;
    readonly verbatimModuleSyntax?: boolean;
  };
  readonly physicalPathBySourcePath: Readonly<
    Record<Source.FileSystemPath, Source.FileSystemPath>
  >;
  readonly modules: Modules;
  readonly deploymentGraphs: Readonly<
    Record<ConfectApp.Group["runtime"], DeploymentGraph>
  >;
}

const NodeDependencyErrorTypeId =
  "~@confect/compiler/ConvexApp/NodeDependencyError";
/**
 * An isolate entry reaches a Node directive, a Node-only import, a Node group's
 * Impl or the Node action dependency provider.
 *
 * @category Errors
 */
export class NodeDependencyError extends Schema.TaggedError<NodeDependencyError>()(
  "NodeDependencyError",
  {
    rootFilePath: Source.FileSystemPath,
    absoluteFilePath: Source.FileSystemPath,
    requirement: Schema.Union([
      NodeRequirement,
      Schema.TaggedStruct("NodeSource", {}),
    ]),
  },
) {
  readonly [NodeDependencyErrorTypeId] = NodeDependencyErrorTypeId;
  static is(value: unknown): value is NodeDependencyError {
    return Predicate.hasProperty(value, NodeDependencyErrorTypeId);
  }
  override get message() {
    const moveDependency =
      "Move Node-only dependencies into a Node action or dependencies.nodeAction.ts.";
    const { reason, remedy } = Match.valueTags(this.requirement, {
      Import: ({ line, column, moduleSpecifier }) => ({
        reason: `:${line}:${column}: ${moduleSpecifier}`,
        remedy: isAsyncHooks(moduleSpecifier)
          ? "Use named imports or re-exports of AsyncLocalStorage or AsyncResource. Move other async_hooks APIs into a Node action or dependencies.nodeAction.ts."
          : moveDependency,
      }),
      Directive: () => ({ reason: ': "use node"', remedy: moveDependency }),
      NodeSource: () => ({ reason: "", remedy: moveDependency }),
    });
    return `${this.rootFilePath}: Isolate code reaches ${this.absoluteFilePath}${reason}. ${remedy}`;
  }
}

/**
 * @internal
 */
export const checkIsolate = (
  {
    deploymentGraphs: {
      Convex: { modules },
    },
    physicalPathBySourcePath,
  }: RuntimeImports,
  isolateRootPaths: ReadonlyArray<Source.FileSystemPath>,
  nodeSourcePaths: HashSet.HashSet<Source.FileSystemPath>,
) => {
  const physicalPath = (sourcePath: Source.FileSystemPath) =>
    physicalPathBySourcePath[sourcePath];
  type VisitResult = Result.Result<
    HashSet.HashSet<Source.FileSystemPath>,
    NodeDependencyError
  >;
  const visit = (
    visited: HashSet.HashSet<Source.FileSystemPath>,
    rootFilePath: Source.FileSystemPath,
    absoluteFilePath: Source.FileSystemPath,
  ): VisitResult => {
    if (HashSet.has(visited, absoluteFilePath)) {
      return Result.succeed(visited);
    }
    const module = HashMap.get(modules, absoluteFilePath);
    if (Option.isNone(module)) {
      return Result.succeed(visited);
    }
    const requirement = HashSet.has(nodeSourcePaths, absoluteFilePath)
      ? { _tag: "NodeSource" as const }
      : module.value.nodeRequirement;
    if (requirement !== undefined) {
      return Result.fail(
        NodeDependencyError.make({
          rootFilePath,
          absoluteFilePath,
          requirement,
        }),
      );
    }
    return Array.reduce<LocalImport, VisitResult>(
      module.value.localImports,
      visited.pipe(HashSet.add(absoluteFilePath), Result.succeed),
      (result, { absoluteFilePath: importedFilePath }) =>
        Result.flatMap(result, (visitedPaths) =>
          visit(visitedPaths, rootFilePath, importedFilePath),
        ),
    );
  };
  return Array.reduce<Source.FileSystemPath, VisitResult>(
    isolateRootPaths,
    Result.succeed(HashSet.empty()),
    (result, rootFilePath) =>
      Result.flatMap(result, (visited) =>
        visit(visited, rootFilePath, physicalPath(rootFilePath)),
      ),
  );
};
