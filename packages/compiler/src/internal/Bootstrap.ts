import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Project from "../Project";
import * as Source from "../Source";
import * as ComponentMounts from "./ComponentMounts";
import * as ConfigImport from "./ConfigImport";
import * as Evaluation from "./Evaluation";
import * as HelperModules from "./HelperModules";
import * as ModuleGraph from "./ModuleGraph";
import type * as Overlay from "./Overlay";
import * as WatchBatch from "./WatchBatch";

/**
 * @internal
 */
export const Target = Schema.Literals(["Conventional", "Bundle"]);

/**
 * @internal
 */
export const virtualSdk = {
  api: `import { anyApi, componentsGeneric } from "convex/server";
export const api = anyApi;
export const internal = anyApi;
export const components = componentsGeneric();`,
  server: `export {
  queryGeneric as query,
  mutationGeneric as mutation,
  actionGeneric as action,
  internalQueryGeneric as internalQuery,
  internalMutationGeneric as internalMutation,
  internalActionGeneric as internalAction,
  httpActionGeneric as httpAction,
} from "convex/server";
export const env = process.env;`,
} as const;

const DuplicateDocumentAliasErrorTypeId =
  "~@confect/compiler/ConfectApp/DuplicateDocumentAliasError";
/**
 * Multiple table names would create the same document type in
 * `_generated/docs`.
 *
 * @category Errors
 */
export class DuplicateDocumentAliasError extends Schema.TaggedError<DuplicateDocumentAliasError>()(
  "DuplicateDocumentAliasError",
  {
    documentAlias: Schema.String,
    tableNames: Schema.NonEmptyArray(Source.TableName),
  },
) {
  readonly [DuplicateDocumentAliasErrorTypeId] =
    DuplicateDocumentAliasErrorTypeId;
  static is(value: unknown): value is DuplicateDocumentAliasError {
    return Predicate.hasProperty(value, DuplicateDocumentAliasErrorTypeId);
  }
  override get message() {
    return `${this.documentAlias} would name documents from multiple tables: ${Array.join(this.tableNames, ", ")}`;
  }
}

/**
 * An in-memory TypeScript helper for editors or output consumers. Its logical
 * path is relative to the application package.
 *
 * @category Models
 */
export interface HelperModule {
  readonly absoluteFilePath: Source.FileSystemPath;
  readonly logicalModulePath: Source.LogicalModulePath;
  readonly sourceText: Source.SourceText;
  /**
   * @internal
   */
  readonly runtimeApplicationImports: ReadonlyArray<Source.Inspectable>;
}

/**
 * A direct child component mounted by the root application.
 *
 * @category Models
 */
export interface ComponentMount {
  readonly name: Source.MountName;
  readonly componentDefinitionPath: Source.FileSystemPath;
}

class BootstrapProto {
  declare protected readonly bootstrappedProject: void;
}

/**
 * @internal
 */
export interface DefinitionModule {
  readonly sourceText: Source.SourceText | undefined;
  readonly usesNode: boolean;
  readonly imports: ReadonlyArray<{
    readonly moduleSpecifier: Source.ModuleSpecifier;
    readonly absoluteFilePath: Source.FileSystemPath;
    readonly urlSuffix: string;
    readonly kind: "module" | "component" | "unsupportedComponent";
  }>;
}

const definitionModules = (graph: ModuleGraph.ModuleGraph) =>
  HashMap.map(
    graph.checkedModules,
    ({
      applicationSourceText,
      dependencies,
      nodeRequirement,
    }): DefinitionModule => ({
      sourceText: applicationSourceText,
      usesNode: nodeRequirement !== undefined,
      imports: Array.flatMap(dependencies, (dependency) =>
        dependency._tag === "Component" ||
        dependency._tag === "Source" ||
        dependency._tag === "Sdk"
          ? [
              {
                moduleSpecifier: dependency.moduleImport.moduleSpecifier,
                absoluteFilePath: dependency.absoluteFilePath,
                urlSuffix: dependency.urlSuffix,
                kind:
                  dependency._tag !== "Component"
                    ? "module"
                    : dependency.moduleImport._tag === "Static" &&
                        !dependency.moduleImport.hasNamespace &&
                        dependency.moduleImport.importedNames.length === 1 &&
                        dependency.moduleImport.importedNames[0] === "default"
                      ? "component"
                      : "unsupportedComponent",
              },
            ]
          : [],
      ),
    }),
  );

/**
 * @internal
 */
export interface Bootstrap<
  Inventory extends WatchBatch.Declarations,
> extends BootstrapProto {
  readonly project: Inventory;
  readonly componentMounts: ReadonlyArray<ComponentMount>;
  readonly conventionalConfig:
    | {
        readonly source: typeof Source.ApplicationDefinition.Type;
        readonly childImports: ReadonlyArray<ConfigImport.ConfigImport>;
      }
    | undefined;
  readonly definitionModules: HashMap.HashMap<
    Source.FileSystemPath,
    DefinitionModule
  >;
  readonly childDefinitions: ReadonlyArray<{
    readonly absoluteFilePath: Source.FileSystemPath;
    readonly mounts: ReadonlyArray<ComponentMount>;
  }>;
  readonly helperModules: ReadonlyArray<HelperModule>;
  readonly sdkSources: Overlay.Overlay;
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
}

const onlyValidationInputsChanged = (
  revision: WatchBatch.Revision,
  applicationDefinitionDependencyPaths: ReadonlyArray<string>,
) =>
  Array.every(
    revision.changedPaths,
    (filePath) =>
      HashMap.has(revision.confectApp.runtimeImports.modules, filePath) &&
      !Array.contains(
        revision.confectApp.applicationDefinitionDependencyPaths,
        filePath,
      ) &&
      !Array.contains(applicationDefinitionDependencyPaths, filePath),
  );

/**
 * @internal
 */
export const fromProject = Effect.fn("Bootstrap.fromProject")(function* <
  Inventory extends WatchBatch.Declarations,
>(project: Inventory, target: typeof Target.Type = "Conventional") {
  const path = yield* Path.Path;
  const tablesByDocumentAlias = Array.groupBy(project.tables, ({ tableName }) =>
    HelperModules.documentAlias(tableName),
  );
  for (const [documentAlias, tables] of Record.toEntries(
    tablesByDocumentAlias,
  )) {
    if (tables.length > 1) {
      return yield* DuplicateDocumentAliasError.make({
        documentAlias,
        tableNames: Array.map(tables, ({ tableName }) => tableName),
      });
    }
  }
  const { applicationDefinitionSource } = project;
  const generatedConfigSource =
    target === "Conventional" &&
    applicationDefinitionSource !== undefined &&
    path.dirname(applicationDefinitionSource.absoluteFilePath) ===
      project.confectDirectory
      ? applicationDefinitionSource
      : undefined;
  const sdkDirectory = path.join(
    project.physicalFunctionsDirectory,
    "_generated",
  );
  const sdkSources: Overlay.Overlay =
    target === "Conventional"
      ? {}
      : {
          [path.join(sdkDirectory, "api.js")]: Source.SourceText.make(
            virtualSdk.api,
          ),
          [path.join(sdkDirectory, "server.js")]: Source.SourceText.make(
            virtualSdk.server,
          ),
        };
  const graph = yield* ModuleGraph.fromSources(
    project,
    applicationDefinitionSource === undefined
      ? []
      : [applicationDefinitionSource],
    sdkSources,
    target === "Bundle" || generatedConfigSource !== undefined
      ? ModuleGraph.TraversalTarget.Definitions()
      : ModuleGraph.TraversalTarget.Inspection(),
  );
  const revision = (yield* WatchBatch.current)?.revision;
  const definitionPaths = Array.dedupe(
    Array.map(
      graph.componentOrigins,
      ({ componentDefinitionPath }) => componentDefinitionPath,
    ),
  );
  const loadMounts = Effect.gen(function* () {
    if (applicationDefinitionSource === undefined) {
      return { mounts: [], children: [] };
    }
    if (
      target === "Conventional" &&
      revision !== undefined &&
      revision.confectApp.applicationDefinitionSource?.absoluteFilePath ===
        applicationDefinitionSource.absoluteFilePath &&
      onlyValidationInputsChanged(revision, graph.dependencyPaths)
    ) {
      return { mounts: revision.confectApp.componentMounts, children: [] };
    }
    const request = ComponentMounts.Request.make({
      applicationDefinitionSource,
      childDefinitionPaths: target === "Bundle" ? definitionPaths : [],
    });
    const message = yield* Evaluation.exchange(request, graph, [
      applicationDefinitionSource.absoluteFilePath,
    ]);
    return yield* ComponentMounts.fromWorkerMessage(
      request,
      definitionPaths,
      message,
    );
  });
  const { mounts, children } = yield* loadMounts;
  const conventionalConfig =
    generatedConfigSource !== undefined
      ? {
          source: generatedConfigSource,
          children: yield* ConfigImport.fromModuleGraph(graph, project),
        }
      : undefined;
  const typeSpecifierByComponentDefinitionPath = Record.fromEntries(
    Array.map(
      conventionalConfig?.children ?? graph.componentOrigins,
      ({ componentDefinitionPath, typeSpecifier }) =>
        [componentDefinitionPath, typeSpecifier] as const,
    ),
  );
  const modules = HelperModules.fromProject(
    project,
    path,
    Array.map(mounts, ({ name, componentDefinitionPath }) => ({
      name,
      typeSpecifier:
        typeSpecifierByComponentDefinitionPath[componentDefinitionPath],
    })),
  );

  return Object.assign(new BootstrapProto(), {
    project,
    componentMounts: mounts,
    conventionalConfig:
      conventionalConfig === undefined
        ? undefined
        : {
            source: conventionalConfig.source,
            childImports: Array.map(
              conventionalConfig.children,
              ({ configImport }) => configImport,
            ),
          },
    definitionModules: definitionModules(graph),
    childDefinitions: children,
    helperModules: modules,
    sdkSources,
    dependencyPaths: graph.dependencyPaths,
  }) satisfies Bootstrap<Inventory>;
});

const helperSources = (helperModules: ReadonlyArray<HelperModule>) =>
  Record.fromEntries(
    Array.map(
      helperModules,
      ({ absoluteFilePath, sourceText }) =>
        [absoluteFilePath, sourceText] as const,
    ),
  );

/**
 * @internal
 */
export const inspectDeclarations = Effect.fn("Bootstrap.inspectDeclarations")(
  function* ({
    project,
    helperModules,
    sdkSources,
  }: Bootstrap<WatchBatch.Declarations>) {
    const sources = [
      ...Array.map(project.tables, ({ tableSource }) => tableSource),
      ...Array.map(project.groups, ({ groupSpec }) => groupSpec),
    ];
    if (!Array.isReadonlyArrayNonEmpty(sources)) {
      return;
    }
    const graph = yield* ModuleGraph.fromSources(project, sources, {
      ...helperSources(helperModules),
      ...sdkSources,
    });
    const message = yield* Evaluation.exchange(
      sources,
      graph,
      Evaluation.normalizeDependencyPaths(
        Array.map(sources, ({ absoluteFilePath }) => absoluteFilePath),
      ),
    );
    const inspection = yield* Effect.result(
      Evaluation.fromWorkerMessage(sources, message),
    );
    const batch = yield* WatchBatch.current;
    if (batch !== undefined) {
      const observed = Result.merge(inspection);
      yield* batch.inputs.observeWorkerFiles(
        Array.filter(
          observed.dependencyPaths,
          (filePath) => !Record.has(graph.virtualSources, filePath),
        ),
      );
    }
    yield* Effect.fromResult(inspection);
  },
);

const validationSources = (
  project: Project.Project,
  revision: WatchBatch.Revision | undefined,
  refsFilePath: Source.FileSystemPath,
  applicationDefinitionDependencyPaths: ReadonlyArray<string>,
): Evaluation.ValidationSources => {
  const complete = Evaluation.ValidationSources.Complete({
    groups: project.groups,
    tables: project.tables,
    refsFilePath,
    refsScope: "Application",
  });
  if (revision === undefined) {
    return complete;
  }
  const { modules, physicalPathBySourcePath } =
    revision.confectApp.runtimeImports;
  if (
    revision.changedPaths.length !== 1 ||
    revision.confectApp.groups.length !== project.groups.length ||
    !Array.every(
      project.groups,
      ({ groupSpec }, index) =>
        groupSpec.absoluteFilePath ===
        revision.confectApp.groups[index].groupSpec.absoluteFilePath,
    ) ||
    !onlyValidationInputsChanged(revision, applicationDefinitionDependencyPaths)
  ) {
    return complete;
  }
  const importEdgesByDependencyPath = Array.groupBy(
    Array.flatMap(Array.fromIterable(modules), ([importer, { localImports }]) =>
      Array.map(localImports, ({ absoluteFilePath }) => ({
        importer,
        imported: absoluteFilePath,
      })),
    ),
    ({ imported }) => imported,
  );
  const visit = (
    visited: HashSet.HashSet<Source.FileSystemPath>,
    filePath: Source.FileSystemPath,
  ): HashSet.HashSet<Source.FileSystemPath> => {
    if (HashSet.has(visited, filePath)) {
      return visited;
    }
    return Array.reduce(
      importEdgesByDependencyPath[filePath] ?? [],
      HashSet.add(visited, filePath),
      (paths, { importer }) => visit(paths, importer),
    );
  };
  const affectedPaths = Array.reduce(
    revision.changedPaths,
    HashSet.empty<Source.FileSystemPath>(),
    visit,
  );
  const affected = (source: Source.Source) =>
    HashSet.has(
      affectedPaths,
      physicalPathBySourcePath[source.absoluteFilePath],
    );
  if (Array.some(Project.tableSources(project), affected)) {
    return complete;
  }
  const groups = Array.filter(project.groups, ({ groupImpl }) =>
    affected(groupImpl),
  );
  if (!Array.isArrayNonEmpty(groups)) {
    return complete;
  }
  if (!Array.some(groups, ({ groupSpec }) => affected(groupSpec))) {
    return Evaluation.ValidationSources.AffectedGroups({
      groups,
      tables: [],
      refsFilePath,
      refsScope: "Unchanged",
    });
  }
  const needsApplicationRefs = Array.some(
    groups,
    ({ groupName }) =>
      String.includes(groupName, "/") ||
      Array.some(project.groups, (candidate) =>
        String.startsWith(candidate.groupName, `${groupName}/`),
      ),
  );
  return Evaluation.ValidationSources.AffectedGroups({
    groups,
    tables: [],
    refsFilePath,
    refsScope: needsApplicationRefs ? "Application" : "Group",
  });
};

/**
 * @internal
 */
export const evaluate = Effect.fn("Bootstrap.evaluate")(function* ({
  project,
  helperModules,
  sdkSources,
  dependencyPaths,
}: Bootstrap<Project.Project>) {
  const inspectableSources = [
    ...Project.tableSources(project),
    ...Project.groupSpecSources(project),
  ];
  const groupImpls = Array.map(project.groups, ({ groupImpl }) => groupImpl);
  const graph: ModuleGraph.ModuleGraph = yield* ModuleGraph.fromSources(
    project,
    [...inspectableSources, ...groupImpls, ...project.optionalEntrySources],
    { ...helperSources(helperModules), ...sdkSources },
    ModuleGraph.TraversalTarget.Validation(),
  );
  const batch = yield* WatchBatch.current;
  const selection = validationSources(
    project,
    graph.runtimeImports.hasImportCycle ||
      batch?.revision?.confectApp.runtimeImports.hasImportCycle === true
      ? undefined
      : batch?.revision,
    graph.refsFilePath,
    dependencyPaths,
  );
  const applicationPaths = (paths: ReadonlyArray<Source.FileSystemPath>) =>
    Array.filter(
      paths,
      (filePath) => !Record.has(graph.virtualSources, filePath),
    );
  const evaluation = yield* Evaluation.validate(selection, graph, (paths) =>
    batch === undefined
      ? Effect.void
      : batch.inputs.observeWorkerFiles(applicationPaths(paths)),
  );
  if (
    batch?.revision !== undefined &&
    (selection.refsScope !== "Application" ||
      selection.groups.length < project.groups.length ||
      selection.tables.length < project.tables.length)
  ) {
    yield* batch.inputs.observeWorkerFiles(batch.revision.loaderOnlyPaths);
  }

  return {
    evaluation,
    validationGroups: selection.groups,
    graph,
    dependencyPaths: [
      ...project.dependencyPaths,
      ...dependencyPaths,
      ...graph.dependencyPaths,
      ...applicationPaths(evaluation.dependencyPaths),
    ],
  };
});
