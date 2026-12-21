/**
 * Prints a checked Convex app as static TypeScript modules for a filesystem
 * writer or a virtual module loader.
 */
import * as Array from "effect/Array";
import type * as Path from "effect/Path";
import * as String from "effect/String";
import type * as ConvexApp from "./ConvexApp";
import type * as Source from "./Source";
import * as ModulePath from "./internal/ModulePath";

type Registry = Extract<ConvexApp.ConvexModule, { role: "registration" }>;
type Import = {
  readonly moduleSpecifier: string;
  readonly typeOnly: boolean;
  readonly importClause: string;
} & (
  | { readonly kind: "package" }
  | { readonly kind: "generated"; readonly origin: ConvexApp.FileOrigin }
  | { readonly kind: "application"; readonly origin: Source.Source }
);

class RenderedModuleProto {
  declare private readonly renderedModule: void;
}

/**
 * The TypeScript text and concrete imports of a rendered module. An import's
 * `importClause` is the binding text between `import` or `import type` and
 * `from`. Local imports retain their generated or application origins.
 *
 * @category Models
 */
export interface ModuleSource extends RenderedModuleProto {
  readonly imports: ReadonlyArray<Import>;
  readonly sourceText: string;
}

/**
 * A checked module paired with its rendered source. Narrow `role` to inspect
 * the corresponding schema, registration or entry point.
 *
 * @category Models
 */
export type RenderedModule = ConvexApp.ConvexModule & ModuleSource;

class ConvexModulesProto {
  declare private readonly renderedConvexModules: void;
}

/**
 * Deployment modules and their matching bootstrap sources. Use the same
 * `logicalModulePath` and `sourceText` from both arrays for disk and virtual
 * consumers.
 *
 * @category Models
 */
export interface ConvexModules extends ConvexModulesProto {
  readonly helperModules: ConvexApp.ConvexApp["helperModules"];
  readonly modules: ReadonlyArray<RenderedModule>;
}

const packageImport = (
  importClause: string,
  moduleSpecifier: string,
  typeOnly = false,
): Import => ({ kind: "package", importClause, moduleSpecifier, typeOnly });

const relativeImport =
  (path: Path.Path, importer: ConvexApp.FileOrigin) =>
  (
    importClause: string,
    origin: ConvexApp.FileOrigin | Source.Source,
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

const schemaDefinition = (
  module: Extract<ConvexApp.ConvexModule, { role: "convexSchema" }>,
  tableImport: ReturnType<typeof relativeImport>,
) => {
  const tables = Array.map(module.tables, ({ tableName, handle }, index) => ({
    tableName,
    handle,
    binding: `table${index}`,
  }));
  return {
    imports: [
      packageImport("{ defineSchema }", "convex/server"),
      ...(tables.length === 0
        ? []
        : [packageImport("* as Table", "@confect/server/Table")]),
      ...Array.map(tables, ({ binding, handle }) =>
        tableImport(binding, handle),
      ),
    ],
    body: `/** Convex validators and indexes for deployment and backend tests. Import individual table handles in handlers. */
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
  };
};

const providerKey = ({ role }: Registry["dependencyProviders"][number]) =>
  role === "dependencies" ? "all" : String.slice(role, "dependencies.".length);

const isolateRegistration = (
  registry: Extract<Registry, { runtime: "Convex" }>,
  providerArgument: string,
) => {
  const tableNamesArgument =
    registry.tableNamesModule === undefined ? "[]" : "tableNames";
  const needsForwarder = Array.some(
    registry.functionDeclarations,
    ({ registration }) => registration === "forward",
  );
  const registrations = Array.map(
    registry.functionDeclarations,
    ({ functionName, registration }) => {
      const definition = `definitions[${ModulePath.literal(functionName)}]`;
      const handler =
        registration === "native"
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
      ...(needsForwarder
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
  needsForwarder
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

const registration = (
  registry: Registry,
  registryImport: ReturnType<typeof relativeImport>,
) => {
  const { dependencyProviders } = registry;
  const providerArgument =
    dependencyProviders.length === 0
      ? ""
      : `, { ${Array.join(Array.map(dependencyProviders, providerKey), ", ")} }`;
  const definitions =
    registry.runtime === "Node"
      ? {
          imports: [
            packageImport("{ RegisteredNodeFunction }", "@confect/server/node"),
          ],
          body: `export default RegisteredNodeFunction.buildForGroup<typeof groupSpec>(groupLayer${providerArgument});`,
        }
      : isolateRegistration(registry, providerArgument);
  return {
    imports: [
      ...definitions.imports,
      registryImport("groupSpec", registry.groupSpec, true),
      registryImport("groupLayer", registry.groupImpl),
      ...("tableNamesModule" in registry &&
      registry.tableNamesModule !== undefined
        ? [registryImport("tableNames", registry.tableNamesModule)]
        : []),
      ...Array.map(dependencyProviders, (source) =>
        registryImport(providerKey(source), source),
      ),
    ],
    body: definitions.body,
  };
};

const moduleContents = (path: Path.Path, module: ConvexApp.ConvexModule) => {
  const localImport = relativeImport(path, module);
  switch (module.role) {
    case "convexSchema":
      return schemaDefinition(module, localImport);
    case "schema":
      return {
        imports: [localImport("schema", module.definition)],
        body: "export default schema;",
      };
    case "auth":
    case "http":
    case "crons":
      return {
        imports: [localImport(module.role, module.source)],
        body: `export default ${module.role === "crons" ? "crons.convexCronJobs" : module.role};`,
      };
    case "registration":
      return registration(module, localImport);
    case "functions": {
      const functionExports = Array.map(
        module.functionDeclarations,
        ({ functionName }, index) =>
          `const registered${index} = registeredFunctions[${ModulePath.literal(functionName)}];\nexport { registered${index} as ${functionName} };`,
      );

      return {
        imports: [localImport("registeredFunctions", module.registry)],
        body: `${module.reuseContext ? "export const experimental_reuseContext = true;\n\n" : ""}${Array.join(functionExports, "\n")}`,
      };
    }
  }
};

const render = (
  path: Path.Path,
  module: ConvexApp.ConvexModule,
): RenderedModule => {
  const { imports, body } = moduleContents(path, module);
  const directive =
    module.role === "functions" && module.runtime === "Node"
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
  return Object.assign(new RenderedModuleProto(), module, {
    imports,
    sourceText: `${directive}${importText}\n\n${body}\n`,
  });
};

/**
 * Prints a checked app without evaluating declarations, reading or writing
 * files, or resolving imports again.
 *
 * **Example** (Prepare all generated sources in memory)
 *
 * ```ts
 * import {
 *   ConfectApp,
 *   ConvexApp,
 *   ConvexModules,
 *   Project,
 * } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const sources = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const confectApp = yield* ConfectApp.fromProject(project);
 *   const convexApp = yield* Effect.fromResult(
 *     ConvexApp.fromConfectApp(confectApp),
 *   );
 *   const rendered = ConvexModules.fromConvexApp(convexApp);
 *   return [...rendered.helperModules, ...rendered.modules];
 * });
 * ```
 *
 * @category Constructors
 */
export const fromConvexApp = (app: ConvexApp.ConvexApp): ConvexModules =>
  Object.assign(new ConvexModulesProto(), {
    helperModules: app.helperModules,
    modules: Array.map(app.modules, (module) => render(app.path, module)),
  });
