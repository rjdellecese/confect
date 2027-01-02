import * as String from "effect/String";
import * as NodeModule from "node:module";
import * as NodeUrl from "node:url";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as TypeScriptConfiguration from "get-tsconfig";
import * as ModuleResolution from "import-meta-resolve";
import type * as ConfectApp from "../ConfectApp";
import * as Project from "../Project";
import * as Source from "../Source";
import * as ConvexModule from "./ConvexModule";
import * as Evaluation from "./Evaluation";
import * as ModuleImport from "./ModuleImport";
import * as ModulePath from "./ModulePath";
import * as Overlay from "./Overlay";
import * as RuntimeImports from "./RuntimeImports";
import * as WatchBatch from "./WatchBatch";

const ModuleReadErrorTypeId = "~@confect/compiler/ConfectApp/ModuleReadError";
/**
 * A module or its TypeScript configuration could not be read or parsed.
 *
 * @category Errors
 */
export class ModuleReadError extends Schema.TaggedError<ModuleReadError>()(
  "ModuleReadError",
  {
    absoluteFilePath: Source.FileSystemPath,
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

const ImportElisionConflictErrorTypeId =
  "~@confect/compiler/ConfectApp/ImportElisionConflictError";
/**
 * A nested TypeScript config changes which imports the target keeps compared
 * with the app's `tsconfig.json`.
 *
 * @category Errors
 */
export class ImportElisionConflictError extends Schema.TaggedError<ImportElisionConflictError>()(
  "ImportElisionConflictError",
  {
    absoluteFilePath: Source.FileSystemPath,
    configurationFilePath: Source.FileSystemPath,
    appVerbatimModuleSyntax: Schema.Boolean,
    configurationPaths: Schema.Array(Source.FileSystemPath),
  },
) {
  readonly [ImportElisionConflictErrorTypeId] =
    ImportElisionConflictErrorTypeId;
  static is(value: unknown): value is ImportElisionConflictError {
    return Predicate.hasProperty(value, ImportElisionConflictErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: ${this.configurationFilePath} changes which imports survive. Set verbatimModuleSyntax to ${this.appVerbatimModuleSyntax} there to match the app, or use explicit import type and export type declarations for types.`;
  }
}

const importFields = {
  importerFilePath: Source.FileSystemPath,
  moduleSpecifier: Source.ModuleSpecifier,
  line: Schema.Int,
  column: Schema.Int,
};
const UnsupportedJsxErrorTypeId =
  "~@confect/compiler/ConfectApp/UnsupportedJsxError";
/**
 * A local JSX or TSX file cannot be loaded consistently by both workers.
 *
 * @category Errors
 */
export class UnsupportedJsxError extends Schema.TaggedError<UnsupportedJsxError>()(
  "UnsupportedJsxError",
  { ...importFields, absoluteFilePath: Source.FileSystemPath },
) {
  readonly [UnsupportedJsxErrorTypeId] = UnsupportedJsxErrorTypeId;
  static is(value: unknown): value is UnsupportedJsxError {
    return Predicate.hasProperty(value, UnsupportedJsxErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Cannot load ${this.absoluteFilePath} on both hosts. Move shared backend code to a .ts or .js module.`;
  }
}

const UnresolvedImportErrorTypeId =
  "~@confect/compiler/ConfectApp/UnresolvedImportError";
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
    candidateFilePaths: Schema.Array(Source.FileSystemPath),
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

const UnsupportedSdkImportErrorTypeId =
  "~@confect/compiler/ConfectApp/UnsupportedSdkImportError";
/**
 * A runtime import cannot be satisfied by the in-memory SDK.
 *
 * @category Errors
 */
export class UnsupportedSdkImportError extends Schema.TaggedError<UnsupportedSdkImportError>()(
  "UnsupportedSdkImportError",
  { ...importFields, sdkDirectory: Source.FileSystemPath },
) {
  readonly [UnsupportedSdkImportErrorTypeId] = UnsupportedSdkImportErrorTypeId;
  static is(value: unknown): value is UnsupportedSdkImportError {
    return Predicate.hasProperty(value, UnsupportedSdkImportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Unsupported SDK import ${this.moduleSpecifier}. Use static named imports from api or server in ${this.sdkDirectory}.`;
  }
}

const MissingSdkExportErrorTypeId =
  "~@confect/compiler/ConfectApp/MissingSdkExportError";
/**
 * A named import or re-export references a missing SDK runtime binding.
 *
 * @category Errors
 */
export class MissingSdkExportError extends Schema.TaggedError<MissingSdkExportError>()(
  "MissingSdkExportError",
  { ...importFields, exportName: Source.ExportName },
) {
  readonly [MissingSdkExportErrorTypeId] = MissingSdkExportErrorTypeId;
  static is(value: unknown): value is MissingSdkExportError {
    return Predicate.hasProperty(value, MissingSdkExportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.moduleSpecifier} has no SDK runtime export named ${this.exportName}.`;
  }
}

const MissingSdkErrorTypeId = "~@confect/compiler/ConfectApp/MissingSdkError";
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
    sdkDirectory: Source.FileSystemPath,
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

const ServerImportErrorTypeId =
  "~@confect/compiler/ConfectApp/ServerImportError";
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
  "~@confect/compiler/ConfectApp/MissingHelperExportError";

/**
 * A value import references a missing or type-only helper export.
 *
 * @category Errors
 */
export class MissingHelperExportError extends Schema.TaggedError<MissingHelperExportError>()(
  "MissingHelperExportError",
  {
    ...importFields,
    exportName: Source.ExportName,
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
  "~@confect/compiler/ConfectApp/MissingSpecImportError";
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
  "~@confect/compiler/ConfectApp/MissingDefaultExportError";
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

const bunImportConditions = () => [
  "bun",
  "node",
  "import",
  ...(Array.contains(process.execArgv, "--no-addons") ? [] : ["node-addons"]),
  ...Array.flatMap(process.execArgv, (argument, index) =>
    Match.value(argument).pipe(
      Match.when(String.startsWith("--conditions="), (flag) => [
        String.slice(flag, "--conditions=".length),
      ]),
      Match.orElse(() =>
        process.execArgv[index - 1] === "--conditions" ? [argument] : [],
      ),
    ),
  ),
];

type DeploymentPlatform =
  (typeof RuntimeImports.platforms)[ConfectApp.Group["runtime"]];
const packageReplacement = (
  project: WatchBatch.Declarations,
  platform: DeploymentPlatform | undefined,
  moduleSpecifier: string,
) =>
  platform === RuntimeImports.platforms.Convex &&
  project.isolateBrowserRemaps !== undefined &&
  Record.has(project.isolateBrowserRemaps, moduleSpecifier)
    ? project.isolateBrowserRemaps[moduleSpecifier]
    : undefined;
const deploymentImportConditions = (
  platform: DeploymentPlatform,
  kind: "import" | "require" = "import",
) => [kind, ...RuntimeImports.packageConditions, platform];
type PackageResolutionEnvironment = Data.TaggedEnum<{
  Worker: { readonly conditions: ReadonlyArray<string> | undefined };
  Deployment: {
    readonly platform: DeploymentPlatform;
    readonly validateInstalledImports: boolean;
  };
  Definitions: Record<never, never>;
}>;
const PackageResolutionEnvironment =
  Data.taggedEnum<PackageResolutionEnvironment>();

const packageTargetUrl = (
  moduleSpecifier: string,
  importerUrl: URL,
  conditions: ReadonlyArray<string>,
  preserveSymlinks = false,
) =>
  Result.try({
    try: () =>
      ModuleResolution.moduleResolve(
        moduleSpecifier,
        importerUrl,
        new Set(conditions),
        preserveSymlinks,
      ),
    catch: (cause) =>
      Predicate.hasProperty(cause, "url") && Predicate.isString(cause.url)
        ? cause.url
        : undefined,
  });

const resolveAppPackageTarget = Effect.fnUntraced(function* (
  moduleSpecifier: string,
  importerUrl: URL,
  environment: PackageResolutionEnvironment,
  packagePrefix: string,
  batch: WatchBatch.WatchBatch | undefined,
) {
  const conditions = Match.valueTags(environment, {
    Worker: (worker) => worker.conditions ?? bunImportConditions(),
    Deployment: ({ platform }) => deploymentImportConditions(platform),
    Definitions: () =>
      deploymentImportConditions(RuntimeImports.platforms.Convex),
  });
  const resolution = packageTargetUrl(moduleSpecifier, importerUrl, conditions);
  const targetUrl = Result.merge(resolution);
  if (targetUrl === undefined) {
    return undefined;
  }
  const target = Option.liftThrowable(NodeUrl.fileURLToPath)(targetUrl);
  if (Option.isNone(target)) {
    return undefined;
  }
  if (environment._tag === "Definitions" && Result.isSuccess(resolution)) {
    return target.value;
  }
  if (ModulePath.isInstalled(target.value)) {
    return environment._tag === "Deployment" &&
      environment.validateInstalledImports &&
      Result.isSuccess(resolution)
      ? target.value
      : undefined;
  }
  if (!String.startsWith(target.value, packagePrefix)) {
    return undefined;
  }
  if (batch !== undefined) {
    yield* batch.inputs.observeFile(target.value);
  }
  if (Result.isSuccess(resolution)) {
    return environment._tag !== "Worker" || environment.conditions === undefined
      ? target.value
      : undefined;
  }
  if (environment._tag === "Worker" || !/\.[mc]?js$/u.test(target.value)) {
    return undefined;
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const typescriptTarget = String.replace(target.value, /js$/u, "ts");
  if (batch !== undefined) {
    yield* batch.inputs.observeFile(typescriptTarget);
  }
  const exists = yield* fileSystem
    .exists(typescriptTarget)
    .pipe(Effect.orElseSucceed(() => false));
  return exists ? typescriptTarget : undefined;
});

const componentPattern = /(?:^|\/)convex\.config(?:\.[mc]?[jt]s)?$/u;

/**
 * @internal
 */
export const isComponentSpecifier = (moduleSpecifier: string) =>
  componentPattern.test(
    ModulePath.isRelative(moduleSpecifier)
      ? String.replace(moduleSpecifier, /[?#].*$/u, "")
      : moduleSpecifier,
  );

const isCandidateFile = (
  fileSystem: FileSystem.FileSystem,
  batch: WatchBatch.WatchBatch | undefined,
  candidatePath: string,
) =>
  (batch?.inputs.observeFile(candidatePath) ?? Effect.void).pipe(
    Effect.andThen(fileSystem.stat(candidatePath)),
    Effect.map(({ type }) => type === "File"),
    Effect.orElseSucceed(() => false),
  );

const matchesDefinition = (
  fileSystem: FileSystem.FileSystem,
  candidate: string | undefined,
  componentFilePath: string,
) =>
  candidate === undefined
    ? Effect.succeed(false)
    : fileSystem.realPath(candidate).pipe(
        Effect.match({
          onFailure: () => false,
          onSuccess: (resolved) => resolved === componentFilePath,
        }),
      );

/**
 * @internal
 */
export const resolvesFromConfig = Effect.fn("ModuleGraph.resolvesFromConfig")(
  function* (
    project: WatchBatch.Declarations,
    runtimeImports: ModuleGraph["runtimeImports"],
    configFilePath: string,
    componentImport: ComponentImport,
  ) {
    const { moduleSpecifier } = componentImport.moduleImport;
    if (componentImport.resolution === "fixed") {
      return componentImport.appSource;
    }
    if (
      project.isolateBrowserRemaps !== undefined &&
      Record.has(project.isolateBrowserRemaps, moduleSpecifier)
    ) {
      return false;
    }
    const fileSystem = yield* FileSystem.FileSystem;
    const batch = yield* WatchBatch.current;
    const importerUrl = NodeUrl.pathToFileURL(configFilePath);
    const aliases = yield* Effect.fromResult(
      runtimeImports.pathAliasCandidates(configFilePath, moduleSpecifier),
    );
    const { candidateFilePaths } = ModulePath.candidates(
      moduleSpecifier,
      importerUrl.href,
      aliases,
    );
    const alias = yield* Effect.findFirst(candidateFilePaths, (candidatePath) =>
      isCandidateFile(fileSystem, batch, candidatePath),
    );
    const resolved = Option.getOrElse(alias, () =>
      packageFilePath(
        moduleSpecifier,
        importerUrl,
        deploymentImportConditions(RuntimeImports.platforms.Convex),
      ),
    );
    const { absoluteFilePath } = componentImport;
    const sameTarget = yield* matchesDefinition(
      fileSystem,
      resolved,
      absoluteFilePath,
    );
    if (
      !sameTarget ||
      componentImport.appSource ||
      ModulePath.isInstalled(absoluteFilePath)
    ) {
      return sameTarget;
    }
    return yield* packageRoot(absoluteFilePath).pipe(
      Effect.flatMap((owner) =>
        isWorkspaceExport(
          owner,
          project.packageRoot,
          absoluteFilePath,
          moduleSpecifier,
        ),
      ),
      Effect.orElseSucceed(() => false),
    );
  },
);

const sdkJavaScriptPath = (candidatePath: string) =>
  Source.FileSystemPath.make(
    String.replace(candidatePath, /(?:\.[jt]s)?$/u, ".js"),
  );
const componentTypeSpecifier = Effect.fn("ModuleGraph.componentTypeSpecifier")(
  function* (
    project: WatchBatch.Declarations,
    moduleSpecifier: string | undefined,
    componentFilePath: string,
    resolutionConditions: ReadonlyArray<string> | undefined,
  ) {
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const batch = yield* WatchBatch.current;
    const generatedDirectory = path.join(
      project.confectDirectory,
      "_generated",
    );
    if (
      moduleSpecifier !== undefined &&
      componentPattern.test(moduleSpecifier) &&
      !String.startsWith(moduleSpecifier, ".")
    ) {
      const typeSpecifier = String.replace(
        moduleSpecifier,
        /convex\.config(?:\.[mc]?[jt]s)?$/u,
        "_generated/component.js",
      );
      const importerUrl = NodeUrl.pathToFileURL(
        path.join(generatedDirectory, "components.ts"),
      );
      const definitionFilePath =
        resolutionConditions === undefined
          ? Option.getOrUndefined(bunFilePath(moduleSpecifier, importerUrl))
          : packageFilePath(moduleSpecifier, importerUrl, resolutionConditions);
      const typeConditions = ["types", "import"];
      const typeFilePath = packageFilePath(
        typeSpecifier,
        importerUrl,
        typeConditions,
      );
      if (
        typeFilePath !== undefined &&
        (yield* matchesDefinition(
          fileSystem,
          definitionFilePath,
          componentFilePath,
        ))
      ) {
        if (batch !== undefined) {
          yield* batch.inputs.observeFile(typeFilePath);
        }
        return Source.ModuleSpecifier.make(typeSpecifier);
      }
      if (batch !== undefined && !ModulePath.isInstalled(componentFilePath)) {
        yield* resolveAppPackageTarget(
          typeSpecifier,
          importerUrl,
          PackageResolutionEnvironment.Worker({ conditions: typeConditions }),
          project.packageRoot + path.sep,
          batch,
        );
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
    const typeExtension = yield* Effect.findFirst(
      [".d.ts", ".ts"],
      (extension) => {
        const typeFilePath = componentPath + extension;
        return (batch?.inputs.observeFile(typeFilePath) ?? Effect.void).pipe(
          Effect.andThen(fileSystem.exists(typeFilePath)),
        );
      },
    );
    return Match.valueTags(typeExtension, {
      Some: () =>
        Source.ModuleSpecifier.make(
          `./${Array.join(String.split(path.relative(generatedDirectory, componentPath), path.sep), "/")}.js`,
        ),
      None: () => undefined,
    });
  },
);

interface ComponentOrigin {
  readonly componentDefinitionPath: Source.FileSystemPath;
  readonly typeSpecifier: Source.ModuleSpecifier | undefined;
}

interface ResolvedImport {
  readonly workspacePackageRoot?: Source.PackageRoot;
  readonly resolution: typeof RuntimeImports.Resolution.Type;
  readonly absoluteFilePath: Source.FileSystemPath;
  readonly urlSuffix: string;
  readonly moduleImport: ModuleImport.ModuleImport;
  readonly appSource: boolean;
  readonly workerSpecifier: Source.ModuleSpecifier | undefined;
}

type TraversalTarget = Data.TaggedEnum<{
  Inspection: Record<never, never>;
  Definitions: Record<never, never>;
  Validation: Record<never, never>;
  Deployment: Pick<ModuleGraph, "checkedModules" | "configuration"> & {
    readonly platform: DeploymentPlatform;
    readonly inspectableByFilePath: Readonly<
      Record<Source.FileSystemPath, Source.Inspectable>
    >;
  };
}>;
/**
 * @internal
 */
export const TraversalTarget = Data.taggedEnum<TraversalTarget>();

type Dependency = Data.TaggedEnum<{
  Source: ResolvedImport;
  External: ResolvedImport;
  Helper: ResolvedImport;
  Sdk: ResolvedImport;
  Component: ResolvedImport & {
    readonly wrapperPath: Source.FileSystemPath;
    readonly typeSpecifier: Source.ModuleSpecifier | undefined;
  };
}>;
const Dependency = Data.taggedEnum<Dependency>();

class ServerOnly extends Data.TaggedClass("ServerOnly")<{
  readonly moduleImport: ModuleImport.ModuleImport;
}> {
  readonly workerSpecifier = Source.ModuleSpecifier.make(
    "data:text/javascript,export{}",
  );
}

/**
 * @internal
 */
export type ComponentImport = Data.TaggedEnum.Value<Dependency, "Component">;

interface Module {
  readonly rootSource: Source.Source;
  readonly hasPlatformImports: boolean;
  readonly dependencies: ReadonlyArray<Dependency>;
  readonly hasDefaultExport: boolean;
  readonly helperExportNames: ReadonlyArray<Source.ExportName>;
  readonly workerSourceText: Source.SourceText | undefined;
  readonly applicationSourceText: Source.SourceText | undefined;
  readonly configurationPaths: ReadonlyArray<Source.FileSystemPath>;
  readonly nodeRequirement: RuntimeImports.NodeRequirement | undefined;
}

interface Traversal {
  readonly modules: HashMap.HashMap<Source.FileSystemPath, Module>;
  readonly hasImportCycle: boolean;
}

interface TraversalPaths {
  readonly physicalPath: (filePath: string) => Source.FileSystemPath;
  readonly generatedDirectory: Source.FileSystemPath;
  readonly tableSourceByGeneratedPath: HashMap.HashMap<
    Source.FileSystemPath,
    typeof Source.Table.Type
  >;
  readonly physicalTableSourcePaths: Effect.Effect<
    HashSet.HashSet<Source.FileSystemPath>
  >;
}

/**
 * @internal
 */
export interface ModuleGraph extends Evaluation.WorkerLoader {
  readonly configuration:
    | ReturnType<typeof TypeScriptConfiguration.readTsconfig>
    | undefined;
  readonly checkedModules: Traversal["modules"];
  readonly usesPackageMaps: boolean;
  readonly workspacePackageRoots: ReadonlyArray<Source.PackageRoot>;
  readonly runtimeImports: Omit<
    RuntimeImports.RuntimeImports,
    "deploymentGraphs"
  >;
  readonly refsFilePath: Source.FileSystemPath;
  readonly virtualSources: Overlay.Overlay;
  readonly componentOrigins: ReadonlyArray<ComponentOrigin>;
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
}

const requiresClientValidation = (module: Module, source: Source.Source) =>
  Schema.is(Source.Inspectable)(source) &&
  !Schema.is(Source.Inspectable)(module.rootSource);

const GraphError = Schema.Union([
  ModuleImport.Violation,
  ImportElisionConflictError,
  UnsupportedJsxError,
  ModuleReadError,
  MissingSdkError,
  MissingSdkExportError,
  UnsupportedSdkImportError,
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
    configurationPaths: Schema.Array(Source.FileSystemPath),
  },
) {
  readonly [SourceErrorTypeId] = SourceErrorTypeId;
  static is(value: unknown): value is SourceError {
    return Predicate.hasProperty(value, SourceErrorTypeId);
  }
}

const isWorkspaceExport = (
  scope: string,
  appPackageRoot: string,
  absoluteFilePath: Source.FileSystemPath,
  moduleSpecifier: string,
) =>
  Project.readPackageOwner(scope, appPackageRoot).pipe(
    Effect.match({
      onFailure: () => false,
      onSuccess: ({ scopeType, manifest }) =>
        (String.endsWith(absoluteFilePath, ".mjs") ||
          (scopeType === "module" &&
            String.endsWith(absoluteFilePath, ".js"))) &&
        manifest.name !== undefined &&
        manifest.exports !== undefined &&
        (moduleSpecifier === manifest.name ||
          String.startsWith(moduleSpecifier, `${manifest.name}/`)),
    }),
  );

const packageRoot = Effect.fn("ModuleGraph.packageRoot")(function* (
  absoluteFilePath: Source.FileSystemPath,
) {
  const path = yield* Path.Path;
  return yield* Project.findPackageRoot(path.dirname(absoluteFilePath)).pipe(
    Effect.mapError((cause) =>
      ModuleReadError.make({ absoluteFilePath, cause: cause.message }),
    ),
  );
});

const requiresNode = (entry: ModuleImport.ModuleImport) => {
  if (RuntimeImports.isAsyncHooks(entry.moduleSpecifier)) {
    return (
      entry._tag !== "Static" ||
      (entry.form !== "sideEffect" &&
        (entry.importedNames.length === 0 ||
          Array.some(
            entry.importedNames,
            (name) => name !== "AsyncLocalStorage" && name !== "AsyncResource",
          )))
    );
  }
  return (
    NodeModule.isBuiltin(entry.moduleSpecifier) ||
    /^(?:node:|@confect\/server\/(?:node|RegisteredNodeFunction)$|@effect\/platform-node(?:\/|$))/u.test(
      entry.moduleSpecifier,
    )
  );
};

/**
 * @internal
 */
export const nodeRequirementFromAnalysis = ({
  imports,
  usesNode,
}: Pick<
  ReturnType<typeof ModuleImport.analyzeSourceText>,
  "imports" | "usesNode"
>): RuntimeImports.NodeRequirement | undefined =>
  usesNode
    ? { _tag: "Directive" }
    : Array.findFirst(
        imports,
        (entry): entry is ModuleImport.ModuleImport =>
          !ModuleImport.isError(entry) && requiresNode(entry),
      ).pipe(
        Option.map(({ moduleSpecifier, line, column }) => ({
          _tag: "Import" as const,
          moduleSpecifier,
          line,
          column,
        })),
        Option.getOrUndefined,
      );

const configurationReadError = (absoluteFilePath: string) => (cause: unknown) =>
  ModuleReadError.make({
    absoluteFilePath: Source.FileSystemPath.make(absoluteFilePath),
    cause: globalThis.String(cause),
  });

const readConfiguration = (configurationFilePath: string) =>
  Effect.try({
    try: () => TypeScriptConfiguration.readTsconfig(configurationFilePath),
    catch: configurationReadError(configurationFilePath),
  });

const checkImportElision = Effect.fn("ModuleGraph.checkImportElision")(
  function* (
    appPackageRoot: string,
    absoluteFilePath: Source.FileSystemPath,
    appVerbatimModuleSyntax: boolean,
  ) {
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const directories = Array.initNonEmpty(
      String.split(path.relative(appPackageRoot, absoluteFilePath), path.sep),
    );
    const candidates = Array.reverse(
      Array.map(directories, (_, index) =>
        Source.FileSystemPath.make(
          path.join(
            appPackageRoot,
            ...Array.take(directories, index + 1),
            "tsconfig.json",
          ),
        ),
      ),
    );
    const nearest = yield* Effect.findFirst(candidates, (candidate) =>
      fileSystem
        .exists(candidate)
        .pipe(Effect.mapError(configurationReadError(candidate))),
    );
    if (Option.isNone(nearest)) {
      return candidates;
    }
    const configuration = yield* readConfiguration(nearest.value);
    const configurationPaths = [
      ...candidates,
      ...Array.map(configuration.sources ?? [], (sourcePath) =>
        Source.FileSystemPath.make(ModulePath.normalize(sourcePath)),
      ),
    ];
    if (
      (configuration.config.compilerOptions?.verbatimModuleSyntax === true) !==
      appVerbatimModuleSyntax
    ) {
      return yield* ImportElisionConflictError.make({
        absoluteFilePath,
        configurationFilePath: nearest.value,
        appVerbatimModuleSyntax,
        configurationPaths,
      });
    }
    return configurationPaths;
  },
);

const readModule = Effect.fn("ModuleGraph.readModule")(function* (
  project: WatchBatch.Declarations,
  rootSource: Source.Source,
  virtualSources: Overlay.Overlay,
  {
    physicalPath,
    generatedDirectory,
    tableSourceByGeneratedPath,
    physicalTableSourcePaths,
  }: TraversalPaths,
  absoluteFilePath: Source.FileSystemPath,
  activeConditions: ReadonlyArray<string> | undefined,
  configuration: ModuleGraph["configuration"],
  appSource: boolean,
  traversalTarget: TraversalTarget,
  checkedSourceText: string | undefined,
) {
  const checkingDefinitions = traversalTarget._tag === "Definitions";
  const platform = Match.valueTags(traversalTarget, {
    Definitions: () => RuntimeImports.platforms.Convex,
    Deployment: (target) => target.platform,
    Validation: () => undefined,
    Inspection: () => undefined,
  });
  const resolutionConditions = checkingDefinitions
    ? deploymentImportConditions(RuntimeImports.platforms.Convex)
    : activeConditions;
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
  const sdkDirectory = Source.FileSystemPath.make(
    path.join(project.functionsDirectory, "_generated"),
  );
  const sdkPrefix = physicalPath(sdkDirectory) + path.sep;
  const hasVirtualSdk = Record.has(
    virtualSources,
    Source.FileSystemPath.make(sdkPrefix + "api.js"),
  );
  const virtualText = Overlay.contents(virtualSources, absoluteFilePath);
  const batch = yield* WatchBatch.current;
  if (batch !== undefined && virtualText === undefined) {
    yield* batch.inputs.observeFile(absoluteFilePath);
  }
  if (
    absoluteFilePath === physicalPath(rootSource.absoluteFilePath) &&
    (yield* packageRoot(absoluteFilePath)) !== project.packageRoot
  ) {
    return yield* ModuleImport.PackageBoundaryError.make({
      importerFilePath: absoluteFilePath,
      moduleSpecifier: Source.ModuleSpecifier.make(
        rootSource.logicalModulePath,
      ),
      absoluteFilePath,
      line: 1,
      column: 1,
    });
  }
  const sourceText =
    virtualText ??
    checkedSourceText ??
    (yield* fileSystem
      .readFileString(absoluteFilePath)
      .pipe(Effect.mapError(readError)));
  const verbatimModuleSyntax =
    appSource &&
    configuration?.config.compilerOptions?.verbatimModuleSyntax === true;
  const {
    imports,
    hasElidableImports,
    usesNode,
    hasDefaultExport,
    helperExportNames: exportNames,
  } = yield* Effect.try({
    try: () =>
      ModuleImport.analyzeSourceText(
        sourceText,
        absoluteFilePath,
        appSource,
        verbatimModuleSyntax,
      ),
    catch: readError,
  });
  const configurationPaths =
    hasElidableImports && virtualText === undefined
      ? yield* checkImportElision(
          project.packageRoot,
          absoluteFilePath,
          verbatimModuleSyntax,
        )
      : [];
  const importerUrl = NodeUrl.pathToFileURL(absoluteFilePath);
  const clientSource = Schema.is(Source.Inspectable)(rootSource)
    ? rootSource
    : undefined;
  const dependencies = yield* Effect.forEach(
    imports,
    Effect.fn("ModuleGraph.resolveImport")(function* (
      moduleImport: (typeof imports)[number],
    ): Effect.fn.Return<
      Dependency | ServerOnly | undefined,
      typeof GraphError.Type,
      FileSystem.FileSystem | Path.Path
    > {
      if (ModuleImport.isError(moduleImport)) {
        return yield* moduleImport;
      }
      const { moduleSpecifier, line, column } = moduleImport;
      const diagnostic = {
        importerFilePath: absoluteFilePath,
        moduleSpecifier,
        line,
        column,
      };
      const relative = ModulePath.isRelative(moduleSpecifier);
      const browserReplacement = appSource
        ? packageReplacement(project, platform, moduleSpecifier)
        : undefined;
      const dynamic = appSource && moduleImport._tag === "Dynamic";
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
        (!moduleImport.insideFunction ||
          clientSource !== undefined ||
          rootSource.role === "config")
      ) {
        return yield* ModuleImport.StaticImportRequiredError.make(diagnostic);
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
      if (
        browserReplacement === undefined &&
        NodeModule.isBuiltin(moduleSpecifier)
      ) {
        return undefined;
      }
      const tableSource =
        virtualText !== undefined && relative
          ? HashMap.get(tableSourceByGeneratedPath, absoluteFilePath)
          : Option.none();
      const candidates = Option.isSome(tableSource)
        ? {
            candidateFilePaths: [tableSource.value.absoluteFilePath],
            urlSuffix: "",
          }
        : yield* Effect.try({
            try: () =>
              ModulePath.candidates(
                moduleSpecifier,
                importerUrl.href,
                browserReplacement !== undefined
                  ? [browserReplacement]
                  : configuration === undefined || !appSource || relative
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
      const helperCandidate = Array.findFirst(
        candidateFilePaths,
        String.startsWith(generatedDirectory),
      );
      const helperResolution = Match.valueTags(helperCandidate, {
        None: () => undefined,
        Some: ({ value: helperFilePath }) => {
          if (
            !relative ||
            !appSource ||
            (moduleImport._tag === "Static" && moduleImport.form === "reexport")
          ) {
            return Effect.fail(
              ModuleImport.HelperPathError.make({
                ...diagnostic,
                helperFilePath,
              }),
            );
          }
          if (dynamic) {
            return Effect.fail(
              ModuleImport.StaticImportRequiredError.make(diagnostic),
            );
          }
          const helperTarget = Array.findFirst(candidateFilePaths, (filePath) =>
            Record.has(virtualSources, filePath),
          );
          return Match.valueTags(helperTarget, {
            Some: ({ value: resolvedHelperFilePath }) =>
              Effect.succeed(
                Dependency.Helper({
                  resolution: "fixed",
                  absoluteFilePath: resolvedHelperFilePath,
                  urlSuffix: "",
                  moduleImport,
                  appSource: true,
                  workerSpecifier: Overlay.specifier(resolvedHelperFilePath),
                }),
              ),
            None: () =>
              Effect.fail(
                UnresolvedImportError.make({
                  ...diagnostic,
                  candidateFilePaths,
                }),
              ),
          });
        },
      });
      if (helperResolution !== undefined) {
        return yield* helperResolution;
      }
      const candidate = yield* Match.value(moduleImport).pipe(
        Match.tag("Require", () =>
          Effect.succeed(requireFilePath(moduleSpecifier, importerUrl)),
        ),
        Match.tag("Static", "Dynamic", () =>
          Effect.findFirst(candidateFilePaths, (candidatePath) =>
            hasVirtualSdk && String.startsWith(candidatePath, sdkPrefix)
              ? Effect.succeed(
                  relative ||
                    Record.has(
                      virtualSources,
                      sdkJavaScriptPath(candidatePath),
                    ),
                )
              : isCandidateFile(fileSystem, batch, candidatePath),
          ),
        ),
        Match.exhaustive,
      );
      if (
        hasVirtualSdk &&
        Option.isSome(candidate) &&
        String.startsWith(candidate.value, sdkPrefix)
      ) {
        const sdkFilePath = Source.FileSystemPath.make(
          sdkJavaScriptPath(candidate.value),
        );
        if (
          !Record.has(virtualSources, sdkFilePath) ||
          candidates.urlSuffix !== "" ||
          moduleImport._tag !== "Static" ||
          (moduleImport.form !== "sideEffect" &&
            moduleImport.importedNames.length === 0)
        ) {
          return yield* UnsupportedSdkImportError.make({
            ...diagnostic,
            sdkDirectory,
          });
        }
        return Dependency.Sdk({
          resolution: "fixed",
          absoluteFilePath: sdkFilePath,
          urlSuffix: "",
          moduleImport,
          appSource: true,
          workerSpecifier: Overlay.specifier(sdkFilePath),
        });
      }
      if (
        hasVirtualSdk &&
        !checkingDefinitions &&
        appSource &&
        moduleSpecifier === "server-only" &&
        Option.isNone(candidate)
      ) {
        return new ServerOnly({ moduleImport });
      }
      const resolution =
        Option.isSome(candidate) ||
        browserReplacement !== undefined ||
        ModulePath.isAbsolute(moduleSpecifier) ||
        String.startsWith(moduleSpecifier, "file:")
          ? ("fixed" as const)
          : ("package" as const);
      const deploymentPackage =
        platform !== undefined &&
        appSource &&
        !relative &&
        resolution === "package";
      const resolvedCandidate = Match.valueTags(candidate, {
        Some: ({ value }) => value,
        None: () => {
          if (
            relative ||
            browserReplacement !== undefined ||
            moduleImport._tag === "Require" ||
            deploymentPackage
          ) {
            return undefined;
          }
          return Match.value(resolutionConditions).pipe(
            Match.when(undefined, () =>
              Option.getOrUndefined(
                bunFilePath(
                  moduleSpecifier,
                  appSource
                    ? NodeUrl.pathToFileURL(
                        path.join(project.packageRoot, "package.json"),
                      )
                    : importerUrl,
                ),
              ),
            ),
            Match.when(Match.defined, (conditions) =>
              packageFilePath(moduleSpecifier, importerUrl, conditions),
            ),
            Match.exhaustive,
          );
        },
      });
      const resolved =
        resolvedCandidate === undefined &&
        appSource &&
        !relative &&
        browserReplacement === undefined &&
        moduleImport._tag !== "Require" &&
        (deploymentPackage ||
          batch !== undefined ||
          activeConditions === undefined)
          ? yield* resolveAppPackageTarget(
              moduleSpecifier,
              importerUrl,
              deploymentPackage
                ? checkingDefinitions
                  ? PackageResolutionEnvironment.Definitions()
                  : PackageResolutionEnvironment.Deployment({
                      platform,
                      validateInstalledImports: clientSource !== undefined,
                    })
                : PackageResolutionEnvironment.Worker({
                    conditions: activeConditions,
                  }),
              project.packageRoot + path.sep,
              batch,
            )
          : resolvedCandidate;
      if (resolved === undefined) {
        if (deploymentPackage) {
          return undefined;
        }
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
        if (!appSource && moduleImport._tag !== "Static") {
          return undefined;
        }
        return yield* UnresolvedImportError.make({
          ...diagnostic,
          candidateFilePaths,
        });
      }
      if (
        batch !== undefined &&
        appSource &&
        !relative &&
        String.startsWith(resolved, project.packageRoot + path.sep) &&
        !String.startsWith(resolved, generatedDirectory)
      ) {
        yield* batch.inputs.observeFile(resolved);
      }
      const resolvedFilePath = Source.FileSystemPath.make(
        String.startsWith(resolved, generatedDirectory)
          ? resolved
          : yield* fileSystem
              .realPath(resolved)
              .pipe(Effect.mapError(readError)),
      );
      if (
        hasVirtualSdk &&
        (String.startsWith(resolved, sdkPrefix) ||
          String.startsWith(resolvedFilePath, sdkPrefix))
      ) {
        return yield* UnsupportedSdkImportError.make({
          ...diagnostic,
          sdkDirectory,
        });
      }
      if (String.startsWith(resolvedFilePath, generatedDirectory)) {
        return yield* ModuleImport.HelperPathError.make({
          ...diagnostic,
          helperFilePath: resolvedFilePath,
        });
      }
      if (
        dynamic &&
        (/\.(?:spec|impl)\.ts$/u.test(resolvedFilePath) ||
          (yield* Effect.map(
            physicalTableSourcePaths,
            HashSet.has(resolvedFilePath),
          )))
      ) {
        return yield* ModuleImport.StaticImportRequiredError.make(diagnostic);
      }
      const installed = ModulePath.isInstalled(resolvedFilePath);
      const owner = installed
        ? undefined
        : yield* packageRoot(resolvedFilePath);
      const local = owner === project.packageRoot;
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
        if (
          owner !== undefined &&
          !(yield* isWorkspaceExport(
            owner,
            project.packageRoot,
            resolvedFilePath,
            moduleSpecifier,
          ))
        ) {
          return yield* boundaryError;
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
      if (local && /\.[jt]sx$/iu.test(resolvedFilePath)) {
        return yield* UnsupportedJsxError.make({
          ...diagnostic,
          absoluteFilePath: resolvedFilePath,
        });
      }
      if (
        rootSource.role === "config" &&
        (componentPattern.test(moduleSpecifier) ||
          componentPattern.test(path.basename(resolvedFilePath)))
      ) {
        const typeSpecifier = yield* componentTypeSpecifier(
          project,
          resolution === "package" ? moduleSpecifier : undefined,
          resolvedFilePath,
          resolutionConditions,
        ).pipe(Effect.mapError(readError));
        const wrapperBasePath = `${resolvedFilePath}.confect-component`;
        const componentWrapper = Match.value(moduleImport).pipe(
          Match.tag("Require", () => ({
            wrapperPath: Source.FileSystemPath.make(`${wrapperBasePath}.cjs`),
            workerSpecifier: undefined,
          })),
          Match.tag("Static", "Dynamic", () => {
            const wrapperPath = Source.FileSystemPath.make(
              `${wrapperBasePath}.ts`,
            );
            return {
              wrapperPath,
              workerSpecifier: Overlay.specifier(wrapperPath),
            };
          }),
          Match.exhaustive,
        );
        return Dependency.Component({
          resolution,
          absoluteFilePath: resolvedFilePath,
          urlSuffix: candidates.urlSuffix,
          moduleImport,
          appSource: local,
          ...componentWrapper,
          typeSpecifier,
        });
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
      const definitionImport =
        checkingDefinitions && moduleImport._tag === "Static";
      const useResolvedTarget =
        definitionImport ||
        (appSource &&
          (Option.isSome(candidate) ||
            (activeConditions === undefined &&
              !String.startsWith(moduleSpecifier, "file:")))) ||
        (rootSource.role === "config" &&
          relative &&
          moduleImport._tag === "Static");
      const external =
        (!local &&
          /^(?:@confect\/(?:core|server)|effect|convex)(?:\/|$)/u.test(
            moduleSpecifier,
          )) ||
        (clientSource === undefined && installed && !definitionImport) ||
        (path.extname(resolvedFilePath) !== "" &&
          !/\.[mc]?[jt]s$/u.test(resolvedFilePath));
      if (
        external &&
        !useResolvedTarget &&
        !String.startsWith(moduleSpecifier, "#")
      ) {
        return undefined;
      }
      const resolvedImport: ResolvedImport = {
        ...(appSource &&
        owner !== undefined &&
        String.startsWith(owner, project.packageRoot + path.sep)
          ? { workspacePackageRoot: Source.PackageRoot.make(owner) }
          : null),
        resolution,
        absoluteFilePath: resolvedFilePath,
        urlSuffix: candidates.urlSuffix,
        moduleImport,
        appSource: local,
        workerSpecifier: useResolvedTarget
          ? Source.ModuleSpecifier.make(
              Match.value(activeConditions).pipe(
                Match.when(
                  undefined,
                  () =>
                    resolvedFilePath +
                    String.replace(candidates.urlSuffix, /^#/u, "?#"),
                ),
                Match.when(
                  Match.defined,
                  () =>
                    NodeUrl.pathToFileURL(resolvedFilePath).href +
                    candidates.urlSuffix,
                ),
                Match.exhaustive,
              ),
            )
          : undefined,
      };
      return external
        ? Dependency.External(resolvedImport)
        : Dependency.Source(resolvedImport);
    }),
    { concurrency: 1 },
  );
  const workerImports = Array.filter(dependencies, Predicate.isNotUndefined);
  const resolvedDependencies = Array.filter(
    workerImports,
    (dependency) => dependency._tag !== "ServerOnly",
  );
  const rewrittenText = Array.reduceRight(
    workerImports,
    sourceText,
    (current, { workerSpecifier, moduleImport }) =>
      workerSpecifier === undefined
        ? current
        : String.slice(current, 0, moduleImport.start) +
          ModulePath.literal(workerSpecifier) +
          String.slice(current, moduleImport.end),
  );
  const isVirtualOrRewrittenSource =
    virtualText !== undefined || rewrittenText !== sourceText;
  const workerSourceText = yield* Match.value(absoluteFilePath).pipe(
    Match.when(
      (filePath) =>
        (appSource || isVirtualOrRewrittenSource) && /\.m?ts$/u.test(filePath),
      (filePath) =>
        Effect.try({
          try: () =>
            Overlay.transformTypeScript(rewrittenText, filePath, {
              verbatimModuleSyntax: !appSource || verbatimModuleSyntax,
              sourceMap: true,
            }),
          catch: readError,
        }),
    ),
    Match.when(
      () => isVirtualOrRewrittenSource,
      () => Effect.succeed(rewrittenText),
    ),
    Match.orElse(() => Effect.undefined),
  );
  return {
    rootSource,
    hasPlatformImports:
      appSource &&
      (Array.some(
        imports,
        (moduleImport) =>
          !ModuleImport.isError(moduleImport) &&
          project.isolateBrowserRemaps !== undefined &&
          Record.has(
            project.isolateBrowserRemaps,
            moduleImport.moduleSpecifier,
          ),
      ) ||
        Array.some(
          resolvedDependencies,
          (dependency) =>
            dependency.resolution === "package" &&
            (dependency.appSource ||
              String.startsWith(dependency.moduleImport.moduleSpecifier, "#")),
        )),
    nodeRequirement: nodeRequirementFromAnalysis({ imports, usesNode }),
    hasDefaultExport,
    helperExportNames: exportNames,
    dependencies: resolvedDependencies,
    configurationPaths,
    workerSourceText:
      workerSourceText === undefined
        ? undefined
        : Source.SourceText.make(workerSourceText),
    applicationSourceText: appSource
      ? Source.SourceText.make(sourceText)
      : undefined,
  };
});

/**
 * @internal
 */
export const traverse = Effect.fn("ModuleGraph.traverse")(function* (
  project: WatchBatch.Declarations,
  sources: ReadonlyArray<Source.Source>,
  generatedSources: Overlay.Overlay,
  traversalTarget: TraversalTarget = TraversalTarget.Inspection(),
) {
  const deployment =
    traversalTarget._tag === "Deployment" ? traversalTarget : undefined;
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const {
    physicalConfectDirectory: confectDirectory,
    physicalFunctionsDirectory: functionsDirectory,
  } = project;
  const resolvePhysicalPath = Match.type<string>().pipe(
    Match.when(
      (filePath) =>
        confectDirectory !== project.confectDirectory &&
        String.startsWith(filePath, project.confectDirectory + path.sep),
      (filePath) =>
        path.join(
          confectDirectory,
          path.relative(project.confectDirectory, filePath),
        ),
    ),
    Match.when(
      (filePath) =>
        functionsDirectory !== project.functionsDirectory &&
        String.startsWith(filePath, project.functionsDirectory + path.sep),
      (filePath) =>
        path.join(
          functionsDirectory,
          path.relative(project.functionsDirectory, filePath),
        ),
    ),
    Match.orElse((filePath) => filePath),
  );
  const physicalPath = (filePath: string) =>
    Source.FileSystemPath.make(resolvePhysicalPath(filePath));
  const virtualSources =
    confectDirectory === project.confectDirectory
      ? generatedSources
      : Record.fromEntries(
          Array.map(
            Record.toEntries(generatedSources),
            ([filePath, text]) => [physicalPath(filePath), text] as const,
          ),
        );
  const generatedDirectory = Source.FileSystemPath.make(
    physicalPath(path.join(project.confectDirectory, "_generated")) + path.sep,
  );
  const generatedTableEntries = Array.map(
    project.tables,
    ({ tableName, tableSource }) =>
      [
        Source.FileSystemPath.make(
          path.join(generatedDirectory, "tables", `${tableName}.ts`),
        ),
        tableSource,
      ] as const,
  );
  const traversalPaths: TraversalPaths = {
    physicalPath,
    generatedDirectory,
    tableSourceByGeneratedPath: HashMap.fromIterable(
      Array.reverse(generatedTableEntries),
    ),
    physicalTableSourcePaths: yield* Effect.cached(
      Effect.sync(() =>
        HashSet.fromIterable(
          Array.map(project.tables, ({ tableSource }) =>
            physicalPath(tableSource.absoluteFilePath),
          ),
        ),
      ),
    ),
  };
  const configurationPath = path.join(project.packageRoot, "tsconfig.json");
  const configuration =
    deployment !== undefined
      ? deployment.configuration
      : (yield* fileSystem
            .exists(configurationPath)
            .pipe(Effect.mapError(configurationReadError(configurationPath))))
        ? yield* readConfiguration(configurationPath)
        : undefined;
  const { activeConditions, execArgv } =
    deployment === undefined
      ? yield* Evaluation.workerOptions(sources)
      : {
          activeConditions: deploymentImportConditions(deployment.platform),
          execArgv: [],
        };
  const configurationPaths = [
    Source.FileSystemPath.make(configurationPath),
    ...Array.map(configuration?.sources ?? [], (sourcePath) =>
      Source.FileSystemPath.make(ModulePath.normalize(sourcePath)),
    ),
  ];
  const visit = (
    traversal: Traversal,
    rootSource: Source.Source,
    absoluteFilePath: Source.FileSystemPath,
    appSource: boolean,
    ancestors = HashSet.empty<string>(),
  ): Effect.Effect<Traversal, SourceError, FileSystem.FileSystem | Path.Path> =>
    Effect.gen(function* () {
      const visited = HashMap.get(traversal.modules, absoluteFilePath);
      if (
        Option.isSome(visited) &&
        !requiresClientValidation(visited.value, rootSource)
      ) {
        return !traversal.hasImportCycle &&
          HashSet.has(ancestors, absoluteFilePath)
          ? { ...traversal, hasImportCycle: true }
          : traversal;
      }
      const checked =
        deployment === undefined
          ? undefined
          : HashMap.get(deployment.checkedModules, absoluteFilePath).pipe(
              Option.getOrUndefined,
            );
      const module =
        checked !== undefined &&
        !checked.hasPlatformImports &&
        !requiresClientValidation(checked, rootSource)
          ? { ...checked, rootSource }
          : yield* readModule(
              project,
              rootSource,
              virtualSources,
              traversalPaths,
              absoluteFilePath,
              activeConditions,
              configuration,
              appSource,
              traversalTarget,
              checked?.applicationSourceText,
            ).pipe(
              Effect.mapError((cause) =>
                SourceError.make({
                  source: rootSource,
                  cause,
                  configurationPaths: ImportElisionConflictError.is(cause)
                    ? [...configurationPaths, ...cause.configurationPaths]
                    : configurationPaths,
                }),
              ),
            );
      const importChain = HashSet.add(ancestors, absoluteFilePath);
      return yield* Effect.reduce(
        module.dependencies,
        (): Traversal => ({
          modules: HashMap.set(traversal.modules, absoluteFilePath, module),
          hasImportCycle: traversal.hasImportCycle,
        }),
        (current, dependency) =>
          Match.value(dependency).pipe(
            Match.tag("External", () => Effect.succeed(current)),
            Match.tag("Source", "Helper", "Sdk", "Component", () =>
              visit(
                current,
                deployment?.inspectableByFilePath[
                  dependency.absoluteFilePath
                ] ?? rootSource,
                dependency.absoluteFilePath,
                dependency.appSource,
                importChain,
              ),
            ),
            Match.exhaustive,
          ),
      );
    });
  const refsFilePath = Source.FileSystemPath.make(
    path.join(confectDirectory, "_generated", "refs.ts"),
  );
  const sourceTraversal = yield* Effect.reduce(
    sources,
    (): Traversal => ({ modules: HashMap.empty(), hasImportCycle: false }),
    (current, source) =>
      visit(current, source, physicalPath(source.absoluteFilePath), true),
  );
  const firstSpec = Array.findFirst(sources, Schema.is(Source.Spec));
  const traversalWithRefs = yield* Match.valueTags(firstSpec, {
    Some: ({ value }) =>
      traversalTarget._tag === "Validation"
        ? visit(sourceTraversal, value, refsFilePath, true)
        : Effect.succeed(sourceTraversal),
    None: () => Effect.succeed(sourceTraversal),
  });
  const { modules, hasImportCycle } = yield* Effect.reduce(
    traversalTarget._tag === "Inspection" ||
      traversalTarget._tag === "Definitions" ||
      deployment?.platform === RuntimeImports.platforms.Node
      ? []
      : generatedTableEntries,
    () => traversalWithRefs,
    (current, [generatedFilePath, tableSource]) =>
      visit(current, tableSource, generatedFilePath, true),
  );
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
          dependency.moduleImport._tag === "Static" &&
          dependency.moduleImport.form === "value" &&
          dependency.absoluteFilePath ===
            physicalPath(Source.siblingFilePath(source)),
      )
    ) {
      return yield* MissingSpecImportError.make({ groupImpl: source });
    }
    if (Schema.is(Source.Entry)(source) && !module.hasDefaultExport) {
      return yield* MissingDefaultExportError.make({ entrySource: source });
    }
  }
  const entries = Array.fromIterable(modules);
  for (const [importerFilePath, module] of entries) {
    for (const {
      _tag,
      absoluteFilePath,
      moduleImport,
    } of module.dependencies) {
      if (
        (_tag !== "Helper" && _tag !== "Sdk") ||
        moduleImport._tag !== "Static"
      ) {
        continue;
      }
      const target = HashMap.getUnsafe(modules, absoluteFilePath);
      const [missing] = Array.difference(
        moduleImport.importedNames,
        target.helperExportNames,
      );
      if (missing !== undefined) {
        const { moduleSpecifier, line, column } = moduleImport;
        const diagnostic = {
          importerFilePath,
          moduleSpecifier,
          line,
          column,
          exportName: missing,
        };
        return yield* SourceError.make({
          source: module.rootSource,
          configurationPaths,
          cause:
            _tag === "Helper"
              ? MissingHelperExportError.make(diagnostic)
              : MissingSdkExportError.make(diagnostic),
        });
      }
      if (_tag === "Helper" && moduleImport.forwardsBinding) {
        return yield* SourceError.make({
          source: module.rootSource,
          configurationPaths,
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
  const componentDependencies = Array.flatMap(entries, ([, module]) =>
    Array.filter(module.dependencies, Dependency.$is("Component")),
  );
  const requireWrapperPathByComponentPath = Record.fromEntries(
    Array.flatMap(
      componentDependencies,
      ({ moduleImport, absoluteFilePath, wrapperPath }) =>
        Match.value(moduleImport).pipe(
          Match.tag("Require", () => [
            [absoluteFilePath, wrapperPath] as const,
          ]),
          Match.tag("Static", "Dynamic", () => []),
          Match.exhaustive,
        ),
    ),
  );
  const moduleGraph: ModuleGraph = {
    ...(traversalTarget._tag === "Definitions"
      ? { nodeEnv: RuntimeImports.nodeEnv }
      : null),
    configuration,
    checkedModules: modules,
    usesPackageMaps: Array.some(
      entries,
      ([, module]) => module.hasPlatformImports,
    ),
    workspacePackageRoots: Array.dedupe(
      Array.flatMap(entries, ([, module]) =>
        Array.flatMap(module.dependencies, ({ workspacePackageRoot }) =>
          workspacePackageRoot === undefined ? [] : [workspacePackageRoot],
        ),
      ),
    ),
    runtimeImports: {
      hasImportCycle,
      hasIsolateBrowserMap: project.isolateBrowserRemaps !== undefined,
      platforms: RuntimeImports.platforms,
      packageConditions: RuntimeImports.packageConditions,
      nodeEnv: RuntimeImports.nodeEnv,
      packageTargetCandidate: (
        importerFilePath,
        moduleSpecifier,
        runtime,
        kind,
      ) => {
        const prefix = project.packageRoot + path.sep;
        if (
          !String.startsWith(importerFilePath, prefix) ||
          ModulePath.isInstalled(importerFilePath)
        ) {
          return undefined;
        }
        const platform = RuntimeImports.platforms[runtime];
        const replacement = packageReplacement(
          project,
          platform,
          moduleSpecifier,
        );
        if (replacement !== undefined) {
          return replacement;
        }
        const targetUrl = Result.merge(
          packageTargetUrl(
            moduleSpecifier,
            NodeUrl.pathToFileURL(importerFilePath),
            deploymentImportConditions(platform, kind),
            true,
          ),
        );
        return targetUrl === undefined
          ? undefined
          : Option.liftThrowable(NodeUrl.fileURLToPath)(targetUrl).pipe(
              Option.filter(String.startsWith(prefix)),
              Option.getOrUndefined,
            );
      },
      pathAliasCandidates: (importerFilePath, moduleSpecifier) =>
        configuration === undefined ||
        ModulePath.isRelative(moduleSpecifier) ||
        NodeModule.isBuiltin(moduleSpecifier)
          ? Result.succeed([])
          : Result.try({
              try: () =>
                Array.map(
                  TypeScriptConfiguration.resolvePathAlias(
                    configuration,
                    moduleSpecifier,
                  ),
                  (candidate) => physicalPath(ModulePath.normalize(candidate)),
                ),
              catch: configurationReadError(importerFilePath),
            }),
      emitOptions: Struct.pick(configuration?.config.compilerOptions ?? {}, [
        "alwaysStrict",
        "experimentalDecorators",
        "importsNotUsedAsValues",
        "preserveValueImports",
        "strict",
        "target",
        "useDefineForClassFields",
        "verbatimModuleSyntax",
      ]),
      physicalPathBySourcePath: Record.fromEntries(
        Array.map(
          sources,
          ({ absoluteFilePath }) =>
            [absoluteFilePath, physicalPath(absoluteFilePath)] as const,
        ),
      ),
      modules: HashMap.map(
        modules,
        (
          { nodeRequirement, dependencies, applicationSourceText },
          filePath,
        ) => ({
          nodeRequirement,
          virtual: Record.has(virtualSources, filePath),
          applicationSourceText,
          localImports: Array.flatMap(dependencies, (dependency) =>
            dependency.appSource && dependency._tag !== "Component"
              ? [
                  {
                    resolution: dependency.resolution,
                    moduleSpecifier: dependency.moduleImport.moduleSpecifier,
                    absoluteFilePath: dependency.absoluteFilePath,
                    urlSuffix: dependency.urlSuffix,
                  },
                ]
              : [],
          ),
        }),
      ),
    },
    requireWrapperPathByComponentPath,
    execArgv,
    refsFilePath,
    virtualSources,
    overlay: Record.fromEntries([
      ...Array.flatMap(entries, ([absoluteFilePath, module]) =>
        module.workerSourceText === undefined
          ? []
          : [[absoluteFilePath, module.workerSourceText] as const],
      ),
      ...Array.map(
        componentDependencies,
        ({ wrapperPath, absoluteFilePath, moduleImport }) => {
          const metadata = `{ componentDefinitionPath: ${ModulePath.literal(absoluteFilePath)}, defaultName: definition?._isRoot === false ? definition._name : undefined }`;
          const renderEsmWrapper = (namedExports: string) => {
            const moduleUrl = ModulePath.literal(
              activeConditions === undefined &&
                Record.has(requireWrapperPathByComponentPath, absoluteFilePath)
                ? `${absoluteFilePath}?confect-native`
                : NodeUrl.pathToFileURL(absoluteFilePath).href,
            );
            return `import * as component from ${moduleUrl};
export * from ${moduleUrl};
const definition = component.default;
const mount = ${metadata};
export default mount;
${namedExports}`;
          };
          const wrapperSourceText = Match.value(moduleImport).pipe(
            Match.tag("Require", () =>
              Match.value(activeConditions).pipe(
                Match.when(undefined, () =>
                  renderEsmWrapper(
                    "export const { componentDefinitionPath, defaultName } = mount;",
                  ),
                ),
                Match.when(
                  Match.defined,
                  () =>
                    `const component = require(${ModulePath.literal(absoluteFilePath)});
const definition = component?._isRoot === false ? component : component?.default;
const mount = ${metadata};
module.exports = definition === component ? mount : { ...component, default: mount };`,
                ),
                Match.exhaustive,
              ),
            ),
            Match.tag("Static", "Dynamic", () => renderEsmWrapper("")),
            Match.exhaustive,
          );
          return [
            wrapperPath,
            Source.SourceText.make(wrapperSourceText),
          ] as const;
        },
      ),
    ]),
    componentOrigins: Array.map(
      componentDependencies,
      ({ absoluteFilePath, typeSpecifier }): ComponentOrigin => ({
        componentDefinitionPath: absoluteFilePath,
        typeSpecifier,
      }),
    ),
    dependencyPaths: [
      ...configurationPaths,
      ...Array.flatMap(entries, ([, module]) => module.configurationPaths),
      ...Array.flatMap(entries, ([absoluteFilePath]) =>
        Record.has(virtualSources, absoluteFilePath) ||
        ModulePath.isInstalled(absoluteFilePath)
          ? []
          : [absoluteFilePath],
      ),
    ],
  };
  return moduleGraph;
});

/**
 * @internal
 */
export const fromSources = (...inputs: Parameters<typeof traverse>) =>
  traverse(...inputs).pipe(
    Effect.mapError((error) =>
      Match.value(error).pipe(
        Match.when(
          (failure) => SourceError.is(failure),
          ({ cause }) => cause,
        ),
        Match.tag(
          "MissingSpecImportError",
          "MissingDefaultExportError",
          "ModuleReadError",
          "WorkerError",
          (failure) => failure,
        ),
        Match.exhaustive,
      ),
    ),
  );

const deploymentGraph = ({
  runtimeImports,
  workspacePackageRoots,
}: ModuleGraph) => ({
  modules: runtimeImports.modules,
  workspacePackageRoots,
});

/**
 * @internal
 */
export const deploymentImports = Effect.fn("ModuleGraph.deploymentImports")(
  function* (
    project: Project.Project,
    {
      groups,
      optionalEntryModuleSources,
      dependencyProviders,
    }: Pick<
      ConfectApp.ConfectApp,
      "groups" | "optionalEntryModuleSources" | "dependencyProviders"
    >,
    graph: ModuleGraph,
  ) {
    const { runtimeImports, virtualSources, checkedModules } = graph;
    const inspectableByFilePath = Record.fromIterableBy(
      [...Project.groupSpecSources(project), ...Project.tableSources(project)],
      (source) =>
        runtimeImports.physicalPathBySourcePath[source.absoluteFilePath],
    );
    const byRuntime = (runtime: ConfectApp.Group["runtime"]) => {
      const registeredGroups = Array.filter(
        groups,
        (group) =>
          group.runtime === runtime && group.functionDeclarations.length > 0,
      );
      const node = runtime === "Node";
      return graph.usesPackageMaps && (!node || registeredGroups.length > 0)
        ? fromSources(
            project,
            [
              ...(node ? [] : Project.tableSources(project)),
              ...Array.map(registeredGroups, (group) => group.groupImpl),
              ...(node ? [] : optionalEntryModuleSources),
              ...Array.filter(dependencyProviders, (source) =>
                Array.some(registeredGroups, (group) =>
                  ConvexModule.usesProvider(group, source),
                ),
              ),
            ],
            virtualSources,
            TraversalTarget.Deployment({
              platform: RuntimeImports.platforms[runtime],
              inspectableByFilePath,
              checkedModules,
              configuration: graph.configuration,
            }),
          )
        : Effect.succeed(graph);
    };
    const isolate = yield* byRuntime("Convex");
    const node = yield* byRuntime("Node");
    const deploymentRuntimeImports: RuntimeImports.RuntimeImports = {
      ...runtimeImports,
      deploymentGraphs: {
        Convex: deploymentGraph(isolate),
        Node: deploymentGraph(node),
      },
    };
    return {
      runtimeImports: deploymentRuntimeImports,
      dependencyPaths: [
        ...(isolate === graph ? [] : isolate.dependencyPaths),
        ...(node === graph ? [] : node.dependencyPaths),
      ],
    };
  },
);
