/**
 * Prints a checked Convex app as static TypeScript modules. Write them to a
 * conventional project or supply the same sources to a virtual module loader.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as ConvexApp from "./ConvexApp";
import type * as Source from "./Source";
import * as ModulePath from "./internal/ModulePath";
import * as OutputInventory from "./internal/OutputInventory";
import * as OutputManifest from "./internal/OutputManifest";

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
  readonly outputDirectories: ConvexApp.ConvexApp["outputDirectories"];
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

const checkPhysicalPath = Effect.fnUntraced(function* (
  directories: ConvexModules["outputDirectories"],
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
  directories: ConvexModules["outputDirectories"],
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
  directories: ConvexModules["outputDirectories"],
  { absoluteFilePath, logicalModulePath }: ConvexApp.FileOrigin,
  expectedDigest: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* checkPhysicalPath(directories, absoluteFilePath);
  const contents = yield* fileSystem.readFile(absoluteFilePath);
  const { digest } = yield* OutputManifest.fingerprint(
    logicalModulePath,
    contents,
  );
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

const install = Effect.fn("ConvexModules.install")(
  function* (
    directories: ConvexModules["outputDirectories"],
    output: OutputFile,
    previousDigest: string | undefined,
  ) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.dirname(output.absoluteFilePath);
    yield* ensureDirectory(directories, directory);
    const temporaryDirectory = yield* fileSystem.makeTempDirectoryScoped({
      directory,
      prefix: ".confect-",
    });
    const temporaryFile = path.join(temporaryDirectory, "output");
    yield* fileSystem.writeFileString(temporaryFile, output.sourceText);
    if (previousDigest === undefined) {
      yield* fileSystem.link(temporaryFile, output.absoluteFilePath);
    } else {
      yield* verifyFile(directories, output, previousDigest);
      yield* fileSystem.rename(temporaryFile, output.absoluteFilePath);
    }
  },
  Effect.scoped,
  retryBusy,
);

const preflight = Effect.fn("ConvexModules.preflight")(function* (
  rendered: ConvexModules,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const inventory = yield* OutputInventory.read(rendered.outputDirectories);
  const outputs = [...rendered.helperModules, ...rendered.modules];
  for (const output of outputs) {
    yield* Effect.fromResult(inventory.checkPath(output.absoluteFilePath));
  }
  const { manifestFilePath } = inventory;
  const manifest = inventory.hasManifest
    ? yield* OutputManifest.read(manifestFilePath)
    : undefined;
  const fingerprintsByModulePath = Array.groupBy(
    manifest?.files ?? [],
    (file) => file.logicalModulePath,
  );
  const outputsByModulePath = Record.fromIterableBy(
    outputs,
    (output) => output.logicalModulePath,
  );
  const existingModules = yield* Effect.forEach(
    inventory.modules,
    Effect.fnUntraced(function* ({ absoluteFilePath, logicalModulePath }) {
      const previous = fingerprintsByModulePath[logicalModulePath];
      const origin = { absoluteFilePath, logicalModulePath };
      if (previous === undefined) {
        if (Record.has(outputsByModulePath, logicalModulePath)) {
          return yield* OutputInventory.ModuleConflictError.make({
            existingFilePath: absoluteFilePath,
            outputFilePath: absoluteFilePath,
          });
        }
        return { kind: "unmanaged", origin } as const;
      }
      const contents = yield* fileSystem.readFile(absoluteFilePath);
      const fingerprint = yield* OutputManifest.fingerprint(
        logicalModulePath,
        contents,
      );
      if (
        !Array.some(previous, ({ digest }) => digest === fingerprint.digest)
      ) {
        return yield* ModifiedOutputError.make({ absoluteFilePath });
      }
      return { kind: "owned", origin, fingerprint } as const;
    }),
    { concurrency: 1 },
  );
  const ownedFiles = Array.filter(
    existingModules,
    (file) => file.kind === "owned",
  );
  const ownedFilesByModulePath = Record.fromIterableBy(
    ownedFiles,
    (file) => file.origin.logicalModulePath,
  );
  const staleFiles = Array.filter(
    ownedFiles,
    (file) => !Record.has(outputsByModulePath, file.origin.logicalModulePath),
  );
  const desiredFiles = yield* Effect.forEach(
    outputs,
    Effect.fnUntraced(function* (output) {
      const fingerprint = yield* OutputManifest.fingerprint(
        output.logicalModulePath,
        output.sourceText,
      );
      return {
        output,
        fingerprint,
        previousDigest:
          ownedFilesByModulePath[output.logicalModulePath]?.fingerprint.digest,
      };
    }),
    { concurrency: 1 },
  );
  const desiredFingerprints = Array.map(
    desiredFiles,
    (file) => file.fingerprint,
  );
  const preparedManifest = yield* OutputManifest.encode([
    ...desiredFingerprints,
    ...Array.map(ownedFiles, (file) => file.fingerprint),
  ]);
  const committedManifest = yield* OutputManifest.encode(desiredFingerprints);
  return {
    manifestFilePath,
    previousManifest: manifest?.sourceText,
    preparedManifest,
    committedManifest,
    changedFiles: Array.filter(
      desiredFiles,
      ({ previousDigest, fingerprint }) =>
        previousDigest !== fingerprint.digest,
    ),
    staleFiles,
    unmanagedModules: Array.flatMap(existingModules, (file) =>
      file.kind === "unmanaged" &&
      String.startsWith(
        file.origin.absoluteFilePath,
        inventory.functionsDirectoryPrefix,
      )
        ? [file.origin]
        : [],
    ),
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
 * atomically, not the entire project. After an interrupted write, rerun from
 * discovery to reconcile completed files with the current sources.
 *
 * @category File system
 */
export const write: (
  rendered: ConvexModules,
) => Effect.Effect<WriteResult, WriteError, FileSystem.FileSystem | Path.Path> =
  Effect.fn("ConvexModules.write")(function* (rendered: ConvexModules) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directories = rendered.outputDirectories;
    const plan = yield* preflight(rendered);
    const publishManifest = Effect.fnUntraced(function* (
      sourceText: string,
      previous: string | undefined,
    ) {
      if (sourceText === previous) {
        return;
      }
      const absoluteFilePath = plan.manifestFilePath;
      const logicalModulePath = path.relative(
        directories.packageRoot,
        absoluteFilePath,
      );
      const previousDigest =
        previous === undefined
          ? undefined
          : (yield* OutputManifest.fingerprint(logicalModulePath, previous))
              .digest;
      yield* install(
        directories,
        { absoluteFilePath, logicalModulePath, sourceText },
        previousDigest,
      );
    });
    yield* publishManifest(plan.preparedManifest, plan.previousManifest);
    for (const { output, previousDigest } of plan.changedFiles) {
      yield* install(directories, output, previousDigest);
    }
    for (const { origin, fingerprint } of plan.staleFiles) {
      yield* verifyFile(directories, origin, fingerprint.digest).pipe(
        Effect.andThen(fileSystem.remove(origin.absoluteFilePath)),
        retryBusy,
      );
    }
    yield* publishManifest(plan.committedManifest, plan.preparedManifest);
    return Object.assign(new WriteResultProto(), {
      writtenFilePaths: Array.map(
        plan.changedFiles,
        ({ output }) => output.absoluteFilePath,
      ),
      removedFilePaths: Array.map(
        plan.staleFiles,
        ({ origin }) => origin.absoluteFilePath,
      ),
      unmanagedModules: plan.unmanagedModules,
    });
  });
