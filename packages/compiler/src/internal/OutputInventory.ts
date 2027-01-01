import * as Source from "../Source.ts";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as ConvexModule from "./ConvexModule";
import * as ModulePath from "./ModulePath";
import * as OutputManifest from "./OutputManifest";
import * as WatchBatch from "./WatchBatch";

const UnsafeOutputPathErrorTypeId =
  "~@confect/compiler/ConvexModules/UnsafeOutputPathError";

/**
 * A path escapes the package, crosses an ownership boundary, or would follow a
 * link or replace a non-file in an output tree.
 *
 * @category Errors
 */
export class UnsafeOutputPathError extends Schema.TaggedError<UnsafeOutputPathError>()(
  "UnsafeOutputPathError",
  { fileSystemPath: Source.FileSystemPath },
) {
  readonly [UnsafeOutputPathErrorTypeId] = UnsafeOutputPathErrorTypeId;
  static is(value: unknown): value is UnsafeOutputPathError {
    return Predicate.hasProperty(value, UnsafeOutputPathErrorTypeId);
  }
  override get message() {
    return `${this.fileSystemPath}: Expected an ordinary output path inside the app package. Keep links outside the generated trees and reload after changing roots.`;
  }
}

const ModuleConflictErrorTypeId =
  "~@confect/compiler/ConvexModules/ModuleConflictError";

/**
 * An existing file occupies a generated module's path, aliases it or shadows a
 * source it imports. The writer never adopts an untracked file, even with
 * identical contents.
 *
 * @category Errors
 */
export class ModuleConflictError extends Schema.TaggedError<ModuleConflictError>()(
  "ModuleConflictError",
  {
    existingFilePath: Source.FileSystemPath,
    outputFilePath: Source.FileSystemPath,
  },
) {
  readonly [ModuleConflictErrorTypeId] = ModuleConflictErrorTypeId;
  static is(value: unknown): value is ModuleConflictError {
    return Predicate.hasProperty(value, ModuleConflictErrorTypeId);
  }
  override get message() {
    return `${this.existingFilePath}: Move this file before generating ${this.outputFilePath}.`;
  }
}

type Entry = Data.TaggedEnum<{
  File: ConvexModule.FileOrigin;
  Directory: ConvexModule.FileOrigin;
  Boundary: ConvexModule.FileOrigin;
}>;
const Entry = Data.taggedEnum<Entry>();

type DirectoryScan = Effect.Effect<
  ReadonlyArray<Entry>,
  PlatformError.PlatformError | UnsafeOutputPathError,
  FileSystem.FileSystem | Path.Path
>;

interface OutputInventory {
  readonly manifestFilePath: Source.FileSystemPath;
  readonly hasManifest: boolean;
  readonly modules: ReadonlyArray<Data.TaggedEnum.Value<Entry, "File">>;
  readonly functionsPrefix: string;
  readonly coversModulePath: (
    logicalModulePath: Source.LogicalModulePath,
  ) => boolean;
}

const unsafeOutputPathError = (fileSystemPath: string) =>
  UnsafeOutputPathError.make({
    fileSystemPath: Source.FileSystemPath.make(fileSystemPath),
  });

const checkRoot = Effect.fn("OutputInventory.checkRoot")(function* (
  packageRoot: string,
  directory: string,
  physicalDirectory: string,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  for (const root of [directory, physicalDirectory]) {
    const relativePath = path.relative(packageRoot, root);
    if (
      relativePath === "" ||
      path.isAbsolute(relativePath) ||
      /(?:^|[/\\])(?:\.\.|_generated|node_modules)(?:[/\\]|$)/iu.test(
        relativePath,
      )
    ) {
      return yield* unsafeOutputPathError(root);
    }
  }
  const physicalParentDirectory = yield* fileSystem.realPath(
    path.dirname(directory),
  );
  if (
    path.join(physicalParentDirectory, path.basename(directory)) !==
      physicalDirectory ||
    (yield* fileSystem.realPath(directory)) !== physicalDirectory
  ) {
    return yield* unsafeOutputPathError(directory);
  }
});

const scanDirectory = (
  outputDirectories: {
    readonly packageRoot: Source.FileSystemPath;
    readonly functionsDirectory: Source.FunctionsDirectory;
  },
  directory: string,
  include?: (entry: FileSystem.DirectoryEntry) => boolean,
): DirectoryScan =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const inputs = yield* WatchBatch.bundleInputs;
    if (inputs !== undefined) {
      yield* inputs.observeInventoryDirectory(directory, include);
    }
    const entries = yield* fileSystem.readDirectoryEntries(directory);
    const entryOrigin = (
      absoluteEntryPath: string,
    ): ConvexModule.FileOrigin => ({
      absoluteFilePath: Source.FileSystemPath.make(absoluteEntryPath),
      logicalModulePath: Source.LogicalModulePath.make(
        ModulePath.relative(
          path,
          outputDirectories.packageRoot,
          absoluteEntryPath,
        ),
      ),
    });
    if (
      String.startsWith(
        directory,
        `${outputDirectories.functionsDirectory}${path.sep}`,
      ) &&
      Array.some(entries, ({ name }) => /^convex\.config\.[jt]s$/iu.test(name))
    ) {
      return [Entry.Boundary(entryOrigin(directory))];
    }
    const childEntryGroups = yield* Effect.forEach(
      entries,
      ({ name, type }): DirectoryScan => {
        const absoluteEntryPath = path.join(directory, name);
        return Match.value(type).pipe(
          Match.when("File", () => {
            const file = Entry.File(entryOrigin(absoluteEntryPath));
            return inputs !== undefined && moduleExtension.test(name)
              ? inputs.observeFile(absoluteEntryPath).pipe(Effect.as([file]))
              : Effect.succeed([file]);
          }),
          Match.when("Directory", () => {
            if (
              String.toLowerCase(name) === "node_modules" ||
              (directory === outputDirectories.functionsDirectory &&
                String.toLowerCase(name) === "_generated")
            ) {
              return Effect.succeed([
                Entry.Boundary(entryOrigin(absoluteEntryPath)),
              ]);
            }
            return scanDirectory(outputDirectories, absoluteEntryPath, include);
          }),
          Match.orElse(() =>
            Effect.fail(unsafeOutputPathError(absoluteEntryPath)),
          ),
        );
      },
      { concurrency: 1 },
    );
    return [
      Entry.Directory(entryOrigin(directory)),
      ...Array.flatten(childEntryGroups),
    ];
  });

const moduleExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const moduleStem = (absoluteFilePath: string) =>
  String.toLowerCase(String.replace(absoluteFilePath, moduleExtension, ""));

/**
 * @internal
 */
export const componentModules = Effect.fn("OutputInventory.componentModules")(
  function* (functionsDirectory: Source.FunctionsDirectory) {
    const path = yield* Path.Path;
    const entries = yield* scanDirectory(
      { packageRoot: functionsDirectory, functionsDirectory },
      functionsDirectory,
    );
    return Array.map(
      moduleFiles(path, Array.filter(entries, Entry.$is("File"))),
      ({ absoluteFilePath, logicalModulePath }): ConvexModule.FileOrigin => ({
        absoluteFilePath,
        logicalModulePath,
      }),
    );
  },
);

const moduleFiles = (
  path: Path.Path,
  files: OutputInventory["modules"],
  configFilePath?: string,
) =>
  Array.sort(
    Array.filter(files, ({ absoluteFilePath }) => {
      const name = path.basename(absoluteFilePath);
      return (
        absoluteFilePath === configFilePath ||
        (moduleExtension.test(name) &&
          (!/^[.#]|[.].*[.]/u.test(name) || moduleStem(name) === "auth.config"))
      );
    }),
    Order.mapInput(String.Order, (entry: Entry) => entry.logicalModulePath),
  );

type ApplicationImport = {
  readonly sourceFilePath: Source.FileSystemPath;
  readonly outputFilePath: Source.FileSystemPath;
};

const checkApplicationImports = Effect.fn(
  "OutputInventory.checkApplicationImports",
)(function* (applicationImports: ReadonlyArray<ApplicationImport>) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const applicationImportsBySourceDirectory = Array.groupBy(
    applicationImports,
    ({ sourceFilePath }) => path.dirname(sourceFilePath),
  );
  const batch = yield* WatchBatch.current;
  for (const [directory, applicationImportsInDirectory] of Record.toEntries(
    applicationImportsBySourceDirectory,
  )) {
    const outputFilePathByShadowName = Record.fromEntries(
      Array.flatMap(
        applicationImportsInDirectory,
        ({ sourceFilePath, outputFilePath }) => {
          const stem = String.toLowerCase(path.basename(sourceFilePath, ".ts"));
          return [
            [stem, outputFilePath],
            [`${stem}.tsx`, outputFilePath],
          ] as const;
        },
      ),
    );
    const isShadow = ({ name, type }: FileSystem.DirectoryEntry) =>
      type !== "Directory" &&
      Record.has(outputFilePathByShadowName, String.toLowerCase(name));
    if (batch !== undefined) {
      yield* batch.inputs.observeImportShadows(directory, isShadow);
    }
    const entries = yield* fileSystem.readDirectoryEntries(directory);
    for (const { name } of Array.filter(entries, isShadow)) {
      return yield* ModuleConflictError.make({
        existingFilePath: Source.FileSystemPath.make(
          path.join(directory, name),
        ),
        outputFilePath: outputFilePathByShadowName[String.toLowerCase(name)],
      });
    }
  }
});

const isHelperDirectory = ({ name }: FileSystem.DirectoryEntry) =>
  String.toLowerCase(name) === "_generated";

const isHelperInventoryEntry = ({ name, type }: FileSystem.DirectoryEntry) =>
  type !== "File" ||
  !String.includes(name, ".") ||
  moduleExtension.test(name) ||
  String.endsWith(String.toLowerCase(name), ".json");

/**
 * @internal
 */
export const read = Effect.fn("OutputInventory.read")(function* (
  outputDirectories: ConvexModule.OutputDirectories,
  outputModules: ReadonlyArray<ConvexModule.FileOrigin>,
  helpersOnly: boolean,
  applicationImports: ReadonlyArray<ApplicationImport>,
): Effect.fn.Return<
  OutputInventory,
  PlatformError.PlatformError | UnsafeOutputPathError | ModuleConflictError,
  FileSystem.FileSystem | Path.Path
> {
  const { packageRoot, functionsDirectory, confectDirectory } =
    outputDirectories;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!helpersOnly) {
    yield* checkRoot(
      packageRoot,
      functionsDirectory,
      outputDirectories.physicalFunctionsDirectory,
    );
  }
  yield* checkRoot(
    packageRoot,
    confectDirectory,
    outputDirectories.physicalConfectDirectory,
  );
  const helperDirectory = path.join(confectDirectory, "_generated");
  yield* checkApplicationImports(applicationImports);
  const inputs = yield* WatchBatch.bundleInputs;
  if (inputs !== undefined) {
    yield* inputs.observeInventoryDirectory(
      confectDirectory,
      isHelperDirectory,
    );
  }
  const confectEntries =
    yield* fileSystem.readDirectoryEntries(confectDirectory);
  const helperEntries = Array.filter(confectEntries, isHelperDirectory);
  if (
    Array.some(
      helperEntries,
      ({ name, type }) => name !== "_generated" || type !== "Directory",
    )
  ) {
    return yield* unsafeOutputPathError(helperDirectory);
  }
  const entries = [
    ...(helpersOnly
      ? []
      : yield* scanDirectory(outputDirectories, functionsDirectory)),
    ...(helperEntries.length === 0
      ? []
      : yield* scanDirectory(
          outputDirectories,
          helperDirectory,
          isHelperInventoryEntry,
        )),
  ];
  const files = Array.filter(entries, Entry.$is("File"));
  const modules = moduleFiles(
    path,
    files,
    path.join(functionsDirectory, "convex.config.ts"),
  );
  const entriesByPortablePath = Array.groupBy(entries, ({ absoluteFilePath }) =>
    String.toLowerCase<string>(absoluteFilePath),
  );
  const filesByModuleStem = Array.groupBy(files, ({ absoluteFilePath }) =>
    moduleStem(absoluteFilePath),
  );
  const checkedPathPrefixes = (outputFilePath: Source.FileSystemPath) =>
    Result.gen(function* () {
      const root =
        !helpersOnly &&
        String.startsWith(outputFilePath, `${functionsDirectory}${path.sep}`)
          ? functionsDirectory
          : helperDirectory;
      if (
        !String.startsWith(outputFilePath, `${root}${path.sep}`) ||
        path.resolve(outputFilePath) !== outputFilePath
      ) {
        return yield* Result.fail(unsafeOutputPathError(outputFilePath));
      }
      const segments = String.split(
        path.relative(root, outputFilePath),
        path.sep,
      );
      if (
        root === functionsDirectory &&
        String.toLowerCase(segments[0]) === "_generated"
      ) {
        return yield* Result.fail(unsafeOutputPathError(outputFilePath));
      }
      for (const entry of filesByModuleStem[moduleStem(outputFilePath)] ?? []) {
        if (entry.absoluteFilePath !== outputFilePath) {
          return yield* Result.fail(
            ModuleConflictError.make({
              existingFilePath: entry.absoluteFilePath,
              outputFilePath,
            }),
          );
        }
      }
      const pathPrefixes = Array.map(segments, (_, index) =>
        path.join(root, ...Array.take(segments, index + 1)),
      );
      for (const pathPrefix of pathPrefixes) {
        if (
          /^(?:node_modules|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?)$/iu.test(
            path.basename(pathPrefix),
          )
        ) {
          return yield* Result.fail(unsafeOutputPathError(pathPrefix));
        }
        const expectedTag =
          pathPrefix === outputFilePath ? "File" : "Directory";
        for (const entry of entriesByPortablePath[
          String.toLowerCase(pathPrefix)
        ] ?? []) {
          if (
            entry._tag !== expectedTag ||
            entry.absoluteFilePath !== pathPrefix
          ) {
            return yield* Result.fail(
              unsafeOutputPathError(entry.absoluteFilePath),
            );
          }
        }
      }
      return pathPrefixes;
    });
  const pathPrefixesPerOutput = yield* Effect.fromResult(
    Result.all(
      Array.map(outputModules, (outputModule) =>
        OutputManifest.isModulePath(outputModule.logicalModulePath) &&
        ModulePath.relative(
          path,
          packageRoot,
          outputModule.absoluteFilePath,
        ) === outputModule.logicalModulePath
          ? checkedPathPrefixes(outputModule.absoluteFilePath)
          : Result.fail(unsafeOutputPathError(outputModule.absoluteFilePath)),
      ),
    ),
  );
  const spellingsByPortablePath = Array.groupBy(
    Array.flatten(pathPrefixesPerOutput),
    String.toLowerCase,
  );
  for (const spellings of Record.values(spellingsByPortablePath)) {
    const [firstSpelling] = spellings;
    if (Array.some(spellings, (spelling) => spelling !== firstSpelling)) {
      return yield* unsafeOutputPathError(firstSpelling);
    }
  }
  const manifestFilePath = OutputManifest.filePath(path, confectDirectory);
  yield* Effect.fromResult(checkedPathPrefixes(manifestFilePath));
  if (inputs !== undefined && helpersOnly) {
    yield* inputs.observeFile(manifestFilePath);
    for (const { absoluteFilePath } of outputModules) {
      yield* inputs.observeInventoryDirectory(
        path.dirname(absoluteFilePath),
        isHelperInventoryEntry,
      );
      yield* inputs.observeFile(absoluteFilePath);
    }
  }
  const functionsPrefix = `${ModulePath.relative(path, packageRoot, functionsDirectory)}/`;
  const helpersPrefix = `${ModulePath.relative(path, packageRoot, helperDirectory)}/`;
  const boundaryPrefixes = Array.flatMap(entries, (entry) =>
    entry._tag === "Boundary" ? [`${entry.logicalModulePath}/`] : [],
  );
  const selectedPaths = HashSet.fromIterable(
    Array.map(outputModules, ({ logicalModulePath }) => logicalModulePath),
  );
  const coversModulePath = (logicalModulePath: Source.LogicalModulePath) =>
    (helpersOnly
      ? HashSet.has(selectedPaths, logicalModulePath) ||
        path.dirname(logicalModulePath) === `${helpersPrefix}tables`
      : String.startsWith(logicalModulePath, functionsPrefix) ||
        String.startsWith(logicalModulePath, helpersPrefix)) &&
    !Array.some(boundaryPrefixes, (prefix) =>
      String.startsWith(logicalModulePath, prefix),
    );
  return {
    manifestFilePath,
    hasManifest: Record.has(
      entriesByPortablePath,
      String.toLowerCase(manifestFilePath),
    ),
    coversModulePath,
    modules: helpersOnly
      ? Array.filter(modules, ({ logicalModulePath }) =>
          coversModulePath(logicalModulePath),
        )
      : modules,
    functionsPrefix,
  };
});
