import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as ConvexModule from "./ConvexModule";
import * as OutputManifest from "./OutputManifest";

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
  { fileSystemPath: Schema.String },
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
  { existingFilePath: Schema.String, outputFilePath: Schema.String },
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
  readonly manifestFilePath: string;
  readonly hasManifest: boolean;
  readonly modules: ReadonlyArray<Data.TaggedEnum.Value<Entry, "File">>;
  readonly functionsPrefix: string;
  readonly isObserved: (logicalModulePath: string) => boolean;
}

const unsafe = (fileSystemPath: string) =>
  UnsafeOutputPathError.make({ fileSystemPath });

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
      return yield* unsafe(root);
    }
  }
  const parent = yield* fileSystem.realPath(path.dirname(directory));
  if (
    path.join(parent, path.basename(directory)) !== physicalDirectory ||
    (yield* fileSystem.realPath(directory)) !== physicalDirectory
  ) {
    return yield* unsafe(directory);
  }
});

const scan = (
  directories: ConvexModule.OutputDirectories,
  directory: string,
): DirectoryScan =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fileSystem.readDirectoryEntries(directory);
    const origin = (absoluteFilePath: string): ConvexModule.FileOrigin => ({
      absoluteFilePath,
      logicalModulePath: logicalPath(
        path,
        directories.packageRoot,
        absoluteFilePath,
      ),
    });
    if (
      String.startsWith(
        directory,
        `${directories.functionsDirectory}${path.sep}`,
      ) &&
      Array.some(entries, ({ name }) => /^convex\.config\.[jt]s$/iu.test(name))
    ) {
      return [Entry.Boundary(origin(directory))];
    }
    const children = yield* Effect.forEach(
      entries,
      ({ name, type }): DirectoryScan => {
        const absoluteFilePath = path.join(directory, name);
        if (type === "File") {
          return Effect.succeed([Entry.File(origin(absoluteFilePath))]);
        }
        if (type !== "Directory") {
          return Effect.fail(unsafe(absoluteFilePath));
        }
        if (
          String.toLowerCase(name) === "node_modules" ||
          (directory === directories.functionsDirectory &&
            String.toLowerCase(name) === "_generated")
        ) {
          return Effect.succeed([Entry.Boundary(origin(absoluteFilePath))]);
        }
        return scan(directories, absoluteFilePath);
      },
      { concurrency: 1 },
    );
    return [Entry.Directory(origin(directory)), ...Array.flatten(children)];
  });

const moduleExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const moduleStem = (absoluteFilePath: string) =>
  String.toLowerCase(String.replace(absoluteFilePath, moduleExtension, ""));

const logicalPath = (
  path: Path.Path,
  packageRoot: string,
  absolutePath: string,
) =>
  Array.join(
    String.split(path.relative(packageRoot, absolutePath), path.sep),
    "/",
  );

type ApplicationImport = {
  readonly sourceFilePath: string;
  readonly outputFilePath: string;
};

const checkApplicationImports = Effect.fn(
  "OutputInventory.checkApplicationImports",
)(function* (imports: ReadonlyArray<ApplicationImport>) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const importsByDirectory = Array.groupBy(imports, ({ sourceFilePath }) =>
    path.dirname(sourceFilePath),
  );
  for (const [directory, bindings] of Record.toEntries(importsByDirectory)) {
    const outputByShadowName = Record.fromEntries(
      Array.flatMap(bindings, ({ sourceFilePath, outputFilePath }) => {
        const stem = String.toLowerCase(path.basename(sourceFilePath, ".ts"));
        return [
          [stem, outputFilePath],
          [`${stem}.tsx`, outputFilePath],
        ] as const;
      }),
    );
    const entries = yield* fileSystem.readDirectoryEntries(directory);
    for (const { name, type } of entries) {
      const portableName = String.toLowerCase(name);
      if (
        type !== "Directory" &&
        Record.has(outputByShadowName, portableName)
      ) {
        return yield* ModuleConflictError.make({
          existingFilePath: path.join(directory, name),
          outputFilePath: outputByShadowName[portableName],
        });
      }
    }
  }
});

/**
 * @internal
 */
export const read = Effect.fn("OutputInventory.read")(function* (
  directories: ConvexModule.OutputDirectories,
  outputs: ReadonlyArray<ConvexModule.FileOrigin>,
  applicationImports: ReadonlyArray<ApplicationImport>,
): Effect.fn.Return<
  OutputInventory,
  PlatformError.PlatformError | UnsafeOutputPathError | ModuleConflictError,
  FileSystem.FileSystem | Path.Path
> {
  const { packageRoot, functionsDirectory, confectDirectory } = directories;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* checkRoot(
    packageRoot,
    functionsDirectory,
    directories.physicalFunctionsDirectory,
  );
  yield* checkRoot(
    packageRoot,
    confectDirectory,
    directories.physicalConfectDirectory,
  );
  const helperDirectory = path.join(confectDirectory, "_generated");
  yield* checkApplicationImports(applicationImports);
  const confectEntries =
    yield* fileSystem.readDirectoryEntries(confectDirectory);
  const helperEntries = Array.filter(
    confectEntries,
    ({ name }) => String.toLowerCase(name) === "_generated",
  );
  if (
    Array.some(
      helperEntries,
      ({ name, type }) => name !== "_generated" || type !== "Directory",
    )
  ) {
    return yield* unsafe(helperDirectory);
  }
  const entries = [
    ...(yield* scan(directories, functionsDirectory)),
    ...(helperEntries.length === 0
      ? []
      : yield* scan(directories, helperDirectory)),
  ];
  const files = Array.filter(entries, Entry.$is("File"));
  const modules = Array.sort(
    Array.filter(files, ({ absoluteFilePath }) => {
      const name = path.basename(absoluteFilePath);
      return (
        moduleExtension.test(name) &&
        (!/^[.#]|[.].*[.]/u.test(name) || /^auth\.config\./iu.test(name))
      );
    }),
    Order.mapInput(String.Order, (entry: Entry) => entry.logicalModulePath),
  );
  const entriesByPortablePath = Array.groupBy(entries, ({ absoluteFilePath }) =>
    String.toLowerCase(absoluteFilePath),
  );
  const filesByModuleStem = Array.groupBy(files, ({ absoluteFilePath }) =>
    moduleStem(absoluteFilePath),
  );
  const checkPath = (outputFilePath: string) =>
    Result.gen(function* () {
      const root = String.startsWith(
        outputFilePath,
        `${functionsDirectory}${path.sep}`,
      )
        ? functionsDirectory
        : helperDirectory;
      if (
        !String.startsWith(outputFilePath, `${root}${path.sep}`) ||
        path.resolve(outputFilePath) !== outputFilePath
      ) {
        return yield* Result.fail(unsafe(outputFilePath));
      }
      const segments = String.split(
        path.relative(root, outputFilePath),
        path.sep,
      );
      if (
        root === functionsDirectory &&
        String.toLowerCase(segments[0]) === "_generated"
      ) {
        return yield* Result.fail(unsafe(outputFilePath));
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
      const paths = Array.map(segments, (_, index) =>
        path.join(root, ...Array.take(segments, index + 1)),
      );
      for (const ancestor of paths) {
        if (
          /^(?:node_modules|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?)$/iu.test(
            path.basename(ancestor),
          )
        ) {
          return yield* Result.fail(unsafe(ancestor));
        }
        const expectedTag = ancestor === outputFilePath ? "File" : "Directory";
        for (const entry of entriesByPortablePath[
          String.toLowerCase(ancestor)
        ] ?? []) {
          if (
            entry._tag !== expectedTag ||
            entry.absoluteFilePath !== ancestor
          ) {
            return yield* Result.fail(unsafe(entry.absoluteFilePath));
          }
        }
      }
      return paths;
    });
  const prospectivePaths = yield* Effect.fromResult(
    Result.all(
      Array.map(outputs, (output) =>
        OutputManifest.isModulePath(output.logicalModulePath) &&
        logicalPath(path, packageRoot, output.absoluteFilePath) ===
          output.logicalModulePath
          ? checkPath(output.absoluteFilePath)
          : Result.fail(unsafe(output.absoluteFilePath)),
      ),
    ),
  );
  const spellingsByPortablePath = Array.groupBy(
    Array.flatten(prospectivePaths),
    String.toLowerCase,
  );
  for (const spellings of Record.values(spellingsByPortablePath)) {
    const [first] = spellings;
    if (Array.some(spellings, (spelling) => spelling !== first)) {
      return yield* unsafe(first);
    }
  }
  const manifestFilePath = path.join(helperDirectory, ".confect-outputs.json");
  yield* Effect.fromResult(checkPath(manifestFilePath));
  const functionsPrefix = `${logicalPath(path, packageRoot, functionsDirectory)}/`;
  const helpersPrefix = `${logicalPath(path, packageRoot, helperDirectory)}/`;
  const boundaryPrefixes = Array.flatMap(entries, (entry) =>
    entry._tag === "Boundary" ? [`${entry.logicalModulePath}/`] : [],
  );
  return {
    manifestFilePath,
    hasManifest: Record.has(
      entriesByPortablePath,
      String.toLowerCase(manifestFilePath),
    ),
    isObserved: (logicalModulePath: string) =>
      (String.startsWith(logicalModulePath, functionsPrefix) ||
        String.startsWith(logicalModulePath, helpersPrefix)) &&
      !Array.some(boundaryPrefixes, (prefix) =>
        String.startsWith(logicalModulePath, prefix),
      ),
    modules,
    functionsPrefix,
  };
});
