import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Project from "../Project";
import type * as Source from "../Source";
import * as ComponentMounts from "./ComponentMounts";
import * as Evaluation from "./Evaluation";
import * as HelperModules from "./HelperModules";
import * as ModuleGraph from "./ModuleGraph";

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
    tableNames: Schema.NonEmptyArray(Schema.String),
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
  readonly absoluteFilePath: string;
  readonly logicalModulePath: string;
  readonly sourceText: string;
  /**
   * @internal
   */
  readonly runtimeApplicationImports?: ReadonlyArray<Source.Inspectable>;
}

/**
 * A direct child component mounted by the root application.
 *
 * @category Models
 */
export interface ComponentMount {
  readonly name: string;
  readonly componentDefinitionPath: string;
}

class BootstrapProto {
  declare private readonly bootstrappedProject: void;
}

interface Bootstrap extends BootstrapProto {
  readonly project: Project.Project;
  readonly componentMounts: ReadonlyArray<ComponentMount>;
  readonly helperModules: ReadonlyArray<HelperModule>;
  readonly dependencyPaths: ReadonlyArray<string>;
}

/**
 * @internal
 */
export const fromProject = Effect.fn("Bootstrap.fromProject")(function* (
  project: Project.Project,
) {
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
  const graph = yield* ModuleGraph.fromSources(
    project,
    applicationDefinitionSource === undefined
      ? []
      : [applicationDefinitionSource],
    {},
  );
  const typeSpecifierByComponentDefinitionPath = Record.fromEntries(
    Array.map(
      graph.componentOrigins,
      ({ componentDefinitionPath, typeSpecifier }) =>
        [componentDefinitionPath, typeSpecifier] as const,
    ),
  );
  const mounts =
    applicationDefinitionSource === undefined
      ? []
      : yield* Evaluation.exchange(
          { _tag: "Application", applicationDefinitionSource },
          graph,
          [applicationDefinitionSource.absoluteFilePath],
        ).pipe(
          Effect.flatMap((message) =>
            ComponentMounts.fromWorkerMessage(
              applicationDefinitionSource,
              Record.keys(typeSpecifierByComponentDefinitionPath),
              message,
            ),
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
    helperModules: modules,
    dependencyPaths: graph.dependencyPaths,
  });
});

/**
 * @internal
 */
export const evaluate = Effect.fn("Bootstrap.evaluate")(function* ({
  project,
  helperModules,
  dependencyPaths,
}: Bootstrap) {
  const helperSources = Record.fromEntries(
    Array.map(
      helperModules,
      ({ absoluteFilePath, sourceText }) =>
        [absoluteFilePath, sourceText] as const,
    ),
  );
  const inspectableSources = [
    ...Project.tableSources(project),
    ...Project.groupSpecSources(project),
  ];
  const groupImpls = Array.map(project.groups, ({ groupImpl }) => groupImpl);
  const graph = yield* ModuleGraph.fromSources(
    project,
    [...inspectableSources, ...groupImpls, ...project.optionalEntrySources],
    helperSources,
    true,
  );
  const evaluation = yield* Evaluation.validate(project, graph);

  return {
    evaluation,
    runtimeImports: graph.runtimeImports,
    dependencyPaths: [
      ...project.dependencyPaths,
      ...dependencyPaths,
      ...graph.dependencyPaths,
      ...Array.filter(
        evaluation.dependencyPaths,
        (filePath) => !Record.has(graph.helpers, filePath),
      ),
    ],
  };
});
