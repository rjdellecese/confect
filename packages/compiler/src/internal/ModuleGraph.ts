import * as String from "effect/String";
import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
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
import * as Project from "../Project";
import * as Source from "../Source";
import * as Evaluation from "./Evaluation";
import * as ModuleImport from "./ModuleImport";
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
    position: Schema.optionalKey(
      Schema.Struct({ line: Schema.Int, column: Schema.Int }),
    ),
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
    return `${this.importerFilePath}:${this.line}:${this.column}: Cannot resolve ${this.moduleSpecifier}. Check the file, installed package exports and the app's tsconfig.json.`;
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
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.moduleSpecifier} requires the Convex SDK in ${this.sdkDirectory}. Run convex codegen in the app package before validating runtime SDK imports.`;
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
    if (
      componentPattern.test(moduleSpecifier) &&
      !String.startsWith(moduleSpecifier, ".")
    ) {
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

interface ComponentOrigin {
  readonly componentDefinitionPath: string;
  readonly typeSpecifier: string | undefined;
}

interface ResolvedImport {
  readonly absoluteFilePath: string;
  readonly moduleImport: ModuleImport.ModuleImport;
  readonly appSource: boolean;
}
type Dependency = ResolvedImport &
  (
    | { readonly kind: "source" }
    | { readonly kind: "alias" | "external" }
    | { readonly kind: "helper" }
    | {
        readonly kind: "component";
        readonly wrapperPath: string;
        readonly typeSpecifier: string | undefined;
      }
  );

interface Module {
  readonly source: Source.Source;
  readonly dependencies: ReadonlyArray<Dependency>;
  readonly defaultExport: boolean;
  readonly helperExportNames: ReadonlyArray<string>;
  readonly sourceText: string | undefined;
}

type Modules = HashMap.HashMap<string, Module>;
const GraphError = Schema.Union([
  ModuleImport.Violation,
  ModuleReadError,
  MissingSdkError,
  MissingHelperExportError,
  UnresolvedImportError,
  ServerImportError,
]);

const SourceErrorTypeId = "~@confect/compiler/ModuleGraph/SourceError";

/**
 * @internal
 */
export class SourceError extends Schema.TaggedError<SourceError>()(
  "SourceError",
  {
    source: Schema.Union([
      Source.Inspectable,
      Source.Impl,
      Source.Entry,
      Source.ApplicationDefinition,
    ]),
    cause: GraphError,
  },
) {
  readonly [SourceErrorTypeId] = SourceErrorTypeId;
  static is(value: unknown): value is SourceError {
    return Predicate.hasProperty(value, SourceErrorTypeId);
  }
}

const workspaceManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    type: Schema.optionalKey(Schema.String),
    exports: Schema.Union([
      Schema.String,
      Schema.Record(Schema.String, Schema.Unknown),
      Schema.Array(Schema.Unknown),
    ]),
  }),
);

const packageRoot = Effect.fn("ModuleGraph.packageRoot")(function* (
  absoluteFilePath: string,
) {
  const path = yield* Path.Path;
  return yield* Project.findPackageRoot(path.dirname(absoluteFilePath)).pipe(
    Effect.mapError((cause) =>
      ModuleReadError.make({ absoluteFilePath, cause: cause.message }),
    ),
  );
});

const readModule = Effect.fn("ModuleGraph.readModule")(function* (
  project: Project.Project,
  source: Source.Source,
  helpers: Overlay.Overlay,
  physicalPath: (filePath: string) => string,
  absoluteFilePath: string,
  nodeConditions: ReadonlyArray<string> | undefined,
  configuration:
    | ReturnType<typeof TypeScriptConfiguration.readTsconfig>
    | undefined,
  appSource: boolean,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const readError = (cause: unknown) =>
    ModuleReadError.make({
      absoluteFilePath,
      cause: globalThis.String(cause),
      ...(Schema.is(
        Schema.Struct({
          loc: Schema.Struct({ line: Schema.Int, column: Schema.Int }),
        }),
      )(cause)
        ? { position: { line: cause.loc.line, column: cause.loc.column + 1 } }
        : null),
    });
  const generatedDirectory =
    physicalPath(path.join(project.confectDirectory, "_generated")) + path.sep;
  const sdkDirectory = path.join(project.functionsDirectory, "_generated");
  const helperText = Overlay.contents(helpers, absoluteFilePath);
  if (
    appSource &&
    helperText === undefined &&
    (yield* packageRoot(absoluteFilePath)) !== project.packageRoot
  ) {
    return yield* ModuleImport.PackageBoundaryError.make({
      importerFilePath: absoluteFilePath,
      moduleSpecifier: source.logicalModulePath,
      absoluteFilePath,
      line: 1,
      column: 1,
    });
  }
  const sourceText =
    helperText ??
    (yield* fileSystem
      .readFileString(absoluteFilePath)
      .pipe(Effect.mapError(readError)));
  const {
    imports,
    defaultExport,
    helperExportNames: exportNames,
  } = yield* Effect.try({
    try: () =>
      ModuleImport.fromSourceText(sourceText, absoluteFilePath, appSource),
    catch: readError,
  });
  const importerUrl = NodeUrl.pathToFileURL(absoluteFilePath);
  const dependencies = yield* Effect.forEach(
    imports,
    Effect.fn("ModuleGraph.resolveImport")(function* (
      moduleImport: (typeof imports)[number],
    ): Effect.fn.Return<
      Dependency | undefined,
      typeof GraphError.Type,
      FileSystem.FileSystem | Path.Path
    > {
      if ("_tag" in moduleImport) {
        return yield* moduleImport;
      }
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
      const relative = ModulePath.isRelative(moduleSpecifier);
      const dynamic = appSource && moduleImport.kind === "dynamic";
      if (
        appSource &&
        /\.c[jt]s(?:[?#]|$)/u.test(moduleSpecifier) &&
        relative
      ) {
        return yield* ModuleImport.CommonJsError.make({
          importerFilePath: absoluteFilePath,
          line,
          column,
          syntax: moduleSpecifier,
        });
      }
      if (
        dynamic &&
        (!moduleImport.deferred ||
          clientSource !== undefined ||
          source.role === "config")
      ) {
        return yield* ModuleImport.StaticImportError.make(diagnostic);
      }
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
        if (
          appSource &&
          /^(?:node:)?module$/u.test(moduleSpecifier) &&
          moduleImport.kind === "static" &&
          Array.contains(moduleImport.importedNames, "createRequire")
        ) {
          return yield* ModuleImport.CommonJsError.make({
            importerFilePath: absoluteFilePath,
            line,
            column,
            syntax: "createRequire",
          });
        }
        return undefined;
      }
      const candidates = yield* Effect.try({
        try: () =>
          ModulePath.candidates(
            moduleSpecifier,
            importerUrl.href,
            configuration === undefined || !appSource || relative
              ? []
              : TypeScriptConfiguration.resolvePathAlias(
                  configuration,
                  moduleSpecifier,
                ),
          ),
        catch: readError,
      });
      const candidateFilePaths = Array.map(
        candidates.candidateFilePaths,
        physicalPath,
      );
      const helperCandidate = Array.findFirst(candidateFilePaths, (filePath) =>
        String.startsWith(filePath, generatedDirectory),
      );
      if (Option.isSome(helperCandidate)) {
        if (!relative || !appSource) {
          return yield* ModuleImport.HelperPathError.make({
            ...diagnostic,
            helperFilePath: helperCandidate.value,
          });
        }
        if (dynamic) {
          return yield* ModuleImport.StaticImportError.make(diagnostic);
        }
        if (
          moduleImport.kind === "static" &&
          moduleImport.form === "reexport"
        ) {
          return yield* ModuleImport.HelperPathError.make({
            ...diagnostic,
            helperFilePath: helperCandidate.value,
          });
        }
      }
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
      const resolved = Option.getOrElse(candidate, () => {
        if (relative) {
          return undefined;
        }
        if (moduleImport.kind === "require") {
          return Option.getOrUndefined(
            requireFilePath(moduleSpecifier, importerUrl),
          );
        }
        return nodeConditions === undefined
          ? Option.getOrUndefined(
              bunFilePath(
                moduleSpecifier,
                appSource
                  ? NodeUrl.pathToFileURL(
                      path.join(project.packageRoot, "package.json"),
                    )
                  : importerUrl,
              ),
            )
          : packageFilePath(moduleSpecifier, importerUrl, nodeConditions);
      });
      if (resolved === undefined) {
        if (
          Array.some(candidateFilePaths, (candidatePath) =>
            String.startsWith(
              candidatePath,
              physicalPath(sdkDirectory) + path.sep,
            ),
          )
        ) {
          return yield* MissingSdkError.make({ ...diagnostic, sdkDirectory });
        }
        if (
          !appSource &&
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
      const resolvedFilePath = Record.has(helpers, resolved)
        ? resolved
        : yield* fileSystem.realPath(resolved).pipe(Effect.mapError(readError));
      const helper = String.startsWith(resolvedFilePath, generatedDirectory);
      if (
        helper &&
        (!relative ||
          !appSource ||
          !Record.has(helpers, resolvedFilePath) ||
          resolved !== resolvedFilePath)
      ) {
        return yield* ModuleImport.HelperPathError.make({
          ...diagnostic,
          helperFilePath: resolvedFilePath,
        });
      }
      if (
        dynamic &&
        (helper ||
          /\.(?:spec|impl)\.ts$/u.test(resolvedFilePath) ||
          Array.some(
            project.tables,
            ({ tableSource }) =>
              physicalPath(tableSource.absoluteFilePath) === resolvedFilePath,
          ))
      ) {
        return yield* ModuleImport.StaticImportError.make(diagnostic);
      }
      const installed = ModulePath.isInstalled(resolvedFilePath);
      const owner =
        helper || installed ? undefined : yield* packageRoot(resolvedFilePath);
      const local = helper || owner === project.packageRoot;
      if (appSource && !local) {
        const boundaryError = ModuleImport.PackageBoundaryError.make({
          ...diagnostic,
          absoluteFilePath: resolvedFilePath,
        });
        if (
          relative ||
          Option.isSome(candidate) ||
          ModulePath.isAbsolute(moduleSpecifier) ||
          String.startsWith(moduleSpecifier, "file:")
        ) {
          return yield* boundaryError;
        }
        if (owner !== undefined) {
          const manifest = yield* fileSystem
            .readFileString(path.join(owner, "package.json"))
            .pipe(
              Effect.flatMap(Schema.decodeEffect(workspaceManifest)),
              Effect.mapError(() => boundaryError),
            );
          if (
            !(
              (manifest.type === "module" &&
                String.endsWith(resolvedFilePath, ".js")) ||
              String.endsWith(resolvedFilePath, ".mjs")
            ) ||
            !(
              moduleSpecifier === manifest.name ||
              String.startsWith(moduleSpecifier, `${manifest.name}/`)
            )
          ) {
            return yield* boundaryError;
          }
        }
      }
      if (local && /\.c[jt]s$/u.test(resolvedFilePath)) {
        return yield* ModuleImport.CommonJsError.make({
          importerFilePath: absoluteFilePath,
          line,
          column,
          syntax: moduleSpecifier,
        });
      }
      if (
        source.role === "config" &&
        (componentPattern.test(moduleSpecifier) ||
          componentPattern.test(path.basename(resolvedFilePath)))
      ) {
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
          appSource: local,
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
      const useResolvedTarget =
        appSource &&
        !relative &&
        (Option.isSome(candidate) ||
          (nodeConditions === undefined &&
            Option.getOrUndefined(bunFilePath(moduleSpecifier, importerUrl)) !==
              resolved));
      if (
        (!local &&
          /^(?:@confect\/(?:core|server)|effect|convex)(?:\/|$)/u.test(
            moduleSpecifier,
          )) ||
        (clientSource === undefined &&
          ModulePath.isInstalled(resolvedFilePath)) ||
        !/\.[mc]?[jt]s$/u.test(resolvedFilePath)
      ) {
        return useResolvedTarget
          ? {
              kind: "external",
              absoluteFilePath: resolvedFilePath,
              appSource: local,
              moduleImport,
            }
          : undefined;
      }
      return {
        absoluteFilePath: resolvedFilePath,
        moduleImport,
        appSource: local,
        ...(helper
          ? { kind: "helper" as const }
          : useResolvedTarget
            ? { kind: "alias" as const }
            : { kind: "source" as const }),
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
            dependency.kind === "alias" || dependency.kind === "external"
              ? NodeUrl.pathToFileURL(dependency.absoluteFilePath).href
              : Overlay.specifier(
                  dependency.kind === "component"
                    ? dependency.wrapperPath
                    : dependency.absoluteFilePath,
                ),
          ) +
          String.slice(current, dependency.moduleImport.end),
  );
  return {
    source,
    defaultExport,
    helperExportNames: exportNames,
    dependencies: resolvedDependencies,
    sourceText:
      helperText !== undefined ||
      rewrittenText !== sourceText ||
      (source.role === "config" &&
        ModulePath.isInstalled(absoluteFilePath) &&
        Array.some(
          imports,
          (entry) =>
            !("_tag" in entry) &&
            entry.kind === "static" &&
            ModulePath.isRelative(entry.moduleSpecifier),
        ))
        ? rewrittenText
        : undefined,
  };
});

/**
 * @internal
 */
export const traverse = Effect.fn("ModuleGraph.traverse")(function* (
  project: Project.Project,
  sources: ReadonlyArray<Source.Source>,
  helperSources: Overlay.Overlay,
  assembleRefs: boolean = false,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const physicalDirectory = (directory: string) =>
    fileSystem.realPath(directory).pipe(
      Effect.mapError((cause) =>
        ModuleReadError.make({
          absoluteFilePath: directory,
          cause: cause.message,
        }),
      ),
    );
  const confectDirectory = yield* physicalDirectory(project.confectDirectory);
  const functionsDirectory = yield* physicalDirectory(
    project.functionsDirectory,
  );
  const physicalPath = (filePath: string) =>
    confectDirectory !== project.confectDirectory &&
    String.startsWith(filePath, project.confectDirectory + path.sep)
      ? path.join(
          confectDirectory,
          path.relative(project.confectDirectory, filePath),
        )
      : functionsDirectory !== project.functionsDirectory &&
          String.startsWith(filePath, project.functionsDirectory + path.sep)
        ? path.join(
            functionsDirectory,
            path.relative(project.functionsDirectory, filePath),
          )
        : filePath;
  const helpers =
    confectDirectory === project.confectDirectory
      ? helperSources
      : Record.fromEntries(
          Array.map(
            Record.toEntries(helperSources),
            ([filePath, text]) => [physicalPath(filePath), text] as const,
          ),
        );
  const configurationPath = path.join(project.packageRoot, "tsconfig.json");
  const readConfigurationError = (cause: unknown) =>
    ModuleReadError.make({
      absoluteFilePath: configurationPath,
      cause: globalThis.String(cause),
    });
  const configuration = (yield* fileSystem
    .exists(configurationPath)
    .pipe(Effect.mapError(readConfigurationError)))
    ? yield* Effect.try({
        try: () => TypeScriptConfiguration.readTsconfig(configurationPath),
        catch: readConfigurationError,
      })
    : undefined;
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
    appSource: boolean,
  ): Effect.Effect<Modules, SourceError, FileSystem.FileSystem | Path.Path> =>
    Effect.gen(function* () {
      if (HashMap.has(modules, absoluteFilePath)) {
        return modules;
      }
      const module = yield* readModule(
        project,
        source,
        helpers,
        physicalPath,
        absoluteFilePath,
        nodeConditions,
        configuration,
        appSource,
      ).pipe(Effect.mapError((cause) => SourceError.make({ source, cause })));
      return yield* Effect.reduce(
        module.dependencies,
        () => HashMap.set(modules, absoluteFilePath, module),
        (current, dependency) =>
          dependency.kind === "external"
            ? Effect.succeed(current)
            : visit(
                current,
                source,
                dependency.absoluteFilePath,
                dependency.appSource,
              ),
      );
    });
  const refsFilePath = path.join(confectDirectory, "_generated", "refs.ts");
  const sourceModules = yield* Effect.reduce(
    sources,
    () => HashMap.empty<string, Module>(),
    (current, source) =>
      visit(current, source, physicalPath(source.absoluteFilePath), true),
  );
  const firstSpec = Array.findFirst(sources, Schema.is(Source.Spec));
  const modules =
    assembleRefs && Option.isSome(firstSpec)
      ? yield* visit(sourceModules, firstSpec.value, refsFilePath, true)
      : sourceModules;
  for (const source of sources) {
    const module = HashMap.getUnsafe(
      modules,
      physicalPath(source.absoluteFilePath),
    );
    if (
      source.role === "impl" &&
      !Array.some(
        module.dependencies,
        (dependency) =>
          dependency.moduleImport.kind === "static" &&
          dependency.moduleImport.form === "value" &&
          dependency.absoluteFilePath ===
            physicalPath(Source.siblingFilePath(source)),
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
        return yield* SourceError.make({
          source: module.source,
          cause: MissingHelperExportError.make({
            importerFilePath,
            moduleSpecifier,
            line,
            column,
            exportName: missing,
          }),
        });
      }
      if (moduleImport.forwardsBinding) {
        return yield* SourceError.make({
          source: module.source,
          cause: ModuleImport.HelperPathError.make({
            importerFilePath,
            moduleSpecifier: moduleImport.moduleSpecifier,
            line: moduleImport.line,
            column: moduleImport.column,
            helperFilePath: absoluteFilePath,
          }),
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
    helpers,
    overlay: Record.fromEntries([
      ...Array.flatMap(entries, ([absoluteFilePath, module]) =>
        module.sourceText === undefined
          ? []
          : [[absoluteFilePath, module.sourceText] as const],
      ),
      ...Array.map(components, ({ wrapperPath, absoluteFilePath }) => {
        const moduleUrl = ModulePath.literal(
          NodeUrl.pathToFileURL(absoluteFilePath).href,
        );
        return [
          wrapperPath,
          `import * as component from ${moduleUrl};
export * from ${moduleUrl};
const definition = component.default;
export default { componentDefinitionPath: ${ModulePath.literal(absoluteFilePath)}, defaultName: definition?._isRoot === false ? definition._name : undefined };`,
        ] as const;
      }),
    ]),
    componentOrigins: Array.map(
      components,
      ({ absoluteFilePath, typeSpecifier }): ComponentOrigin => ({
        componentDefinitionPath: absoluteFilePath,
        typeSpecifier,
      }),
    ),
    dependencyPaths: [
      configurationPath,
      ...Array.map(configuration?.sources ?? [], ModulePath.normalize),
      ...Array.flatMap(entries, ([absoluteFilePath]) =>
        Record.has(helpers, absoluteFilePath) ||
        ModulePath.isInstalled(absoluteFilePath)
          ? []
          : [absoluteFilePath],
      ),
    ],
  };
});

/**
 * @internal
 */
export const fromSources = (...inputs: Parameters<typeof traverse>) =>
  traverse(...inputs).pipe(
    Effect.mapError((error) => (SourceError.is(error) ? error.cause : error)),
  );
