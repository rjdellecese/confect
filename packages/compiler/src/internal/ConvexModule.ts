import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as ConfectApp from "../ConfectApp";
import type * as Source from "../Source";
import * as ModulePath from "./ModulePath";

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
type IsolateFunctionDeclaration = Extract<
  ConfectApp.Group,
  { runtime: "Convex" }
>["functionDeclarations"][number];

type IsolateFunction = IsolateFunctionDeclaration &
  (
    | { readonly functionProvenance: "Convex"; readonly registration: "native" }
    | {
        readonly functionProvenance: "Confect";
        readonly registration: "forward";
      }
  );

const isolateFunction = (
  declaration: IsolateFunctionDeclaration,
): IsolateFunction =>
  Match.value(declaration.functionProvenance).pipe(
    Match.withReturnType<IsolateFunction>(),
    Match.when("Convex", (functionProvenance) => ({
      ...declaration,
      functionProvenance,
      registration: "native",
    })),
    Match.when("Confect", (functionProvenance) => ({
      ...declaration,
      functionProvenance,
      registration: "forward",
    })),
    Match.exhaustive,
  );

type GroupContract = Pick<
  ConfectApp.Group,
  "groupName" | "groupSpec" | "groupImpl" | "middlewareKeys"
> &
  (
    | {
        readonly runtime: "Convex";
        readonly reuseContext: boolean;
        readonly functionDeclarations: Array.NonEmptyReadonlyArray<IsolateFunction>;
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

type ChildImport = Data.TaggedEnum<{
  Local: { readonly absoluteFilePath: string; readonly urlSuffix: string };
  Package: { readonly moduleSpecifier: string };
}>;
const ChildImport = Data.taggedEnum<ChildImport>();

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
 * to the package root. `config` exposes `confect/app.ts` and its direct child
 * imports to the Convex CLI. `schema`, `auth`, `http`, `crons` and `functions`
 * are Convex entry points. `convexSchema` describes the table handles used to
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
      | {
          readonly role: "config";
          readonly source: typeof Source.ApplicationDefinition.Type;
          readonly childImports: ReadonlyArray<ChildImport>;
        }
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
  logicalModulePath: ModulePath.relative(path, packageRoot, absoluteFilePath),
});

const generatedFile = (app: ConfectApp.ConfectApp, fileName: string) =>
  fileOrigin(app, app.path.join(app.confectDirectory, "_generated", fileName));

const entryFile = (app: ConfectApp.ConfectApp, fileName: string) =>
  fileOrigin(app, app.path.join(app.functionsDirectory, fileName));

const isolateDefault = {
  runtime: "Convex",
  exportNames: ["default"],
} as const;

interface DefinitionTraversal {
  readonly visited: HashSet.HashSet<string>;
  readonly childImports: ReadonlyArray<ChildImport>;
}

const childImports = (
  { definitionModules, componentMounts }: ConfectApp.ConfectApp,
  rootFilePath: string,
): ReadonlyArray<ChildImport> => {
  const mounted = HashSet.fromIterable(
    Array.map(componentMounts, (mount) => mount.componentDefinitionPath),
  );
  const visit = (
    traversal: DefinitionTraversal,
    filePath: string,
  ): DefinitionTraversal => {
    const definitionModule = HashMap.get(definitionModules, filePath);
    if (Option.isNone(definitionModule)) {
      return traversal;
    }
    return Array.reduce(
      definitionModule.value.imports,
      traversal,
      (current, dependency) => {
        const { absoluteFilePath } = dependency;
        if (HashSet.has(current.visited, absoluteFilePath)) {
          return current;
        }
        const visited = HashSet.add(current.visited, absoluteFilePath);
        if (dependency.kind === "module") {
          return visit({ ...current, visited }, absoluteFilePath);
        }
        if (!HashSet.has(mounted, absoluteFilePath)) {
          return current;
        }
        const child =
          dependency.resolution === "package"
            ? ChildImport.Package({
                moduleSpecifier: dependency.moduleSpecifier,
              })
            : ChildImport.Local({
                absoluteFilePath,
                urlSuffix: dependency.urlSuffix,
              });
        return { visited, childImports: [...current.childImports, child] };
      },
    );
  };
  return visit(
    { visited: HashSet.make(rootFilePath), childImports: [] },
    rootFilePath,
  ).childImports;
};

/**
 * @internal
 */
export const configModules = (
  confectApp: ConfectApp.ConfectApp,
): ReadonlyArray<ConvexModule> => {
  const {
    applicationDefinitionSource: source,
    path,
    physicalConfectDirectory,
  } = confectApp;
  if (
    source === undefined ||
    path.dirname(source.absoluteFilePath) !== confectApp.confectDirectory
  ) {
    return [];
  }
  return [
    make(entryFile(confectApp, "convex.config.ts"), {
      ...isolateDefault,
      role: "config",
      source,
      childImports: childImports(
        confectApp,
        path.join(physicalConfectDirectory, "app.ts"),
      ),
    }),
  ];
};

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
): ReadonlyArray<ConvexModule> => {
  const entry = (fileName: string, module: OptionalEntryModule) =>
    make(entryFile(app, fileName), { ...isolateDefault, ...module });
  return Array.map(
    app.optionalEntryModuleSources,
    Match.type<OptionalEntryModuleSource>().pipe(
      Match.discriminatorsExhaustive("role")({
        auth: (source) =>
          entry("auth.config.ts", { role: source.role, source }),
        http: (source) => entry("http.ts", { role: source.role, source }),
        crons: (source) => entry("crons.ts", { role: source.role, source }),
      }),
    ),
  );
};

/**
 * @internal
 */
export const usesProvider = (group: ConfectApp.Group, source: Provider) =>
  group.functionDeclarations.length > 0 &&
  (source.role === "dependencies" ||
    Match.value(group).pipe(
      Match.discriminatorsExhaustive("runtime")({
        Node: () => source.role === "dependencies.nodeAction",
        Convex: ({ functionDeclarations }) =>
          Array.some(
            functionDeclarations,
            ({ functionType }) =>
              source.role === `dependencies.${functionType}`,
          ),
      }),
    ));

const groupContract = (
  app: ConfectApp.ConfectApp,
  group: ConfectApp.Group,
): GroupContract | undefined =>
  Match.value(group).pipe(
    Match.discriminatorsExhaustive("runtime")({
      Node: (nodeGroup) => {
        const { functionDeclarations } = nodeGroup;
        if (!Array.isReadonlyArrayNonEmpty(functionDeclarations)) {
          return undefined;
        }
        return {
          ...nodeGroup,
          functionDeclarations,
          dependencyProviders: Array.filter(
            app.dependencyProviders,
            (source): source is NodeProvider => usesProvider(nodeGroup, source),
          ),
        };
      },
      Convex: (isolateGroup) => {
        const { functionDeclarations } = isolateGroup;
        if (!Array.isReadonlyArrayNonEmpty(functionDeclarations)) {
          return undefined;
        }
        const needsTableNames = Array.some(
          functionDeclarations,
          ({ functionType, functionProvenance }) =>
            functionType !== "action" && functionProvenance === "Confect",
        );
        return {
          ...isolateGroup,
          functionDeclarations: Array.map(
            functionDeclarations,
            isolateFunction,
          ),
          dependencyProviders: Array.filter(
            app.dependencyProviders,
            (source): source is IsolateProvider =>
              usesProvider(isolateGroup, source),
          ),
          tableNamesModule: needsTableNames
            ? generatedFile(app, "tableNames.ts")
            : undefined,
        };
      },
    }),
  );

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
export const isolateRootPaths: (module: ConvexModule) => ReadonlyArray<string> =
  Match.type<ConvexModule>().pipe(
    Match.when({ runtime: "Node" }, () => []),
    Match.discriminator("role")("convexSchema", ({ tables }) =>
      Array.map(tables, ({ tableSource }) => tableSource.absoluteFilePath),
    ),
    Match.discriminator("role")("auth", "http", "crons", ({ source }) => [
      source.absoluteFilePath,
    ]),
    Match.discriminator("role")(
      "registration",
      ({ groupImpl, dependencyProviders }) => [
        groupImpl.absoluteFilePath,
        ...Array.map(
          dependencyProviders,
          (provider) => provider.absoluteFilePath,
        ),
      ],
    ),
    Match.discriminator("role")("config", "schema", "functions", () => []),
    Match.exhaustive,
  );
