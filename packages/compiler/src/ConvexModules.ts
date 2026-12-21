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
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as String from "effect/String";
import type * as Stream from "effect/Stream";
import type * as ConfectApp from "./ConfectApp";
import type * as ConvexApp from "./ConvexApp";
import type * as Project from "./Project";
import type * as Source from "./Source";
import type * as ConvexModule from "./internal/ConvexModule";
import * as ModulePath from "./internal/ModulePath";
import * as OutputInventory from "./internal/OutputInventory";
import * as OutputManifest from "./internal/OutputManifest";
import * as Generation from "./internal/Generation";

export {
  ModuleConflictError,
  UnsafeOutputPathError,
} from "./internal/OutputInventory";
export { InvalidManifestError } from "./internal/OutputManifest";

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
    outputDirectories: app.outputDirectories,
    helperModules: app.helperModules,
    modules: Array.map(app.modules, (module) => render(app.path, module)),
  });

const ModifiedOutputErrorTypeId =
  "~@confect/compiler/ConvexModules/ModifiedOutputError";

/**
 * An owned output no longer matches the last write. This includes edited
 * wrappers whose source was removed.
 *
 * @category Errors
 */
export class ModifiedOutputError extends Schema.TaggedError<ModifiedOutputError>()(
  "ModifiedOutputError",
  { absoluteFilePath: Schema.String },
) {
  readonly [ModifiedOutputErrorTypeId] = ModifiedOutputErrorTypeId;
  static is(value: unknown): value is ModifiedOutputError {
    return Predicate.hasProperty(value, ModifiedOutputErrorTypeId);
  }
  override get message() {
    return `${this.absoluteFilePath}: Generated output was edited. Save your changes elsewhere and restore or remove this file before retrying.`;
  }
}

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
  | ModifiedOutputError
  | PlatformError.PlatformError;

class WriteResultProto {
  declare private readonly completedWrite: void;
}

/**
 * Absolute module paths written and removed, excluding the ownership manifest,
 * and the unmanaged JavaScript and TypeScript modules in the root functions
 * tree. The inventory excludes the Convex SDK and nested components.
 *
 * @category Models
 */
export interface WriteResult extends WriteResultProto {
  readonly writtenFilePaths: ReadonlyArray<string>;
  readonly removedFilePaths: ReadonlyArray<string>;
  readonly unmanagedModules: ReadonlyArray<ConvexApp.FileOrigin>;
}

type OutputFile = ConvexApp.FileOrigin & { readonly sourceText: string };

type ExistingModule = Data.TaggedEnum<{
  Unmanaged: { readonly origin: ConvexApp.FileOrigin };
  Owned: { readonly origin: ConvexApp.FileOrigin; readonly digest: string };
}>;
const ExistingModule = Data.taggedEnum<ExistingModule>();

type Installation = Data.TaggedEnum<{
  Create: { readonly output: OutputFile };
  Replace: { readonly output: OutputFile; readonly previousDigest: string };
}>;
const Installation = Data.taggedEnum<Installation>();

interface PlannedWrite {
  readonly installation: Installation;
  readonly digest: string;
}

interface WritePlan {
  readonly manifestFilePath: string;
  readonly previousManifest: string | undefined;
  readonly installed: OutputManifest.InstalledFiles;
  readonly writes: ReadonlyArray<PlannedWrite>;
  readonly staleFiles: ReadonlyArray<
    Data.TaggedEnum.Value<ExistingModule, "Owned">
  >;
  readonly unmanagedModules: ReadonlyArray<ConvexApp.FileOrigin>;
}

const checkPhysicalPath = Effect.fnUntraced(function* (
  directories: ConvexModule.OutputDirectories,
  fileSystemPath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const expectedPath = path.resolve(
    path.dirname(directories.physicalFunctionsDirectory),
    path.relative(path.dirname(directories.functionsDirectory), fileSystemPath),
  );
  if ((yield* fileSystem.realPath(fileSystemPath)) !== expectedPath) {
    return yield* OutputInventory.UnsafeOutputPathError.make({
      fileSystemPath,
    });
  }
});

const ensureDirectory = Effect.fnUntraced(function* (
  directories: ConvexModule.OutputDirectories,
  directory: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.dirname(directories.functionsDirectory);
  const segments = String.split(path.relative(root, directory), path.sep);
  for (const index of Array.range(0, segments.length - 1)) {
    const ancestor = path.join(root, ...Array.take(segments, index + 1));
    if (index > 0) {
      yield* fileSystem.makeDirectory(ancestor).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.void,
        ),
      );
    }
    yield* checkPhysicalPath(directories, ancestor);
  }
});

const verifyFile = Effect.fn("ConvexModules.verifyFile")(function* (
  directories: ConvexModule.OutputDirectories,
  { absoluteFilePath, logicalModulePath }: ConvexApp.FileOrigin,
  expectedDigest: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* checkPhysicalPath(directories, absoluteFilePath);
  const contents = yield* fileSystem.readFile(absoluteFilePath);
  const digest = yield* OutputManifest.digest(logicalModulePath, contents);
  if (digest !== expectedDigest) {
    return yield* ModifiedOutputError.make({ absoluteFilePath });
  }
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
  directories: ConvexModule.OutputDirectories,
  installation: Installation,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { output } = installation;
  const directory = path.dirname(output.absoluteFilePath);
  yield* ensureDirectory(directories, directory);
  const temporaryDirectory = yield* fileSystem.makeTempDirectoryScoped({
    directory,
    prefix: ".confect-",
  });
  const temporaryFile = path.join(temporaryDirectory, "output");
  yield* fileSystem.writeFileString(temporaryFile, output.sourceText);
  if (installation._tag === "Create") {
    yield* fileSystem.link(temporaryFile, output.absoluteFilePath);
  } else {
    yield* verifyFile(directories, output, installation.previousDigest);
    yield* fileSystem.rename(temporaryFile, output.absoluteFilePath);
  }
}, retryBusy);

type OutputSelection = Data.TaggedEnum<{
  Complete: { readonly renderedConvexModules: ConvexModules };
  Editor: { readonly bootstrap: Generation.EditorBootstrap };
}>;
const OutputSelection = Data.taggedEnum<OutputSelection>();

const preflight = Effect.fn("ConvexModules.preflight")(function* (
  selection: OutputSelection,
): Effect.fn.Return<WritePlan, WriteError, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const outputs =
    selection._tag === "Complete"
      ? [
          ...selection.renderedConvexModules.helperModules,
          ...selection.renderedConvexModules.modules,
        ]
      : selection.bootstrap.helperModules;
  const inventory = yield* OutputInventory.read(
    outputDirectories(selection),
    outputs,
    Array.flatMap(outputs, (output) => {
      const sources =
        "imports" in output
          ? Array.flatMap(output.imports, (binding) =>
              binding.kind === "application" && !binding.typeOnly
                ? [binding.origin]
                : [],
            )
          : output.runtimeApplicationImports;
      return Array.map(sources, (source) => ({
        sourceFilePath: source.absoluteFilePath,
        outputFilePath: output.absoluteFilePath,
      }));
    }),
  );
  const { manifestFilePath } = inventory;
  const manifest = inventory.hasManifest
    ? yield* OutputManifest.read(manifestFilePath)
    : undefined;
  const outputsByModulePath = Record.fromIterableBy(
    outputs,
    (output) => output.logicalModulePath,
  );
  const existingModules = yield* Effect.forEach(
    inventory.modules,
    Effect.fnUntraced(function* ({ absoluteFilePath, logicalModulePath }) {
      const previous = manifest?.files[logicalModulePath];
      const origin = { absoluteFilePath, logicalModulePath };
      if (previous === undefined) {
        if (Record.has(outputsByModulePath, logicalModulePath)) {
          return yield* OutputInventory.ModuleConflictError.make({
            existingFilePath: absoluteFilePath,
            outputFilePath: absoluteFilePath,
          });
        }
        return ExistingModule.Unmanaged({ origin });
      }
      const contents = yield* fileSystem.readFile(absoluteFilePath);
      const digest = yield* OutputManifest.digest(logicalModulePath, contents);
      if (previous !== digest) {
        return yield* ModifiedOutputError.make({ absoluteFilePath });
      }
      return ExistingModule.Owned({ origin, digest });
    }),
    { concurrency: 1 },
  );
  const ownedFiles = Array.filter(existingModules, ExistingModule.$is("Owned"));
  const unobserved = Array.filter(
    Record.toEntries(manifest?.files ?? {}),
    ([logicalModulePath]) => !inventory.isObserved(logicalModulePath),
  );
  const installed = HashMap.fromIterable([
    ...unobserved,
    ...Array.map(
      ownedFiles,
      (file) => [file.origin.logicalModulePath, file.digest] as const,
    ),
  ]);
  const path = yield* Path.Path;
  const tableDirectory = path.join(
    outputDirectories(selection).confectDirectory,
    "_generated",
    "tables",
  );
  const staleFiles = Array.filter(
    ownedFiles,
    (file) =>
      (selection._tag === "Complete" ||
        path.dirname(file.origin.absoluteFilePath) === tableDirectory) &&
      !Record.has(outputsByModulePath, file.origin.logicalModulePath),
  );
  const plannedWrites = yield* Effect.forEach(
    outputs,
    Effect.fnUntraced(function* (output): Effect.fn.Return<
      Option.Option<PlannedWrite>
    > {
      const digest = yield* OutputManifest.digest(
        output.logicalModulePath,
        output.sourceText,
      );
      const previous = HashMap.get(installed, output.logicalModulePath);
      if (Option.isNone(previous)) {
        return Option.some({
          installation: Installation.Create({ output }),
          digest,
        });
      }
      if (previous.value === digest) {
        return Option.none();
      }
      return Option.some({
        installation: Installation.Replace({
          output,
          previousDigest: previous.value,
        }),
        digest,
      });
    }),
    { concurrency: 1 },
  );
  return {
    manifestFilePath,
    previousManifest: manifest?.sourceText,
    installed,
    writes: Array.getSomes(plannedWrites),
    staleFiles,
    unmanagedModules: Array.flatMap(existingModules, (file) =>
      file._tag === "Unmanaged" &&
      String.startsWith(
        file.origin.logicalModulePath,
        inventory.functionsPrefix,
      )
        ? [file.origin]
        : [],
    ),
  };
});

const outputDirectories = (selection: OutputSelection) =>
  selection._tag === "Complete"
    ? selection.renderedConvexModules.outputDirectories
    : selection.bootstrap.project;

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
 * const emit = (app: ConvexApp.ConvexApp) =>
 *   Effect.runPromise(
 *     ConvexModules.write(ConvexModules.fromConvexApp(app)).pipe(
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
  rendered: ConvexModules,
) => Effect.Effect<
  WriteResult,
  WriteError,
  FileSystem.FileSystem | Path.Path
> = (renderedConvexModules) =>
  reconcile(OutputSelection.Complete({ renderedConvexModules }));

const reconcile: (selection: OutputSelection) => ReturnType<typeof write> =
  Effect.fn("ConvexModules.write")(function* (selection: OutputSelection) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directories = outputDirectories(selection);
    const plan = yield* preflight(selection);
    const publishManifest = Effect.fnUntraced(function* (
      installed: OutputManifest.InstalledFiles,
    ) {
      const sourceText = yield* OutputManifest.encode(
        plan.manifestFilePath,
        installed,
      );
      const previous = plan.previousManifest;
      if (sourceText === previous) {
        return;
      }
      const absoluteFilePath = plan.manifestFilePath;
      const logicalModulePath = path.relative(
        directories.packageRoot,
        absoluteFilePath,
      );
      const output = { absoluteFilePath, logicalModulePath, sourceText };
      if (previous === undefined) {
        return yield* install(directories, Installation.Create({ output }));
      }
      const previousDigest = yield* OutputManifest.digest(
        logicalModulePath,
        previous,
      );
      yield* install(
        directories,
        Installation.Replace({ output, previousDigest }),
      );
    }, Effect.scoped);
    const changes = [
      ...Array.map(plan.writes, ({ installation, digest }) =>
        install(directories, installation).pipe(
          Effect.as(HashMap.set(installation.output.logicalModulePath, digest)),
        ),
      ),
      ...Array.map(plan.staleFiles, ({ origin, digest }) =>
        verifyFile(directories, origin, digest).pipe(
          Effect.andThen(fileSystem.remove(origin.absoluteFilePath)),
          retryBusy,
          Effect.as(HashMap.remove(origin.logicalModulePath)),
        ),
      ),
    ];
    yield* Effect.uninterruptibleMask((restore) =>
      Effect.reduce(
        changes,
        () => plan.installed,
        (installed, change) =>
          Effect.gen(function* () {
            const scope = yield* Scope.make();
            const commit = yield* Effect.exit(
              restore(Effect.void).pipe(
                Effect.andThen(change),
                Scope.provide(scope),
              ),
            );
            const committed = Exit.isSuccess(commit)
              ? commit.value(installed)
              : installed;
            const cleanup = yield* Effect.exit(Scope.close(scope, commit));
            const completion = Exit.asVoidAll([commit, cleanup]);
            if (Exit.isFailure(completion)) {
              yield* publishManifest(committed);
              return yield* Effect.failCause(completion.cause);
            }
            return committed;
          }),
      ).pipe(Effect.flatMap(publishManifest)),
    );
    return Object.assign(new WriteResultProto(), {
      writtenFilePaths: Array.map(
        plan.writes,
        ({ installation }) => installation.output.absoluteFilePath,
      ),
      removedFilePaths: Array.map(
        plan.staleFiles,
        ({ origin }) => origin.absoluteFilePath,
      ),
      unmanagedModules: plan.unmanagedModules,
    });
  });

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
 * import * as Stream from "effect/Stream";
 *
 * const generate = ConvexModules.watch(".").pipe(
 *   Stream.runForEach((event) =>
 *     event._tag === "Ready"
 *       ? Effect.log("Generated files are up-to-date")
 *       : Effect.logError(event.error.message),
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
    (bootstrap) => reconcile(OutputSelection.Editor({ bootstrap })),
  );
