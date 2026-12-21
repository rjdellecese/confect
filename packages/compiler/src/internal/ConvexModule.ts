import * as Array from "effect/Array";
import type * as Path from "effect/Path";
import * as String from "effect/String";
import type * as Evaluation from "../Evaluation";
import type * as Project from "../Project";
import type * as Source from "../Source";
import * as ModulePath from "./ModulePath";

interface FileOrigin {
  readonly absoluteFilePath: string;
  readonly logicalModulePath: string;
}
type EntrySource = typeof Source.Entry.Type;
type OptionalEntryModuleSource = Extract<
  EntrySource,
  { role: "auth" | "http" | "crons" }
>;
type DependencySource = Exclude<EntrySource, OptionalEntryModuleSource>;
type Group = Project.Project["groups"][number];
type SpecDeclaration = Extract<Evaluation.Declaration, { role: "spec" }>;

type Import = {
  readonly moduleSpecifier: string;
  readonly typeOnly: boolean;
  readonly importClause: string;
} & (
  | { readonly kind: "package" }
  | { readonly kind: "generated"; readonly origin: FileOrigin }
  | { readonly kind: "application"; readonly origin: Source.Source }
);

class ConvexModuleProto {
  declare private readonly renderedModule: void;
}

type ModuleRole<Role extends string> = {
  [Name in Role]: { readonly role: Name };
}[Role];
type GroupContract<Declaration extends SpecDeclaration> =
  Declaration extends SpecDeclaration
    ? Omit<Declaration, "role" | "logicalModulePath">
    : never;
type ModuleMetadata =
  | (ModuleRole<"registration" | "functions"> & {
      readonly groupName: string;
      readonly groupSpec: Group["groupSpec"];
      readonly groupImpl: Group["groupImpl"];
    } & GroupContract<SpecDeclaration>)
  | (ModuleRole<
      "convexSchema" | "schema" | OptionalEntryModuleSource["role"]
    > & {
      readonly runtime: "Convex";
    });

/**
 * One generated TypeScript module. `logicalModulePath` is relative to the
 * package root. `groupName` is the slash-separated Convex namespace, without
 * the extension. Only `functions`, `schema`, `auth`, `http` and `crons` are
 * entry points under the configured functions directory.
 *
 * @category Models
 */
export type ConvexModule = ConvexModuleProto &
  FileOrigin & {
    readonly component: "root";
    readonly imports: ReadonlyArray<Import>;
    readonly exportNames: ReadonlyArray<string>;
    readonly sourceText: string;
  } & ModuleMetadata;

const packageImport = (
  importClause: string,
  moduleSpecifier: string,
  typeOnly = false,
): Import => ({ kind: "package", importClause, moduleSpecifier, typeOnly });

const relativeImport =
  (path: Path.Path, importer: FileOrigin) =>
  (
    importClause: string,
    origin: FileOrigin | Source.Source,
    typeOnly = false,
  ): Import => {
    const relativePath = Array.join(
      String.split(
        path.relative(
          path.dirname(importer.absoluteFilePath),
          origin.absoluteFilePath,
        ),
        path.sep,
      ),
      "/",
    );
    const stem = String.slice(relativePath, 0, -3);
    const moduleSpecifier = ModulePath.isRelative(stem) ? stem : `./${stem}`;
    return {
      importClause,
      typeOnly,
      moduleSpecifier,
      ...("role" in origin
        ? { kind: "application" as const, origin }
        : { kind: "generated" as const, origin }),
    };
  };

const render = (
  file: FileOrigin,
  metadata: ModuleMetadata,
  imports: ReadonlyArray<Import>,
  body: string,
): ConvexModule => {
  const directive =
    metadata.role === "functions" && metadata.runtime === "Node"
      ? `"use node";\n\n`
      : "";
  const importText = Array.join(
    Array.map(
      imports,
      ({ importClause, moduleSpecifier, typeOnly }) =>
        `import ${typeOnly ? "type " : ""}${importClause} from ${ModulePath.literal(moduleSpecifier)};`,
    ),
    "\n",
  );
  return Object.assign(new ConvexModuleProto(), file, metadata, {
    component: "root" as const,
    imports,
    exportNames:
      metadata.role === "functions"
        ? [
            ...(metadata.reuseContext ? ["experimental_reuseContext"] : []),
            ...Array.map(
              metadata.functionDeclarations,
              ({ functionName }) => functionName,
            ),
          ]
        : ["default"],
    sourceText: `${directive}${importText}\n\n${body}\n`,
  });
};

const fileOrigin = (
  project: Project.Project,
  path: Path.Path,
  absoluteFilePath: string,
) => ({
  absoluteFilePath,
  logicalModulePath: Array.join(
    String.split(
      path.relative(project.packageRoot, absoluteFilePath),
      path.sep,
    ),
    "/",
  ),
});

const generatedFile = (
  project: Project.Project,
  path: Path.Path,
  fileName: string,
) =>
  fileOrigin(
    project,
    path,
    path.join(project.confectDirectory, "_generated", fileName),
  );

const entryFile = (
  project: Project.Project,
  path: Path.Path,
  fileName: string,
) => fileOrigin(project, path, path.join(project.functionsDirectory, fileName));

/**
 * @internal
 */
export const schemaModules = (project: Project.Project, path: Path.Path) => {
  const definition = generatedFile(project, path, "convexSchema.ts");
  const wrapper = entryFile(project, path, "schema.ts");
  const tableImport = relativeImport(path, definition);
  const tables = Array.map(project.tables, ({ tableName }, index) => ({
    tableName,
    binding: `table${index}`,
    handle: generatedFile(project, path, `tables/${tableName}.ts`),
  }));
  return [
    render(
      definition,
      { role: "convexSchema", runtime: "Convex" },
      [
        packageImport("{ defineSchema }", "convex/server"),
        ...(tables.length === 0
          ? []
          : [packageImport("* as Table", "@confect/server/Table")]),
        ...Array.map(tables, ({ binding, handle }) =>
          tableImport(binding, handle),
        ),
      ],
      `/** Convex validators and indexes for deployment and backend tests. Import individual table handles in handlers. */
export default defineSchema({
${Array.join(
  Array.map(
    tables,
    ({ tableName, binding }) =>
      `  ${tableName}: Table.tableDefinition(${binding}),`,
  ),
  "\n",
)}
});`,
    ),
    render(
      wrapper,
      { role: "schema", runtime: "Convex" },
      [relativeImport(path, wrapper)("schema", definition)],
      "export default schema;",
    ),
  ];
};

/**
 * @internal
 */
export const optionalEntryModules = (
  project: Project.Project,
  path: Path.Path,
) =>
  Array.flatMap(project.optionalEntrySources, (source) => {
    if (
      source.role !== "auth" &&
      source.role !== "http" &&
      source.role !== "crons"
    ) {
      return [];
    }
    const file = entryFile(
      project,
      path,
      source.role === "auth" ? "auth.config.ts" : `${source.role}.ts`,
    );
    return [
      render(
        file,
        { role: source.role, runtime: "Convex" },
        [relativeImport(path, file)(source.role, source)],
        `export default ${source.role === "crons" ? "crons.convexCronJobs" : source.role};`,
      ),
    ];
  });

const providerKey = ({ role }: DependencySource) =>
  role === "dependencies" ? "all" : String.slice(role, "dependencies.".length);

const dependencySourcesForGroup = (
  project: Project.Project,
  specDeclaration: SpecDeclaration,
) =>
  Array.filter(
    project.optionalEntrySources,
    (source): source is DependencySource => {
      switch (source.role) {
        case "dependencies":
          return true;
        case "dependencies.nodeAction":
          return specDeclaration.runtime === "Node";
        case "dependencies.query":
        case "dependencies.mutation":
        case "dependencies.action":
          return (
            specDeclaration.runtime === "Convex" &&
            Array.some(
              specDeclaration.functionDeclarations,
              ({ functionType }) => functionType === providerKey(source),
            )
          );
        default:
          return false;
      }
    },
  );

const isolateRegistration = (
  specDeclaration: Extract<SpecDeclaration, { runtime: "Convex" }>,
  tableNamesArgument: "tableNames" | "[]",
  providerArgument: string,
) => {
  const hasConfectHandlers = Array.some(
    specDeclaration.functionDeclarations,
    ({ functionProvenance }) => functionProvenance === "Confect",
  );
  const registrations = Array.map(
    specDeclaration.functionDeclarations,
    ({ functionName, functionProvenance }) => {
      const definition = `definitions[${ModulePath.literal(functionName)}]`;
      const handler =
        functionProvenance === "Convex"
          ? `${definition}.handler`
          : `RegisteredConvexFunction.register({ ...${definition}, handler: forward(${definition}.handler) })`;
      return `  [${ModulePath.literal(functionName)}]: ${handler},`;
    },
  );
  return {
    imports: [
      packageImport(
        "* as ConvexFunctionDefinitions",
        "@confect/server/ConvexFunctionDefinitions",
      ),
      ...(hasConfectHandlers
        ? [
            packageImport(
              "* as RegisteredConvexFunction",
              "@confect/server/RegisteredConvexFunction",
            ),
          ]
        : []),
      packageImport(
        "* as RegisteredFunctions",
        "@confect/server/RegisteredFunctions",
        true,
      ),
    ],
    body: `const definitions = ConvexFunctionDefinitions.buildForGroup<typeof groupSpec>(${tableNamesArgument}, groupLayer${providerArgument});
${
  hasConfectHandlers
    ? `
const forward = <Context, Args, Returns>(handler: (context: Context, args: Args) => Promise<Returns>) =>
  (context: Context, args: Args) => handler(context, args);
`
    : ""
}
export default {
${Array.join(registrations, "\n")}
} as RegisteredFunctions.FromGroupSpec<typeof groupSpec>;`,
  };
};

/**
 * @internal
 */
export const groupModules = (
  project: Project.Project,
  path: Path.Path,
  group: Group,
  specDeclaration: SpecDeclaration,
) => {
  const { groupName, groupImpl, groupSpec } = group;
  const dependencySources = dependencySourcesForGroup(project, specDeclaration);
  const registry = generatedFile(
    project,
    path,
    `registeredFunctions/${groupName}.ts`,
  );
  const wrapper = entryFile(project, path, `${groupName}.ts`);
  const registryImport = relativeImport(path, registry);
  const needsTableNames = Array.some(
    specDeclaration.functionDeclarations,
    ({ functionType, functionProvenance }) =>
      functionType !== "action" && functionProvenance === "Confect",
  );
  const providerArgument =
    dependencySources.length === 0
      ? ""
      : `, { ${Array.join(Array.map(dependencySources, providerKey), ", ")} }`;
  const registration =
    specDeclaration.runtime === "Node"
      ? {
          imports: [
            packageImport("{ RegisteredNodeFunction }", "@confect/server/node"),
          ],
          body: `export default RegisteredNodeFunction.buildForGroup<typeof groupSpec>(groupLayer${providerArgument});`,
        }
      : isolateRegistration(
          specDeclaration,
          needsTableNames ? "tableNames" : "[]",
          providerArgument,
        );
  const functionExports = Array.map(
    specDeclaration.functionDeclarations,
    ({ functionName }, index) =>
      `const registered${index} = registeredFunctions[${ModulePath.literal(functionName)}];\nexport { registered${index} as ${functionName} };`,
  );
  const {
    role: _role,
    logicalModulePath: _path,
    ...contract
  } = specDeclaration;
  const metadata = { ...contract, groupName, groupImpl, groupSpec };
  return [
    render(
      registry,
      { ...metadata, role: "registration" },
      [
        ...registration.imports,
        registryImport("groupSpec", groupSpec, true),
        registryImport("groupLayer", groupImpl),
        ...(needsTableNames
          ? [
              registryImport(
                "tableNames",
                generatedFile(project, path, "tableNames.ts"),
              ),
            ]
          : []),
        ...Array.map(dependencySources, (source) =>
          registryImport(providerKey(source), source),
        ),
      ],
      registration.body,
    ),
    render(
      wrapper,
      { ...metadata, role: "functions" },
      [relativeImport(path, wrapper)("registeredFunctions", registry)],
      `${specDeclaration.reuseContext ? "export const experimental_reuseContext = true;\n\n" : ""}${Array.join(functionExports, "\n")}`,
    ),
  ];
};
