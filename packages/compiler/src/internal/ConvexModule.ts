import * as Array from "effect/Array";
import * as String from "effect/String";
import type * as ConfectApp from "../ConfectApp";

type OptionalEntryModuleSource =
  ConfectApp.ConfectApp["optionalEntryModuleSources"][number];
type Provider = ConfectApp.ConfectApp["dependencyProviders"][number];
type NodeProvider = Extract<
  Provider,
  { role: "dependencies" | "dependencies.nodeAction" }
>;
type IsolateProvider = Exclude<Provider, { role: "dependencies.nodeAction" }>;

/**
 * @internal
 */
export type OutputDirectories = Pick<
  ConfectApp.ConfectApp,
  | "packageRoot"
  | "confectDirectory"
  | "functionsDirectory"
  | "physicalConfectDirectory"
  | "physicalFunctionsDirectory"
>;

/**
 * The absolute and package-relative paths of a generated module. Planning
 * records these paths without writing the file or rendering its imports.
 *
 * @category Models
 */
export interface FileOrigin {
  readonly absoluteFilePath: string;
  readonly logicalModulePath: string;
}
type Table = ConfectApp.ConfectApp["tables"][number] & {
  readonly handle: FileOrigin;
};
type IsolateFunction = Extract<
  ConfectApp.Group,
  { runtime: "Convex" }
>["functionDeclarations"][number];

const isolateFunction = (declaration: IsolateFunction) =>
  declaration.functionProvenance === "Convex"
    ? ({
        ...declaration,
        functionProvenance: declaration.functionProvenance,
        registration: "native",
      } as const)
    : ({
        ...declaration,
        functionProvenance: declaration.functionProvenance,
        registration: "forward",
      } as const);

type GroupContract = Pick<
  ConfectApp.Group,
  "groupName" | "groupSpec" | "groupImpl" | "middlewareKeys"
> &
  (
    | {
        readonly runtime: "Convex";
        readonly reuseContext: boolean;
        readonly functionDeclarations: Array.NonEmptyReadonlyArray<
          ReturnType<typeof isolateFunction>
        >;
        readonly dependencyProviders: ReadonlyArray<IsolateProvider>;
        readonly tableNamesModule: FileOrigin | undefined;
      }
    | {
        readonly runtime: "Node";
        readonly reuseContext: false;
        readonly functionDeclarations: Array.NonEmptyReadonlyArray<
          Extract<
            ConfectApp.Group,
            { runtime: "Node" }
          >["functionDeclarations"][number]
        >;
        readonly dependencyProviders: ReadonlyArray<NodeProvider>;
      }
  );

type OptionalEntryModule = {
  [Role in OptionalEntryModuleSource["role"]]: {
    readonly role: Role;
    readonly source: Extract<OptionalEntryModuleSource, { role: Role }>;
  };
}[OptionalEntryModuleSource["role"]];

class ConvexModuleProto {
  declare private readonly plannedModule: void;
  readonly component = "root";
}

/**
 * The owning component and paths of a checked module, shared across all module
 * roles. A file path alone does not identify a planned module.
 *
 * @category Models
 */
export interface ModuleOrigin extends ConvexModuleProto, FileOrigin {}

/**
 * A planned module owned by the root component. `logicalModulePath` is relative
 * to the package root. `schema`, `auth`, `http`, `crons` and `functions` are
 * Convex entry points. `convexSchema` describes the table handles used to
 * construct the schema; `registration` describes one nonempty group's handlers,
 * providers and table needs.
 *
 * A `functions` entry exports its registry's functions under their original
 * names. The shared group contract records each function's visibility, kind,
 * origin and middleware, even before a TypeScript module exists.
 *
 * @category Models
 */
export type ConvexModule = ModuleOrigin & ModuleContract;

type ModuleContract =
  | ({
      readonly runtime: "Convex";
      readonly exportNames: readonly ["default"];
    } & (
      | {
          readonly role: "convexSchema";
          readonly tables: ReadonlyArray<Table>;
        }
      | { readonly role: "schema"; readonly definition: FileOrigin }
      | OptionalEntryModule
    ))
  | (GroupContract &
      (
        | {
            readonly role: "registration";
            readonly exportNames: readonly ["default"];
          }
        | {
            readonly role: "functions";
            readonly registry: FileOrigin;
            readonly exportNames: Array.NonEmptyReadonlyArray<string>;
          }
      ));

const make = (file: FileOrigin, contract: ModuleContract): ConvexModule =>
  Object.assign(new ConvexModuleProto(), file, contract);

const fileOrigin = (
  { path, packageRoot }: ConfectApp.ConfectApp,
  absoluteFilePath: string,
) => ({
  absoluteFilePath,
  logicalModulePath: Array.join(
    String.split(path.relative(packageRoot, absoluteFilePath), path.sep),
    "/",
  ),
});

const generatedFile = (app: ConfectApp.ConfectApp, fileName: string) =>
  fileOrigin(app, app.path.join(app.confectDirectory, "_generated", fileName));

const entryFile = (app: ConfectApp.ConfectApp, fileName: string) =>
  fileOrigin(app, app.path.join(app.functionsDirectory, fileName));

const isolateDefault = {
  runtime: "Convex",
  exportNames: ["default"],
} as const;

/**
 * @internal
 */
export const schemaModules = (
  app: ConfectApp.ConfectApp,
): ReadonlyArray<ConvexModule> => {
  const definition = generatedFile(app, "convexSchema.ts");
  const tables = Array.map(app.tables, (table) => ({
    ...table,
    handle: generatedFile(app, `tables/${table.tableName}.ts`),
  }));
  return [
    make(definition, { ...isolateDefault, role: "convexSchema", tables }),
    make(entryFile(app, "schema.ts"), {
      ...isolateDefault,
      role: "schema",
      definition,
    }),
  ];
};

/**
 * @internal
 */
export const optionalEntryModules = (
  app: ConfectApp.ConfectApp,
): ReadonlyArray<ConvexModule> =>
  Array.map(app.optionalEntryModuleSources, (source): ConvexModule => {
    const file = entryFile(
      app,
      source.role === "auth" ? "auth.config.ts" : `${source.role}.ts`,
    );
    switch (source.role) {
      case "auth":
        return make(file, { ...isolateDefault, role: source.role, source });
      case "http":
        return make(file, { ...isolateDefault, role: source.role, source });
      case "crons":
        return make(file, { ...isolateDefault, role: source.role, source });
    }
  });

const groupContract = (
  app: ConfectApp.ConfectApp,
  group: ConfectApp.Group,
): GroupContract | undefined => {
  if (group.runtime === "Node") {
    const { functionDeclarations } = group;
    if (!Array.isReadonlyArrayNonEmpty(functionDeclarations)) {
      return undefined;
    }
    return {
      ...group,
      functionDeclarations,
      dependencyProviders: Array.filter(
        app.dependencyProviders,
        (source) =>
          source.role === "dependencies" ||
          source.role === "dependencies.nodeAction",
      ),
    };
  }
  const { functionDeclarations } = group;
  if (!Array.isReadonlyArrayNonEmpty(functionDeclarations)) {
    return undefined;
  }
  const needsTableNames = Array.some(
    functionDeclarations,
    ({ functionType, functionProvenance }) =>
      functionType !== "action" && functionProvenance === "Confect",
  );
  return {
    ...group,
    functionDeclarations: Array.map(functionDeclarations, isolateFunction),
    dependencyProviders: Array.filter(
      app.dependencyProviders,
      (source): source is IsolateProvider =>
        source.role === "dependencies" ||
        (source.role !== "dependencies.nodeAction" &&
          Array.some(
            functionDeclarations,
            ({ functionType }) =>
              source.role === `dependencies.${functionType}`,
          )),
    ),
    tableNamesModule: needsTableNames
      ? generatedFile(app, "tableNames.ts")
      : undefined,
  };
};

/**
 * @internal
 */
export const groupModules = (
  app: ConfectApp.ConfectApp,
  group: ConfectApp.Group,
): ReadonlyArray<ConvexModule> => {
  const contract = groupContract(app, group);
  if (contract === undefined) {
    return [];
  }
  const registry = generatedFile(
    app,
    `registeredFunctions/${group.groupName}.ts`,
  );
  const functionNames = Array.map(
    contract.functionDeclarations,
    ({ functionName }) => functionName,
  );
  return [
    make(registry, {
      ...contract,
      role: "registration",
      exportNames: ["default"],
    }),
    make(entryFile(app, `${group.groupName}.ts`), {
      ...contract,
      role: "functions",
      registry,
      exportNames: contract.reuseContext
        ? ["experimental_reuseContext", ...functionNames]
        : functionNames,
    }),
  ];
};

/**
 * @internal
 */
export const isolateRootPaths = (
  module: ConvexModule,
): ReadonlyArray<string> => {
  if (module.runtime === "Node") {
    return [];
  }
  switch (module.role) {
    case "convexSchema":
      return Array.map(
        module.tables,
        ({ tableSource }) => tableSource.absoluteFilePath,
      );
    case "auth":
    case "http":
    case "crons":
      return [module.source.absoluteFilePath];
    case "registration":
      return [
        module.groupImpl.absoluteFilePath,
        ...Array.map(
          module.dependencyProviders,
          (provider) => provider.absoluteFilePath,
        ),
      ];
    case "schema":
    case "functions":
      return [];
  }
};
