/**
 * Renders Confect's editor and runtime helpers in memory, then checks trusted
 * application modules against those sources without reading a previous build.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Project from "./Project";
import * as ComponentMounts from "./internal/ComponentMounts";
import * as Evaluation from "./internal/Evaluation";
import * as HelperModules from "./internal/HelperModules";
import type * as ModuleImport from "./internal/ModuleImport";
import * as ModuleGraph from "./internal/ModuleGraph";
import type * as RuntimeImports from "./internal/RuntimeImports";
import type * as Validation from "./internal/Validation";

export { ApplicationDefinitionError } from "./internal/ComponentMounts";
export {
  CommonJsError,
  ComputedImportError,
  HelperPathError,
  PackageBoundaryError,
  StaticImportRequiredError,
} from "./internal/ModuleImport";
export {
  ImportElisionConflictError,
  MissingDefaultExportError,
  MissingHelperExportError,
  MissingSdkError,
  MissingSpecImportError,
  ModuleReadError,
  ServerImportError,
  UnresolvedImportError,
  UnsupportedJsxError,
} from "./internal/ModuleGraph";
export {
  AsyncRegistrationError,
  ImplLoadError,
  InvalidImplError,
  InvalidMiddlewareError,
  RefsLoadError,
  RegistrationError,
} from "./internal/Validation";

const DuplicateDocumentAliasErrorTypeId =
  "~@confect/compiler/Helpers/DuplicateDocumentAliasError";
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

class HelpersProto {
  declare private readonly renderedHelpers: void;
}

/**
 * Typed helper sources with their intended file paths. The project and
 * configuration inputs belong to the same render. No files have been written.
 *
 * @category Models
 */
export interface Helpers extends HelpersProto {
  readonly project: Project.Project;
  readonly componentMounts: ReadonlyArray<{
    readonly name: string;
    readonly componentDefinitionPath: string;
  }>;
  readonly modules: ReadonlyArray<{
    readonly absoluteFilePath: string;
    readonly logicalModulePath: string;
    readonly sourceText: string;
  }>;
  readonly dependencyPaths: ReadonlyArray<string>;
}

type ModuleError =
  | ModuleImport.Violation
  | ModuleGraph.ImportElisionConflictError
  | ModuleGraph.UnsupportedJsxError
  | ModuleGraph.ModuleReadError
  | ModuleGraph.UnresolvedImportError
  | ModuleGraph.MissingSdkError
  | ModuleGraph.MissingDefaultExportError
  | ModuleGraph.MissingHelperExportError
  | ModuleGraph.MissingSpecImportError
  | ModuleGraph.ServerImportError;

/**
 * Errors from resolving a Convex app or naming the project's document types.
 *
 * @category Errors
 */
export type BootstrapError =
  | ModuleError
  | DuplicateDocumentAliasError
  | ComponentMounts.ApplicationDefinitionError
  | Evaluation.WorkerError
  | Evaluation.WorkerExitError;

const dependencyPaths = (paths: ReadonlyArray<string>) =>
  Array.sort(Array.dedupe(paths), String.Order);

/**
 * Renders IDs, lazy table handles, direct component references, the nested
 * Spec, function references, service tags and builders for a discovered
 * project. Use {@link validate} to check the application against these
 * helpers.
 *
 * **Gotchas**
 *
 * Runs trusted Convex app configuration in a fresh worker. It does not run
 * Impls, write files, generate Convex SDK modules or package components.
 *
 * @category Constructors
 */
export const fromProject: (
  project: Project.Project,
) => Effect.Effect<Helpers, BootstrapError, FileSystem.FileSystem | Path.Path> =
  Effect.fn("Helpers.fromProject")(function* (project: Project.Project) {
    const path = yield* Path.Path;
    const tablesByDocumentAlias = Array.groupBy(
      project.tables,
      ({ tableName }) => HelperModules.documentAlias(tableName),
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
    return Object.assign(new HelpersProto(), {
      project,
      componentMounts: mounts,
      modules,
      dependencyPaths: dependencyPaths([
        ...project.dependencyPaths,
        ...graph.dependencyPaths,
      ]),
    });
  });

/**
 * The errors from checking application imports, declarations and finalized Impl
 * layers against the generated helpers.
 *
 * @category Errors
 */
export type ValidationError =
  | ModuleError
  | Validation.AsyncRegistrationError
  | Evaluation.InspectionError
  | Validation.ImplLoadError
  | Validation.InvalidImplError
  | Validation.InvalidMiddlewareError
  | Validation.RefsLoadError
  | Validation.RegistrationError;

class ValidatedHelpersProto {
  declare private readonly validatedHelpers: void;
}

/**
 * The validated helpers, declarations and combined watch paths. These describe
 * application validation, not a deployment artifact or a TypeScript typecheck.
 *
 * @category Models
 */
export interface ValidatedHelpers extends ValidatedHelpersProto {
  readonly helpers: Helpers;
  readonly evaluation: Evaluation.Evaluation;
  /**
   * @internal
   */
  readonly runtimeImports: RuntimeImports.RuntimeImports;
  readonly dependencyPaths: ReadonlyArray<string>;
}

/**
 * Checks value imports against the in-memory helpers and validates tables,
 * Specs and finalized Impls in order in a fresh Node.js or Bun worker.
 *
 * **Example** (Check a trusted project without writing helpers)
 *
 * ```ts
 * import { Helpers, Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const validateHelpers = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const helpers = yield* Helpers.fromProject(project);
 *   return yield* Helpers.validate(helpers);
 * });
 * ```
 *
 * **Gotchas**
 *
 * Imports application code and builds group layers, not handlers. Optional
 * entries are checked statically, not invoked. App sources must use ESM.
 * Indirect CommonJS uses may go undetected. Import generated helpers statically
 * by relative path. Lazy handler imports must use literal paths. Runtime
 * imports of the Convex-owned SDK require that SDK to exist; run `convex
 * codegen` first.
 *
 * @category Running
 */
export const validate: (
  helpers: Helpers,
) => Effect.Effect<
  ValidatedHelpers,
  ValidationError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("Helpers.validate")(function* (helpers: Helpers) {
  const { project, modules } = helpers;
  const helperSources = Record.fromEntries(
    Array.map(
      modules,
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
  return Object.assign(new ValidatedHelpersProto(), {
    helpers,
    evaluation,
    runtimeImports: graph.runtimeImports,
    dependencyPaths: dependencyPaths([
      ...helpers.dependencyPaths,
      ...graph.dependencyPaths,
      ...Array.filter(
        evaluation.dependencyPaths,
        (filePath) => !Record.has(graph.helpers, filePath),
      ),
    ]),
  });
});
