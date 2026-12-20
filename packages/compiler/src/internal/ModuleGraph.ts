import * as String from "effect/String";
import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as Parser from "@babel/parser";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as TypeScriptConfiguration from "get-tsconfig";
import * as ModuleResolution from "import-meta-resolve";
import type * as Project from "../Project";
import * as Source from "../Source";
import * as Evaluation from "./Evaluation";
import * as ModulePath from "./ModulePath";
import * as Overlay from "./Overlay";

const ModuleReadErrorTypeId = "~@confect/compiler/Helpers/ModuleReadError";
/**
 * A module or its TypeScript configuration could not be read or parsed.
 *
 * @category Errors
 */
export class ModuleReadError extends Schema.TaggedError<ModuleReadError>()(
  "ModuleReadError",
  {
    absoluteFilePath: Schema.String,
    cause: Schema.String,
  },
) {
  readonly [ModuleReadErrorTypeId] = ModuleReadErrorTypeId;
  static is(value: unknown): value is ModuleReadError {
    return Predicate.hasProperty(value, ModuleReadErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: ${this.cause}`;
  }
}

const importFields = {
  importerFilePath: Schema.String,
  moduleSpecifier: Schema.String,
  line: Schema.Int,
  column: Schema.Int,
};
const UnresolvedImportErrorTypeId =
  "~@confect/compiler/Helpers/UnresolvedImportError";
/**
 * A static value import could not be resolved in the application or its current
 * helpers. `candidateFilePaths` includes missing local files.
 *
 * @category Errors
 */
export class UnresolvedImportError extends Schema.TaggedError<UnresolvedImportError>()(
  "UnresolvedImportError",
  {
    ...importFields,
    candidateFilePaths: Schema.Array(Schema.String),
  },
) {
  readonly [UnresolvedImportErrorTypeId] = UnresolvedImportErrorTypeId;
  static is(value: unknown): value is UnresolvedImportError {
    return Predicate.hasProperty(value, UnresolvedImportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Cannot resolve ${this.moduleSpecifier}`;
  }
}

const MissingSdkErrorTypeId = "~@confect/compiler/Helpers/MissingSdkError";
/**
 * A value import needs a Convex-generated SDK module. Confect helpers neither
 * supply nor replace that SDK.
 *
 * @category Errors
 */
export class MissingSdkError extends Schema.TaggedError<MissingSdkError>()(
  "MissingSdkError",
  {
    ...importFields,
    sdkDirectory: Schema.String,
  },
) {
  readonly [MissingSdkErrorTypeId] = MissingSdkErrorTypeId;
  static is(value: unknown): value is MissingSdkError {
    return Predicate.hasProperty(value, MissingSdkErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.moduleSpecifier} requires the Convex SDK in ${this.sdkDirectory}`;
  }
}

const ServerImportErrorTypeId = "~@confect/compiler/Helpers/ServerImportError";
/**
 * A client-visible Spec or table reaches a server module at runtime.
 *
 * @category Errors
 */
export class ServerImportError extends Schema.TaggedError<ServerImportError>()(
  "ServerImportError",
  {
    ...importFields,
    source: Source.Inspectable,
  },
) {
  readonly [ServerImportErrorTypeId] = ServerImportErrorTypeId;
  static is(value: unknown): value is ServerImportError {
    return Predicate.hasProperty(value, ServerImportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.source.logicalModulePath} reaches ${this.moduleSpecifier}; use a type-only import for server types`;
  }
}

const MissingHelperExportErrorTypeId =
  "~@confect/compiler/Helpers/MissingHelperExportError";

/**
 * A value import references a missing or type-only helper export.
 *
 * @category Errors
 */
export class MissingHelperExportError extends Schema.TaggedError<MissingHelperExportError>()(
  "MissingHelperExportError",
  {
    ...importFields,
    exportName: Schema.String,
  },
) {
  readonly [MissingHelperExportErrorTypeId] = MissingHelperExportErrorTypeId;
  static is(value: unknown): value is MissingHelperExportError {
    return Predicate.hasProperty(value, MissingHelperExportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.moduleSpecifier} has no value export ${this.exportName}`;
  }
}

const MissingSpecImportErrorTypeId =
  "~@confect/compiler/Helpers/MissingSpecImportError";
/**
 * An Impl lacks a direct value import of its sibling Spec.
 *
 * @category Errors
 */
export class MissingSpecImportError extends Schema.TaggedError<MissingSpecImportError>()(
  "MissingSpecImportError",
  {
    groupImpl: Source.Impl,
  },
) {
  readonly [MissingSpecImportErrorTypeId] = MissingSpecImportErrorTypeId;
  static is(value: unknown): value is MissingSpecImportError {
    return Predicate.hasProperty(value, MissingSpecImportErrorTypeId);
  }
  override get message() {
    return `${this.groupImpl.absoluteFilePath}: Import ${Source.siblingFilePath(this.groupImpl)} directly as a value`;
  }
}

const MissingDefaultExportErrorTypeId =
  "~@confect/compiler/Helpers/MissingDefaultExportError";
/**
 * An optional entry is missing its default value export.
 *
 * @category Errors
 */
export class MissingDefaultExportError extends Schema.TaggedError<MissingDefaultExportError>()(
  "MissingDefaultExportError",
  {
    entrySource: Source.Entry,
  },
) {
  readonly [MissingDefaultExportErrorTypeId] = MissingDefaultExportErrorTypeId;
  static is(value: unknown): value is MissingDefaultExportError {
    return Predicate.hasProperty(value, MissingDefaultExportErrorTypeId);
  }
  override get message() {
    return `${this.entrySource.absoluteFilePath}: Expected a default export`;
  }
}

type Statement = ReturnType<typeof Parser.parse>["program"]["body"][number];

const staticImports = (statement: Statement) => {
  if (statement.type === "ImportDeclaration") {
    if (
      statement.importKind === "type" ||
      (statement.specifiers.length > 0 &&
        Array.every(
          statement.specifiers,
          (specifier) =>
            specifier.type === "ImportSpecifier" &&
            specifier.importKind === "type",
        ))
    ) {
      return [];
    }
    return [statement.source];
  }
  if (
    (statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportAllDeclaration") &&
    statement.exportKind !== "type" &&
    statement.source !== null &&
    statement.source !== undefined
  ) {
    if (
      statement.type === "ExportNamedDeclaration" &&
      Array.every(
        statement.specifiers,
        (specifier) =>
          specifier.type === "ExportSpecifier" &&
          specifier.exportKind === "type",
      )
    ) {
      return [];
    }
    return [statement.source];
  }
  return [];
};

const isErasedDeclaration = Schema.is(
  Schema.Literals(["TSInterfaceDeclaration", "TSDeclareFunction"]),
);
const hasDefaultExport = (statement: Statement) =>
  (statement.type === "ExportDefaultDeclaration" &&
    !isErasedDeclaration(statement.declaration.type)) ||
  (statement.type === "ExportNamedDeclaration" &&
    statement.exportKind !== "type" &&
    Array.some(
      statement.specifiers,
      (specifier) =>
        specifier.type === "ExportSpecifier" &&
        specifier.exportKind !== "type" &&
        specifier.exported.type === "Identifier" &&
        specifier.exported.name === "default",
    ));

const importedNames = (statement: Statement): ReadonlyArray<string> => {
  if (statement.type === "ImportDeclaration") {
    return Array.flatMap(statement.specifiers, (specifier) => {
      if (specifier.type === "ImportDefaultSpecifier") {
        return ["default"];
      }
      if (
        specifier.type !== "ImportSpecifier" ||
        specifier.importKind === "type"
      ) {
        return [];
      }
      return [
        specifier.imported.type === "Identifier"
          ? specifier.imported.name
          : specifier.imported.value,
      ];
    });
  }
  if (statement.type === "ExportNamedDeclaration") {
    return Array.flatMap(statement.specifiers, (specifier) =>
      specifier.type === "ExportSpecifier" && specifier.exportKind !== "type"
        ? [specifier.local.name]
        : [],
    );
  }
  return [];
};

const helperExportNames = (statement: Statement): ReadonlyArray<string> => {
  if (hasDefaultExport(statement)) {
    return ["default"];
  }
  if (
    statement.type !== "ExportNamedDeclaration" ||
    statement.exportKind === "type"
  ) {
    return [];
  }
  if (statement.declaration?.type === "VariableDeclaration") {
    return Array.flatMap(statement.declaration.declarations, ({ id }) =>
      id.type === "Identifier" ? [id.name] : [],
    );
  }
  return Array.flatMap(statement.specifiers, (specifier) =>
    specifier.exported.type === "Identifier" ? [specifier.exported.name] : [],
  );
};

const moduleResolution = Option.liftThrowable(ModuleResolution.moduleResolve);
const requireFilePath = Option.liftThrowable(
  (moduleSpecifier: string, importerUrl: URL) =>
    NodeModule.createRequire(importerUrl).resolve(moduleSpecifier),
);
const bunFilePath = Option.liftThrowable(
  (moduleSpecifier: string, importerUrl: URL) =>
    NodeUrl.fileURLToPath(
      import.meta.resolve(moduleSpecifier, NodeUrl.fileURLToPath(importerUrl)),
    ),
);
const packageFilePath = (
  moduleSpecifier: string,
  importerUrl: URL,
  conditions: ReadonlyArray<string>,
) =>
  moduleResolution(moduleSpecifier, importerUrl, new Set(conditions)).pipe(
    Option.filter((moduleUrl) => moduleUrl.protocol === "file:"),
    Option.map((moduleUrl) => NodeUrl.fileURLToPath(moduleUrl)),
    Option.getOrUndefined,
  );

const componentPattern = /(?:^|\/)convex\.config(?:\.[mc]?[jt]s)?$/u;
const componentTypeSpecifier = Effect.fn("ModuleGraph.componentTypeSpecifier")(
  function* (
    project: Project.Project,
    moduleSpecifier: string,
    componentFilePath: string,
  ) {
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const generatedDirectory = path.join(
      project.confectDirectory,
      "_generated",
    );
    const typeSpecifier = String.replace(
      moduleSpecifier,
      /convex\.config(?:\.[mc]?[jt]s)?$/u,
      "_generated/component.js",
    );
    if (!String.startsWith(moduleSpecifier, ".")) {
      const typeFilePath = packageFilePath(
        typeSpecifier,
        NodeUrl.pathToFileURL(path.join(generatedDirectory, "components.ts")),
        ["types", "import"],
      );
      if (typeFilePath !== undefined) {
        return typeSpecifier;
      }
    }
    if (ModulePath.isInstalled(componentFilePath)) {
      return undefined;
    }
    const componentPath = path.join(
      path.dirname(componentFilePath),
      "_generated",
      "component",
    );
    const hasTypes = yield* Effect.findFirst([".d.ts", ".ts"], (extension) =>
      fileSystem.exists(componentPath + extension),
    );
    return Option.isSome(hasTypes)
      ? `./${Array.join(String.split(path.relative(generatedDirectory, componentPath), path.sep), "/")}.js`
      : undefined;
  },
);

type Import = (
  | { readonly kind: "static"; readonly importedNames: ReadonlyArray<string> }
  | { readonly kind: "dynamic" | "require" }
) & {
  readonly moduleSpecifier: string;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
};

const ImportCall = Schema.Struct({
  type: Schema.Literal("CallExpression"),
  callee: Schema.Union([
    Schema.Struct({ type: Schema.Literal("Import") }),
    Schema.Struct({
      type: Schema.Literal("Identifier"),
      name: Schema.Literal("require"),
    }),
  ]),
  arguments: Schema.TupleWithRest(
    Schema.Tuple([
      Schema.Struct({
        type: Schema.Literal("StringLiteral"),
        value: Schema.String,
        start: Schema.Int,
        end: Schema.Int,
        loc: Schema.Struct({
          start: Schema.Struct({ line: Schema.Int, column: Schema.Int }),
        }),
      }),
    ]),
    [Schema.Unknown],
  ),
});

const importCalls = (node: unknown): ReadonlyArray<Import> => {
  if (Array.isArray(node)) {
    return Array.flatMap(node, importCalls);
  }
  if (!Predicate.isObject(node) || !("type" in node)) {
    return [];
  }
  if (node.type === "CallExpression" && Schema.is(ImportCall)(node)) {
    const [literal] = node.arguments;
    return [
      {
        kind: node.callee.type === "Import" ? "dynamic" : "require",
        moduleSpecifier: literal.value,
        line: literal.loc.start.line,
        column: literal.loc.start.column + 1,
        start: literal.start,
        end: literal.end,
      },
    ];
  }
  return Array.flatMap(Record.values(node), importCalls);
};

const parseModule = (sourceText: string, absoluteFilePath: string) => {
  const { body } = Parser.parse(sourceText, {
    sourceType: "unambiguous",
    sourceFilename: absoluteFilePath,
    plugins: ["typescript"],
    attachComment: false,
  }).program;
  const imports = Array.flatMap(body, (statement) => [
    ...Array.map(staticImports(statement), (literal): Import => ({
      kind: "static",
      importedNames: importedNames(statement),
      start: literal.start ?? 0,
      end: literal.end ?? 0,
      line: literal.loc?.start.line ?? 1,
      column: (literal.loc?.start.column ?? 0) + 1,
      moduleSpecifier: literal.value,
    })),
    ...importCalls(statement),
  ]);
  return {
    imports,
    defaultExport: Array.some(body, hasDefaultExport),
    helperExportNames: Array.flatMap(body, helperExportNames),
  };
};

interface ComponentOrigin {
  readonly componentDefinitionPath: string;
  readonly typeSpecifier: string | undefined;
}

interface ResolvedImport {
  readonly absoluteFilePath: string;
  readonly moduleImport: Import;
}
type Dependency = ResolvedImport &
  (
    | { readonly kind: "source" }
    | { readonly kind: "helper" }
    | {
        readonly kind: "component";
        readonly wrapperPath: string;
        readonly typeSpecifier: string | undefined;
      }
  );

interface Module {
  readonly dependencies: ReadonlyArray<Dependency>;
  readonly defaultExport: boolean;
  readonly helperExportNames: ReadonlyArray<string>;
  readonly sourceText: string | undefined;
  readonly configurationPaths: ReadonlyArray<string>;
}

type Modules = HashMap.HashMap<string, Module>;
type GraphError =
  | ModuleReadError
  | MissingSdkError
  | UnresolvedImportError
  | ServerImportError;

const readModule = Effect.fn("ModuleGraph.readModule")(function* (
  project: Project.Project,
  source: Source.Source,
  helpers: Overlay.Overlay,
  absoluteFilePath: string,
  nodeConditions: ReadonlyArray<string> | undefined,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const readError = (cause: unknown) =>
    ModuleReadError.make({ absoluteFilePath, cause: globalThis.String(cause) });
  const generatedDirectory =
    path.join(project.confectDirectory, "_generated") + path.sep;
  const sdkDirectory = path.join(project.functionsDirectory, "_generated");
  const helperText = Overlay.contents(helpers, absoluteFilePath);
  const sourceText =
    helperText ??
    (yield* fileSystem
      .readFileString(absoluteFilePath)
      .pipe(Effect.mapError(readError)));
  const {
    imports,
    defaultExport,
    configuration,
    helperExportNames: exportNames,
  } = yield* Effect.try({
    try: () => {
      const configurationPath =
        TypeScriptConfiguration.findTsconfig(absoluteFilePath);
      return {
        ...parseModule(sourceText, absoluteFilePath),
        configuration:
          configurationPath === undefined
            ? undefined
            : TypeScriptConfiguration.readTsconfig(configurationPath),
      };
    },
    catch: readError,
  });
  const importerUrl = NodeUrl.pathToFileURL(absoluteFilePath);
  const dependencies = yield* Effect.forEach(
    imports,
    Effect.fn("ModuleGraph.resolveImport")(function* (
      moduleImport: Import,
    ): Effect.fn.Return<
      Dependency | undefined,
      GraphError,
      FileSystem.FileSystem | Path.Path
    > {
      const { moduleSpecifier, line, column } = moduleImport;
      const diagnostic = {
        importerFilePath: absoluteFilePath,
        moduleSpecifier,
        line,
        column,
      };
      const clientSource = Schema.is(Source.Inspectable)(source)
        ? source
        : undefined;
      if (
        clientSource !== undefined &&
        /^@confect\/server(?:\/|$)/u.test(moduleSpecifier)
      ) {
        return yield* ServerImportError.make({
          ...diagnostic,
          source: clientSource,
        });
      }
      if (NodeModule.isBuiltin(moduleSpecifier)) {
        return undefined;
      }
      const { candidateFilePaths } = yield* Effect.try({
        try: () =>
          ModulePath.candidates(
            moduleSpecifier,
            importerUrl.href,
            () =>
              configuration === undefined
                ? []
                : TypeScriptConfiguration.resolvePathAlias(
                    configuration,
                    moduleSpecifier,
                  ),
            moduleImport.kind === "require" ? "require" : "import",
          ),
        catch: readError,
      });
      const candidate = yield* Effect.findFirst(
        candidateFilePaths,
        (candidatePath) =>
          String.startsWith(candidatePath, generatedDirectory)
            ? Effect.succeed(Record.has(helpers, candidatePath))
            : fileSystem.stat(candidatePath).pipe(
                Effect.map(({ type }) => type === "File"),
                Effect.orElseSucceed(() => false),
              ),
      );
      const resolvedFilePath = Option.getOrElse(candidate, () => {
        if (String.startsWith(moduleSpecifier, ".")) {
          return undefined;
        }
        if (moduleImport.kind === "require") {
          return Option.getOrUndefined(
            requireFilePath(moduleSpecifier, importerUrl),
          );
        }
        return nodeConditions === undefined
          ? Option.getOrUndefined(bunFilePath(moduleSpecifier, importerUrl))
          : packageFilePath(moduleSpecifier, importerUrl, nodeConditions);
      });
      if (
        resolvedFilePath !== undefined &&
        String.startsWith(resolvedFilePath, generatedDirectory) &&
        !Record.has(helpers, resolvedFilePath)
      ) {
        return yield* UnresolvedImportError.make({
          ...diagnostic,
          candidateFilePaths: [resolvedFilePath],
        });
      }
      if (resolvedFilePath === undefined) {
        if (
          Array.some(candidateFilePaths, (candidatePath) =>
            String.startsWith(candidatePath, sdkDirectory + path.sep),
          )
        ) {
          return yield* MissingSdkError.make({ ...diagnostic, sdkDirectory });
        }
        if (
          moduleImport.kind !== "static" &&
          !Array.some(candidateFilePaths, (candidatePath) =>
            String.startsWith(candidatePath, generatedDirectory),
          )
        ) {
          return undefined;
        }
        return yield* UnresolvedImportError.make({
          ...diagnostic,
          candidateFilePaths,
        });
      }
      if (source.role === "config" && componentPattern.test(moduleSpecifier)) {
        const wrapperPath = `${absoluteFilePath}.component-${moduleImport.start}.ts`;
        const typeSpecifier = yield* componentTypeSpecifier(
          project,
          moduleSpecifier,
          resolvedFilePath,
        ).pipe(Effect.mapError(readError));
        return {
          kind: "component",
          absoluteFilePath: resolvedFilePath,
          moduleImport,
          wrapperPath,
          typeSpecifier,
        };
      }
      if (
        clientSource !== undefined &&
        (String.endsWith(resolvedFilePath, ".impl.ts") ||
          /[/\\]@confect[/\\]server[/\\]/u.test(resolvedFilePath))
      ) {
        return yield* ServerImportError.make({
          ...diagnostic,
          source: clientSource,
        });
      }
      if (
        /^(?:@confect\/(?:core|server)|effect|convex)(?:\/|$)/u.test(
          moduleSpecifier,
        ) ||
        (clientSource === undefined &&
          ModulePath.isInstalled(resolvedFilePath)) ||
        !/\.[mc]?[jt]s$/u.test(resolvedFilePath)
      ) {
        return undefined;
      }
      return {
        absoluteFilePath: resolvedFilePath,
        moduleImport,
        kind: Record.has(helpers, resolvedFilePath) ? "helper" : "source",
      };
    }),
    { concurrency: 1 },
  );
  const resolvedDependencies = Array.filter(
    dependencies,
    Predicate.isNotUndefined,
  );
  const rewrittenText = Array.reduceRight(
    resolvedDependencies,
    sourceText,
    (current, dependency) =>
      dependency.kind === "source"
        ? current
        : String.slice(current, 0, dependency.moduleImport.start) +
          ModulePath.literal(
            Overlay.specifier(
              dependency.kind === "component"
                ? dependency.wrapperPath
                : dependency.absoluteFilePath,
            ),
          ) +
          String.slice(current, dependency.moduleImport.end),
  );
  return {
    defaultExport,
    helperExportNames: exportNames,
    dependencies: resolvedDependencies,
    sourceText:
      helperText !== undefined ||
      rewrittenText !== sourceText ||
      source.role === "config"
        ? rewrittenText
        : undefined,
    configurationPaths: Array.map(
      configuration?.sources ?? [],
      ModulePath.normalize,
    ),
  };
});

/**
 * @internal
 */
export const fromSources = Effect.fn("ModuleGraph.fromSources")(function* (
  project: Project.Project,
  sources: ReadonlyArray<Source.Source>,
  helpers: Overlay.Overlay,
) {
  const nodeConditions =
    process.versions.bun === undefined && Array.isReadonlyArrayNonEmpty(sources)
      ? (yield* Evaluation.nodeLoader((cause) =>
          Evaluation.WorkerError.make({
            cause,
            dependencyPaths: [sources[0].absoluteFilePath],
          }),
        )).activeConditions
      : undefined;
  const visit = (
    modules: Modules,
    source: Source.Source,
    absoluteFilePath: string,
  ): Effect.Effect<Modules, GraphError, FileSystem.FileSystem | Path.Path> =>
    Effect.gen(function* () {
      if (HashMap.has(modules, absoluteFilePath)) {
        return modules;
      }
      const module = yield* readModule(
        project,
        source,
        helpers,
        absoluteFilePath,
        nodeConditions,
      );
      return yield* Effect.reduce(
        module.dependencies,
        () => HashMap.set(modules, absoluteFilePath, module),
        (current, dependency) =>
          visit(current, source, dependency.absoluteFilePath),
      );
    });
  const path = yield* Path.Path;
  const refsFilePath = path.join(
    project.confectDirectory,
    "_generated",
    "refs.ts",
  );
  const sourceModules = yield* Effect.reduce(
    sources,
    () => HashMap.empty<string, Module>(),
    (current, source) => visit(current, source, source.absoluteFilePath),
  );
  const firstSpec = Array.findFirst(sources, Schema.is(Source.Spec));
  const modules = Option.isSome(firstSpec)
    ? yield* visit(sourceModules, firstSpec.value, refsFilePath)
    : sourceModules;
  for (const source of sources) {
    const module = HashMap.getUnsafe(modules, source.absoluteFilePath);
    if (
      source.role === "impl" &&
      !Array.some(
        module.dependencies,
        (dependency) =>
          dependency.moduleImport.kind === "static" &&
          dependency.absoluteFilePath === Source.siblingFilePath(source),
      )
    ) {
      return yield* MissingSpecImportError.make({ groupImpl: source });
    }
    if (Schema.is(Source.Entry)(source) && !module.defaultExport) {
      return yield* MissingDefaultExportError.make({ entrySource: source });
    }
  }
  const entries = Array.fromIterable(modules);
  for (const [importerFilePath, module] of entries) {
    for (const {
      kind,
      absoluteFilePath,
      moduleImport,
    } of module.dependencies) {
      if (kind !== "helper" || moduleImport.kind !== "static") {
        continue;
      }
      const target = HashMap.getUnsafe(modules, absoluteFilePath);
      const [missing] = Array.difference(
        moduleImport.importedNames,
        target.helperExportNames,
      );
      if (missing !== undefined) {
        const { moduleSpecifier, line, column } = moduleImport;
        return yield* MissingHelperExportError.make({
          importerFilePath,
          moduleSpecifier,
          line,
          column,
          exportName: missing,
        });
      }
    }
  }
  const components = Array.flatMap(entries, ([, module]) =>
    Array.filter(
      module.dependencies,
      (dependency) => dependency.kind === "component",
    ),
  );
  return {
    refsFilePath,
    overlay: Record.fromEntries([
      ...Array.flatMap(entries, ([absoluteFilePath, module]) =>
        module.sourceText === undefined
          ? []
          : [[absoluteFilePath, module.sourceText] as const],
      ),
      ...Array.map(
        components,
        ({ wrapperPath, moduleImport, absoluteFilePath }) =>
          [
            wrapperPath,
            `import definition from ${ModulePath.literal(moduleImport.moduleSpecifier)};\nexport default { componentDefinitionPath: ${ModulePath.literal(absoluteFilePath)}, defaultName: definition._isRoot === false ? definition._name : undefined };`,
          ] as const,
      ),
    ]),
    componentOrigins: Array.map(
      components,
      ({ absoluteFilePath, typeSpecifier }): ComponentOrigin => ({
        componentDefinitionPath: absoluteFilePath,
        typeSpecifier,
      }),
    ),
    dependencyPaths: Array.flatMap(entries, ([absoluteFilePath, module]) =>
      Record.has(helpers, absoluteFilePath) ||
      ModulePath.isInstalled(absoluteFilePath)
        ? []
        : [absoluteFilePath, ...module.configurationPaths],
    ),
  };
});
