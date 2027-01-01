/**
 * Prints a checked Convex app as static TypeScript modules. Write them to a
 * conventional project or supply the same sources to a virtual module loader.
 */
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as String from "effect/String";
import type * as Stream from "effect/Stream";
import type * as ConfectApp from "./ConfectApp";
import type * as ConvexApp from "./ConvexApp";
import type * as Project from "./Project";
import * as Source from "./Source";
import type * as ConvexModule from "./internal/ConvexModule";
import * as ModulePath from "./internal/ModulePath";
import * as OutputInventory from "./internal/OutputInventory";
import * as OutputManifest from "./internal/OutputManifest";
import * as Generation from "./internal/Generation";
import * as WatchBatch from "./internal/WatchBatch";

export {
  ModuleConflictError,
  UnsafeOutputPathError,
} from "./internal/OutputInventory";
export {
  InvalidManifestError,
  ModifiedOutputError,
} from "./internal/OutputManifest";

type Registry = Extract<ConvexApp.ConvexModule, { role: "registration" }>;
type Import = {
  readonly moduleSpecifier: Source.ModuleSpecifier;
  readonly typeOnly: boolean;
  readonly importClause: string;
} & (
  | { readonly kind: "package" }
  | {
      readonly kind: "component";
      readonly origin: { readonly absoluteFilePath: Source.FileSystemPath };
    }
  | { readonly kind: "generated"; readonly origin: ConvexApp.FileOrigin }
  | { readonly kind: "application"; readonly origin: Source.Source }
);

class RenderedModuleProto {
  declare protected readonly renderedModule: void;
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
  readonly sourceText: Source.SourceText;
}

/**
 * A checked module paired with its rendered source. Narrow `role` to inspect
 * the corresponding schema, registration or entry point.
 *
 * @category Models
 */
export type RenderedModule = ConvexApp.ConvexModule & ModuleSource;

class ConvexModulesProto {
  declare protected readonly renderedConvexModules: void;
}

/**
 * Deployment modules and their matching bootstrap sources. Use the same
 * `logicalModulePath` and `sourceText` from both arrays for disk and virtual
 * consumers.
 *
 * @category Models
 */
export interface ConvexModules extends ConvexModulesProto {
  /**
   * @internal
   */
  readonly outputDirectories: ConvexModule.OutputDirectories;
  readonly helperModules: ConvexApp.ConvexApp["helperModules"];
  readonly modules: ReadonlyArray<RenderedModule>;
}

const packageImport = (
  importClause: string,
  moduleSpecifier: string,
  typeOnly = false,
): Import => ({
  kind: "package",
  importClause,
  moduleSpecifier: Source.ModuleSpecifier.make(moduleSpecifier),
  typeOnly,
});

const relativeSpecifier = (
  path: Path.Path,
  directory: string,
  absoluteFilePath: string,
) => {
  const relativePath = ModulePath.relative(path, directory, absoluteFilePath);
  const stem = String.replace(relativePath, /\.ts$/u, "");
  return ModulePath.isRelative(stem) ? stem : `./${stem}`;
};

const relativeImport =
  (path: Path.Path, importer: ConvexApp.FileOrigin) =>
  (
    importClause: string,
    origin: ConvexApp.FileOrigin | Source.Source,
    typeOnly = false,
  ): Import => {
    const moduleSpecifier = relativeSpecifier(
      path,
      path.dirname(importer.absoluteFilePath),
      origin.absoluteFilePath,
    );
    return {
      importClause,
      typeOnly,
      moduleSpecifier: Source.ModuleSpecifier.make(moduleSpecifier),
      ...Match.value(origin).pipe(
        Match.when({ role: Match.any }, (source) => ({
          kind: "application" as const,
          origin: source,
        })),
        Match.orElse((file) => ({ kind: "generated" as const, origin: file })),
      ),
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

const providerKey = Match.type<Registry["dependencyProviders"][number]>().pipe(
  Match.discriminatorsExhaustive("role")({
    dependencies: () => "all",
    "dependencies.query": () => "query",
    "dependencies.mutation": () => "mutation",
    "dependencies.action": () => "action",
    "dependencies.nodeAction": () => "nodeAction",
  }),
);

const isolateRegistration = (
  registry: Extract<Registry, { runtime: "Convex" }>,
  providerArgument: string,
  registryImport: ReturnType<typeof relativeImport>,
) => {
  const { tableNamesArgument, tableNamesImports } = Match.value(
    registry.tableNamesModule,
  ).pipe(
    Match.when(undefined, () => ({
      tableNamesArgument: "[]",
      tableNamesImports: [],
    })),
    Match.when(Match.defined, (tableNamesModule) => ({
      tableNamesArgument: "tableNames",
      tableNamesImports: [registryImport("tableNames", tableNamesModule)],
    })),
    Match.exhaustive,
  );
  const needsForwarder = Array.some(
    registry.functionDeclarations,
    ({ registration }) => registration === "forward",
  );
  const registrations = Array.map(
    registry.functionDeclarations,
    ({ functionName, registration }) => {
      const definition = `definitions[${ModulePath.literal(functionName)}]`;
      const handler = Match.value(registration).pipe(
        Match.when("native", () => `${definition}.handler`),
        Match.when(
          "forward",
          () =>
            `RegisteredConvexFunction.register({ ...${definition}, handler: forward(${definition}.handler) })`,
        ),
        Match.exhaustive,
      );
      return `  [${ModulePath.literal(functionName)}]: ${handler},`;
    },
  );
  return {
    tableNamesImports,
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
  const definitions = Match.value(registry).pipe(
    Match.discriminatorsExhaustive("runtime")({
      Node: () => ({
        tableNamesImports: [],
        imports: [
          packageImport("{ RegisteredNodeFunction }", "@confect/server/node"),
        ],
        body: `export default RegisteredNodeFunction.buildForGroup<typeof groupSpec>(groupLayer${providerArgument});`,
      }),
      Convex: (isolateRegistry) =>
        isolateRegistration(isolateRegistry, providerArgument, registryImport),
    }),
  );
  return {
    imports: [
      ...definitions.imports,
      registryImport("groupSpec", registry.groupSpec, true),
      registryImport("groupLayer", registry.groupImpl),
      ...definitions.tableNamesImports,
      ...Array.map(dependencyProviders, (source) =>
        registryImport(providerKey(source), source),
      ),
    ],
    body: definitions.body,
  };
};

const moduleContents = (
  { path, outputDirectories }: ConvexApp.ConvexApp,
  module: ConvexApp.ConvexModule,
): {
  readonly imports: ReadonlyArray<Import>;
  readonly body: string;
  readonly directive?: string;
} => {
  const localImport = relativeImport(path, module);
  return Match.value(module).pipe(
    Match.discriminator("role")("config", ({ source, childImports }) => {
      const children = Array.map(childImports, (childImport, index): Import => {
        const importClause = `child${index}`;
        return Match.valueTags(childImport, {
          Package: ({ moduleSpecifier }) =>
            packageImport(importClause, moduleSpecifier),
          Local: ({ absoluteFilePath, urlSuffix }) => ({
            kind: "component" as const,
            origin: { absoluteFilePath },
            typeOnly: false,
            importClause,
            moduleSpecifier: Source.ModuleSpecifier.make(
              relativeSpecifier(
                path,
                outputDirectories.physicalFunctionsDirectory,
                absoluteFilePath,
              ) + urlSuffix,
            ),
          }),
        });
      });
      return {
        imports: [...children, localImport("application", source)],
        body: Array.join(
          [
            ...Array.map(
              children,
              ({ importClause }) => `void ${importClause};`,
            ),
            "export default application;",
          ],
          "\n",
        ),
      };
    }),
    Match.discriminator("role")("convexSchema", (definition) =>
      schemaDefinition(definition, localImport),
    ),
    Match.discriminator("role")("schema", ({ definition }) => ({
      imports: [localImport("schema", definition)],
      body: "export default schema;",
    })),
    Match.discriminator("role")("auth", "http", ({ role, source }) => ({
      imports: [localImport(role, source)],
      body: `export default ${role};`,
    })),
    Match.discriminator("role")("crons", ({ source }) => ({
      imports: [localImport("crons", source)],
      body: "export default crons.convexCronJobs;",
    })),
    Match.discriminator("role")("registration", (registry) =>
      registration(registry, localImport),
    ),
    Match.discriminator("role")(
      "functions",
      ({ functionDeclarations, registry, reuseContext, runtime }) => {
        const functionExports = Array.map(
          functionDeclarations,
          ({ functionName }, index) =>
            `const registered${index} = registeredFunctions[${ModulePath.literal(functionName)}];\nexport { registered${index} as ${functionName} };`,
        );

        return {
          directive: Match.value(runtime).pipe(
            Match.when("Node", () => `"use node";\n\n`),
            Match.when("Convex", () => ""),
            Match.exhaustive,
          ),
          imports: [localImport("registeredFunctions", registry)],
          body: `${reuseContext ? "export const experimental_reuseContext = true;\n\n" : ""}${Array.join(functionExports, "\n")}`,
        };
      },
    ),
    Match.exhaustive,
  );
};

const render = (
  convexApp: ConvexApp.ConvexApp,
  module: ConvexApp.ConvexModule,
): RenderedModule => {
  const { imports, body, directive = "" } = moduleContents(convexApp, module);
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
    sourceText: Source.SourceText.make(
      `${directive}${importText}\n\n${body}\n`,
    ),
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
 *   const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
 *   return [
 *     ...renderedConvexModules.helperModules,
 *     ...renderedConvexModules.modules,
 *   ];
 * });
 * ```
 *
 * @category Constructors
 */
export const fromConvexApp = (convexApp: ConvexApp.ConvexApp): ConvexModules =>
  Object.assign(new ConvexModulesProto(), {
    outputDirectories: convexApp.outputDirectories,
    helperModules: convexApp.helperModules,
    modules: Array.map(convexApp.modules, (module) =>
      render(convexApp, module),
    ),
  });

/**
 * Ownership conflicts, unsafe paths, or platform I/O failures encountered by
 * `write`. Match `_tag` to distinguish the failures.
 *
 * @category Errors
 */
export type WriteError =
  | OutputInventory.ModuleConflictError
  | OutputInventory.UnsafeOutputPathError
  | OutputManifest.InvalidManifestError
  | OutputManifest.ModifiedOutputError
  | PlatformError.PlatformError;

class WriteResultProto {
  declare protected readonly completedWrite: void;
}

/**
 * Absolute module paths written and removed, excluding the ownership manifest,
 * and the unmanaged JavaScript and TypeScript modules in the root functions
 * tree. The inventory excludes the Convex SDK and nested components.
 *
 * @category Models
 */
export interface WriteResult extends WriteResultProto {
  readonly writtenFilePaths: ReadonlyArray<Source.FileSystemPath>;
  readonly removedFilePaths: ReadonlyArray<Source.FileSystemPath>;
  readonly unmanagedModules: ReadonlyArray<ConvexApp.FileOrigin>;
}

type OutputFile = ConvexApp.FileOrigin & { readonly sourceText: string };

type ExistingModule = Data.TaggedEnum<{
  Unmanaged: { readonly origin: ConvexApp.FileOrigin };
  Owned: {
    readonly origin: ConvexApp.FileOrigin;
    readonly digest: typeof OutputManifest.OutputDigest.Type;
  };
}>;
const ExistingModule = Data.taggedEnum<ExistingModule>();

type Installation = Data.TaggedEnum<{
  Create: { readonly outputFile: OutputFile };
  Replace: {
    readonly outputFile: OutputFile;
    readonly previousDigest: typeof OutputManifest.OutputDigest.Type;
  };
}>;
const Installation = Data.taggedEnum<Installation>();

interface PlannedWrite {
  readonly installation: Installation;
  readonly digest: typeof OutputManifest.OutputDigest.Type;
}

interface WritePlan {
  readonly manifestFilePath: Source.FileSystemPath;
  readonly previousManifestText: string | undefined;
  readonly installedFiles: OutputManifest.InstalledFiles;
  readonly writes: ReadonlyArray<PlannedWrite>;
  readonly staleOwnedModules: ReadonlyArray<
    Data.TaggedEnum.Value<ExistingModule, "Owned">
  >;
  readonly unmanagedModules: ReadonlyArray<ConvexApp.FileOrigin>;
}

const checkPhysicalPath = Effect.fnUntraced(function* (
  outputDirectories: ConvexModule.OutputDirectories,
  fileSystemPath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const expectedPath = path.resolve(
    path.dirname(outputDirectories.physicalFunctionsDirectory),
    path.relative(
      path.dirname(outputDirectories.functionsDirectory),
      fileSystemPath,
    ),
  );
  if ((yield* fileSystem.realPath(fileSystemPath)) !== expectedPath) {
    return yield* OutputInventory.UnsafeOutputPathError.make({
      fileSystemPath: Source.FileSystemPath.make(fileSystemPath),
    });
  }
});

const ensureDirectory = Effect.fnUntraced(function* (
  outputDirectories: ConvexModule.OutputDirectories,
  directory: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const outputParentDirectory = path.dirname(
    outputDirectories.functionsDirectory,
  );
  const directorySegments = String.split(
    path.relative(outputParentDirectory, directory),
    path.sep,
  );
  for (const index of Array.range(0, directorySegments.length - 1)) {
    const ancestorDirectory = path.join(
      outputParentDirectory,
      ...Array.take(directorySegments, index + 1),
    );
    if (index > 0) {
      yield* fileSystem.makeDirectory(ancestorDirectory).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.void,
        ),
      );
    }
    yield* checkPhysicalPath(outputDirectories, ancestorDirectory);
  }
});

const verifyFile = Effect.fn("ConvexModules.verifyFile")(function* (
  outputDirectories: ConvexModule.OutputDirectories,
  origin: ConvexApp.FileOrigin,
  expectedDigest: typeof OutputManifest.OutputDigest.Type,
) {
  yield* checkPhysicalPath(outputDirectories, origin.absoluteFilePath);
  const path = yield* Path.Path;
  yield* OutputManifest.verify(
    origin,
    expectedDigest,
    OutputManifest.filePath(path, outputDirectories.confectDirectory),
  );
});

const retryBusy = <Value, Error extends WriteError, Requirements>(
  effect: Effect.Effect<Value, Error, Requirements>,
) =>
  Effect.retry(effect, {
    while: (error) =>
      error._tag === "PlatformError" && error.reason._tag === "Busy",
    schedule: Schedule.exponential("10 millis").pipe(
      Schedule.upTo({ times: 3 }),
    ),
  });

const install = Effect.fn("ConvexModules.install")(function* (
  outputDirectories: ConvexModule.OutputDirectories,
  installation: Installation,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { outputFile } = installation;
  const directory = path.dirname(outputFile.absoluteFilePath);
  yield* ensureDirectory(outputDirectories, directory);
  const temporaryDirectory = yield* fileSystem.makeTempDirectoryScoped({
    directory,
    prefix: ".confect-",
  });
  const temporaryFilePath = path.join(temporaryDirectory, "output");
  yield* fileSystem.writeFileString(temporaryFilePath, outputFile.sourceText);
  yield* Match.valueTags(installation, {
    Create: () =>
      fileSystem.link(temporaryFilePath, outputFile.absoluteFilePath),
    Replace: ({ previousDigest }) =>
      verifyFile(outputDirectories, outputFile, previousDigest).pipe(
        Effect.andThen(() =>
          fileSystem.rename(temporaryFilePath, outputFile.absoluteFilePath),
        ),
      ),
  });
}, retryBusy);

type OutputSelection = Data.TaggedEnum<{
  Complete: { readonly renderedConvexModules: ConvexModules };
  Helpers: {
    readonly outputDirectories: ConvexModule.OutputDirectories;
    readonly helperModules: ConfectApp.ConfectApp["helperModules"];
  };
}>;
const OutputSelection = Data.taggedEnum<OutputSelection>();

const selectedOutputs = Match.typeTags<OutputSelection>()({
  Complete: ({ renderedConvexModules }) => ({
    outputDirectories: renderedConvexModules.outputDirectories,
    outputModules: [
      ...renderedConvexModules.helperModules,
      ...renderedConvexModules.modules,
    ],
    helpersOnly: false,
  }),
  Helpers: ({ outputDirectories, helperModules }) => ({
    outputDirectories,
    outputModules: helperModules,
    helpersOnly: true,
  }),
});

const existingOutputs = Effect.fn("ConvexModules.existingOutputs")(function* ({
  outputDirectories,
  outputModules,
  helpersOnly,
}: ReturnType<typeof selectedOutputs>) {
  const outputInventory = yield* OutputInventory.read(
    outputDirectories,
    outputModules,
    helpersOnly,
    Array.flatMap(outputModules, (outputModule) => {
      const runtimeApplicationImports = Match.value(outputModule).pipe(
        Match.when({ imports: Match.any }, ({ imports }) =>
          Array.flatMap(imports, (binding) =>
            (binding.kind === "application" ||
              (binding.kind === "component" &&
                String.endsWith(binding.origin.absoluteFilePath, ".ts"))) &&
            !binding.typeOnly
              ? [binding.origin]
              : [],
          ),
        ),
        Match.when(
          { runtimeApplicationImports: Match.any },
          (helper) => helper.runtimeApplicationImports,
        ),
        Match.exhaustive,
      );
      return Array.map(runtimeApplicationImports, (source) => ({
        sourceFilePath: source.absoluteFilePath,
        outputFilePath: outputModule.absoluteFilePath,
      }));
    }),
  );
  const { manifestFilePath } = outputInventory;
  const outputManifest = outputInventory.hasManifest
    ? yield* OutputManifest.read(manifestFilePath)
    : undefined;
  const outputModulesByLogicalPath = Record.fromIterableBy(
    outputModules,
    (outputModule) => outputModule.logicalModulePath,
  );
  const existingModules = yield* Effect.forEach(
    outputInventory.modules,
    ({ absoluteFilePath, logicalModulePath }) => {
      const previousDigest = outputManifest?.files[logicalModulePath];
      const origin = { absoluteFilePath, logicalModulePath };
      return Match.value(previousDigest).pipe(
        Match.when(undefined, () => {
          if (Record.has(outputModulesByLogicalPath, logicalModulePath)) {
            return Effect.fail(
              OutputInventory.ModuleConflictError.make({
                existingFilePath: absoluteFilePath,
                outputFilePath: absoluteFilePath,
              }),
            );
          }
          return Effect.succeed(ExistingModule.Unmanaged({ origin }));
        }),
        Match.when(Match.defined, (expectedDigest) =>
          Effect.gen(function* () {
            yield* OutputManifest.verify(
              origin,
              expectedDigest,
              manifestFilePath,
            );
            return ExistingModule.Owned({ origin, digest: expectedDigest });
          }),
        ),
        Match.exhaustive,
      );
    },
    { concurrency: 1 },
  );
  const ownedModules = Array.filter(
    existingModules,
    ExistingModule.$is("Owned"),
  );
  const unmanagedModules = Array.flatMap(existingModules, (existingModule) =>
    existingModule._tag === "Unmanaged" &&
    existingModule.origin.logicalModulePath !==
      `${outputInventory.functionsPrefix}convex.config.ts` &&
    String.startsWith(
      existingModule.origin.logicalModulePath,
      outputInventory.functionsPrefix,
    )
      ? [existingModule.origin]
      : [],
  );
  return {
    outputInventory,
    outputManifest,
    outputModulesByLogicalPath,
    ownedModules,
    unmanagedModules,
  };
});

/**
 * @internal
 */
export const componentModules = OutputInventory.componentModules;

/**
 * @internal
 */
export const readUnmanagedModules = Effect.fn(
  "ConvexModules.readUnmanagedModules",
)(function* (
  renderedConvexModules: ConvexModules,
): Effect.fn.Return<
  ReadonlyArray<ConvexApp.FileOrigin>,
  WriteError,
  FileSystem.FileSystem | Path.Path
> {
  const fileSystem = yield* FileSystem.FileSystem;
  if (
    !(yield* fileSystem.exists(
      renderedConvexModules.outputDirectories.functionsDirectory,
    ))
  ) {
    return [];
  }
  const outputs = selectedOutputs(
    OutputSelection.Complete({ renderedConvexModules }),
  );
  return (yield* existingOutputs(outputs)).unmanagedModules;
});

const preflight = Effect.fn("ConvexModules.preflight")(function* (
  outputs: ReturnType<typeof selectedOutputs>,
): Effect.fn.Return<WritePlan, WriteError, FileSystem.FileSystem | Path.Path> {
  const { outputModules } = outputs;
  const {
    outputInventory,
    outputManifest,
    outputModulesByLogicalPath,
    ownedModules,
    unmanagedModules,
  } = yield* existingOutputs(outputs);
  const { manifestFilePath } = outputInventory;
  const manifestEntriesOutsideScan = Array.filter(
    Record.toEntries(outputManifest?.files ?? {}),
    ([logicalModulePath]) =>
      !outputInventory.coversModulePath(logicalModulePath),
  );
  const installedFiles = HashMap.fromIterable([
    ...manifestEntriesOutsideScan,
    ...Array.map(
      ownedModules,
      (existingModule) =>
        [
          existingModule.origin.logicalModulePath,
          existingModule.digest,
        ] as const,
    ),
  ]);
  const staleOwnedModules = Array.filter(
    ownedModules,
    (existingModule) =>
      !Record.has(
        outputModulesByLogicalPath,
        existingModule.origin.logicalModulePath,
      ),
  );
  const plannedWriteOptions = yield* Effect.forEach(
    outputModules,
    Effect.fnUntraced(function* (outputFile): Effect.fn.Return<
      Option.Option<PlannedWrite>
    > {
      const digest = yield* OutputManifest.digest(
        outputFile.logicalModulePath,
        outputFile.sourceText,
      );
      const previousDigest = HashMap.get(
        installedFiles,
        outputFile.logicalModulePath,
      );
      return Match.valueTags(previousDigest, {
        None: () =>
          Option.some({
            installation: Installation.Create({ outputFile }),
            digest,
          }),
        Some: ({ value }) =>
          value === digest
            ? Option.none()
            : Option.some({
                installation: Installation.Replace({
                  outputFile,
                  previousDigest: value,
                }),
                digest,
              }),
      });
    }),
    { concurrency: 1 },
  );
  return {
    manifestFilePath,
    previousManifestText: outputManifest?.sourceText,
    installedFiles,
    writes: Array.getSomes(plannedWriteOptions),
    staleOwnedModules,
    unmanagedModules,
  };
});

/**
 * Writes the rendered helpers and Convex entry points without invoking the
 * Convex CLI. Checks both trees before writing, skips unchanged files and
 * removes only stale files whose bytes match the ownership manifest.
 *
 * **Example** (Write a checked conventional project)
 *
 * ```ts
 * import { ConvexApp, ConvexModules } from "@confect/compiler";
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Effect from "effect/Effect";
 *
 * const writeProject = (convexApp: ConvexApp.ConvexApp) =>
 *   Effect.runPromise(
 *     ConvexModules.write(ConvexModules.fromConvexApp(convexApp)).pipe(
 *       Effect.provide(NodeServices.layer),
 *     ),
 *   );
 * ```
 *
 * **Gotchas**
 *
 * Keep `confect/_generated/.confect-outputs.json` with the outputs. Untracked
 * files are never adopted. Use one writer at a time. Each file is installed
 * atomically, not the entire project. After a failure, rerun from discovery. If
 * the process stopped before it could save the manifest, restore the manifest
 * and files together or move aside verified generated files first.
 *
 * @category File system
 */
export const write: (
  renderedConvexModules: ConvexModules,
) => Effect.Effect<
  WriteResult,
  WriteError,
  FileSystem.FileSystem | Path.Path
> = (renderedConvexModules) =>
  reconcile(OutputSelection.Complete({ renderedConvexModules }));

const reconcile: (
  outputSelection: OutputSelection,
) => Effect.Effect<WriteResult, WriteError, FileSystem.FileSystem | Path.Path> =
  Effect.fn("ConvexModules.write")(function* (
    outputSelection: OutputSelection,
  ) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const outputs = selectedOutputs(outputSelection);
    const { outputDirectories } = outputs;
    const writePlan = yield* preflight(outputs);
    const publishManifest = Effect.fnUntraced(function* (
      installedFiles: OutputManifest.InstalledFiles,
    ) {
      const sourceText = yield* OutputManifest.encode(
        writePlan.manifestFilePath,
        installedFiles,
      );
      const previousManifestText = writePlan.previousManifestText;
      if (sourceText === previousManifestText) {
        return;
      }
      const absoluteFilePath = writePlan.manifestFilePath;
      const logicalModulePath = Source.LogicalModulePath.make(
        path.relative(outputDirectories.packageRoot, absoluteFilePath),
      );
      const outputFile = { absoluteFilePath, logicalModulePath, sourceText };
      const installation = yield* Match.value(previousManifestText).pipe(
        Match.when(undefined, () =>
          Effect.succeed(Installation.Create({ outputFile })),
        ),
        Match.when(Match.defined, (contents) =>
          OutputManifest.digest(logicalModulePath, contents).pipe(
            Effect.map((previousDigest) =>
              Installation.Replace({ outputFile, previousDigest }),
            ),
          ),
        ),
        Match.exhaustive,
      );
      yield* install(outputDirectories, installation);
      return sourceText;
    }, Effect.scoped);
    const fileChanges = [
      ...Array.map(writePlan.writes, ({ installation, digest }) =>
        install(outputDirectories, installation).pipe(
          Effect.as(
            HashMap.set(installation.outputFile.logicalModulePath, digest),
          ),
        ),
      ),
      ...Array.map(writePlan.staleOwnedModules, ({ origin, digest }) =>
        verifyFile(outputDirectories, origin, digest).pipe(
          Effect.andThen(fileSystem.remove(origin.absoluteFilePath)),
          retryBusy,
          Effect.as(HashMap.remove(origin.logicalModulePath)),
        ),
      ),
    ];
    const manifestText = yield* Effect.uninterruptibleMask((restore) =>
      Effect.reduce(
        fileChanges,
        () => writePlan.installedFiles,
        (installedFiles, fileChange) =>
          Effect.gen(function* () {
            const scope = yield* Scope.make();
            const fileChangeExit = yield* Effect.exit(
              restore(Effect.void).pipe(
                Effect.andThen(fileChange),
                Scope.provide(scope),
              ),
            );
            const updatedInstalledFiles = Match.valueTags(fileChangeExit, {
              Success: ({ value: updateInstalledFiles }) =>
                updateInstalledFiles(installedFiles),
              Failure: () => installedFiles,
            });
            const cleanupExit = yield* Effect.exit(
              Scope.close(scope, fileChangeExit),
            );
            const changeAndCleanupExit = Exit.asVoidAll([
              fileChangeExit,
              cleanupExit,
            ]);
            return yield* Match.valueTags(changeAndCleanupExit, {
              Success: () => Effect.succeed(updatedInstalledFiles),
              Failure: ({ cause }) =>
                publishManifest(updatedInstalledFiles).pipe(
                  Effect.andThen(() => Effect.failCause(cause)),
                ),
            });
          }),
      ).pipe(Effect.flatMap(publishManifest)),
    );
    const writeResult = Object.assign(new WriteResultProto(), {
      writtenFilePaths: Array.map(
        writePlan.writes,
        ({ installation }) => installation.outputFile.absoluteFilePath,
      ),
      removedFilePaths: Array.map(
        writePlan.staleOwnedModules,
        ({ origin }) => origin.absoluteFilePath,
      ),
      unmanagedModules: writePlan.unmanagedModules,
    });
    const batch = yield* WatchBatch.current;
    if (batch !== undefined) {
      const { confectDirectory, physicalConfectDirectory } = outputDirectories;
      const directHelpers = outputs.helpersOnly && batch.target === "Bundle";
      const roots =
        directHelpers && physicalConfectDirectory !== confectDirectory
          ? [confectDirectory, physicalConfectDirectory]
          : [confectDirectory];
      const written = [
        ...Array.map(
          writePlan.writes,
          ({ installation }) => installation.outputFile,
        ),
        ...(manifestText === undefined
          ? []
          : [
              {
                absoluteFilePath: writePlan.manifestFilePath,
                sourceText: manifestText,
              },
            ]),
      ];
      for (const root of roots) {
        const outputPath = (filePath: string) =>
          root === confectDirectory
            ? filePath
            : path.join(root, path.relative(confectDirectory, filePath));
        const { acknowledgeOutput } = batch.inputs;
        for (const { absoluteFilePath, sourceText } of written) {
          yield* acknowledgeOutput(outputPath(absoluteFilePath), sourceText);
        }
        for (const filePath of writeResult.removedFilePaths) {
          yield* acknowledgeOutput(outputPath(filePath), undefined);
        }
        if (directHelpers) {
          yield* batch.inputs.acknowledgeHelperEntries(
            path,
            root,
            Array.map(written, ({ absoluteFilePath }) =>
              outputPath(absoluteFilePath),
            ),
            Array.map(writeResult.removedFilePaths, outputPath),
          );
        }
      }
    }
    return writeResult;
  });

/**
 * @internal
 */
export const writeHelpers = ({
  outputDirectories,
  helperModules,
}: Pick<ConvexApp.ConvexApp, "outputDirectories" | "helperModules">) =>
  reconcile(OutputSelection.Helpers({ outputDirectories, helperModules })).pipe(
    Effect.tapError((error) =>
      Effect.flatMap(WatchBatch.current, (batch) =>
        batch === undefined
          ? Effect.void
          : Generation.recordOutputFailure(batch.inputs, error),
      ),
    ),
  );

/**
 * A discovery, validation, planning or output failure reported by `watch`.
 *
 * @category Errors
 */
export type WatchError =
  | Project.DiscoveryError
  | ConfectApp.LoadError
  | ConvexApp.PlanningError
  | WriteError;

/**
 * One settled generation. `Ready` includes the actual output changes, even when
 * both change lists are empty. `Failed` never supplies deployment modules.
 *
 * @category Models
 */
export type WatchEvent = Data.TaggedEnum<{
  Ready: {
    readonly writeResult: WriteResult;
    readonly actionOnlySpecsWithContextReuse: ConvexApp.ConvexApp["actionOnlySpecsWithContextReuse"];
  };
  Failed: { readonly error: WatchError };
}>;

/**
 * Generates a conventional project and follows source edits until the stream is
 * interrupted. Each batch uses fresh workers. A failed batch reports a
 * diagnostic and can refresh editor helpers, but does not emit a partial plan.
 *
 * **Details**
 *
 * Report readiness for each `Ready` event, not just when files changed. Startup
 * and recovery notify Convex through the schema modification time without
 * rewriting an unchanged schema.
 *
 * **Example** (Report settled builds even when no files changed)
 *
 * ```ts
 * import { ConvexModules } from "@confect/compiler";
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Effect from "effect/Effect";
 * import * as Match from "effect/Match";
 * import * as Stream from "effect/Stream";
 *
 * const generate = ConvexModules.watch(".").pipe(
 *   Stream.runForEach((event) =>
 *     Match.valueTags(event, {
 *       Ready: () => Effect.log("Generated files are up-to-date"),
 *       Failed: ({ error }) => Effect.logError(error.message),
 *     }),
 *   ),
 *   Effect.provide(NodeServices.layer),
 * );
 * ```
 *
 * **Gotchas**
 *
 * Run only one writer. Restart after changing TypeScript configuration or its
 * bases, package resolution settings or installed dependencies.
 *
 * @category File system
 */
export const watch = (
  workingDirectory: string,
): Stream.Stream<WatchEvent, never, FileSystem.FileSystem | Path.Path> =>
  Generation.watch(
    workingDirectory,
    (convexApp) => write(fromConvexApp(convexApp)),
    ({ project, helperModules }) =>
      reconcile(
        OutputSelection.Helpers({ outputDirectories: project, helperModules }),
      ),
  );
